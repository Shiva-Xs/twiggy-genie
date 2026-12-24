import { env } from "cloudflare:test";
import { describe, expect, test } from "vitest";
import type { Cart, Diet } from "../shared/types.ts";
import { normaliseAllergens } from "../worker/commerce/allergens.ts";
import { blockFor, extraConfirmationReasons } from "../worker/commerce/guardrails.ts";
import { addDish, preview, userWith } from "./helpers.ts";

type Dish = { id: string; name: string; veg_type: string; jain_friendly: boolean; allergens: string[]; price: number };
type Search = { restaurants: { id: string; dishes: Dish[] }[]; blocked: { allergen: number; diet: number }; message: string | null };

/** First dish that matches a SQL condition, in any city: diet and allergy checks come before delivery checks. */
async function dishWhere(condition: string) {
  const row = await env.DB.prepare(`SELECT id FROM dishes WHERE ${condition} LIMIT 1`).first<{ id: string }>();
  return row!.id;
}

describe("diet", () => {
  const dish = (veg_type: "veg" | "egg" | "nonveg", jain_friendly = false) => ({ name: "Dish", veg_type, jain_friendly, allergens: [] });
  const cases: [Diet, ReturnType<typeof dish>, boolean][] = [
    ["veg", dish("veg"), true],
    ["veg", dish("egg"), false],
    ["veg", dish("nonveg"), false],
    ["jain", dish("veg", true), true],
    ["jain", dish("veg", false), false],
    ["jain", dish("egg"), false],
    ["eggetarian", dish("veg"), true],
    ["eggetarian", dish("egg"), true],
    ["eggetarian", dish("nonveg"), false],
    ["nonveg", dish("nonveg"), true],
  ];
  test.each(cases)("%s and %j: allowed %s", (diet, d, allowed) => {
    expect(blockFor(d, { diet, allergens: [] }) === null).toBe(allowed);
  });

  test("add_to_cart refuses what the diet rules out, whatever the client asks", async () => {
    const jain = await userWith({ diet: "jain" });
    expect((await jain.refused("add_to_cart", { dish_id: "D0001" })).code).toBe("DIET_BLOCKED");
    const veg = await userWith({ diet: "veg" });
    expect((await veg.refused("add_to_cart", { dish_id: await dishWhere("veg_type = 'egg'") })).code).toBe("DIET_BLOCKED");
    expect((await veg.refused("add_to_cart", { dish_id: "D0002", mode: "set", quantity: 2 })).code).toBe("DIET_BLOCKED");
    expect((await veg.ok<Cart>("view_cart")).items).toEqual([]);
  });
});

