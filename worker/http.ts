import type { Context, ErrorHandler, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { z } from "zod";
import { type User, userForToken } from "./auth/users.ts";
import { TwiggyError } from "./errors.ts";

export type App = { Bindings: Env; Variables: { user: User; token: string } };

const COOKIE = "twiggy_session";

export function setSession(c: Context, token: string, expiresAt: number) {
  setCookie(c, COOKIE, token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", expires: new Date(expiresAt) });
}
export const clearSession = (c: Context) => deleteCookie(c, COOKIE, { path: "/", secure: true });
export const sessionToken = (c: Context) => getCookie(c, COOKIE);

const bearerToken = (c: Context) => c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];

const identify =
  (readToken: (c: Context) => string | undefined): MiddlewareHandler<App> =>
  async (c, next) => {
    const token = readToken(c);
    const user = token ? await userForToken(c.env.DB, token) : null;
    if (!user) throw new TwiggyError("UNAUTHORIZED", "Sign in, or send a valid bearer token.");
    c.set("user", user);
    c.set("token", token!);
    await next();
  };

/** REST API: the website's cookie or a bearer token. */
export const requireUser = identify((c) => bearerToken(c) ?? sessionToken(c));
/** MCP: a bearer token only, so no other website can use a signed-in visitor's cookie. */
export const requireBearer = identify(bearerToken);

type LimitBinding = "EVAL_TOKEN_LIMIT" | "AUTH_LIMIT" | "CHAT_LIMIT";
export const rateLimit =
  (binding: LimitBinding): MiddlewareHandler<App> =>
  async (c, next) => {
    const { success } = await c.env[binding].limit({ key: c.req.header("cf-connecting-ip") ?? "local" });
    if (!success) throw new TwiggyError("RATE_LIMITED", "Too many requests. Wait a minute and try again.");
    await next();
  };

/** Parses a JSON body. Requiring JSON also stops cross-site form posts. */
export async function readBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  const body: unknown = await c.req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  throw new TwiggyError("BAD_REQUEST", `${issue.path.join(".") || "body"}: ${issue.message}`);
}

export const handleError: ErrorHandler<App> = (error, c) => {
  if (error instanceof TwiggyError) {
    if (error.code === "UNAUTHORIZED") c.header("www-authenticate", 'Bearer realm="twiggy"');
    return c.json(error, error.status);
  }
  console.error(error);
  return c.json({ error: { code: "INTERNAL", message: "Something went wrong. Try again." } }, 500);
};
