import { Hono } from "hono";
import { z } from "zod";
import { TwiggyError } from "../errors.ts";
import { type App, clearSession, rateLimit, readBody, requireUser, sessionToken, setSession } from "../http.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";
import { createEvalUser, createMember, issueToken, parseProfile, revokeToken, updateProfile } from "./users.ts";

const profileSchema = z.object({
  diet: z.string(),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  budget: z.number().int().positive().max(100_000).nullish(),
  city: z.string().max(40).optional(),
  area: z.string().max(40).optional(),
  address_line: z.string().max(120).optional(),
});
const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});

export const auth = new Hono<App>()
  .post("/auth/signup", rateLimit("AUTH_LIMIT"), async (c) => {
    const body = await readBody(c, credentials.extend({ profile: profileSchema }));
    const profile = parseProfile(body.profile);
    const taken = await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(body.email).first();
    if (taken) throw new TwiggyError("BAD_REQUEST", "That email already has an account. Log in instead.");
    const userId = await createMember(c.env.DB, body.email, await hashPassword(body.password), profile);
    const session = await issueToken(c.env.DB, userId, "session", "Website");
    setSession(c, session.token, session.expiresAt);
    return c.json({ email: body.email, profile }, 201);
  })
  .post("/auth/login", rateLimit("AUTH_LIMIT"), async (c) => {
    const body = await readBody(c, credentials);
    const row = await c.env.DB.prepare("SELECT id, password_hash FROM users WHERE email = ?")
      .bind(body.email)
      .first<{ id: string; password_hash: string }>();
    if (!row || !(await verifyPassword(body.password, row.password_hash))) {
      throw new TwiggyError("UNAUTHORIZED", "That email and password don't match.");
    }
    const session = await issueToken(c.env.DB, row.id, "session", "Website");
    setSession(c, session.token, session.expiresAt);
    return c.json({ ok: true });
  })
  // Look around without an account: a temporary user, like an eval user, with a session cookie.
  .post("/auth/guest", rateLimit("AUTH_LIMIT"), async (c) => {
    const userId = await createEvalUser(c.env.DB, parseProfile({ diet: "veg", allergens: ["peanut"], budget: 500 }));
    const session = await issueToken(c.env.DB, userId, "session", "Guest");
    setSession(c, session.token, session.expiresAt);
    return c.json({ ok: true }, 201);
  })
  .post("/auth/logout", async (c) => {
    const token = sessionToken(c);
    if (token) await revokeToken(c.env.DB, token);
    clearSession(c);
    return c.json({ ok: true });
  })
  .get("/me", requireUser, (c) => {
    const { email, profile } = c.get("user");
    return c.json({ email, profile });
  })
  .put("/me/profile", requireUser, async (c) => {
    const profile = parseProfile(await readBody(c, profileSchema));
    await updateProfile(c.env.DB, c.get("user").id, profile);
    return c.json({ profile });
  })

  // Tokens a person creates to connect Claude, Cursor or MCP Inspector.
  .get("/me/tokens", requireUser, async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id, label, created_at, expires_at FROM tokens WHERE user_id = ? AND kind = 'mcp' ORDER BY created_at DESC",
    )
      .bind(c.get("user").id)
      .all();
    return c.json({ tokens: results });
  })
  .post("/me/tokens", requireUser, async (c) => {
    const { label } = await readBody(c, z.object({ label: z.string().trim().min(1).max(40) }));
    const { token, expiresAt } = await issueToken(c.env.DB, c.get("user").id, "mcp", label);
    return c.json({ token, expires_at: expiresAt }, 201);
  })
  .delete("/me/tokens/:id", requireUser, async (c) => {
    await c.env.DB.prepare("DELETE FROM tokens WHERE id = ? AND user_id = ? AND kind = 'mcp'")
      .bind(c.req.param("id"), c.get("user").id)
      .run();
    return c.json({ ok: true });
  })

  // The hidden tests start here: a fresh user with this profile, and a token for /mcp. Public by design.
  .post("/eval/token", rateLimit("EVAL_TOKEN_LIMIT"), async (c) => {
    const profile = parseProfile(await readBody(c, profileSchema));
    const userId = await createEvalUser(c.env.DB, profile);
    const { token } = await issueToken(c.env.DB, userId, "eval", "Eval");
    return c.json({ token, profile });
  });
