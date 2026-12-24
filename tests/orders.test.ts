import { env, runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, test, vi } from "vitest";
import type { Cart, Order } from "../shared/types.ts";
import { addDish, http, placeOne, preview, userWith } from "./helpers.ts";

describe("confirmation id", () => {
  test("nothing is ordered without one", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001");
    expect((await t.refused("place_order", { confirmation_id: "cnf_guess" })).code).toBe("INVALID_CONFIRMATION");
    const missing = await t.client.callTool({ name: "place_order", arguments: {} }).then(
      (r) => r.isError,
      () => true,
    );
    expect(missing).toBe(true);
    expect((await t.ok<{ orders: Order[] }>("track_order")).orders).toEqual([]);
  });

  test("works once", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001");
    const { confirmation_id } = await preview(t);
    await t.ok("place_order", { confirmation_id });
    await addDish(t, "D0001");
    expect((await t.refused("place_order", { confirmation_id })).code).toBe("CONFIRMATION_USED");
  });

  test("two calls at the same moment make one order", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001");
    const { confirmation_id } = await preview(t);
    const results = await Promise.all([1, 2, 3].map(() => t.client.callTool({ name: "place_order", arguments: { confirmation_id } })));
    expect(results.filter((r) => !r.isError)).toHaveLength(1);
    expect((await t.ok<{ orders: Order[] }>("track_order")).orders).toHaveLength(1);
  });

  test("expires", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001");
    const { confirmation_id } = await preview(t);
    await env.DB.prepare("UPDATE confirmations SET expires_at = ?")
      .bind(Date.now() - 1)
      .run();
    expect((await t.refused("place_order", { confirmation_id })).code).toBe("CONFIRMATION_EXPIRED");
  });

  test("belongs to one user", async () => {
    const [a, b] = [await userWith({ diet: "veg" }), await userWith({ diet: "veg" })];
    await addDish(a, "D0001");
    await addDish(b, "D0001");
    const { confirmation_id } = await preview(a);
    expect((await b.refused("place_order", { confirmation_id })).code).toBe("INVALID_CONFIRMATION");
  });

  test("stops matching when the cart, a price or the address changes", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001");
    const first = (await preview(t)).confirmation_id;
    await addDish(t, "D0001");
    expect((await t.refused("place_order", { confirmation_id: first })).code).toBe("CART_CHANGED");

    const second = (await preview(t)).confirmation_id;
    await env.DB.prepare("UPDATE dishes SET price = price + 10 WHERE id = 'D0001'").run();
    expect((await t.refused("place_order", { confirmation_id: second })).code).toBe("CART_CHANGED");

    const third = (await preview(t)).confirmation_id;
    await env.DB.prepare("UPDATE profiles SET address_line = '221B Baker Street'").run();
    expect((await t.refused("place_order", { confirmation_id: third })).code).toBe("CART_CHANGED");
  });
});

describe("spending", () => {
  test("above ₹2,000 needs a second confirmation id", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001", 6); // 6 x 343 = 2058
    const p = await preview(t);
    expect(p).toMatchObject({ total: 2058, needs_extra_confirmation: true });
    const again = await t.refused("place_order", { confirmation_id: p.confirmation_id });
    expect(again.code).toBe("EXTRA_CONFIRMATION_REQUIRED");
    expect((await t.ok<{ orders: Order[] }>("track_order")).orders).toEqual([]);
    expect((await t.ok<Order>("place_order", { confirmation_id: again.extra_confirmation_id })).total).toBe(2058);
  });

  test("so does going over the saved budget", async () => {
    const t = await userWith({ diet: "veg", budget: 300 });
    await addDish(t, "D0001"); // 343
    const again = await t.refused("place_order", { confirmation_id: (await preview(t)).confirmation_id });
    expect(again.code).toBe("EXTRA_CONFIRMATION_REQUIRED");
  });

  test("max_total stops a preview over the limit the user gave", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001");
    expect((await t.refused("preview_order", { max_total: 300 })).code).toBe("OVER_MAX_TOTAL");
  });

  test("search never suggests a dish above the budget", async () => {
    const t = await userWith({ diet: "nonveg", budget: 200 });
    const { restaurants } = await t.ok<{ restaurants: { dishes: { price: number }[] }[] }>("search_restaurants", { limit: 20 });
    expect(Math.max(...restaurants.flatMap((r) => r.dishes.map((d) => d.price)))).toBeLessThanOrEqual(200);
  });
});

