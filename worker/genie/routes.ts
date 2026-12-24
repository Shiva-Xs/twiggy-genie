import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  generateId,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { Hono } from "hono";
import { z } from "zod";
import { viewCart } from "../commerce/cart.ts";
import { TwiggyError } from "../errors.ts";
import { type App, handleError, readBody, requireUser } from "../http.ts";
import { pickModel } from "./llm.ts";
import { instructions } from "./prompt.ts";
import { allergensMentioned, connectTools } from "./tools.ts";

const MAX_STEPS = 12;
const HISTORY_FOR_MODEL = 12;
/** Caps LLM spend: messages to Genie per user per day. */
const TURNS_PER_DAY = 60;

export type GenieMetadata = { models: string[]; input_tokens: number; output_tokens: number; steps: number };
export type GenieMessage = UIMessage<GenieMetadata>;

async function loadMessages(db: D1Database, userId: string, limit: number): Promise<GenieMessage[]> {
  const { results } = await db
    .prepare("SELECT message FROM chat_messages WHERE user_id = ? ORDER BY seq DESC LIMIT ?")
    .bind(userId, limit)
    .all<{ message: string }>();
  return results.reverse().map((r) => JSON.parse(r.message) as GenieMessage);
}

const saveMessage = (db: D1Database, userId: string, message: GenieMessage) =>
  db
    .prepare("INSERT INTO chat_messages (user_id, message, created_at) VALUES (?, ?, ?)")
    .bind(userId, JSON.stringify(message), Date.now())
    .run();

async function countTurn(db: D1Database, userId: string) {
  const row = await db
    .prepare(
      "INSERT INTO chat_usage (user_id, day, turns) VALUES (?, date('now'), 1) ON CONFLICT (user_id, day) DO UPDATE SET turns = turns + 1 RETURNING turns",
    )
    .bind(userId)
    .first<{ turns: number }>();
  if (row!.turns > TURNS_PER_DAY)
    throw new TwiggyError(
      "RATE_LIMITED",
      "That's the daily limit for Genie. You can still order from an MCP assistant, or come back tomorrow.",
    );
}

/** `appFetch` is the Worker's own handler, which Genie uses to reach /mcp. */
export const genie = (appFetch: (request: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response>) =>
  new Hono<App>()
    .basePath("/api")
    .onError(handleError)
    .use("/chat", requireUser)
    .get("/chat", async (c) => c.json({ messages: await loadMessages(c.env.DB, c.get("user").id, 60) }))
    .delete("/chat", async (c) => {
      await c.env.DB.prepare("DELETE FROM chat_messages WHERE user_id = ?").bind(c.get("user").id).run();
      return c.json({ ok: true });
    })
    .post("/chat", async (c) => {
      const { text } = await readBody(c, z.object({ text: z.string().trim().min(1).max(1000) }));
      const { env, executionCtx: ctx } = c;
      const user = c.get("user");
      await countTurn(env.DB, user.id);

      const message: GenieMessage = { id: generateId(), role: "user", parts: [{ type: "text", text }] };
      const history = await loadMessages(env.DB, user.id, HISTORY_FOR_MODEL);
      const callWorker = (request: Request) => appFetch(request, env, ctx as ExecutionContext);
      const [cart, tools] = await Promise.all([
        viewCart(env.DB, user.id, user.profile),
        connectTools(new URL(c.req.url).origin, c.get("token"), callWorker, allergensMentioned(history)),
      ]);
      const messages = [...history, message];
      await saveMessage(env.DB, user.id, message);

      const { model, used } = pickModel(env);
      const result = streamText({
        model,
        instructions: instructions(user, cart),
        messages: await convertToModelMessages(messages),
        tools,
        stopWhen: isStepCount(MAX_STEPS),
        temperature: 0.2,
      });
      // Finish and save the reply even if the browser goes away.
      ctx.waitUntil(Promise.resolve(result.consumeStream()));

      let steps = 0;
      return createUIMessageStreamResponse({
        stream: toUIMessageStream({
          stream: result.stream,
          originalMessages: messages,
          generateMessageId: generateId,
          messageMetadata: ({ part }) => {
            if (part.type === "finish-step") steps++;
            if (part.type !== "finish") return undefined;
            return {
              models: [...used],
              input_tokens: part.totalUsage.inputTokens ?? 0,
              output_tokens: part.totalUsage.outputTokens ?? 0,
              steps,
            };
          },
          onEnd: async ({ responseMessage }) => {
            if (responseMessage.parts.length) await saveMessage(env.DB, user.id, responseMessage as GenieMessage);
          },
          onError: (error) => {
            console.error("genie failed", error);
            return "Genie is not available right now. Your cart is safe. Try again in a minute.";
          },
        }),
      });
    });
