import { useState } from "react";
import type { Cart, Order, OrderStatus, Profile } from "../shared/types.ts";
import { api } from "./api.ts";
import { VegMark } from "./marks.tsx";

export const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

export const STATUS_TEXT: Record<OrderStatus, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Restaurant accepted it",
  PREPARING: "Cooking",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
const STEPS: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const DIET_TEXT = { veg: "veg", jain: "Jain", eggetarian: "no meat", nonveg: "" };

export function checkedFor({ diet, allergens }: Profile) {
  return [DIET_TEXT[diet], ...allergens.map((a) => `no ${a.replace("_", " ")}`)].filter(Boolean).join(", ");
}

/** The cart, written like a restaurant bill. */
export function CartBill({
  cart,
  profile,
  busy,
  onChange,
  onOrder,
}: {
  cart: Cart;
  profile: Profile;
  busy: boolean;
  onChange: (cart: Cart) => void;
  onOrder: () => void;
}) {
  const [error, setError] = useState("");
  const change = async (dishId: string, quantity: number) => {
    try {
      onChange(await api.setQuantity(dishId, quantity));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const checked = checkedFor(profile);
  return (
    <section className="bill" aria-label="Your bill">
      <h2>{cart.restaurant!.name}</h2>
      <ul className="lines">
        {cart.items.map((item) => (
          <li key={item.dish_id}>
            <VegMark type={item.veg_type} />
            <span className="dish">{item.name}</span>
            <span className="amount">{rupees(item.line_total)}</span>
            <span className="stepper">
              <button
                type="button"
                disabled={busy}
                onClick={() => void change(item.dish_id, item.quantity - 1)}
                aria-label={`One less ${item.name}`}
              >
                −
              </button>
              <span aria-label="Quantity">{item.quantity}</span>
              <button
                type="button"
                disabled={busy || item.quantity >= 20}
                onClick={() => void change(item.dish_id, item.quantity + 1)}
                aria-label={`One more ${item.name}`}
              >
                +
              </button>
            </span>
          </li>
        ))}
      </ul>
      <p className="total">
        <span>Total</span>
        <span>{rupees(cart.total)}</span>
      </p>
      <p className="fine">
        About {cart.eta_minutes} minutes to {profile.area === "City centre" ? `${profile.city} city centre` : profile.area}
        {checked && <>. Checked for {checked}</>}.
      </p>
      {cart.notes.map((note) => (
        <p className="note" key={note}>
          {note.replaceAll("this user's", "your").replace("Tell the user to confirm", "Please confirm")}
        </p>
      ))}
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="primary" disabled={busy} onClick={onOrder}>
        Order for {rupees(cart.total)}
      </button>
    </section>
  );
}

/** An order after it is placed: the same bill, stamped, with its progress. */
export function OrderBill({ order, onChange }: { order: Order; onChange: () => void }) {
  const [error, setError] = useState("");
  const at = new Map(order.timeline.map((e) => [e.status, e.at]));
  const steps = order.status === "CANCELLED" ? (["PLACED", "CANCELLED"] as OrderStatus[]) : STEPS;
  const stamp = order.status === "CANCELLED" ? "Cancelled" : order.status === "DELIVERED" ? "Delivered" : "Ordered";
  const cancel = async () => {
    try {
      await api.cancel(order.order_id);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
    onChange();
  };
  return (
    <section className="bill" aria-label={`Order ${order.order_id}`}>
      <span className={`stamp stamp-${stamp.toLowerCase()}`} key={stamp} aria-hidden="true">
        {stamp}
      </span>
      <h2>{order.restaurant.name}</h2>
      <ul className="lines">
        {order.items.map((item) => (
          <li key={item.dish_id}>
            <VegMark type={item.veg_type} />
            <span className="dish">
              {item.quantity} × {item.name}
            </span>
            <span className="amount">{rupees(item.price * item.quantity)}</span>
          </li>
        ))}
      </ul>
      <p className="total">
        <span>Total</span>
        <span>{rupees(order.total)}</span>
      </p>
      <ol className="steps" aria-live="polite">
        {steps.map((step) => (
          <li
            key={step}
            className={step === order.status ? "now" : at.has(step) ? "done" : "later"}
            aria-current={step === order.status ? "step" : undefined}
          >
            <span>{STATUS_TEXT[step]}</span>
            <time>{at.has(step) ? clock(at.get(step)!) : ""}</time>
          </li>
        ))}
      </ol>
      <p className="fine">
        {order.order_id}, to {order.address}
      </p>
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      {order.can_cancel && (
        <button type="button" className="quiet" onClick={() => void cancel()}>
          Cancel this order
        </button>
      )}
    </section>
  );
}
