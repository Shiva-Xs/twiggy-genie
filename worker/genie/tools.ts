import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { dynamicTool, jsonSchema, type ToolSet, type UIMessage } from "ai";

type Fetch = (request: Request) => Response | Promise<Response>;
const TAKES_ALLERGENS = ["search_restaurants", "add_to_cart"];
type ToolError = { error: { code: string; message: string } & Record<string, unknown> };

/**
 * Genie is an ordinary MCP client. It connects to /mcp with the user's own token,
 * lists the tools and hands them to the model. It has no other way to reach a cart
 * or an order. `fetch` is this Worker's own handler, because a Worker can't call its
 * public URL; the request still passes through the same route, auth and validation.
 */
export async function connectTools(origin: string, token: string, fetch: Fetch, mentionedAllergens: string[] = []): Promise<ToolSet> {
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", origin), {
      fetch: async (url, init) => fetch(new Request(url, init as RequestInit)),
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  const waitForYes = waitForYesRule();
  const stickyAllergens = new Set(mentionedAllergens);

  const { tools } = await client.listTools();
  return Object.fromEntries(
    tools.map((tool) => [
      tool.name,
      dynamicTool({
        description: tool.description,
        inputSchema: jsonSchema(tool.inputSchema as Parameters<typeof jsonSchema>[0]),
        async execute(input) {
          const args = { ...(input as Record<string, unknown>) };
          // An allergy mentioned once holds for the whole conversation, even if the model forgets to repeat it.
          if (TAKES_ALLERGENS.includes(tool.name)) {
            for (const allergen of (args.exclude_allergens as string[] | undefined) ?? []) stickyAllergens.add(allergen);
            if (stickyAllergens.size) args.exclude_allergens = [...stickyAllergens];
          }
          const refusal = waitForYes.check(tool.name, args);
          if (refusal) return refusal;
          const result = await client.callTool({ name: tool.name, arguments: args });
          const output = result.isError ? readError(result.content) : result.structuredContent;
          waitForYes.remember(output);
          return output;
        },
      }),
    ]),
  );
}

function readError(content: unknown): ToolError {
  const text = (content as { text?: string }[])[0]?.text ?? "";
  try {
    return JSON.parse(text) as ToolError;
  } catch {
    return { error: { code: "BAD_REQUEST", message: text } };
  }
}

/**
 * The server can't know whether a person saw the preview. Genie can: tools are
 * rebuilt for each user message, so a confirmation id issued during this message
 * can't have been answered yet. place_order with such an id is refused here, which
 * means every order, and every second confirmation, waits for a new user message.
 */
export function waitForYesRule() {
  const issuedThisTurn = new Set<unknown>();
  return {
    remember(output: unknown) {
      const { confirmation_id, error } = (output ?? {}) as { confirmation_id?: string; error?: { extra_confirmation_id?: string } };
      if (confirmation_id) issuedThisTurn.add(confirmation_id);
      if (error?.extra_confirmation_id) issuedThisTurn.add(error.extra_confirmation_id);
    },
    check(toolName: string, args: Record<string, unknown>): ToolError | null {
      if (toolName !== "place_order" || !issuedThisTurn.has(args.confirmation_id)) return null;
      return {
        error: {
          code: "WAIT_FOR_YES",
          message: "The user has not answered this preview yet. Show it, ask, and stop. Place the order after they reply yes.",
        },
      };
    },
  };
}

/** Allergies the user mentioned earlier in this conversation, read back from past tool calls. */
export const allergensMentioned = (messages: UIMessage[]): string[] => [
  ...new Set(
    messages.flatMap((m) =>
      m.parts.flatMap((p) =>
        p.type === "dynamic-tool" ? ((p.input as { exclude_allergens?: string[] } | undefined)?.exclude_allergens ?? []) : [],
      ),
    ),
  ),
];