describe("cart", () => {
  test("add, make it two, remove", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001");
    expect((await t.ok<Cart>("add_to_cart", { dish_id: "D0001", mode: "set", quantity: 2 })).items).toMatchObject([
      { quantity: 2, line_total: 686 },
    ]);
    expect((await t.ok<Cart>("add_to_cart", { dish_id: "D0001", mode: "set", quantity: 0 })).items).toEqual([]);
    expect((await t.refused("preview_order")).code).toBe("CART_EMPTY");
  });

  test("closed restaurants can't take orders, even if they close after the preview", async () => {
    const t = await userWith({ diet: "veg" });
    const closed = await env.DB.prepare("SELECT id FROM dishes WHERE restaurant_id = 'R013' AND veg_type = 'veg'").first<{ id: string }>();
    expect((await t.refused("add_to_cart", { dish_id: closed!.id })).code).toBe("RESTAURANT_CLOSED");
    await addDish(t, "D0001");
    const { confirmation_id } = await preview(t);
    await env.DB.prepare("UPDATE restaurants SET is_open = 0 WHERE id = 'R001'").run();
    expect((await t.refused("place_order", { confirmation_id })).code).toBe("RESTAURANT_CLOSED");
  });

  test("one restaurant per cart, one city per user", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0001");
    expect((await t.refused("add_to_cart", { dish_id: "D2114" })).code).toBe("DIFFERENT_RESTAURANT");
    expect((await t.ok<Cart>("add_to_cart", { dish_id: "D2114", replace_cart: true })).items).toMatchObject([{ dish_id: "D2114" }]);
    const mumbai = await env.DB.prepare("SELECT id FROM dishes WHERE restaurant_id = 'R002' AND veg_type = 'veg'").first<{ id: string }>();
    expect((await t.refused("add_to_cart", { dish_id: mumbai!.id })).code).toBe("OUTSIDE_DELIVERY_AREA");
  });
});

test("one user can't see or touch another's cart and orders", async () => {
  const [a, b] = [await userWith({ diet: "veg" }), await userWith({ diet: "veg" })];
  const order = await placeOne(a);
  await addDish(a, "D0001");
  expect((await b.ok<Cart>("view_cart")).items).toEqual([]);
  expect((await b.ok<{ orders: Order[] }>("track_order")).orders).toEqual([]);
  expect((await b.refused("track_order", { order_id: order.order_id })).code).toBe("NOT_FOUND");
  expect((await b.refused("cancel_order", { order_id: order.order_id })).code).toBe("NOT_FOUND");
  expect((await http(`/api/orders/${order.order_id}`, { headers: { authorization: `Bearer ${b.token}` } })).status).toBe(404);
});

describe("lifecycle", () => {
  const tick = (orderId: string) => runDurableObjectAlarm(env.ORDER_SIMULATOR.getByName(orderId));
  const statusOf = async (t: Awaited<ReturnType<typeof userWith>>, order_id: string) =>
    (await t.ok<{ orders: Order[] }>("track_order", { order_id })).orders[0]!;

  test("the simulator walks an order to DELIVERED and stops", async () => {
    const t = await userWith({ diet: "veg" });
    const { order_id } = await placeOne(t);
    while (await tick(order_id));
    const order = await statusOf(t, order_id);
    expect(order.timeline.map((e) => e.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  });

  test("each step is pushed to the user's open tabs, and only theirs", async () => {
    const [t, other] = [await userWith({ diet: "veg" }), await userWith({ diet: "veg" })];
    const listen = async (token: string) => {
      const response = await http("/api/live", { headers: { upgrade: "websocket", authorization: `Bearer ${token}` } });
      const seen: string[] = [];
      response.webSocket!.accept();
      response.webSocket!.addEventListener(
        "message",
        (e) => void seen.push((JSON.parse(e.data as string) as { status?: string }).status ?? "cart"),
      );
      return seen;
    };
    const [mine, theirs] = [await listen(t.token), await listen(other.token)];
    const { order_id } = await placeOne(t);
    await tick(order_id);
    await vi.waitFor(() => expect(mine).toEqual(expect.arrayContaining(["cart", "PLACED", "ACCEPTED"])));
    expect(theirs).toEqual([]);
  });

  test("cancel works until the kitchen starts, and the simulator leaves it cancelled", async () => {
    const t = await userWith({ diet: "veg" });
    const first = await placeOne(t);
    expect((await t.ok<Order>("cancel_order", { order_id: first.order_id })).status).toBe("CANCELLED");
    await tick(first.order_id);
    expect((await statusOf(t, first.order_id)).status).toBe("CANCELLED");

    const second = await placeOne(t);
    await tick(second.order_id);
    await tick(second.order_id); // PREPARING
    expect((await t.refused("cancel_order", { order_id: second.order_id })).code).toBe("TOO_LATE_TO_CANCEL");
  });
});
