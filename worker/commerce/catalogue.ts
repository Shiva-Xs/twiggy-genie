import { locate } from "../../shared/cities.ts";
import type { Profile } from "../../shared/types.ts";
import { TwiggyError } from "../errors.ts";
import { distanceKm, etaMinutes } from "./eta.ts";
import { type Block, blockFor } from "./guardrails.ts";

export type Restaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};
export type Dish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

// `description` is left out on purpose. It is free text written by restaurants,
// some of it carries prompt injections, and nothing below needs it.
export const RESTAURANT_COLUMNS = "id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band";
type Raw<T> = { [K in keyof T]: T[K] extends boolean ? number : T[K] extends string[] ? string : T[K] };

export type RestaurantRow = Raw<Restaurant>;
export type DishRow = Raw<Dish>;

export const toRestaurant = (row: RestaurantRow): Restaurant => ({ ...row, is_open: row.is_open === 1 });
export const toDish = (row: DishRow): Dish => ({
  ...row,
  jain_friendly: row.jain_friendly === 1,
  allergens: JSON.parse(row.allergens) as string[],
});

export async function getDishAndRestaurant(db: D1Database, dishId: string): Promise<{ dish: Dish; restaurant: Restaurant }> {
  const [dishes, restaurants] = await db.batch([
    db.prepare("SELECT * FROM dishes WHERE id = ?").bind(dishId),
    db.prepare(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = (SELECT restaurant_id FROM dishes WHERE id = ?)`).bind(dishId),
  ]);
  const dish = dishes!.results[0] as DishRow | undefined;
  if (!dish) throw new TwiggyError("NOT_FOUND", `There is no dish ${dishId}.`);
  return { dish: toDish(dish), restaurant: toRestaurant(restaurants!.results[0] as RestaurantRow) };
}

export type MenuDish = Omit<Dish, "restaurant_id"> & { eta_minutes: number; allowed: boolean; blocked_reason?: string };
export type RestaurantSummary = Omit<Restaurant, "lat" | "lng"> & { distance_km: number };

function summarise({ lat, lng, ...rest }: Restaurant, profile: Profile): RestaurantSummary {
  return { ...rest, distance_km: Math.round(distanceKm({ lat, lng }, locate(profile.city, profile.area)) * 10) / 10 };
}

function toMenuDish({ restaurant_id: _, ...dish }: Dish, restaurant: Restaurant, profile: Profile, block: Block | null): MenuDish {
  return {
    ...dish,
    eta_minutes: etaMinutes(dish.prep_minutes, restaurant, locate(profile.city, profile.area)),
    allowed: !block,
    ...(block && { blocked_reason: block.reason }),
  };
}

/** The whole menu. Dishes this user can't have stay visible but are marked, so an assistant can explain why. */
export async function getMenu(db: D1Database, restaurantId: string, profile: Profile) {
  const [restaurants, rows] = await db.batch([
    db.prepare(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = ?`).bind(restaurantId),
    db.prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY id").bind(restaurantId),
  ]);
  const row = restaurants!.results[0] as RestaurantRow | undefined;
  if (!row) throw new TwiggyError("NOT_FOUND", `There is no restaurant ${restaurantId}.`);
  const restaurant = toRestaurant(row);
  const dishes = (rows!.results as DishRow[]).map(toDish).map((dish) => toMenuDish(dish, restaurant, profile, blockFor(dish, profile)));
  return { restaurant: summarise(restaurant, profile), dishes };
}

export type SearchFilters = {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  include_closed?: boolean;
  sort_by?: "rating" | "price" | "eta";
  limit?: number;
};

const DISHES_PER_RESTAURANT = 4;
/** "Paneer Biryani" matches "Paneer Biryani (Large)". Every word has to appear, in any order. */
const FILLER = new Set(["from", "at", "the", "a", "with", "and", "in"]);
const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !FILLER.has(word));
const matches = (haystack: string, needles: string[]) => {
  const text = haystack.toLowerCase();
  return needles.every((n) => text.includes(n) || (n.length > 3 && n.endsWith("s") && text.includes(n.slice(0, -1))));
};

/**
 * Restaurants in the user's city, each with its best matching dishes. Only dishes
 * the user may have are returned. Matches that were held back are counted in
 * `blocked`, so "every egg fried rice contains egg" can be said honestly.
 */
