import type { Profile, Suggestions } from "../../shared/types.ts";
import { searchRestaurants } from "./catalogue.ts";

const MEALS: { from: number; meal: Suggestions["meal"]; cuisines: string[] }[] = [
  { from: 5, meal: "breakfast", cuisines: ["South Indian", "Healthy", "Street Food", "North Indian"] },
  { from: 11, meal: "lunch", cuisines: ["Biryani", "North Indian", "Seafood", "South Indian", "Chinese"] },
  { from: 16, meal: "snack", cuisines: ["Street Food", "Desserts", "South Indian", "Chinese"] },
  { from: 19, meal: "dinner", cuisines: ["North Indian", "Biryani", "Chinese", "Seafood", "Healthy"] },
];

export function mealAt(date: Date) {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }).format(date));
  // Before 5 am still counts as last night's dinner.
  return MEALS.findLast((m) => hour >= m.from) ?? MEALS.at(-1)!;
}

/** Three dishes from three cuisines, best fit for the hour first, already checked against the user's profile. */
export async function suggestDishes(db: D1Database, profile: Profile, now = new Date()): Promise<Suggestions> {
  const { meal, cuisines } = mealAt(now);
  const { restaurants } = await searchRestaurants(db, { limit: 20 }, profile);
  // Not every city has every cuisine, so the rest follow the ones that suit the hour.
  const inOrder = new Set([...cuisines, ...restaurants.map((r) => r.cuisine)]);
  const best = [...inOrder].flatMap((cuisine) => restaurants.find((r) => r.cuisine === cuisine) ?? []);
  return {
    meal,
    dishes: best.slice(0, 3).map(({ name, dishes: [dish] }) => ({
      dish_id: dish!.id,
      name: dish!.name,
      veg_type: dish!.veg_type,
      price: dish!.price,
      eta_minutes: dish!.eta_minutes,
      restaurant: name,
    })),
  };
}
