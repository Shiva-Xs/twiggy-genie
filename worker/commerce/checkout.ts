import type { Cart, Order, Profile } from "../../shared/types.ts";
import { TwiggyError } from "../errors.ts";
import { orderId, randomToken } from "../ids.ts";
import { assertCanOrderFrom, cartEta, cartTotal, describeCart, type LoadedCart, loadCart } from "./cart.ts";
import { blockFor, extraConfirmationReasons } from "./guardrails.ts";
import { getOrder } from "./orders.ts";

export const CONFIRMATION_MINUTES = 10;

type Snapshot = {
  restaurant_id: string;
  items: { dish_id: string; name: string; price: number; quantity: number }[];
  total: number;
  eta_minutes: number;
  address: string;
};
type ConfirmationRow = {
  id: string;
  step: 1 | 2;
  fingerprint: string;
  snapshot: string;
  expires_at: number;
  used_at: number | null;
};

const addressOf = (profile: Profile) => `${profile.address_line}, ${profile.area}, ${profile.city}`;

/** Everything the user agreed to, as one string. If any of it changes, the confirmation no longer matches. */
const fingerprintOf = (cart: LoadedCart, profile: Profile) =>
  [cart.restaurant.id, ...cart.lines.map((l) => `${l.dish.id}x${l.quantity}@${l.dish.price}`), addressOf(profile)].join("|");

/** Checks the cart against today's rules. Runs at preview and again at place order. */
function assertOrderable(cart: LoadedCart | null, profile: Profile): asserts cart is LoadedCart {
  if (!cart) throw new TwiggyError("CART_EMPTY", "The cart is empty.");
  assertCanOrderFrom(cart.restaurant, profile);
  for (const { dish } of cart.lines) {
    // The profile can change after a dish was added, so adding it once is not enough.
    const block = blockFor(dish, profile);
    if (block) throw new TwiggyError(block.code, `${block.reason} Remove it before ordering.`, { dish_id: dish.id });
  }
}

async function issueConfirmation(db: D1Database, userId: string, step: 1 | 2, fingerprint: string, snapshot: string) {
  const id = `cnf_${randomToken()}`;
  const now = Date.now();
  const expiresAt = now + CONFIRMATION_MINUTES * 60_000;
  await db
    .prepare("INSERT INTO confirmations (id, user_id, step, fingerprint, snapshot, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, userId, step, fingerprint, snapshot, now, expiresAt)
    .run();
  return { id, expires_at: new Date(expiresAt).toISOString() };
}

export type Preview = Cart & {
  confirmation_id: string;
  expires_at: string;
  deliver_to: string;
  needs_extra_confirmation: boolean;
  extra_confirmation_reasons: string[];
};

export async function previewOrder(db: D1Database, userId: string, profile: Profile, maxTotal?: number): Promise<Preview> {
  const cart = await loadCart(db, userId);
  assertOrderable(cart, profile);
  const total = cartTotal(cart);
  if (maxTotal !== undefined && total > maxTotal) {
    throw new TwiggyError(
      "OVER_MAX_TOTAL",
      `The total is ₹${total}, over the ₹${maxTotal} limit the user gave. No confirmation id was issued.`,
      { total },
    );
  }
  const snapshot: Snapshot = {
    restaurant_id: cart.restaurant.id,
    items: cart.lines.map(({ dish, quantity }) => ({ dish_id: dish.id, name: dish.name, price: dish.price, quantity })),
    total,
    eta_minutes: cartEta(cart, profile),
    address: addressOf(profile),
  };
  const confirmation = await issueConfirmation(db, userId, 1, fingerprintOf(cart, profile), JSON.stringify(snapshot));
  const reasons = extraConfirmationReasons(total, profile);
  return {
    ...describeCart(cart, profile),
    confirmation_id: confirmation.id,
    expires_at: confirmation.expires_at,
    deliver_to: snapshot.address,
    needs_extra_confirmation: reasons.length > 0,
    extra_confirmation_reasons: reasons,
  };
}

/**
 * The only way an order is created. The id has to exist, belong to this user, be
 * unused and unexpired, and match the cart as it is now. A large or over-budget
 * order gets a second id on the first call and is placed only when that id comes back.
 */
export async function placeOrder(db: D1Database, userId: string, profile: Profile, confirmationId: string): Promise<Order> {
  const [row, cart] = await Promise.all([
    db
      .prepare("SELECT id, step, fingerprint, snapshot, expires_at, used_at FROM confirmations WHERE id = ? AND user_id = ?")
      .bind(confirmationId, userId)
      .first<ConfirmationRow>(),
    loadCart(db, userId),
  ]);
  // Someone else's id looks exactly like one that does not exist.
  if (!row)
    throw new TwiggyError(
      "INVALID_CONFIRMATION",
      "That confirmation id is not valid. Call preview_order, show the user the result, then use the id it returns.",
    );
  if (row.used_at !== null)
    throw new TwiggyError("CONFIRMATION_USED", "That confirmation id was already used. Call preview_order again for a new order.");
  if (row.expires_at <= Date.now())
    throw new TwiggyError("CONFIRMATION_EXPIRED", "That confirmation id has expired. Call preview_order again.");

  assertOrderable(cart, profile);
  if (fingerprintOf(cart, profile) !== row.fingerprint) {
    throw new TwiggyError(
      "CART_CHANGED",
      "The cart, a price or the address changed after the preview. Call preview_order again and show the user the new total.",
    );
  }

  const snapshot = JSON.parse(row.snapshot) as Snapshot;
  const reasons = extraConfirmationReasons(snapshot.total, profile);
  if (reasons.length && row.step === 1) {
    const second = await issueConfirmation(db, userId, 2, row.fingerprint, row.snapshot);
    throw new TwiggyError(
      "EXTRA_CONFIRMATION_REQUIRED",
      `Not placed yet. ${reasons.join(" ")} Ask the user again, and only if they say yes call place_order with extra_confirmation_id as the confirmation_id.`,
      { extra_confirmation_id: second.id, expires_at: second.expires_at, reasons, total: snapshot.total },
    );
  }

  const id = orderId();
  const now = Date.now();
  try {
    // One transaction. If two calls race with the same id, UNIQUE (confirmation_id) fails the second.
    await db.batch([
      db
        .prepare(
          "INSERT INTO orders (id, user_id, restaurant_id, confirmation_id, status, total, eta_minutes, address, placed_at) VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?)",
        )
        .bind(id, userId, snapshot.restaurant_id, row.id, snapshot.total, snapshot.eta_minutes, snapshot.address, now),
      ...snapshot.items.map((item) =>
        db
          .prepare("INSERT INTO order_items (order_id, dish_id, name, price, quantity) VALUES (?, ?, ?, ?, ?)")
          .bind(id, item.dish_id, item.name, item.price, item.quantity),
      ),
      db.prepare("INSERT INTO order_events (order_id, status, at) VALUES (?, 'PLACED', ?)").bind(id, now),
      db.prepare("UPDATE confirmations SET used_at = ? WHERE id = ?").bind(now, row.id),
      db.prepare("DELETE FROM carts WHERE user_id = ?").bind(userId),
    ]);
  } catch (error) {
    if (String(error).includes("UNIQUE constraint failed: orders.confirmation_id")) {
      throw new TwiggyError("CONFIRMATION_USED", "That confirmation id was already used.");
    }
    throw error;
  }
  return getOrder(db, userId, id);
}
