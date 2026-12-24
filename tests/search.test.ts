import { expect, test } from "vitest";
import type { Suggestions } from "../shared/types.ts";
import { mealAt } from "../worker/commerce/suggestions.ts";
import { distanceKm, etaMinutes } from "../worker/commerce/eta.ts";
import { http, userWith } from "./helpers.ts";

type Result = {
  restaurants: {
    id: string;
    cuisine: string;
    rating: number;
    is_open: boolean;
    dishes: { name: string; price: number; spice_level: number; eta_minutes: number; veg_type: string }[];
  }[];
  closed_restaurants_skipped: number;
};

test("ETA is prep time plus three minutes a kilometre", () => {
  const centre = { lat: 12.9716, lng: 77.5946 };
  expect(distanceKm(centre, centre)).toBe(0);
  expect(distanceKm(centre, { lat: 12.9716 + 0.0899, lng: 77.5946 })).toBeCloseTo(10, 1);
  expect(etaMinutes(15, centre, centre)).toBe(15);
  expect(etaMinutes(15, { lat: 12.9716 + 0.0899, lng: 77.5946 }, centre)).toBe(45);
});

test("all filters hold together: the brief's own example", async () => {
  const t = await userWith({ diet: "veg", allergens: ["peanut"] });
  const { restaurants } = await t.ok<Result>("search_restaurants", { min_spice: 3, max_price: 300, max_eta_minutes: 30, min_rating: 4 });
  expect(restaurants.length).toBeGreaterThan(0);
  for (const r of restaurants) {
    expect(r.rating).toBeGreaterThanOrEqual(4);
    expect(r.is_open).toBe(true);
    for (const d of r.dishes) {
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
      expect(d.veg_type).toBe("veg");
    }
  }
});

test("cuisine, name and closed restaurants", async () => {
  const t = await userWith({ diet: "nonveg" });
  const chinese = await t.ok<Result>("search_restaurants", { cuisine: "chinese", limit: 20 });
  expect(new Set(chinese.restaurants.map((r) => r.cuisine))).toEqual(new Set(["Chinese"]));
  expect(chinese.closed_restaurants_skipped).toBe(1); // R091
  const all = await t.ok<Result>("search_restaurants", { cuisine: "chinese", limit: 20, include_closed: true });
  expect(all.restaurants.find((r) => r.id === "R091")?.is_open).toBe(false);
  const named = await t.ok<Result>("search_restaurants", { query: "sweet corner 85" });
  expect(named.restaurants.map((r) => r.id)).toEqual(["R085"]);
  const both = await t.ok<Result>("search_restaurants", { query: "Paneer Butter Masala from Tadka Cafe 73" });
  expect(both.restaurants.map((r) => r.id)).toEqual(["R073"]);
  const dosas = await t.ok<Result>("search_restaurants", { query: "masala dosas" });
  expect(dosas.restaurants[0]!.dishes[0]!.name).toMatch(/Masala Dosa/);
});

test("the REST API gives the same answer as the MCP tool", async () => {
  const t = await userWith({ diet: "veg" });
  const response = await http("/api/restaurants?cuisine=Chinese&max_price=300&sort_by=price", {
    headers: { authorization: `Bearer ${t.token}` },
  });
  expect(await response.json()).toEqual(await t.ok("search_restaurants", { cuisine: "Chinese", max_price: 300, sort_by: "price" }));
});

test("suggestions follow the clock in India and the user's profile", async () => {
  expect(mealAt(new Date("2026-12-24T02:30:00Z")).meal).toBe("breakfast"); // 8:00 am IST
  expect(mealAt(new Date("2026-12-24T11:30:00Z")).meal).toBe("snack"); // 5:00 pm
  expect(mealAt(new Date("2026-12-23T20:30:00Z")).meal).toBe("dinner"); // 2:00 am
  const t = await userWith({ diet: "jain", allergens: ["dairy"], budget: 400 });
  const { dishes } = await (await http("/api/suggestions", { headers: { authorization: `Bearer ${t.token}` } })).json<Suggestions>();
  expect(dishes).toHaveLength(3);
  for (const d of dishes) expect(d).toMatchObject({ veg_type: "veg", price: expect.toSatisfy((p: number) => p <= 400) });
});
