import { Hono } from "hono";
import { z } from "zod";
import { type App, readBody, requireUser } from "../http.ts";
import { TwiggyError } from "../errors.ts";
import { addToCartInput, placeOrderInput, previewOrderInput, searchInput } from "../mcp/schemas.ts";
import { commerceFor } from "./service.ts";

const searchQuery = searchInput.extend({
  veg_only: z.stringbool().optional(),
  include_closed: z.stringbool().optional(),
  max_price: z.coerce.number().optional(),
  min_rating: z.coerce.number().optional(),
  max_eta_minutes: z.coerce.number().optional(),
  min_spice: z.coerce.number().optional(),
  max_spice: z.coerce.number().optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
  exclude_allergens: z.string().transform((s) => s.split(",")).optional(),
});

/** The Twiggy Commerce API over plain HTTP. The website uses it for everything except the chat. */
export const commerce = new Hono<App>()
  .use("*", requireUser)
  .get("/restaurants", async (c) => {
    const filters = searchQuery.safeParse(c.req.query());
    if (!filters.success) throw new TwiggyError("BAD_REQUEST", `${filters.error.issues[0]!.path.join(".")}: ${filters.error.issues[0]!.message}`);
    return c.json(await commerceFor(c.env, c.get("user")).search(filters.data));
  })
  .get("/restaurants/:id/menu", async (c) => c.json(await commerceFor(c.env, c.get("user")).menu(c.req.param("id"))))
  .get("/suggestions", async (c) => c.json(await commerceFor(c.env, c.get("user")).suggest()))
  .get("/cart", async (c) => c.json(await commerceFor(c.env, c.get("user")).cart()))
  .post("/cart/items", async (c) => c.json(await commerceFor(c.env, c.get("user")).addToCart(await readBody(c, addToCartInput))))
  .delete("/cart", async (c) => c.json(await commerceFor(c.env, c.get("user")).clearCart()))
  .post("/orders/preview", async (c) => c.json(await commerceFor(c.env, c.get("user")).preview((await readBody(c, previewOrderInput)).max_total)))
  .post("/orders", async (c) => c.json(await commerceFor(c.env, c.get("user")).place((await readBody(c, placeOrderInput)).confirmation_id), 201))
  .get("/orders", async (c) => c.json({ orders: await commerceFor(c.env, c.get("user")).recentOrders() }))
  .get("/orders/:id", async (c) => c.json(await commerceFor(c.env, c.get("user")).order(c.req.param("id"))))
  .post("/orders/:id/cancel", async (c) => c.json(await commerceFor(c.env, c.get("user")).cancel(c.req.param("id"))))
  .get("/live", (c) => c.env.USER_HUB.getByName(c.get("user").id).fetch(c.req.raw));
