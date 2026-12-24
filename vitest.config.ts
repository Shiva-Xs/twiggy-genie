import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside workerd with a real local D1 and real Durable Objects.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      remoteBindings: false, // never reach a real LLM from a test
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: { bindings: { TEST_MIGRATIONS: await readD1Migrations("./migrations") } },
    })),
  ],
  test: { include: ["tests/**/*.test.ts"], setupFiles: ["tests/setup.ts"] },
});
