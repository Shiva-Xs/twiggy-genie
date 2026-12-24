export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type Profile = {
  diet: Diet;
  allergens: string[];
  budget: number | null;
  city: string;
  area: string;
  address_line: string;
};

export type VegType = "veg" | "egg" | "nonveg";
export type CartLine = { dish_id: string; name: string; veg_type: VegType; price: number; quantity: number; line_total: number };

export type Cart = {
  restaurant: { id: string; name: string; is_open: boolean } | null;
  items: CartLine[];
  total: number;
  eta_minutes: number | null;
  notes: string[];
};

export type Order = {
  order_id: string;
  status: OrderStatus;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; veg_type: VegType; price: number; quantity: number }[];
  total: number;
  eta_minutes: number;
  address: string;
  placed_at: string;
  can_cancel: boolean;
  timeline: { status: OrderStatus; at: string }[];
};

/** Pushed to every open browser tab of a user over the live WebSocket. */
export type LiveEvent = { type: "cart" } | { type: "order"; order_id: string; status: OrderStatus; restaurant: string };

/** What to offer on an empty chat: real dishes this user can have, picked for the time of day. */
export type Suggestions = {
  meal: "breakfast" | "lunch" | "snack" | "dinner";
  dishes: { dish_id: string; name: string; veg_type: VegType; price: number; eta_minutes: number; restaurant: string }[];
};
