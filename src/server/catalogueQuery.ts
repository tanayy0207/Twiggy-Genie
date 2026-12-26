import { getDb } from "./db.ts";

export const CUISINE_ALIASES: Array<{ cuisine: string; patterns: RegExp[] }> = [
  { cuisine: "Chinese", patterns: [/\bchinese\b/i, /\bindo[- ]chinese\b/i] },
  { cuisine: "South Indian", patterns: [/\bsouth indian\b/i] },
  { cuisine: "North Indian", patterns: [/\bnorth indian\b/i] },
  { cuisine: "Street Food", patterns: [/\bstreet food\b/i, /\bchaat\b/i] },
  { cuisine: "Desserts", patterns: [/\bdesserts?\b/i] },
  { cuisine: "Healthy", patterns: [/\bhealthy\b/i] },
  { cuisine: "Seafood", patterns: [/\bseafood\b/i] },
  { cuisine: "Biryani", patterns: [/\bbiryani restaurants?\b/i, /\bbiryani cuisine\b/i] },
];

export function dishBaseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s*\((regular|large|special|combo)\)\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function catalogueDishBases(): string[] {
  const rows = getDb().prepare("SELECT DISTINCT name FROM dishes").all() as Array<{ name: string }>;
  return [...new Set(rows.map((row) => dishBaseName(row.name)))].sort((a, b) => b.length - a.length);
}

export function catalogueCuisines(city: string): string[] {
  const rows = getDb()
    .prepare("SELECT DISTINCT cuisine FROM restaurants WHERE city = ? ORDER BY cuisine")
    .all(city) as Array<{ cuisine: string }>;
  return rows.map((row) => row.cuisine);
}

export function catalogueRestaurants(city: string): Array<{ id: string; name: string }> {
  const rows = getDb()
    .prepare("SELECT id, name FROM restaurants WHERE city = ?")
    .all(city) as Array<{ id: string; name: string }>;
  return rows.sort((a, b) => b.name.length - a.name.length);
}

export function mentionedRestaurant(text: string, city: string): { id: string; name: string } | undefined {
  const lower = text.toLowerCase();
  return catalogueRestaurants(city).find((restaurant) => lower.includes(restaurant.name.toLowerCase()));
}

export function withoutNamedRestaurant(text: string, city: string): string {
  const restaurant = mentionedRestaurant(text, city);
  if (!restaurant) return text;
  const escaped = restaurant.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(escaped, "ig"), " ");
}

