import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type DynamicToolUIPart, type UIMessage } from "ai";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Order, Profile, Suggestions } from "../shared/types.ts";
import { api } from "./api.ts";
import { CartBill, OrderBill, rupees, STATUS_TEXT } from "./bill.tsx";
import { useKitchen } from "./kitchen.ts";
import { VegMark } from "./marks.tsx";
import { Trace } from "./trace.tsx";
import { speak, useVoice } from "./voice.ts";

const GREETING: Record<Suggestions["meal"], string> = {
  breakfast: "Breakfast?",
  lunch: "What’s for lunch?",
  snack: "Something with chai?",
  dinner: "What’s for dinner?",
};
/** How long a finished order stays on the leaf. */
const SHOW_FINISHED_MS = 30 * 60_000;

const transport = new DefaultChatTransport({
  api: "/api/chat",
  // The server keeps the conversation, so only the new message travels.
  prepareSendMessagesRequest: ({ messages }) => {
    const part = messages.at(-1)!.parts[0];
    return { body: { text: part?.type === "text" ? part.text : "" } };
  },
});

function errorText(error: Error) {
  try {
    return (JSON.parse(error.message) as { error: { message: string } }).error.message;
  } catch {
    return error.message || "Genie didn’t answer. Try again.";
  }
}

const replyText = (message: UIMessage | undefined) => message?.parts.flatMap((p) => (p.type === "text" ? p.text : [])).join(" ") ?? "";
const latestOrder = (orders: Order[]) => {
  const [order] = orders;
  if (!order) return undefined;
  const over = order.status === "DELIVERED" || order.status === "CANCELLED";
  return over && Date.now() - Date.parse(order.timeline.at(-1)!.at) > SHOW_FINISHED_MS ? undefined : order;
};

