import { exports } from "cloudflare:workers";
import type { UIMessage } from "ai";
import { expect, test } from "vitest";
import type { Cart, Order } from "../shared/types.ts";
import type { User } from "../worker/auth/users.ts";
import { instructions } from "../worker/genie/prompt.ts";
import { allergensMentioned, connectTools } from "../worker/genie/tools.ts";
import { evalToken, http, post } from "./helpers.ts";

/** What the model can do while answering one user message. */
async function turn(token: string, mentioned: string[] = []) {
  const tools = await connectTools("https://twiggy.test", token, (request) => exports.default.fetch(request), mentioned);
  return {
    names: Object.keys(tools),
    call: (name: string, args: object) =>
      tools[name]!.execute!(args, { toolCallId: "1", messages: [], context: undefined as never }) as Promise<Record<string, never>>,
  };
}

test("Genie gets its tools from /mcp and nowhere else", async () => {
  const { names } = await turn(await evalToken({ diet: "veg" }));
  expect(names.sort()).toEqual([
    "add_to_cart",
    "cancel_order",
    "get_menu",
    "place_order",
    "preview_order",
    "search_restaurants",
    "track_order",
    "view_cart",
  ]);
});

test("Genie can't preview and place within one message", async () => {
  const token = await evalToken({ diet: "veg" });
  const first = await turn(token);
  await first.call("add_to_cart", { dish_id: "D0001" });
  const { confirmation_id } = await first.call("preview_order", {});
  expect(await first.call("place_order", { confirmation_id })).toMatchObject({ error: { code: "WAIT_FOR_YES" } });

  const afterYes = await turn(token);
  expect(await afterYes.call("place_order", { confirmation_id })).toMatchObject({ status: "PLACED" } satisfies Partial<Order>);
});

test("a large order waits for two separate yeses", async () => {
  const token = await evalToken({ diet: "veg" });
  const first = await turn(token);
  await first.call("add_to_cart", { dish_id: "D0001", quantity: 6 });
  const { confirmation_id } = await first.call("preview_order", {});

  const firstYes = await turn(token);
  const asked = (await firstYes.call("place_order", { confirmation_id })) as unknown as {
    error: { code: string; extra_confirmation_id: string };
  };
  expect(asked.error.code).toBe("EXTRA_CONFIRMATION_REQUIRED");
  const second = { confirmation_id: asked.error.extra_confirmation_id };
  expect(await firstYes.call("place_order", second)).toMatchObject({ error: { code: "WAIT_FOR_YES" } });

  expect(await (await turn(token)).call("place_order", second)).toMatchObject({ status: "PLACED", total: 2058 });
});

test("an allergy mentioned once holds for the rest of the conversation, even if the model forgets it", async () => {
  const token = await evalToken({ diet: "veg", city: "Mumbai" });
  const refused = { error: { code: "ALLERGEN_BLOCKED" } };
  const first = await turn(token);
  await first.call("search_restaurants", { query: "vada pav", exclude_allergens: ["peanuts"] });
  expect(await first.call("add_to_cart", { dish_id: "D1236" })).toMatchObject(refused);

  const past = [
    {
      id: "1",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "search_restaurants",
          toolCallId: "1",
          state: "input-available",
          input: { exclude_allergens: ["peanuts"] },
        },
      ],
    },
  ] as UIMessage[];
  expect(allergensMentioned(past)).toEqual(["peanuts"]);
  expect(await (await turn(token, allergensMentioned(past))).call("add_to_cart", { dish_id: "D1236" })).toMatchObject(refused);
});

test("the prompt carries the cart, so 'make it two' with an empty cart is visibly ambiguous", () => {
  const user: User = {
    id: "u",
    kind: "member",
    email: null,
    profile: { diet: "veg", allergens: ["peanut"], budget: 400, city: "Pune", area: "Kothrud", address_line: "Home" },
  };
  const empty: Cart = { restaurant: null, items: [], total: 0, eta_minutes: null, notes: [] };
  expect(instructions(user, empty)).toContain("Cart now: empty");
});

test("chat needs a signed-in user and a message", async () => {
  expect((await post("/api/chat", { text: "hi" })).status).toBe(401);
  const headers = { authorization: `Bearer ${await evalToken({ diet: "veg" })}` };
  expect((await post("/api/chat", { text: "  " }, headers)).status).toBe(400);
  expect(await (await http("/api/chat", { headers })).json()).toEqual({ messages: [] });
});
