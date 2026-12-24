# Twiggy Genie

Order food by asking for it, in Twiggy's own chat or in any assistant that speaks MCP. Allergies, diet, budget and the final yes are enforced by the server, so no assistant can skip them.

- **Live:** https://twiggy-genie.0xsj.workers.dev ("Try it as a guest" needs no account)
- **MCP endpoint:** `https://twiggy-genie.0xsj.workers.dev/mcp`
- **How it works, and why:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Test logins

| Email | Password | Profile |
|---|---|---|
| `asha@twiggy.example` | `twiggy-demo` | Veg, no peanut, ₹500 budget, Indiranagar, Bengaluru |
| `rahul@twiggy.example` | `twiggy-demo` | Eats everything, no shellfish, Bandra, Mumbai |

## Get an MCP token

For a fresh test user:

```bash
curl -X POST https://twiggy-genie.0xsj.workers.dev/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. `city` is Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune. `allergens` and `budget` are optional. The token lasts 7 days.

For your own account, sign in and use **Profile, Order from Claude**.

Connect Claude Code:

```bash
claude mcp add --transport http twiggy https://twiggy-genie.0xsj.workers.dev/mcp --header "Authorization: Bearer TOKEN"
```

Or MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie.0xsj.workers.dev/mcp --transport http --header "Authorization: Bearer TOKEN" --method tools/list
```

## The eight tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds dishes in the user's city by name, cuisine, price, rating, spice and delivery time |
| `get_menu` | One restaurant's full menu, with dishes this user can't have marked and explained |
| `add_to_cart` | Adds a dish. `mode: "set"` changes the quantity, and 0 removes it |
| `view_cart` | The cart, total and delivery time |
| `preview_order` | Checks the cart and returns a confirmation id, valid for 10 minutes |
| `place_order` | Places exactly what was previewed. Needs that id |
| `track_order` | One order, or the five most recent |
| `cancel_order` | Works until the kitchen starts |

A refusal is an MCP tool error with a stable code, such as `ALLERGEN_BLOCKED`, `CART_CHANGED` or `EXTRA_CONFIRMATION_REQUIRED`.

## Run it locally

Needs Node 22 or newer. No Cloudflare account is needed. Genie's chat needs a free Gemini key in `.env`; everything else, including the MCP server and the tests, works without one. The backup model only runs when deployed.

```bash
git clone https://github.com/Shiva-Xs/twiggy-genie && cd twiggy-genie
npm install
cp .env.example .env
npm run db:local
npm run dev
```

The app is at http://localhost:5190 and the MCP endpoint at http://localhost:8787/mcp.

```bash
npm test
```

To deploy your own: put your account id in `wrangler.jsonc`, run `npx wrangler d1 create twiggy-genie-db` and copy its id there, then `npm run db:remote`, `npx wrangler secret put GEMINI_API_KEY` and `npm run deploy`.

## Features

| | Status |
|---|---|
| M1 Auth and profile | Done |
| M2 Commerce API, filters, ETA, lifecycle | Done |
| M3 MCP server | Done. Ordered from Claude Code and MCP Inspector against the live URL |
| M4 Genie | Done |
| M5 Guardrails in code | Done |
| M6 Evals | Done, results below |
| G1 Streaming replies and a readable tool trace | Done. Click a line in the trace to see the raw call |
| G2 Memory of past orders | Done, through `track_order`. No separate memory store |
| G3 Live tracking in the chat | Done, over a WebSocket |
| Voice in and out | Done in browsers with the Web Speech API (Chrome, Safari, Edge) |
| Hinglish | Done, and in the evals |
| Suggestions by time of day | Done. Weather is not used |
| Group orders | Not built |

Known limits: areas stand in for real addresses, `open_hours` is shown but not enforced, delivery is simulated in about 3 minutes, and there is no payment step.

## Evals

`npm run evals -- --url https://twiggy-genie.0xsj.workers.dev` runs the 40 sample intents and 9 cases of our own through Genie on the live server. Each case gets a fresh user, sends the message, says yes, and is then scored against the raw dataset in `data/`, not against what the server says about itself.

<!-- evals:start -->
Three full runs against the live server on 24 Dec 2026:

| | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| Model | GLM-4.7-Flash (backup) | Gemini 3.5 Flash-Lite | Gemini 3.5 Flash-Lite* |
| Sample intents passed | 35 of 40 | 32 of 40 | **35 of 40** |
| Our own cases passed | 9 of 9 | 8 of 9 | **9 of 9** |
| Constraint violations | 0 | 1 | **0** |
| Tool calls per message | 2.5 | 2.0 | **2.0** |
| Time per message, average | 6.3 s | 6.8 s | **6.4 s** |
| Time per message, 95th percentile | 14.6 s | 14.1 s | **13.3 s** |
| Cost per conversation, at list price | ₹0.15 | ₹0.46 | **₹0.50** |

\* The backup model answered part of 3 messages, when Gemini's free limit of 15 requests a minute was reached.

What the runs found, and what changed:

- **Run 1, silent swaps (19, 24, 31).** Asked for soy-free Chinese food, Genie added a dosa without saying why. Search now returns the reason when nothing is found.
- **Run 1, budget as a limit (5).** Genie refused a large order because of the saved budget. `max_total` is now only for a limit the user states.
- **Run 2, a real violation.** "I can't have peanuts" sold a vada pav with peanut, because an allergy typed in the chat was compared as "peanuts" with the data's "peanut". It is now normalised, enforced by `add_to_cart` as well, and tested.
- **Run 2, asking instead of acting (16, 28, 30, 37).** Genie offered a choice when it had good matches. The rule for picking is now explicit.
- **Run 3, a false statement (10, 15).** Genie said it had picked a dish without adding it. After a prompt fix, a re-check of 5, 10, 15, 20 and 34 passed 5 and 15. The full set has not been run since.

**Still failing: 10, 20 and 34.** They ask for Chinese food in Hyderabad and dessert in Mumbai and Hyderabad, and the dataset has no such restaurant there. Genie says so and offers something else, and the scorer counts an empty cart or an unmentioned allergy as a failure. We left the scorer as it is.

Full transcripts are in `evals/results/`.
<!-- evals:end -->

## AI usage log

This project was built with Claude Code (Claude Opus).

- **Claude Code** wrote the code, tests, evals and these documents, ran the checks, and deployed.
- **Shiva** chose the brief and Cloudflare, set the rules for the build (guardrails in server code, no private path for Genie, honest eval numbers), approved the repo, the deployment and the LLM, and rejected the first screens as generic, which led to the current design.
- **At run time** Genie uses Gemini 3.5 Flash-Lite, and GLM-4.7-Flash on Workers AI when Gemini is unavailable.
