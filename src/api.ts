import type { Cart, Order, Profile, Suggestions } from "../shared/types.ts";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as T & { error?: { message: string } };
  if (!response.ok) throw new ApiError(response.status, data?.error?.message ?? "Can’t reach Twiggy. Check your connection.");
  return data;
}

export type Me = { email: string | null; profile: Profile };
export type TokenInfo = { id: string; label: string; created_at: number; expires_at: number };
export type ProfileForm = { diet: string; allergens: string[]; budget: number | null; city: string; area: string; address_line: string };

export const api = {
  me: () => request<Me>("GET", "/me"),
  signup: (body: { email: string; password: string; profile: ProfileForm }) => request("POST", "/auth/signup", body),
  login: (body: { email: string; password: string }) => request("POST", "/auth/login", body),
  guest: () => request("POST", "/auth/guest", {}),
  logout: () => request("POST", "/auth/logout", {}),
  saveProfile: (profile: ProfileForm) => request<{ profile: Profile }>("PUT", "/me/profile", profile),
  tokens: () => request<{ tokens: TokenInfo[] }>("GET", "/me/tokens"),
  createToken: (label: string) => request<{ token: string }>("POST", "/me/tokens", { label }),
  revokeToken: (id: string) => request("DELETE", `/me/tokens/${id}`),
  suggestions: () => request<Suggestions>("GET", "/suggestions"),
  cart: () => request<Cart>("GET", "/cart"),
  setQuantity: (dish_id: string, quantity: number) => request<Cart>("POST", "/cart/items", { dish_id, quantity, mode: "set" }),
  orders: () => request<{ orders: Order[] }>("GET", "/orders"),
  cancel: (id: string) => request<Order>("POST", `/orders/${id}/cancel`, {}),
  chat: <T>() => request<{ messages: T[] }>("GET", "/chat"),
  clearChat: () => request("DELETE", "/chat"),
};
