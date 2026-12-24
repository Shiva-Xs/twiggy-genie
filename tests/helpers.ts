import { exports } from "cloudflare:workers";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Cart, Order } from "../shared/types.ts";
import type { Preview } from "../worker/commerce/checkout.ts";

const BASE = "https://twiggy.test";
type TestProfile = { diet: string; allergens?: string[]; city?: string; budget?: number };

export const http = (path: string, init?: RequestInit) => exports.default.fetch(new Request(BASE + path, init));
export const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  http(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

export async function evalToken(profile: TestProfile): Promise<string> {
  const response = await post("/api/eval/token", { city: "Bengaluru", ...profile });
  return (await response.json<{ token: string }>()).token;
}

/** A real MCP client talking to /mcp over Streamable HTTP, exactly like an outside assistant. */
export async function connect(token: string) {
  const client = new Client({ name: "tests", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => exports.default.fetch(new Request(url, init as RequestInit)),
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  /** Calls a tool and expects it to work. */
  const ok = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
    return result.structuredContent as T;
  };
  /** Calls a tool and expects it to refuse. Returns the error. */
  const refused = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    if (!result.isError) throw new Error(`${name} should have been refused: ${JSON.stringify(result.structuredContent)}`);
    const { error } = JSON.parse((result.content as { text: string }[])[0]!.text) as {
      error: { code: string; message: string } & Record<string, unknown>;
    };
    return error;
  };
  return { client, ok, refused };
}

export async function userWith(profile: TestProfile) {
  const token = await evalToken(profile);
  return { token, ...(await connect(token)) };
}
export type Twiggy = Awaited<ReturnType<typeof userWith>>;

export const addDish = (t: Twiggy, dish_id: string, quantity = 1) => t.ok<Cart>("add_to_cart", { dish_id, quantity });
export const preview = (t: Twiggy) => t.ok<Preview>("preview_order");
export async function placeOne(t: Twiggy, dishId = "D0001") {
  await addDish(t, dishId);
  return t.ok<Order>("place_order", { confirmation_id: (await preview(t)).confirmation_id });
}
