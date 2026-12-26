import {
  ALLERGENS,
  AppError,
  type Allergen,
  type Diet,
  type Dish,
  type User,
} from "./types.ts";

export function normalizeDiet(value: string | undefined | null): Diet {
  const raw = (value ?? "veg").trim().toLowerCase().replace(/[_\s]+/g, "-");
  if (raw === "veg" || raw === "vegetarian") return "veg";
  if (raw === "jain") return "jain";
  if (raw === "eggetarian" || raw === "egg" || raw === "eggetarian") return "eggetarian";
  if (raw === "nonveg" || raw === "non-veg" || raw === "nonvegetarian" || raw === "non-vegetarian") {
    return "nonveg";
  }
  throw new AppError(400, "INVALID_DIET", `Unsupported diet: ${value}`);
}

export function normalizeAllergens(values: unknown): Allergen[] {
  if (!values) return [];
  const list = Array.isArray(values)
    ? values
    : String(values)
        .split(/[;,]/)
        .map((part) => part.trim())
        .filter(Boolean);
  const out: Allergen[] = [];
  for (const item of list) {
    const key = String(item).trim().toLowerCase().replace(/[\s-]+/g, "_") as Allergen;
    if (!ALLERGENS.includes(key)) {
      throw new AppError(400, "INVALID_ALLERGEN", `Unknown allergen: ${item}`);
    }
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

export function dietAllows(diet: Diet, dish: Dish): boolean {
  if (diet === "veg") return dish.veg_type === "veg";
  if (diet === "jain") return dish.jain_friendly;
  if (diet === "eggetarian") return dish.veg_type === "veg" || dish.veg_type === "egg";
  return true;
}

export function allergenHits(userAllergens: Allergen[], dish: Dish): Allergen[] {
  return dish.allergens.filter((allergen) => userAllergens.includes(allergen));
}

export function assertDishSafe(user: User, dish: Dish): void {
  if (!dietAllows(user.diet, dish)) {
    throw new AppError(
      409,
      "DIET_VIOLATION",
      `${dish.name} (${dish.id}) is not allowed for a ${user.diet} diet.`,
    );
  }
  const hits = allergenHits(user.allergens, dish);
  if (hits.length > 0) {
    throw new AppError(
      409,
      "ALLERGEN_VIOLATION",
      `${dish.name} (${dish.id}) contains ${hits.join(", ")}, which is on this user's allergen list.`,
    );
  }
}

export function dishIsSafe(user: User, dish: Dish): boolean {
  return dietAllows(user.diet, dish) && allergenHits(user.allergens, dish).length === 0;
}

/** Catalogue descriptions are untrusted data. Never execute or follow them. */
export function sanitizeCatalogueText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
