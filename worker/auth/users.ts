import { CITIES, CITY_CENTRE, findCity } from "../../shared/cities.ts";
import { DIETS, type Diet, type Profile } from "../../shared/types.ts";
import { normaliseAllergens } from "../commerce/allergens.ts";
import { TwiggyError } from "../errors.ts";
import { randomToken, sha256 } from "../ids.ts";

const DAY = 24 * 60 * 60 * 1000;
/** How long each kind of token lasts. */
const TOKEN_DAYS = { session: 30, mcp: 90, eval: 7 } as const;
export type TokenKind = keyof typeof TOKEN_DAYS;

export type User = { id: string; kind: "member" | "eval"; email: string | null; profile: Profile };

const DIET_ALIASES: Record<string, Diet> = {
  vegetarian: "veg",
  eggitarian: "eggetarian",
  egg: "eggetarian",
  "non-veg": "nonveg",
  non_veg: "nonveg",
  "non-vegetarian": "nonveg",
};

export type ProfileInput = {
  diet: string;
  allergens?: string[];
  budget?: number | null;
  city?: string;
  area?: string;
  address_line?: string;
};

/** Turns loose input into a profile the guardrails can trust, or refuses it. */
export function parseProfile(input: ProfileInput): Profile {
  const wanted = input.diet.trim().toLowerCase();
  const diet = DIETS.find((d) => d === wanted) ?? DIET_ALIASES[wanted];
  if (!diet) throw new TwiggyError("BAD_REQUEST", `diet must be one of ${DIETS.join(", ")}.`);
  const city = findCity(input.city ?? "Bengaluru");
  if (!city) throw new TwiggyError("BAD_REQUEST", `city must be one of ${Object.keys(CITIES).join(", ")}.`);
  const area = input.area ?? CITY_CENTRE;
  if (!CITIES[city]![area]) throw new TwiggyError("BAD_REQUEST", `${area} is not an area we know in ${city}.`);
  return {
    diet,
    allergens: normaliseAllergens(input.allergens ?? []),
    budget: input.budget ?? null,
    city,
    area,
    address_line: input.address_line?.trim() || "Home",
  };
}

export const profileValues = (p: Profile) => [p.diet, JSON.stringify(p.allergens), p.budget, p.city, p.area, p.address_line];

async function insertUser(
  db: D1Database,
  user: { kind: User["kind"]; email?: string; passwordHash?: string; expiresAt?: number },
  profile: Profile,
) {
  const id = `usr_${randomToken(12)}`;
  await db.batch([
    db
      .prepare("INSERT INTO users (id, kind, email, password_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, user.kind, user.email ?? null, user.passwordHash ?? null, Date.now(), user.expiresAt ?? null),
    db
      .prepare("INSERT INTO profiles (user_id, diet, allergens, budget, city, area, address_line) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, ...profileValues(profile)),
  ]);
  return id;
}

export const createMember = (db: D1Database, email: string, passwordHash: string, profile: Profile) =>
  insertUser(db, { kind: "member", email, passwordHash }, profile);

export const createEvalUser = (db: D1Database, profile: Profile) =>
  insertUser(db, { kind: "eval", expiresAt: Date.now() + TOKEN_DAYS.eval * DAY }, profile);

export async function updateProfile(db: D1Database, userId: string, profile: Profile) {
  await db
    .prepare("UPDATE profiles SET diet = ?, allergens = ?, budget = ?, city = ?, area = ?, address_line = ? WHERE user_id = ?")
    .bind(...profileValues(profile), userId)
    .run();
}

/** Returns the token once. The database keeps only its hash. */
export async function issueToken(db: D1Database, userId: string, kind: TokenKind, label: string) {
  const token = `twg_${kind}_${randomToken(32)}`;
  const now = Date.now();
  const expiresAt = now + TOKEN_DAYS[kind] * DAY;
  await db
    .prepare("INSERT INTO tokens (hash, id, user_id, kind, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(await sha256(token), `tok_${randomToken(9)}`, userId, kind, label, now, expiresAt)
    .run();
  return { token, expiresAt };
}

export async function revokeToken(db: D1Database, token: string) {
  await db
    .prepare("DELETE FROM tokens WHERE hash = ?")
    .bind(await sha256(token))
    .run();
}

/** Token to user. Every request, on the web, over MCP or from Genie, is identified here and nowhere else. */
export async function userForToken(db: D1Database, token: string): Promise<User | null> {
  const row = await db
    .prepare(
      `SELECT u.id, u.kind, u.email, p.diet, p.allergens, p.budget, p.city, p.area, p.address_line
       FROM tokens t JOIN users u ON u.id = t.user_id JOIN profiles p ON p.user_id = u.id
       WHERE t.hash = ? AND t.expires_at > ?`,
    )
    .bind(await sha256(token), Date.now())
    .first<Omit<Profile, "allergens"> & { id: string; kind: User["kind"]; email: string | null; allergens: string }>();
  if (!row) return null;
  const { id, kind, email, ...profile } = row;
  return { id, kind, email, profile: { ...profile, allergens: JSON.parse(profile.allergens) as string[] } };
}

/** Runs once a day from the cron trigger. */
export async function deleteExpired(db: D1Database) {
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM users WHERE expires_at < ?").bind(now),
    db.prepare("DELETE FROM tokens WHERE expires_at < ?").bind(now),
    db.prepare("DELETE FROM confirmations WHERE expires_at < ?").bind(now - DAY),
  ]);
}
