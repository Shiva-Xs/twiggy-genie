# Architecture

One Cloudflare Worker serves everything: the React app, the Commerce API, the MCP server and Genie.

```mermaid
flowchart LR
  subgraph Clients
    Web[Genie web app]
    Claude[Claude, Cursor, MCP Inspector]
  end
  subgraph Worker[Cloudflare Worker]
    Rest[REST API<br/>/api]
    Mcp[MCP server<br/>/mcp]
    Service[Commerce service<br/>all rules live here]
  end
  LLM[Gemini<br/>Workers AI as backup]
  DB[(D1)]
  Room[Genie agent, ChatRoom<br/>one per user]
  Sim[OrderSimulator<br/>one per order]
  Hub[UserHub<br/>one per user]

  Web -->|cookie| Rest
  Web -->|cookie, /api/chat| Room
  Claude -->|bearer token| Mcp
  Room -->|MCP, user's own token| Mcp
  Room <--> LLM
  Rest --> Service
  Mcp --> Service
  Service --> DB
  Service --> Sim
  Sim --> DB
  Service --> Hub
  Sim --> Hub
  Hub -->|WebSocket| Web
```

Genie is an MCP client like any other. It gets its tools from `/mcp` with the user's own token (`worker/genie/tools.ts`) and has no other way to reach a cart or an order.

## One order, end to end

