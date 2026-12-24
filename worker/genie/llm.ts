import { createGoogle } from "@ai-sdk/google";
import { type LanguageModelMiddleware, wrapLanguageModel } from "ai";
import { createWorkersAI } from "workers-ai-provider";

export const PRIMARY = "gemini-3.5-flash-lite";
export const BACKUP = "@cf/zai-org/glm-4.7-flash";

/**
 * Gemini first. If it fails before producing anything (daily limit, outage, no key),
 * the same request goes to Workers AI, which needs no key. `used` records which
 * models answered, so the evals can report it.
 */
export function pickModel(env: Env) {
  const used = new Set<string>();
  const backup = createWorkersAI({ binding: env.AI })(BACKUP);
  if (!env.GEMINI_API_KEY) {
    used.add(BACKUP);
    return { model: backup, used };
  }
  const middleware: LanguageModelMiddleware = {
    specificationVersion: "v4",
    async wrapStream({ doStream, params }) {
      try {
        const result = await doStream();
        used.add(PRIMARY);
        return result;
      } catch (error) {
        if (params.abortSignal?.aborted) throw error;
        console.warn("Gemini failed, using Workers AI", error instanceof Error ? error.message : error);
        used.add(BACKUP);
        return backup.doStream({ ...params, providerOptions: undefined });
      }
    },
  };
  return { model: wrapLanguageModel({ model: createGoogle({ apiKey: env.GEMINI_API_KEY })(PRIMARY), middleware }), used };
}
