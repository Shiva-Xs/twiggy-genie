import type { Cart, Order } from "../../shared/types.ts";
import type { User } from "../auth/users.ts";
import { publish } from "../live/user-hub.ts";
import { type AddToCart, addToCart, clearCart, viewCart } from "./cart.ts";
import { getMenu, type SearchFilters, searchRestaurants } from "./catalogue.ts";
import { suggestDishes } from "./suggestions.ts";
import { placeOrder, previewOrder } from "./checkout.ts";
import { cancelOrder, getOrder, recentOrders } from "./orders.ts";

/**
 * What one user can do. The REST API and the MCP server are thin layers over this,
 * so both get the same rules. The user is fixed when it is built: no method takes a
 * user id, so no caller can ask for someone else's cart or order.
 */
export function commerceFor(env: Env, user: User) {
  const { DB } = env;
  const { id, profile } = user;
  const cartChanged = () => publish(env, id, { type: "cart" });
  const orderChanged = (o: Order) =>
    publish(env, id, { type: "order", order_id: o.order_id, status: o.status, restaurant: o.restaurant.name });

  return {
    search: (filters: SearchFilters) => searchRestaurants(DB, filters, profile),
    suggest: () => suggestDishes(DB, profile),
    menu: (restaurantId: string) => getMenu(DB, restaurantId, profile),
    cart: () => viewCart(DB, id, profile),
    async addToCart(input: AddToCart): Promise<Cart> {
      const cart = await addToCart(DB, id, profile, input);
      cartChanged();
      return cart;
    },
    async clearCart(): Promise<Cart> {
      const cart = await clearCart(DB, id, profile);
      cartChanged();
      return cart;
    },
    preview: (maxTotal?: number) => previewOrder(DB, id, profile, maxTotal),
    async place(confirmationId: string): Promise<Order> {
      const order = await placeOrder(DB, id, profile, confirmationId);
      await env.ORDER_SIMULATOR.getByName(order.order_id).start({ orderId: order.order_id, userId: id, restaurant: order.restaurant.name });
      cartChanged();
      orderChanged(order);
      return order;
    },
    order: (orderId: string) => getOrder(DB, id, orderId),
    recentOrders: () => recentOrders(DB, id),
    async cancel(orderId: string): Promise<Order> {
      const order = await cancelOrder(DB, id, orderId);
      orderChanged(order);
      return order;
    },
  };
}
export type Commerce = ReturnType<typeof commerceFor>;
