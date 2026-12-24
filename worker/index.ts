import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { auth } from "./auth/routes.ts";
import { deleteExpired } from "./auth/users.ts";
import { commerce } from "./commerce/routes.ts";
import { TwiggyError } from "./errors.ts";
import { genie } from "./genie/routes.ts";
import type { App } from "./http.ts";
import { requireBearer, requireUser } from "./http.ts";
import { handleMcp } from "./mcp/server.ts";

export { OrderSimulator } from "./live/order-simulator.ts";
export { UserHub } from "./live/user-hub.ts";

const app = new Hono<App>();

app.get("/api/health", (c) => c.json({ ok: true }));

// Browser-based MCP clients such as MCP Inspector need CORS. /mcp ignores cookies, so any origin is safe.
app.use("/mcp", cors({ origin: "*", exposeHeaders: ["mcp-session-id", "www-authenticate"] }));
app.all("/mcp", requireBearer, (c) => handleMcp(c.req.raw, c.env, c.get("user")));

// Before secureHeaders, which fails on a Durable Object's response because its headers can't be changed.
app.get("/api/live", requireUser, (c) => c.env.USER_HUB.getByName(c.get("user").id).fetch(c.req.raw));

app.use("/api/*", secureHeaders());
app.route("/api", auth);
app.route("/api", genie(app.fetch));
app.route("/api", commerce);

app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "No such route." } }, 404));
app.onError((error, c) => {
  if (error instanceof TwiggyError) {
    if (error.code === "UNAUTHORIZED") c.header("www-authenticate", 'Bearer realm="twiggy"');
    return c.json(error, error.status);
  }
  console.error(error);
  return c.json({ error: { code: "INTERNAL", message: "Something went wrong. Try again." } }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller, env) {
    await deleteExpired(env.DB);
  },
} satisfies ExportedHandler<Env>;
