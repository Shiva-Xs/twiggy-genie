import type { Order, OrderStatus } from "../../shared/types.ts";
import { TwiggyError } from "../errors.ts";

/** Seconds an order stays in each status before the simulator moves it on. A whole order takes about 3 minutes. */
export const LIFECYCLE: Partial<Record<OrderStatus, { next: OrderStatus; afterSeconds: number }>> = {
  PLACED: { next: "ACCEPTED", afterSeconds: 20 },
  ACCEPTED: { next: "PREPARING", afterSeconds: 40 },
  PREPARING: { next: "OUT_FOR_DELIVERY", afterSeconds: 45 },
  OUT_FOR_DELIVERY: { next: "DELIVERED", afterSeconds: 60 },
};
/** Once the kitchen starts, the order can't be cancelled. */
const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED"];

type OrderRow = {
  id: string;
  status: OrderStatus;
  restaurant_id: string;
  restaurant_name: string;
  total: number;
  eta_minutes: number;
  address: string;
  placed_at: number;
};
const SELECT_ORDER = "SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id";

async function hydrate(db: D1Database, rows: OrderRow[]): Promise<Order[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const marks = ids.map(() => "?").join(",");
  const [items, events] = await db.batch([
    db.prepare(`SELECT order_id, dish_id, name, price, quantity FROM order_items WHERE order_id IN (${marks})`).bind(...ids),
    db.prepare(`SELECT order_id, status, at FROM order_events WHERE order_id IN (${marks}) ORDER BY at`).bind(...ids),
  ]);
  const itemRows = items!.results as (Order["items"][number] & { order_id: string })[];
  const eventRows = events!.results as { order_id: string; status: OrderStatus; at: number }[];
  return rows.map((row) => ({
    order_id: row.id,
    status: row.status,
    restaurant: { id: row.restaurant_id, name: row.restaurant_name },
    items: itemRows.filter((i) => i.order_id === row.id).map(({ order_id: _, ...item }) => item),
    total: row.total,
    eta_minutes: row.eta_minutes,
    address: row.address,
    placed_at: new Date(row.placed_at).toISOString(),
    can_cancel: CANCELLABLE.includes(row.status),
    timeline: eventRows.filter((e) => e.order_id === row.id).map((e) => ({ status: e.status, at: new Date(e.at).toISOString() })),
  }));
}

export async function getOrder(db: D1Database, userId: string, orderId: string): Promise<Order> {
  const row = await db.prepare(`${SELECT_ORDER} WHERE o.id = ? AND o.user_id = ?`).bind(orderId, userId).first<OrderRow>();
  if (!row) throw new TwiggyError("NOT_FOUND", `There is no order ${orderId} on this account.`);
  return (await hydrate(db, [row]))[0]!;
}

export async function recentOrders(db: D1Database, userId: string, limit = 5): Promise<Order[]> {
  const { results } = await db.prepare(`${SELECT_ORDER} WHERE o.user_id = ? ORDER BY o.placed_at DESC LIMIT ?`).bind(userId, limit).all<OrderRow>();
  return hydrate(db, results);
}

/**
 * Moves an order from one status to the next, and only if it is still in the first.
 * The simulator and a cancel can race; whichever UPDATE runs first wins.
 */
export async function transition(db: D1Database, orderId: string, from: OrderStatus, to: OrderStatus): Promise<boolean> {
  const { meta } = await db.prepare("UPDATE orders SET status = ? WHERE id = ? AND status = ?").bind(to, orderId, from).run();
  if (meta.changes === 0) return false;
  await db.prepare("INSERT OR IGNORE INTO order_events (order_id, status, at) VALUES (?, ?, ?)").bind(orderId, to, Date.now()).run();
  return true;
}

export async function cancelOrder(db: D1Database, userId: string, orderId: string): Promise<Order> {
  const order = await getOrder(db, userId, orderId);
  if (order.status === "CANCELLED") return order;
  if (!order.can_cancel || !(await transition(db, orderId, order.status, "CANCELLED"))) {
    const now = await getOrder(db, userId, orderId);
    // It may have moved from PLACED to ACCEPTED a moment ago, which still allows a cancel.
    if (now.can_cancel && (await transition(db, orderId, now.status, "CANCELLED"))) return getOrder(db, userId, orderId);
    throw new TwiggyError("TOO_LATE_TO_CANCEL", `Order ${orderId} is ${now.status} and can no longer be cancelled.`, { status: now.status });
  }
  return getOrder(db, userId, orderId);
}
