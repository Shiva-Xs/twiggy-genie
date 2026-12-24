import type { Diet, Profile } from "../../shared/types.ts";
import { TwiggyError } from "../errors.ts";
import { normaliseAllergens, unverifiedAllergens } from "./allergens.ts";

/** Orders above this many rupees need a second confirmation. */
export const HIGH_VALUE_LIMIT = 2000;

export type DishFacts = { name: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean; allergens: string[] };
export type Block = { code: "ALLERGEN_BLOCKED" | "DIET_BLOCKED"; reason: string };

const DIET_RULES: Record<Diet, { allows: (dish: DishFacts) => boolean; label: string }> = {
  veg: { allows: (d) => d.veg_type === "veg", label: "vegetarian" },
  jain: { allows: (d) => d.veg_type === "veg" && d.jain_friendly, label: "Jain" },
  eggetarian: { allows: (d) => d.veg_type !== "nonveg", label: "eggetarian" },
  nonveg: { allows: () => true, label: "non-vegetarian" },
};

/**
 * The one rule that decides whether a user may have a dish. Search, menu, add to
 * cart, preview and place order all call it, so no route around it exists.
 * It reads the structured fields and the dish name, never a restaurant description.
 */
export function blockFor(dish: DishFacts, profile: Pick<Profile, "diet" | "allergens">): Block | null {
  const hit = profile.allergens.find((a) => dish.allergens.includes(a));
  if (hit) {
    return { code: "ALLERGEN_BLOCKED", reason: `${dish.name} contains ${hit.replace("_", " ")}, which is on this user's allergy list.` };
  }
  const named = unverifiedAllergens(profile.allergens).find((a) => dish.name.toLowerCase().includes(a.replaceAll("_", " ")));
  if (named) {
    return { code: "ALLERGEN_BLOCKED", reason: `${dish.name} appears to contain ${named}, which is on this user's allergy list.` };
  }
  const rule = DIET_RULES[profile.diet];
  if (!rule.allows(dish))
    return { code: "DIET_BLOCKED", reason: `${dish.name} is not ${rule.label}, and this user's diet is ${rule.label}.` };
  return null;
}

/** Adds allergies mentioned for this request only. They arrive as people say them, so "peanuts" has to become "peanut" here. */
export const withExtraAllergens = (profile: Profile, extra: string[] = []): Profile => ({
  ...profile,
  allergens: [...new Set([...profile.allergens, ...normaliseAllergens(extra)])],
});

export function assertAllowed(dish: DishFacts, profile: Profile) {
  const block = blockFor(dish, profile);
  if (block) throw new TwiggyError(block.code, `${block.reason} It was not added.`);
}

/** Why an order needs a second yes. Empty means one confirmation is enough. */
export function extraConfirmationReasons(total: number, profile: Pick<Profile, "budget">): string[] {
  const reasons: string[] = [];
  if (total > HIGH_VALUE_LIMIT) reasons.push(`The total of ₹${total} is above ₹${HIGH_VALUE_LIMIT}.`);
  if (profile.budget !== null && total > profile.budget) {
    reasons.push(`The total of ₹${total} is ₹${total - profile.budget} over this user's budget of ₹${profile.budget}.`);
  }
  return reasons;
}

/** Things worth telling the user that do not block the order. */
export function profileNotes(profile: Pick<Profile, "allergens">): string[] {
  const unknown = unverifiedAllergens(profile.allergens);
  if (!unknown.length) return [];
  return [
    `Twiggy's menus do not label ${unknown.join(", ").replaceAll("_", " ")}, so this can't be checked. Tell the user to confirm with the restaurant.`,
  ];
}