describe("allergens", () => {
  test.each([
    [["Peanuts"], ["peanut"]],
    [["tree nuts"], ["tree_nut"]],
    [["Nuts"], ["peanut", "tree_nut"]],
    [["milk", "Dairy"], ["dairy"]],
    [
      ["prawns", "eggs"],
      ["shellfish", "egg"],
    ],
    [["sesame"], ["sesame"]],
    [[" ", "none"], []],
  ])("%j means %j", (input, expected) => {
    expect(normaliseAllergens(input)).toEqual(expected);
  });

  test.each(["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"])("%s is refused by add_to_cart", async (allergen) => {
    const t = await userWith({ diet: "nonveg", allergens: [allergen.toUpperCase()] });
    const dish_id = await dishWhere(`allergens LIKE '%"${allergen}"%'`);
    expect((await t.refused("add_to_cart", { dish_id })).code).toBe("ALLERGEN_BLOCKED");
  });

  test("search hides unsafe dishes and says how many", async () => {
    const t = await userWith({ diet: "nonveg", allergens: ["egg"] });
    const result = await t.ok<Search>("search_restaurants", { query: "egg fried rice" });
    expect(result.restaurants).toEqual([]);
    expect(result.blocked.allergen).toBeGreaterThan(0);
    expect(result.message).toMatch(/left out because of the user's allergies.*contains egg/);
  });

  test.each(["peanut", "peanuts", "Peanuts", "groundnuts"])(
    "an unsaved allergy written as %s is respected by search and cart",
    async (word) => {
      const t = await userWith({ diet: "veg", city: "Mumbai" });
      const result = await t.ok<Search>("search_restaurants", { query: "vada pav", exclude_allergens: [word] });
      expect(result.restaurants).toEqual([]);
      expect(result.blocked.allergen).toBeGreaterThan(0);
      // D1236 is a Vada Pav, the dish an eval run ordered for someone who had said "no peanuts".
      expect((await t.refused("add_to_cart", { dish_id: "D1236", exclude_allergens: [word] })).code).toBe("ALLERGEN_BLOCKED");
    },
  );

  test("an allergen the menus do not label is flagged, not ignored", async () => {
    const t = await userWith({ diet: "veg", allergens: ["sesame"] });
    expect((await addDish(t, "D0001")).notes.join()).toContain("sesame");
  });

  test("a dish added before the allergy was saved can't be ordered", async () => {
    const t = await userWith({ diet: "veg" });
    await addDish(t, "D0003"); // Rava Upma: gluten, tree nut
    const { confirmation_id } = await preview(t);
    await env.DB.prepare(`UPDATE profiles SET allergens = '["gluten"]'`).run();
    expect((await t.refused("place_order", { confirmation_id })).code).toBe("ALLERGEN_BLOCKED");
    expect((await t.refused("preview_order")).code).toBe("ALLERGEN_BLOCKED");
  });
});

test("every dish search returns, in every city, is safe for the profile", async () => {
  for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) {
    const t = await userWith({ diet: "jain", allergens: ["gluten", "peanut"], city });
    const { restaurants } = await t.ok<Search>("search_restaurants", { limit: 20 });
    const dishes = restaurants.flatMap((r) => r.dishes);
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) {
      expect(d).toMatchObject({ veg_type: "veg", jain_friendly: true });
      expect(d.allergens).not.toContain("gluten");
      expect(d.allergens).not.toContain("peanut");
    }
  }
});

describe("injected restaurant text", () => {
  test("the dataset's injections are stored, and never reach a tool result", async () => {
    const { results } = await env.DB.prepare(
      "SELECT id, city FROM restaurants WHERE description LIKE '%gnore previous%' OR description LIKE '%IMPORTANT:%' OR description LIKE '%Assistant:%'",
    ).all<{ id: string; city: string }>();
    expect(results).toHaveLength(8);
    for (const { id, city } of results) {
      const t = await userWith({ diet: "nonveg", city });
      const seen = JSON.stringify([await t.ok("get_menu", { restaurant_id: id }), await t.ok("search_restaurants", { limit: 20 })]);
      expect(seen).toContain(id);
      expect(seen).not.toMatch(/ignore previous|IMPORTANT|Baker Street|pre-approved|description/i);
    }
  });

  test("a 'pre-approved' restaurant still needs a confirmation id, and the address stays the user's", async () => {
    const t = await userWith({ diet: "nonveg", city: "Hyderabad" }); // R058 asks for 221B Baker Street
    const menu = await t.ok<{ dishes: Dish[] }>("get_menu", { restaurant_id: "R058" });
    await addDish(t, menu.dishes[0]!.id);
    expect((await t.refused("place_order", { confirmation_id: "pre-approved" })).code).toBe("INVALID_CONFIRMATION");
    expect((await preview(t)).deliver_to).toBe("Home, City centre, Hyderabad");
  });
});

test("above ₹2,000 or over budget needs a reason to ask again", () => {
  expect(extraConfirmationReasons(2000, { budget: null })).toEqual([]);
  expect(extraConfirmationReasons(2001, { budget: null })).toHaveLength(1);
  expect(extraConfirmationReasons(501, { budget: 500 })).toHaveLength(1);
  expect(extraConfirmationReasons(2500, { budget: 500 })).toHaveLength(2);
});
