import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { auth } from "./auth/routes.ts";
import { commerce } from "./commerce/routes.ts";
import type { App } from "./http.ts";
import { handleError, rateLimit, requireBearer, requireUser } from "./http.ts";
import { handleMcp } from "./mcp/server.ts";

export const app = new Hono<App>();

app.get("/api/health", (c) => c.json({ ok: true }));

// Browser-based MCP clients such as MCP Inspector need CORS. /mcp ignores cookies, so any origin is safe.
app.use("/mcp", cors({ origin: "*", exposeHeaders: ["mcp-session-id", "www-authenticate"] }));
app.all("/mcp", requireBearer, (c) => handleMcp(c.req.raw, c.env, c.get("user")));

// Before secureHeaders, which fails on a Durable Object's response because its headers can't be changed.
app.get("/api/live", requireUser, (c) => c.env.USER_HUB.getByName(c.get("user").id).fetch(c.req.raw));

// One Durable Object per user runs the chat, see genie/chat-room.ts.
app.on(["GET", "DELETE"], "/api/chat", requireUser, (c) => c.env.CHAT_ROOM.getByName(c.get("user").id).fetch(c.req.raw));
app.post("/api/chat", rateLimit("CHAT_LIMIT"), requireUser, (c) => c.env.CHAT_ROOM.getByName(c.get("user").id).fetch(c.req.raw));

app.use("/api/*", secureHeaders());
app.route("/api", auth);
app.route("/api", commerce);

app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "No such route." } }, 404));
app.onError(handleError);