export async function searchRestaurants(db: D1Database, filters: SearchFilters, profile: Profile) {
  const here = locate(profile.city, profile.area);
  const maxPrice = filters.max_price ?? profile.budget ?? undefined;
  const needles = words(filters.query ?? "");
  const cuisine = words(filters.cuisine ?? "").join(" ");
  const avoid = { ...profile, allergens: [...profile.allergens, ...(filters.exclude_allergens ?? [])] };

  const [restaurantRows, dishRows] = await db.batch([
    db.prepare(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE city = ?`).bind(profile.city),
    db.prepare("SELECT d.* FROM restaurants r JOIN dishes d ON d.restaurant_id = r.id WHERE r.city = ?").bind(profile.city),
  ]);
  const byRestaurant = Map.groupBy((dishRows!.results as DishRow[]).map(toDish), (d) => d.restaurant_id);

  let closed = 0;
  const blocked = { allergen: 0, diet: 0, examples: [] as string[] };
  const found: (RestaurantSummary & { matching_dishes: number; dishes: MenuDish[] })[] = [];

  for (const restaurant of (restaurantRows!.results as RestaurantRow[]).map(toRestaurant)) {
    if (cuisine && !matches(restaurant.cuisine, words(cuisine))) continue;
    if (filters.min_rating && restaurant.rating < filters.min_rating) continue;

    const fits = (byRestaurant.get(restaurant.id) ?? []).filter(
      (dish) =>
        // "masala dosa", "Chaat Hub" and "masala dosa from Chaat Hub" all work.
        matches(`${dish.name} ${restaurant.name} ${restaurant.cuisine}`, needles) &&
        (!filters.veg_only || dish.veg_type === "veg") &&
        (maxPrice === undefined || dish.price <= maxPrice) &&
        (filters.min_spice === undefined || dish.spice_level >= filters.min_spice) &&
        (filters.max_spice === undefined || dish.spice_level <= filters.max_spice) &&
        (filters.max_eta_minutes === undefined || etaMinutes(dish.prep_minutes, restaurant, here) <= filters.max_eta_minutes),
    );
    if (!fits.length) continue;
    if (!restaurant.is_open && !filters.include_closed) {
      closed++;
      continue;
    }

    const allowed: MenuDish[] = [];
    for (const dish of fits) {
      const block = blockFor(dish, avoid);
      if (!block) allowed.push(toMenuDish(dish, restaurant, profile, null));
      else {
        blocked[block.code === "ALLERGEN_BLOCKED" ? "allergen" : "diet"]++;
        if (blocked.examples.length < 2) blocked.examples.push(block.reason);
      }
    }
    if (!allowed.length) continue;
    allowed.sort(dishOrder(filters.sort_by));
    found.push({ ...summarise(restaurant, profile), matching_dishes: allowed.length, dishes: allowed.slice(0, DISHES_PER_RESTAURANT) });
  }

  const best = dishOrder(filters.sort_by);
  found.sort((a, b) => (filters.sort_by ? best(a.dishes[0]!, b.dishes[0]!) : b.rating - a.rating));
  return {
    city: profile.city,
    max_price_applied: maxPrice ?? null,
    total_restaurants: found.length,
    restaurants: found.slice(0, filters.limit ?? 5),
    blocked,
    closed_restaurants_skipped: closed,
    message: found.length ? null : explainNothing(profile.city, blocked, closed),
  };
}

/** Why a search came back empty, as a sentence. A model reports a reason it is handed far more reliably than one it has to work out. */
function explainNothing(city: string, blocked: { allergen: number; diet: number; examples: string[] }, closed: number) {
  const held = blocked.allergen + blocked.diet;
  if (held) {
    const why = [blocked.allergen && "allergies", blocked.diet && "diet"].filter(Boolean).join(" and ");
    return `All ${held} matching dishes in ${city} were left out because of the user's ${why}. ${blocked.examples[0]} Tell the user this before offering anything else.`;
  }
  if (closed) return `The only matches in ${city} are at restaurants that are closed now. Tell the user this.`;
  return `Nothing in ${city} matches this search. Tell the user if you offer something else instead.`;
}

function dishOrder(sortBy: SearchFilters["sort_by"]) {
  return (a: MenuDish, b: MenuDish) => {
    if (sortBy === "price") return a.price - b.price;
    if (sortBy === "eta") return a.eta_minutes - b.eta_minutes;
    return b.rating - a.rating;
  };
}
