import { expect, test } from "vitest";
import { addDish, http, post, preview, userWith } from "./helpers.ts";

const TOOLS = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];

test("exposes exactly the eight tools, each with typed input and output", async () => {
  const { client } = await userWith({ diet: "veg" });
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual([...TOOLS].sort());
  for (const tool of tools) {
    expect(tool.inputSchema.type).toBe("object");
    expect(tool.outputSchema?.type).toBe("object");
  }
});

test("the brief's own example profile gets a token that works", async () => {
  const response = await post("/api/eval/token", { diet: "eggetarian", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ token: expect.stringMatching(/^twg_eval_/) });
});

test.each([{ diet: "keto", city: "Pune" }, { diet: "veg", city: "Paris" }, {}, null])("refuses a bad eval profile: %j", async (profile) => {
  expect((await post("/api/eval/token", profile)).status).toBe(400);
});

test("/mcp needs a valid bearer token", async () => {
  const body = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  expect((await post("/mcp", body)).status).toBe(401);
  expect((await post("/mcp", body, { authorization: "Bearer twg_eval_made-up" })).status).toBe(401);
});

test("older MCP clients can still connect with initialize", async () => {
  const { token } = await userWith({ diet: "veg" });
  const response = await post(
    "/mcp",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "old", version: "1" } },
    },
    { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream" },
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('"protocolVersion":"2025-06-18"');
});

test("the README's example ids work end to end", async () => {
  const t = await userWith({ diet: "veg", budget: 500 });
  const menu = await t.ok<{ dishes: unknown[] }>("get_menu", { restaurant_id: "R001" });
  expect(menu.dishes).toHaveLength(25);
  await addDish(t, "D0001");
  const order = await t.ok("place_order", { confirmation_id: (await preview(t)).confirmation_id });
  expect(order).toMatchObject({ status: "PLACED", total: 343, items: [{ dish_id: "D0001", quantity: 1 }] });
});

test("sign up, log in, connect an assistant, log out", async () => {
  const profile = { diet: "jain", allergens: ["Peanuts"], city: "Pune", budget: 400 };
  const signup = await post("/api/auth/signup", { email: "Asha@Example.com", password: "correct horse", profile });
  expect(signup.status).toBe(201);
  expect((await post("/api/auth/signup", { email: "asha@example.com", password: "another one", profile })).status).toBe(400);
  expect((await post("/api/auth/login", { email: "asha@example.com", password: "wrong horse" })).status).toBe(401);

  const login = await post("/api/auth/login", { email: "asha@example.com", password: "correct horse" });
  const setCookie = login.headers.get("set-cookie")!;
  expect(setCookie).toMatch(/HttpOnly/i);
  expect(setCookie).toMatch(/SameSite=Lax/i);
  const cookie = setCookie.split(";")[0]!;
  expect(await (await http("/api/me", { headers: { cookie } })).json()).toMatchObject({ profile: { diet: "jain", allergens: ["peanut"] } });

  const created = await post("/api/me/tokens", { label: "Claude" }, { cookie });
  const { token } = await created.json<{ token: string }>();
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const accept = "application/json, text/event-stream";
  expect((await post("/mcp", list, { authorization: `Bearer ${token}`, accept })).status).toBe(200);
  expect((await post("/mcp", list, { cookie, accept })).status).toBe(401);

  await post("/api/auth/logout", {}, { cookie });
  expect((await http("/api/me", { headers: { cookie } })).status).toBe(401);
});
