import { afterEach } from "vitest";
import { applyD1Migrations, env } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";

await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);

// Storage is shared inside a test file, so undo the catalogue edits some tests make.
afterEach(async () => {
  await env.DB.batch([
    env.DB.prepare("UPDATE restaurants SET is_open = 1 WHERE id = 'R001'"),
    env.DB.prepare("UPDATE dishes SET price = 343 WHERE id = 'D0001'"),
  ]);
});
