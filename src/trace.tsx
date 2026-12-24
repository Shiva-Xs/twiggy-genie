import type { DynamicToolUIPart } from "ai";
import { rupees } from "./bill.tsx";

type Output = Record<string, any> | undefined;

/** One tool call in plain words. The raw call is one click away. */
function describe({ toolName, input, output, state }: DynamicToolUIPart): string {
  const out = output as Output;
  const args = (input ?? {}) as Record<string, any>;
  if (state === "output-error") return `${toolName} failed`;
  if (out?.error) return out.error.code === "WAIT_FOR_YES" ? "Waiting for your yes" : `Refused: ${out.error.message}`;
  switch (toolName) {
    case "search_restaurants": {
      const what = args.query ?? args.cuisine ?? "food nearby";
      if (!out) return `Looking for ${what}`;
      const held = out.blocked.allergen + out.blocked.diet;
      const places = `${out.total_restaurants} ${out.total_restaurants === 1 ? "place" : "places"}`;
      return `Looked for ${what}: ${places}${held ? `, ${held} dishes left out for your diet or allergies` : ""}`;
    }
    case "get_menu":
      return out ? `Read the menu at ${out.restaurant.name}` : "Reading a menu";
    case "add_to_cart": {
      const name = out?.items.find((i: { dish_id: string }) => i.dish_id === args.dish_id)?.name;
      if (args.mode === "set" && args.quantity === 0) return "Took a dish off the bill";
      return out ? `Put ${name ?? "it"} on the bill` : "Adding to the bill";
    }
    case "view_cart":
      return "Checked the bill";
    case "preview_order":
      return out ? `Totalled it: ${rupees(out.total)}, about ${out.eta_minutes} minutes` : "Totalling the bill";
    case "place_order":
      return out ? `Placed ${out.order_id}` : "Placing the order";
    case "track_order":
      return "Looked at your orders";
    case "cancel_order":
      return out ? `Cancelled ${out.order_id}` : "Cancelling";
    default:
      return toolName;
  }
}

export function Trace({ parts }: { parts: DynamicToolUIPart[] }) {
  return (
    <ul className="trace">
      {parts.map((part) => (
        <li key={part.toolCallId}>
          <details>
            <summary>{describe(part)}</summary>
            <pre>
              {part.toolName}({JSON.stringify(part.input ?? {}, null, 1)}){"\n\n"}
              {JSON.stringify(part.output ?? "waiting", null, 1)}
            </pre>
          </details>
        </li>
      ))}
    </ul>
  );
}
