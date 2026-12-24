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

/** Loads orders with their items and timeline in one batch. `which` picks the order ids. */
async function loadOrders(db: D1Database, which: string, ...params: (string | number)[]): Promise<Order[]> {
  const [orders, items, events] = await db.batch([
    db
      .prepare(
        `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id IN (${which}) ORDER BY o.placed_at DESC`,
      )
      .bind(...params),
    db
      .prepare(
        `SELECT i.order_id, i.dish_id, i.name, d.veg_type, i.price, i.quantity FROM order_items i JOIN dishes d ON d.id = i.dish_id WHERE i.order_id IN (${which})`,
      )
      .bind(...params),
    db.prepare(`SELECT order_id, status, at FROM order_events WHERE order_id IN (${which}) ORDER BY at`).bind(...params),
  ]);
  const itemRows = items!.results as (Order["items"][number] & { order_id: string })[];
  const eventRows = events!.results as { order_id: string; status: OrderStatus; at: number }[];
  return (orders!.results as OrderRow[]).map((row) => ({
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
  const [order] = await loadOrders(db, "SELECT id FROM orders WHERE id = ? AND user_id = ?", orderId, userId);
  if (!order) throw new TwiggyError("NOT_FOUND", `There is no order ${orderId} on this account.`);
  return order;
}

export const recentOrders = (db: D1Database, userId: string, limit = 5) =>
  loadOrders(db, "SELECT id FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT ?", userId, limit);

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
    throw new TwiggyError("TOO_LATE_TO_CANCEL", `Order ${orderId} is ${now.status} and can no longer be cancelled.`, {
      status: now.status,
    });
  }
  return getOrder(db, userId, orderId);
}
