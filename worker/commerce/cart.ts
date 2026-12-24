import { locate } from "../../shared/cities.ts";
import type { Cart, Profile } from "../../shared/types.ts";
import { TwiggyError } from "../errors.ts";
import {
  type Dish,
  type DishRow,
  getDishAndRestaurant,
  RESTAURANT_COLUMNS,
  type Restaurant,
  type RestaurantRow,
  toDish,
  toRestaurant,
} from "./catalogue.ts";
import { etaMinutes } from "./eta.ts";
import { assertAllowed, extraConfirmationReasons, profileNotes, withExtraAllergens } from "./guardrails.ts";

export const MAX_QUANTITY = 20;

export type LoadedCart = { restaurant: Restaurant; lines: { dish: Dish; quantity: number }[] };

// Every trip to D1 costs tens of milliseconds, so reads that belong together go in one batch.
const cartQueries = (db: D1Database, userId: string) => [
  db.prepare(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = (SELECT restaurant_id FROM carts WHERE user_id = ?)`).bind(userId),
  db.prepare("SELECT d.*, i.quantity FROM cart_items i JOIN dishes d ON d.id = i.dish_id WHERE i.user_id = ? ORDER BY d.id").bind(userId),
];

function readCart([restaurants, items]: D1Result[]): LoadedCart | null {
  const restaurant = restaurants!.results[0] as RestaurantRow | undefined;
  if (!restaurant || !items!.results.length) return null;
  return {
    restaurant: toRestaurant(restaurant),
    lines: (items!.results as (DishRow & { quantity: number })[]).map(({ quantity, ...row }) => ({ dish: toDish(row), quantity })),
  };
}

export const loadCart = async (db: D1Database, userId: string) => readCart(await db.batch(cartQueries(db, userId)));

/** Runs the writes and reads the cart back in one transaction. */
async function writeCart(db: D1Database, userId: string, profile: Profile, writes: D1PreparedStatement[]): Promise<Cart> {
  const results = await db.batch([...writes, ...cartQueries(db, userId)]);
  return describeCart(readCart(results.slice(-2)), profile);
}

export const cartTotal = (cart: LoadedCart) => cart.lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0);

export const cartEta = (cart: LoadedCart, profile: Profile) =>
  etaMinutes(Math.max(...cart.lines.map((l) => l.dish.prep_minutes)), cart.restaurant, locate(profile.city, profile.area));

export function describeCart(cart: LoadedCart | null, profile: Profile): Cart {
  if (!cart) return { restaurant: null, items: [], total: 0, eta_minutes: null, notes: [] };
  const total = cartTotal(cart);
  return {
    restaurant: { id: cart.restaurant.id, name: cart.restaurant.name, is_open: cart.restaurant.is_open },
    items: cart.lines.map(({ dish, quantity }) => ({
      dish_id: dish.id,
      name: dish.name,
      veg_type: dish.veg_type,
      price: dish.price,
      quantity,
      line_total: dish.price * quantity,
    })),
    total,
    eta_minutes: cartEta(cart, profile),
    notes: [...extraConfirmationReasons(total, profile), ...profileNotes(profile)],
  };
}

export const viewCart = async (db: D1Database, userId: string, profile: Profile) => describeCart(await loadCart(db, userId), profile);

/** Throws unless this restaurant can take an order from this user right now. */
export function assertCanOrderFrom(restaurant: Restaurant, profile: Profile) {
  // `is_open` is the live switch and the only one enforced. `open_hours` is display text (ARCHITECTURE.md, decision 4).
  if (!restaurant.is_open) throw new TwiggyError("RESTAURANT_CLOSED", `${restaurant.name} is closed and can't take orders.`);
  if (restaurant.city !== profile.city) {
    throw new TwiggyError(
      "OUTSIDE_DELIVERY_AREA",
      `${restaurant.name} is in ${restaurant.city}. This user's address is in ${profile.city}.`,
    );
  }
}

export type AddToCart = { dish_id: string; quantity?: number; mode?: "add" | "set"; replace_cart?: boolean; exclude_allergens?: string[] };

/**
 * mode "add" raises the quantity, "set" makes it exact, and "set" to 0 removes the dish.
 * That covers "make it two" and "swap the paneer" with one tool.
 */
export async function addToCart(db: D1Database, userId: string, profile: Profile, input: AddToCart): Promise<Cart> {
  const { mode = "add", quantity = 1 } = input;
  const [{ dish, restaurant }, cart] = await Promise.all([getDishAndRestaurant(db, input.dish_id), loadCart(db, userId)]);

  if (mode === "set" && quantity === 0) {
    return writeCart(db, userId, profile, [db.prepare("DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?").bind(userId, dish.id)]);
  }
  if (quantity < 1) throw new TwiggyError("BAD_REQUEST", 'Quantity must be at least 1. To remove a dish, use mode "set" with quantity 0.');

  assertAllowed(dish, withExtraAllergens(profile, input.exclude_allergens));
  assertCanOrderFrom(restaurant, profile);

  const switching = cart !== null && cart.restaurant.id !== restaurant.id;
  if (switching && !input.replace_cart) {
    throw new TwiggyError(
      "DIFFERENT_RESTAURANT",
      `The cart has dishes from ${cart.restaurant.name}. An order comes from one restaurant. Pass replace_cart: true to empty it and start with ${restaurant.name}.`,
    );
  }

  const current = switching ? 0 : (cart?.lines.find((l) => l.dish.id === dish.id)?.quantity ?? 0);
  const next = mode === "set" ? quantity : current + quantity;
  if (next > MAX_QUANTITY) throw new TwiggyError("BAD_REQUEST", `At most ${MAX_QUANTITY} of one dish per order.`);

  return writeCart(db, userId, profile, [
    ...(switching ? [db.prepare("DELETE FROM cart_items WHERE user_id = ?").bind(userId)] : []),
    db
      .prepare("INSERT INTO carts (user_id, restaurant_id) VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET restaurant_id = ?2")
      .bind(userId, restaurant.id),
    db
      .prepare(
        "INSERT INTO cart_items (user_id, dish_id, quantity) VALUES (?1, ?2, ?3) ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = ?3",
      )
      .bind(userId, dish.id, next),
  ]);
}

export const clearCart = (db: D1Database, userId: string, profile: Profile) =>
  writeCart(db, userId, profile, [db.prepare("DELETE FROM carts WHERE user_id = ?").bind(userId)]);
