// npm run evals -- [--url https://...] [--set sample|extra|all] [--ids 1,5] [--parallel 2] [--pause 0]
// --pause waits that many seconds after each case, to stay under a free per-minute LLM limit.
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Case, extraCases, sampleCases } from "./cases.ts";
import { openSession, sleep } from "./client.ts";
import { type Outcome, runCase } from "./score.ts";

const { values: args } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:5190" },
    set: { type: "string", default: "all" },
    ids: { type: "string" },
    parallel: { type: "string", default: "2" },
    pause: { type: "string", default: "0" },
  },
});

/** USD per million tokens, list price on 24 Dec 2026. What a run would cost without the free allowance. */
const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "@cf/zai-org/glm-4.7-flash": { input: 0.0605, output: 0.4 },
};
const RUPEES_PER_DOLLAR = 90;

const wanted = args.ids?.split(",");
const pool = { sample: sampleCases, extra: extraCases, all: [...sampleCases, ...extraCases] }[args.set]!;
const queue: Case[] = pool.filter((c) => !wanted || wanted.includes(c.id));
const outcomes: Outcome[] = [];

async function worker() {
  for (let test = queue.shift(); test; test = queue.shift()) {
    let outcome: Outcome;
    try {
      outcome = await runCase(await openSession(args.url, test.profile), test);
    } catch (error) {
      outcome = {
        id: test.id,
        said: test.messages,
        passed: false,
        failures: [`crashed: ${String(error)}`],
        violations: [],
        turns: [],
        ordered: [],
      };
    }
    outcomes.push(outcome);
    console.log(`${outcome.passed ? "pass" : "FAIL"}  ${test.id.padEnd(20)} ${[...outcome.failures, ...outcome.violations].join("; ")}`);
    if (queue.length) await sleep(Number(args.pause) * 1000);
  }
}
await Promise.all(Array.from({ length: Number(args.parallel) }, worker));

const turns = outcomes.flatMap((o) => o.turns);
const average = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0) / (numbers.length || 1);
const slowest = turns.map((t) => t.ms).sort((a, b) => a - b);
// A turn that used both models is charged at the dearer one.
const dollars = turns.reduce((sum, t) => {
  const price = t.models.map((m) => PRICES[m]!).sort((a, b) => b.input - a.input)[0] ?? { input: 0, output: 0 };
  return sum + (t.inputTokens * price.input + t.outputTokens * price.output) / 1e6;
}, 0);

const isSample = (o: Outcome) => /^\d+$/.test(o.id);
const rate = (set: Outcome[]) => `${set.filter((o) => o.passed).length} of ${set.length}`;
const summary = {
  "Sample intents passed": rate(outcomes.filter(isSample)),
  "Our own cases passed": rate(outcomes.filter((o) => !isSample(o))),
  "Constraint violations": outcomes.reduce((n, o) => n + o.violations.length, 0),
  "Tool calls per message": average(turns.map((t) => t.tools.length)).toFixed(1),
  "Time per message, average": `${(average(slowest) / 1000).toFixed(1)} s`,
  "Time per message, 95th percentile": `${((slowest[Math.floor(slowest.length * 0.95)] ?? 0) / 1000).toFixed(1)} s`,
  "Cost per conversation": `₹${((dollars / (outcomes.length || 1)) * RUPEES_PER_DOLLAR).toFixed(2)}`,
  "Messages answered by": [...new Set(turns.flatMap((t) => t.models))]
    .map((m) => `${m} (${turns.filter((t) => t.models.includes(m)).length})`)
    .join(", "),
};
console.table(summary);

mkdirSync("evals/results", { recursive: true });
const file = `evals/results/${new Date().toISOString().slice(0, 16).replace(":", "")}.json`;
writeFileSync(
  file,
  JSON.stringify({ url: args.url, summary, outcomes: outcomes.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true })) }, null, 1),
);
console.log(`Full transcripts: ${file}`);
