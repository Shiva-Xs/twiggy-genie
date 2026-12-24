import { z } from "zod";

export { z };
import { ORDER_STATUSES } from "../../shared/types.ts";

// Inputs. The descriptions are what a model reads to decide how to call each tool.
export const searchInput = z.object({
  query: z.string().max(80).optional().describe('Dish or restaurant name, e.g. "chicken biryani" or "Spice House". Leave out to browse.'),
  cuisine: z
    .string()
    .max(40)
    .optional()
    .describe("One of: South Indian, North Indian, Chinese, Biryani, Street Food, Healthy, Desserts, Seafood"),
  veg_only: z.boolean().optional().describe("Vegetarian dishes only. The user's own diet is always applied."),
  max_price: z.number().positive().optional().describe("Highest price of one dish in rupees. Defaults to the user's saved budget."),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
  max_eta_minutes: z.number().positive().optional().describe("Must arrive within this many minutes"),
  min_spice: z.number().int().min(0).max(5).optional().describe("0 is none, 5 is hottest. Spicy means 3 or more."),
  max_spice: z.number().int().min(0).max(5).optional().describe("Mild or light means 1 or less."),
  exclude_allergens: z
    .array(z.string().max(40))
    .max(20)
    .optional()
    .describe("Extra allergens to avoid for this search. The user's saved allergens are always excluded."),
  include_closed: z.boolean().optional().describe("Also list closed restaurants. They can't take orders."),
  sort_by: z.enum(["rating", "price", "eta"]).optional(),
  limit: z.number().int().min(1).max(20).optional().describe("Number of restaurants, default 5"),
});
export const menuInput = z.object({ restaurant_id: z.string().describe("For example R001") });
export const addToCartInput = z.object({
  dish_id: z.string().describe("For example D0001, from search_restaurants or get_menu"),
  quantity: z.number().int().min(0).max(20).optional().describe("Default 1"),
  mode: z
    .enum(["add", "set"])
    .optional()
    .describe(
      '"add" (default) adds to the quantity already in the cart. "set" makes the quantity exactly this number; 0 removes the dish.',
    ),
  replace_cart: z
    .boolean()
    .optional()
    .describe("Empty the cart first if it holds dishes from another restaurant. Only when the user wants to switch."),
  exclude_allergens: z
    .array(z.string().max(40))
    .max(20)
    .optional()
    .describe("Allergies the user mentioned that are not saved in their profile. The dish is refused if it contains one."),
});
export const previewOrderInput = z.object({
  max_total: z
    .number()
    .positive()
    .optional()
    .describe(
      'A limit the user stated for this order, such as "under 300". If the total is higher, no confirmation id is issued. Do not send the saved budget here: going over it only needs a second confirmation.',
    ),
});
export const placeOrderInput = z.object({
  confirmation_id: z.string().describe("From preview_order, after the user has seen the preview and said yes"),
});
export const trackOrderInput = z.object({
  order_id: z.string().optional().describe("Leave out to get the user's five most recent orders, newest first"),
});
export const cancelOrderInput = z.object({ order_id: z.string() });

// Outputs
const vegType = z.enum(["veg", "egg", "nonveg"]);
const restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  is_open: z.boolean(),
  open_hours: z.string(),
  price_band: z.number(),
  distance_km: z.number(),
});
const dish = z.object({
  id: z.string(),
  name: z.string(),
  veg_type: vegType,
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
  allowed: z.boolean().describe("False if this user's diet or allergies rule it out. add_to_cart will refuse it."),
  blocked_reason: z.string().optional(),
});
export const searchOutput = z.object({
  city: z.string(),
  max_price_applied: z.number().nullable(),
  total_restaurants: z.number(),
  restaurants: z.array(restaurant.extend({ matching_dishes: z.number(), dishes: z.array(dish) })),
  blocked: z
    .object({ allergen: z.number(), diet: z.number(), examples: z.array(z.string()) })
    .describe("Dishes that matched but were held back because of the user's allergies or diet"),
  closed_restaurants_skipped: z.number(),
  message: z.string().nullable().describe("When nothing was found, the reason to give the user"),
});
export const menuOutput = z.object({ restaurant, dishes: z.array(dish) });
export const cartOutput = z.object({
  restaurant: z.object({ id: z.string(), name: z.string(), is_open: z.boolean() }).nullable(),
  items: z.array(
    z.object({ dish_id: z.string(), name: z.string(), veg_type: vegType, price: z.number(), quantity: z.number(), line_total: z.number() }),
  ),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  notes: z.array(z.string()),
});
export const previewOutput = cartOutput.extend({
  confirmation_id: z.string(),
  expires_at: z.string(),
  deliver_to: z.string(),
  needs_extra_confirmation: z.boolean(),
  extra_confirmation_reasons: z.array(z.string()),
});
export const orderOutput = z.object({
  order_id: z.string(),
  status: z.enum(ORDER_STATUSES),
  restaurant: z.object({ id: z.string(), name: z.string() }),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), veg_type: vegType, price: z.number(), quantity: z.number() })),
  total: z.number(),
  eta_minutes: z.number(),
  address: z.string(),
  placed_at: z.string(),
  can_cancel: z.boolean(),
  timeline: z.array(z.object({ status: z.enum(ORDER_STATUSES), at: z.string() })),
});
export const trackOutput = z.object({ orders: z.array(orderOutput) });