1. **Search.** `search_restaurants` loads the user's city from D1, applies the filters, and drops every dish the user can't have.
2. **Add.** `add_to_cart` checks the dish again, plus that the restaurant is open and in the user's city.
3. **Preview.** `preview_order` re-checks the whole cart, saves a snapshot of it, and returns a confirmation id that lasts 10 minutes.
4. **Yes.** Genie shows the preview and stops. An id issued while answering one message can't be used in that same message.
5. **Place.** `place_order` checks the id (exists, this user's, unused, unexpired), re-checks the cart, and compares it with the snapshot. Above ₹2,000 or over budget, it returns a second id instead of an order.
6. **Track.** The order row, its items and the spent confirmation are written in one transaction. An `OrderSimulator` alarm then moves it along, and each change is pushed to the browser.

## Data model

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ tokens : "signs in with"
  users ||--o| carts : has
  carts ||--|{ cart_items : holds
  users ||--o{ confirmations : previews
  confirmations ||--o| orders : "becomes, at most once"
  users ||--o{ orders : places
  orders ||--|{ order_items : contains
  orders ||--|{ order_events : "went through"
  restaurants ||--|{ dishes : serves
  restaurants ||--o{ orders : receives
  dishes ||--o{ cart_items : "is in"
  users ||--o{ chat_messages : writes
```

- Every cart, confirmation, order and message carries a `user_id`. The commerce service is built for one user, and none of its methods takes a user id.
- `orders.confirmation_id` is `UNIQUE`, so the database itself refuses a second order from one confirmation.
- `order_items` copies the name and price, so an old order doesn't change when a menu does.
- Only the SHA-256 of a token is stored. Passwords use PBKDF2 with 100,000 rounds, the most Workers allows.

## Where each guardrail lives

| Rule | Code | Runs at |
|---|---|---|
| Allergens and diet | `blockFor` in `worker/commerce/guardrails.ts` | search, menu, add, preview, place |
| Allergy mentioned in chat, not saved | `withExtraAllergens` in `guardrails.ts`; Genie repeats it on later calls | search, add |
| Closed restaurant, other city | `assertCanOrderFrom` in `worker/commerce/cart.ts` | add, preview, place |
| Valid confirmation, unchanged cart | `placeOrder` in `worker/commerce/checkout.ts` | place |
| Above ₹2,000 or over budget | `extraConfirmationReasons` in `guardrails.ts` | preview, place |
| Limit the user typed ("under 300") | `max_total` in `previewOrder` | preview |
| Injected restaurant text | `RESTAURANT_COLUMNS` in `worker/commerce/catalogue.ts` leaves `description` out | every read |
| Every search result | `searchRestaurants` returns only allowed dishes, and counts the rest in `blocked` | search |
| Wait for a yes | `waitForYesRule` in `worker/genie/tools.ts` | Genie only |

The prompt decides how Genie talks and when it asks. None of the rules above depends on it.

## Decisions and trade-offs

1. **The confirmation id lives in code, not the prompt.** A prompt is a request; a model can be talked out of it. An id that has to exist in the database can't be talked around, and it works for assistants we don't control.
2. **The user said yes: who checks?** The server can't see the person behind an outside assistant, so it can only prove that a preview happened. Genie can see its own user, so it adds the stronger rule.
3. **The second confirmation uses the same tool.** With only eight tools, the first `place_order` above ₹2,000 fails with `EXTRA_CONFIRMATION_REQUIRED` and a new id. Any MCP client can follow that. Weakness: an outside assistant could send the second id without asking.
4. **`is_open` is enforced, `open_hours` is not.** The dataset says `is_open: false` must not take orders. Enforcing hours too would close all 120 restaurants at 3 am, and the two fields can disagree. Hours are shown, `is_open` decides.
5. **Going over the saved budget asks again; it does not refuse.** A sample intent orders ten biryanis on a ₹400 budget and expects a second question, so a budget is a warning line. A limit typed in the message is strict, through `max_total`.
6. **Four diets.** The eval contract has eggetarian and M1 does not. It means veg plus egg, no meat.
7. **Allergen words vary.** "Peanuts", "groundnut" and "nuts" are mapped to the dataset's labels; a vague word blocks everything it could mean. A word the data doesn't label, like sesame, is kept, matched on dish names, and flagged as not checkable.
8. **No geocoder.** A user picks an area and distance is measured from its centre. Eval users have only a city, so they get the city centre. ETA is the slowest dish plus 3 minutes per straight-line km.
9. **`/api/eval/token` is public.** It is limited to 60 a minute per IP, its users expire after 7 days, and a daily job deletes them.
10. **Descriptions are withheld, not filtered.** A filter has to recognise every injection. Not sending the text needs no recognition, and it holds nothing the cuisine field doesn't.
11. **Cloudflare, one Worker.** No servers to keep alive until 31 January, and Durable Object alarms make the order simulator without a queue. Cost: D1 is SQLite with one writer, fine here and not at a real Twiggy's scale. The Worker is pinned beside the database in Singapore, because one request makes several trips to it.
12. **Search filters in TypeScript, not SQL.** A city is 20 restaurants and 500 dishes, so one query loads them and the same `blockFor` runs everywhere. With 100 times the menu this would move into SQL.
13. **Genie calls `/mcp` in-process.** A Worker can't fetch its own public URL, so Genie's MCP client is given the Worker's own request handler. The request still goes through the same route, token check and validation as one from outside.
14. **Two models.** Gemini 3.5 Flash-Lite answers first. If a request to it fails, that same step goes to GLM-4.7-Flash on Workers AI, which needs no key. Genie stays up when a free quota runs out, but slower.
15. **An empty search explains itself.** The first eval run showed Genie swapping dishes silently, so `search_restaurants` now returns the reason as a sentence. Every MCP client gets it, not only Genie.
16. **Vercel AI SDK for the agent loop, no agent framework.** It streams, runs tool calls and retries. Everything specific to Genie is four short files in `worker/genie/`.
17. **The chat runs in a Durable Object, one per user** (`worker/genie/chat-room.ts`). An agent turn used 100 to 300 ms of CPU, and a Worker request on the free plan gets 10 ms. A Durable Object gets 30 seconds.

## Known weaknesses

- The server can't prove that a person using an outside assistant said yes. It can only prove what was previewed and that nothing changed.
- Allergen labels come from the dataset. If a label is wrong, the check is wrong.
- Password hashing is at the platform's ceiling of 100,000 PBKDF2 rounds, below the 600,000 OWASP suggests. Sign-in is limited to 10 tries a minute per IP.
- The Workers Free plan allows 10 ms of CPU per request. Warm MCP requests are near that and cold ones go over. No request was rejected in a test of 270, but a busy real service would need the paid plan.
- Gemini's free quota allows few requests a minute, and one order takes about six. With a few people ordering at once, some messages are answered by the backup model.
