/** The seven allergens the dataset labels. */
export const KNOWN_ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"] as const;

// People and test profiles do not all use the dataset's words. A vague word maps
// to everything it could mean: "nuts" blocks peanuts and tree nuts.
const ALIASES: Record<string, string[]> = {
  groundnut: ["peanut"],
  nut: ["peanut", "tree_nut"],
  treenut: ["tree_nut"],
  almond: ["tree_nut"],
  cashew: ["tree_nut"],
  pistachio: ["tree_nut"],
  walnut: ["tree_nut"],
  hazelnut: ["tree_nut"],
  milk: ["dairy"],
  lactose: ["dairy"],
  cheese: ["dairy"],
  butter: ["dairy"],
  ghee: ["dairy"],
  paneer: ["dairy"],
  curd: ["dairy"],
  cream: ["dairy"],
  wheat: ["gluten"],
  maida: ["gluten"],
  soya: ["soy"],
  soybean: ["soy"],
  soyabean: ["soy"],
  prawn: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  crustacean: ["shellfish"],
};

const singular = (word: string) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);

/**
 * "Peanuts" -> peanut, "Tree Nuts" -> tree_nut, "nuts" -> peanut and tree_nut.
 * A word we do not know is kept, never dropped: see `unverifiedAllergens`.
 */
export function normaliseAllergens(input: string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const word = singular(
      raw
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, "_"),
    );
    if (!word || word === "none") continue;
    for (const allergen of ALIASES[word] ?? ALIASES[word.replaceAll("_", "")] ?? [word]) out.add(allergen);
  }
  return [...out];
}

/** Allergens the menu data has no label for, such as sesame. We can only match them on the dish name. */
export const unverifiedAllergens = (allergens: string[]) => allergens.filter((a) => !(KNOWN_ALLERGENS as readonly string[]).includes(a));