export function ChatScreen({ profile, saved }: { profile: Profile; saved: UIMessage[] }) {
  // Order updates that arrived live, each remembered by how many messages came before it.
  const [updates, setUpdates] = useState<{ after: number; text: string }[]>([]);
  const count = useRef(saved.length);
  const { cart, orders, failed, refresh, setCart } = useKitchen(
    useCallback(
      (event) =>
        setUpdates((all) => [...all, { after: count.current, text: `${event.restaurant}: ${STATUS_TEXT[event.status].toLowerCase()}` }]),
      [],
    ),
  );
  const spoken = useRef(false);
  const { messages, setMessages, sendMessage, status, error } = useChat({
    messages: saved,
    transport,
    onFinish: ({ message }) => {
      void refresh();
      if (spoken.current) speak(replyText(message));
    },
  });
  count.current = messages.length;
  const busy = status === "submitted" || status === "streaming";

  const [draft, setDraft] = useState("");
  const [billOpen, setBillOpen] = useState(false);
  const send = (text: string, bySpeech = false) => {
    if (!text.trim() || busy) return;
    spoken.current = bySpeech;
    setDraft("");
    setBillOpen(false);
    void sendMessage({ text: text.trim() });
  };
  const voice = useVoice((text, final) => (final ? send(text, true) : setDraft(text)));

  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (messages.length || updates.length) end.current?.scrollIntoView({ block: "end" });
  }, [messages, updates]);

  const startOver = async () => {
    await api.clearChat();
    setMessages([]);
    setUpdates([]);
  };

  const order = latestOrder(orders);
  const hasCart = Boolean(cart?.items.length);
  const updatesAfter = (n: number) =>
    updates
      .filter((u) => u.after === n)
      .map((u, i) => (
        <p className="update" key={`${n}-${i}`}>
          {u.text}
        </p>
      ));

  return (
    <main className="chat">
      <div className="talk">
        <div className="thread">
          {messages.length === 0 && <Opening onPick={send} />}
          {updatesAfter(0)}
          {messages.map((message, index) => (
            <div key={message.id} className="turn">
              <Message message={message} />
              {updatesAfter(index + 1)}
            </div>
          ))}
          {status === "submitted" && <p className="thinking">Genie is looking</p>}
          {error && (
            <p className="note" role="alert">
              {errorText(error)}
            </p>
          )}
          <div ref={end} />
        </div>
        <form
          className="composer"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            send(draft);
          }}
        >
          {(hasCart || order) && (
            <button type="button" className="bill-tab" aria-expanded={billOpen} onClick={() => setBillOpen(!billOpen)}>
              <span>
                {hasCart ? `Bill, ${rupees(cart!.total)}` : `${order!.restaurant.name}: ${STATUS_TEXT[order!.status].toLowerCase()}`}
              </span>
              <span>{billOpen ? "Close" : "Open"}</span>
            </button>
          )}
          <div className="field">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={voice.listening ? "Listening" : "Say what you feel like eating"}
              aria-label="Message to Genie"
              maxLength={1000}
              autoComplete="off"
              enterKeyHint="send"
            />
            {voice.supported && (
              <button
                type="button"
                className="icon"
                aria-pressed={voice.listening}
                onClick={voice.toggle}
                aria-label={voice.listening ? "Stop listening" : "Speak instead"}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
                </svg>
              </button>
            )}
            <button type="submit" className="primary" disabled={busy || !draft.trim()}>
              Send
            </button>
          </div>
          {messages.length > 0 && !busy && (
            <button type="button" className="quiet start-over" onClick={() => void startOver()}>
              Start a new chat
            </button>
          )}
        </form>
      </div>

      <aside className={billOpen ? "leaf open" : "leaf"} aria-label="Bill and order">
        {hasCart && <CartBill cart={cart!} profile={profile} busy={busy} onChange={setCart} onOrder={() => send("Yes, order it")} />}
        {order && (!hasCart || order.status !== "DELIVERED") && <OrderBill order={order} onChange={() => void refresh()} />}
        {!hasCart && !order && (
          <p className="bare">{failed ? "Can’t load your bill. Retrying." : cart ? "Your bill gets written here." : ""}</p>
        )}
      </aside>
    </main>
  );
}

function Message({ message }: { message: UIMessage }) {
  if (message.role === "user") return <p className="you">{replyText(message)}</p>;
  // Tool calls that follow each other are shown as one trace.
  const blocks: (string | DynamicToolUIPart[])[] = [];
  for (const part of message.parts) {
    if (part.type === "text" && part.text.trim()) blocks.push(part.text);
    if (part.type === "dynamic-tool") {
      const last = blocks.at(-1);
      if (Array.isArray(last)) last.push(part);
      else blocks.push([part]);
    }
  }
  return blocks.map((block, i) =>
    typeof block === "string" ? (
      <p className="genie" key={i}>
        {block}
      </p>
    ) : (
      <Trace parts={block} key={i} />
    ),
  );
}

/** An empty chat opens on three real dishes for this hour, this city and this diet. */
function Opening({ onPick }: { onPick: (text: string) => void }) {
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  useEffect(() => void api.suggestions().then(setSuggestions, () => setSuggestions({ meal: "dinner", dishes: [] })), []);
  if (!suggestions) return <div className="opening" aria-busy="true" />;
  return (
    <div className="opening">
      <h1>{GREETING[suggestions.meal]}</h1>
      <ul className="menu">
        {suggestions.dishes.map((dish) => (
          <li key={dish.dish_id}>
            <button type="button" onClick={() => onPick(`Get me the ${dish.name} from ${dish.restaurant}`)}>
              <VegMark type={dish.veg_type} />
              <span className="dish">{dish.name}</span>
              <span className="amount">{rupees(dish.price)}</span>
              <span className="where">
                {dish.restaurant}, {dish.eta_minutes} min
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">Or say it your way. “Kuch teekha, 300 ke andar” works too.</p>
    </div>
  );
}