export function namedRestaurantQuery(text: string): string | undefined {
  const match = text.match(/\b(?:from|at)\s+([A-Za-z0-9' ]+?)(?:,|$| whatever| please)/i);
  return match?.[1]?.trim();
}

export function mentionedCuisine(text: string): string | undefined {
  for (const entry of CUISINE_ALIASES) {
    if (entry.patterns.some((pattern) => pattern.test(text))) return entry.cuisine;
  }
  return undefined;
}

export function mentionedDish(text: string): string | undefined {
  const lower = text.toLowerCase();
  for (const base of catalogueDishBases()) {
    if (base.length < 3) continue;
    const pattern = new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (pattern.test(lower)) return base;
  }
  const needles = [
    "chicken biryani",
    "mutton biryani",
    "egg biryani",
    "paneer biryani",
    "fried rice",
    "butter masala",
    "paneer",
    "biryani",
    "dosa",
    "idli",
    "thali",
    "noodles",
    "paratha",
    "khichdi",
    "poha",
    "curry",
  ];
  return needles.find((needle) => new RegExp(`\\b${needle}\\b`, "i").test(lower));
}

export function wantsList(text: string): boolean {
  return /\b(list|show|which|what|any|available|options|menu|do you have|have you|looking for)\b/i.test(text);
}

export function wantsOrder(text: string): boolean {
  return /\b(order|want|get|add|eat|bring|buy|need)\b/i.test(text);
}

export function wantsInfo(text: string): boolean {
  if (
    /\b(price|cost|how much|allerg(?:y|ens?)?|contain|ingredients|delivery fee|eta|how spicy|spice level|is it (?:veg|vegetarian|jain|spicy))\b/i.test(
      text,
    )
  ) {
    return true;
  }
  if (wantsOrder(text) && mentionedDish(text)) return false;
  return /\b(spicy|spice|veg|vegetarian|jain|gluten|open|hours|closed|menu|cuisines?)\b/i.test(text);
}

export function wantsCuisineList(text: string): boolean {
  return /\b(what|which|list|show).*\bcuisines?\b|\bcuisines? (do you|are|available|have)\b/i.test(text);
}

export function wantsDeliveryInfo(text: string): boolean {
  return /\b(delivery fee|how much is delivery|how (is|does) (the )?eta|how long (does|will) delivery|delivery time)\b/i.test(
    text,
  );
}

export function wantsOrderHistory(text: string): boolean {
  if (/\b(track|where is my order|order status|cancel)\b/i.test(text)) return false;
  return /\b(order history|past orders|previous orders|my orders|orders i (placed|made)|what did i order|show (my )?orders)\b/i.test(
    text,
  );
}

const CART_WORDS = String.raw`(?:cart|bag|basket|order list|current order)`;

export function mentionsCart(text: string): boolean {
  return new RegExp(String.raw`\b${CART_WORDS}\b`, "i").test(text);
}

export function wantsClearCart(text: string): boolean {
  if (/\bclear (the )?chat\b/i.test(text)) return false;
  return (
    new RegExp(
      String.raw`\b((clear|empty|reset|wipe|saaf|khali).{0,24}${CART_WORDS}|${CART_WORDS}.{0,16}(clear|empty|reset|saaf|khali)|remove (everything|all|items?) from (the )?${CART_WORDS})\b`,
      "i",
    ).test(text) || /cart (saaf|khali) karo|cart clear karo/i.test(text)
  );
}

export function wantsViewCart(text: string): boolean {
  if (wantsClearCart(text)) return false;
  if (/\b(add|put|remove|delete)\b/i.test(text)) return false;
  return (
    new RegExp(
      String.raw`\b((what('?s| is) in|show|view|open|check|see|display).{0,20}${CART_WORDS}|my ${CART_WORDS}|${CART_WORDS}\??$|${CART_WORDS}.{0,16}(show|dikhao|kya hai|what hai|mein kya))\b`,
      "i",
    ).test(text) || /^(the )?order list\??$/i.test(text.trim())
  );
}

export function wantsAddToCart(text: string): boolean {
  if (wantsClearCart(text)) return false;
  return (
    new RegExp(String.raw`\b(add|put|daal|dal).{0,40}${CART_WORDS}\b`, "i").test(text) ||
    /\b(add this|add it|add that|put this|put it)\b/i.test(text)
  );
}

export function wantsRemoveFromCart(text: string): boolean {
  if (wantsClearCart(text)) return false;
  return new RegExp(String.raw`\b(remove|delete|take off|hata).{0,40}${CART_WORDS}\b`, "i").test(text);
}

export function wantsCartAction(text: string): boolean {
  return wantsClearCart(text) || wantsViewCart(text) || wantsAddToCart(text) || wantsRemoveFromCart(text);
}

export function isBareDishName(text: string): boolean {
  const dish = mentionedDish(text);
  if (!dish) return false;
  const cleaned = text
    .toLowerCase()
    .replace(/[?!.,]/g, " ")
    .replace(/\b(i|want|to|eat|order|please|get|me|a|an|the|some)\b/g, " ")
    .replace(/^\d+\s+/, "")
    .replace(/^(two|three|one)\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned === dish || cleaned.startsWith(`${dish} `);
}

export function isCatalogueBrowseRequest(text: string, city?: string): boolean {
  const cuisine = mentionedCuisine(text);
  const dish = mentionedDish(text);
  if (wantsCuisineList(text) || wantsDeliveryInfo(text) || wantsInfo(text) || wantsOrderHistory(text) || wantsCartAction(text)) {
    return true;
  }
  if (/\b(cancel|track|where is my order|order status)\b/i.test(text)) {
    return true;
  }
  if (/\b(group menu|what can i add|which dishes|show the dishes|list the dishes)\b/i.test(text)) {
    return true;
  }
  if (city && mentionedRestaurant(text, city)) return true;
  if (namedRestaurantQuery(text)) return true;
  if (wantsList(text) && (cuisine || dish || /\brestaurants?\b/i.test(text) || /\bmenu\b/i.test(text))) return true;
  if (cuisine && !dish) return true;
  if (dish && !wantsOrder(text) && !isBareDishName(text)) return true;
  if (/\b(my profile|my diet|my allergens|help|what can you do)\b/i.test(text)) {
    return true;
  }
  if (/\b(hungry|breakfast|lunch|dinner|recommend|cheap|cheapest|fastest|gluten|sweet)\b/i.test(text)) {
    return true;
  }
  return false;
}

const DISH_FAMILIES = new Set([
  "dosa",
  "biryani",
  "noodles",
  "paneer",
  "rice",
  "idli",
  "thali",
  "paratha",
  "curry",
  "fried rice",
]);

export function dishNameMatchesMention(dishName: string, mention: string): boolean {
  const base = dishBaseName(dishName);
  const needle = mention.toLowerCase().trim();
  if (base === needle || base.startsWith(`${needle} `)) return true;
  if (needle === "chicken biryani") return base.includes("chicken") && base.includes("biryani");
  if (needle === "mutton biryani") return base.includes("mutton") && base.includes("biryani");
  if (needle === "egg biryani") return base.includes("egg") && base.includes("biryani");
  if (DISH_FAMILIES.has(needle) && base.includes(needle)) return true;
  const tokens = needle.split(/\s+/).filter((token) => token.length > 2);
  return tokens.length > 1 && tokens.every((token) => base.includes(token)) && base.startsWith(tokens[0]);
}
