import { useCallback, useEffect, useRef, useState } from "react";
import type { Cart, LiveEvent, Order } from "../shared/types.ts";
import { api } from "./api.ts";

/**
 * The cart and orders of the signed-in user, kept fresh by the live socket. It also
 * moves when the change came from somewhere else, such as Claude using the same account.
 */
export function useKitchen(onOrderChange: (event: Extract<LiveEvent, { type: "order" }>) => void) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [failed, setFailed] = useState(false);
  const notify = useRef(onOrderChange);
  notify.current = onOrderChange;

  const refresh = useCallback(async () => {
    try {
      const [nextCart, next] = await Promise.all([api.cart(), api.orders()]);
      setCart(nextCart);
      setOrders(next.orders);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let closed = false;
    const open = () => {
      socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/live`);
      // Refresh on every (re)connect, so nothing missed while offline stays missed.
      socket.onopen = () => void refresh();
      socket.onmessage = (message) => {
        const event = JSON.parse(message.data as string) as LiveEvent;
        void refresh();
        if (event.type === "order") notify.current(event);
      };
      socket.onclose = () => {
        if (!closed) retry = setTimeout(open, 3000);
      };
    };
    void refresh();
    open();
    return () => {
      closed = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, [refresh]);

  return { cart, orders, failed, refresh, setCart };
}
