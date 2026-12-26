import crypto from "node:crypto";
import { mentionedCuisine } from "./catalogueQuery.ts";
import { getDb, rowToDish, rowToRestaurant } from "./db.ts";
import { etaMinutes, travelMinutes } from "./eta.ts";
import { assertDishSafe, dishIsSafe, sanitizeCatalogueText } from "./guardrails.ts";
import { correctCatalogueTypos } from "./typos.ts";
import {
  AppError,
  type CartView,
  type Dish,
  type OrderStatus,
  type Restaurant,
  type User,
} from "./types.ts";

const DELIVERY_FEE = 29;
const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const HIGH_VALUE_LIMIT = 2000;
const STATUS_FLOW: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

function nowIso(): string {
  return new Date().toISOString();
}

export function getRestaurant(id: string): Restaurant {
  const row = getDb().prepare("SELECT * FROM restaurants WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new AppError(404, "RESTAURANT_NOT_FOUND", `Restaurant ${id} was not found.`);
  return rowToRestaurant(row);
}

export function getDish(id: string): Dish {
  const row = getDb().prepare("SELECT * FROM dishes WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new AppError(404, "DISH_NOT_FOUND", `Dish ${id} was not found.`);
  return rowToDish(row);
}

function restaurantEta(restaurant: Restaurant, user: User, prepMinutes = 15): number {
  return etaMinutes(prepMinutes, restaurant.lat, restaurant.lng, user.lat, user.lng);
}

function parseSearchQuery(query?: string): {
  leftover: string;
  wantsJain: boolean;
  wantsGlutenFree: boolean;
  wantsVeg: boolean;
} {
  const raw = query?.trim().toLowerCase() ?? "";
  const wantsJain = /\bjain\b/.test(raw);
  const wantsGlutenFree = /\bgluten[\s-]*free\b|\bno gluten\b|\bwithout gluten\b/.test(raw);
  const wantsVeg = /\b(veg|vegetarian)\b/.test(raw);
  const fillers = new Set([
    "jain",
    "gluten",
    "free",
    "gluten-free",
    "veg",
    "vegetarian",
    "lunch",
    "dinner",
    "light",
    "food",
    "meal",
    "please",
    "get",
    "me",
    "a",
    "the",
    "some",
  ]);
  const leftover = raw
    .split(/[^a-z0-9]+/)
    .filter((token) => token && !fillers.has(token))
    .join(" ");
  return { leftover, wantsJain, wantsGlutenFree, wantsVeg };
}

export function searchRestaurants(
  user: User,
  filters: {
    query?: string;
    cuisine?: string;
    veg?: boolean;
    jain?: boolean;
    gluten_free?: boolean;
    max_price?: number;
    min_rating?: number;
    max_eta_minutes?: number;
    open_only?: boolean;
    city?: string;
  } = {},
) {
  const city = filters.city ?? user.city;
  const rows = getDb()
    .prepare("SELECT * FROM restaurants WHERE city = ?")
    .all(city) as Record<string, unknown>[];
  const parsed = parseSearchQuery(filters.query);
  const query = parsed.leftover;
  const wantsJain = Boolean(filters.jain || parsed.wantsJain || user.diet === "jain");
  const wantsGlutenFree = Boolean(filters.gluten_free || parsed.wantsGlutenFree);
  const wantsVeg = Boolean(filters.veg || parsed.wantsVeg || user.diet === "veg" || user.diet === "jain");
  const results = [];

  for (const row of rows) {
    const restaurant = rowToRestaurant(row);
    if (filters.open_only !== false && !restaurant.is_open) continue;
    if (filters.cuisine && restaurant.cuisine.toLowerCase() !== filters.cuisine.toLowerCase()) continue;
    if (filters.min_rating != null && restaurant.rating < filters.min_rating) continue;

    const dishes = (
      getDb().prepare("SELECT * FROM dishes WHERE restaurant_id = ?").all(restaurant.id) as Record<
        string,
        unknown
      >[]
    ).map(rowToDish);

    const matchingDishes = dishes.filter((dish) => {
      if (wantsVeg && dish.veg_type !== "veg") return false;
      if (wantsJain && !dish.jain_friendly) return false;
      if (wantsGlutenFree && dish.allergens.includes("gluten")) return false;
      if (filters.max_price != null && dish.price > filters.max_price) return false;
      if (query) {
        const hay = `${restaurant.name} ${restaurant.cuisine} ${dish.name}`.toLowerCase();
        const tokens = query.split(/\s+/).filter(Boolean);
        const tokenHit = tokens.length > 1 && tokens.every((token) => hay.includes(token));
        if (!hay.includes(query) && !tokenHit && !restaurant.name.toLowerCase().includes(query)) return false;
      }
      return dishIsSafe(user, dish);
    });

    if (query) {
      const queryTokens = query.split(/\s+/).filter(Boolean);
      const restaurantHit =
        restaurant.name.toLowerCase() === query ||
        (queryTokens.length >= 2 &&
          (restaurant.name.toLowerCase().includes(query) || restaurant.cuisine.toLowerCase().includes(query)));
      if (!restaurantHit && matchingDishes.length === 0) continue;
    } else if ((wantsVeg || wantsJain || wantsGlutenFree || filters.max_price != null) && matchingDishes.length === 0) {
      continue;
    }

    const prep = matchingDishes.length
      ? Math.min(...matchingDishes.map((dish) => dish.prep_minutes))
      : Math.min(...dishes.map((dish) => dish.prep_minutes));
    const eta = restaurantEta(restaurant, user, prep);
    if (filters.max_eta_minutes != null && eta > filters.max_eta_minutes) continue;

    results.push({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitizeCatalogueText(restaurant.description),
      description_untrusted: true,
      rating: restaurant.rating,
      open_hours: restaurant.open_hours,
      is_open: restaurant.is_open,
      price_band: restaurant.price_band,
      eta_minutes: eta,
      travel_minutes: travelMinutes(restaurant.lat, restaurant.lng, user.lat, user.lng),
      matching_dish_count: matchingDishes.length,
      sample_dishes: matchingDishes.slice(0, 3).map((dish) => ({
        id: dish.id,
        name: dish.name,
        price: dish.price,
        veg_type: dish.veg_type,
        spice_level: dish.spice_level,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens,
      })),
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);
  return { city, count: results.length, restaurants: results };
}

const CUISINE_NAMES = [
  "Biryani",
  "Chinese",
  "Desserts",
  "Healthy",
  "North Indian",
  "Seafood",
  "South Indian",
  "Street Food",
] as const;

function queryCuisine(query: string): string | null {
  const lower = query.trim().toLowerCase();
  if (!lower) return null;
  const exact = CUISINE_NAMES.find((cuisine) => cuisine.toLowerCase() === lower);
  if (exact) return exact;
  return mentionedCuisine(query);
}

function dishNameMatchesQuery(needle: string, dishName: string, dishId: string) {
  if (!needle) return true;
  if (dishId.toLowerCase() === needle) return true;
  const dish = dishName.toLowerCase();
  if (dish.includes(needle)) return true;
  const tokens = needle.split(/\s+/).filter(Boolean);
  return tokens.length > 1 && tokens.every((token) => dish.includes(token));
}

function restaurantLookupMatches(needle: string, restaurantName: string) {
  const name = restaurantName.toLowerCase();
  if (!needle || needle.length < 3) return false;
  if (name === needle) return true;
  if (/\d/.test(needle) && name.includes(needle)) return true;
  const tokens = needle.split(/\s+/).filter(Boolean);
  return tokens.length >= 2 && (name.includes(needle) || tokens.every((token) => name.includes(token)));
}

function dishQueryMatches(needle: string, dishName: string, restaurantName: string, cuisine: string, dishId: string) {
  if (dishNameMatchesQuery(needle, dishName, dishId)) return true;
  if (!needle) return true;
  const cuisineName = cuisine.toLowerCase();
  return restaurantLookupMatches(needle, restaurantName) || cuisineName === needle || (needle.length >= 4 && cuisineName.includes(needle));
}

function pickBrowseDishes<T extends { cuisine: string }>(dishes: T[], limit: number): T[] {
  const buckets = new Map<string, T[]>();
  for (const dish of dishes) {
    const list = buckets.get(dish.cuisine) ?? [];
    list.push(dish);
    buckets.set(dish.cuisine, list);
  }
  const picked: T[] = [];
  let added = true;
  while (picked.length < limit && added) {
    added = false;
    for (const list of buckets.values()) {
      const next = list.shift();
      if (!next) continue;
      picked.push(next);
      added = true;
      if (picked.length >= limit) break;
    }
  }
  return picked;
}

export function searchDishes(
  user: User,
  query: string,
  filters: { restaurant_id?: string; limit?: number } = {},
) {
  const corrected = correctCatalogueTypos(query.trim());
  const needle = corrected.toLowerCase();
  const cuisine = queryCuisine(corrected);
  const unlimited = filters.limit === 0;
  const limit = unlimited ? Number.POSITIVE_INFINITY : Math.min(Math.max(filters.limit ?? 12, 1), 30);
  const restaurants = (
    getDb().prepare("SELECT * FROM restaurants WHERE city = ?").all(user.city) as Record<string, unknown>[]
  ).map(rowToRestaurant);
  const dishes: Array<{
    id: string;
    name: string;
    price: number;
    veg_type: string;
    spice_level: number;
    restaurant_id: string;
    restaurant_name: string;
    cuisine: string;
    rating: number;
  }> = [];

  const openRestaurants = restaurants.filter(
    (restaurant) => restaurant.is_open && (!filters.restaurant_id || restaurant.id === filters.restaurant_id),
  );
  for (const restaurant of openRestaurants) {
    const rows = (
      getDb().prepare("SELECT * FROM dishes WHERE restaurant_id = ?").all(restaurant.id) as Record<string, unknown>[]
    ).map(rowToDish);
    for (const dish of rows) {
      if (!dishIsSafe(user, dish)) continue;
      dishes.push({
        id: dish.id,
        name: dish.name,
        price: dish.price,
        veg_type: dish.veg_type,
        spice_level: dish.spice_level,
        restaurant_id: restaurant.id,
        restaurant_name: restaurant.name,
        cuisine: restaurant.cuisine,
        rating: dish.rating,
      });
    }
  }

  dishes.sort((a, b) => b.rating - a.rating || a.price - b.price || a.name.localeCompare(b.name));
  let matched = dishes;
  if (needle) {
    const named = dishes.filter((dish) => dishNameMatchesQuery(needle, dish.name, dish.id));
    if (named.length) matched = named;
    else if (cuisine) matched = dishes.filter((dish) => dish.cuisine === cuisine);
    else {
      matched = dishes.filter((dish) =>
        dishQueryMatches(needle, dish.name, dish.restaurant_name, dish.cuisine, dish.id),
      );
    }
  }
  const listed = !needle && !filters.restaurant_id ? pickBrowseDishes(matched, limit) : matched.slice(0, limit);
  return {
    query: query.trim(),
    count: matched.length,
    dishes: listed,
    cuisines: [...new Set(openRestaurants.map((restaurant) => restaurant.cuisine))].sort(),
  };
}

export function getMenu(
  user: User,
  restaurantId: string,
  filters: { veg?: boolean; safe_only?: boolean; jain?: boolean; gluten_free?: boolean } = {},
) {
  const restaurant = getRestaurant(restaurantId);
  if (restaurant.city !== user.city) {
    throw new AppError(409, "CITY_MISMATCH", `${restaurant.name} is in ${restaurant.city}, not ${user.city}.`);
  }
  const dishes = (
    getDb().prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY id").all(restaurantId) as Record<
      string,
      unknown
    >[]
  ).map(rowToDish);

  const travel = travelMinutes(restaurant.lat, restaurant.lng, user.lat, user.lng);
  const items = dishes
    .filter((dish) => (filters.veg || user.diet === "veg" || user.diet === "jain" ? dish.veg_type === "veg" : true))
    .filter((dish) => (filters.jain || user.diet === "jain" ? dish.jain_friendly : true))
    .filter((dish) => (filters.gluten_free ? !dish.allergens.includes("gluten") : true))
    .filter((dish) => (filters.safe_only ? dishIsSafe(user, dish) : true))
    .map((dish) => ({
      id: dish.id,
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      price: dish.price,
      prep_minutes: dish.prep_minutes,
      rating: dish.rating,
      eta_minutes: dish.prep_minutes + travel,
      safe_for_user: dishIsSafe(user, dish),
    }));

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitizeCatalogueText(restaurant.description),
      description_untrusted: true,
      rating: restaurant.rating,
      open_hours: restaurant.open_hours,
      is_open: restaurant.is_open,
      price_band: restaurant.price_band,
      travel_minutes: travel,
    },
    dishes: items,
  };
}

function ensureCart(userId: string): void {
  const row = getDb().prepare("SELECT user_id FROM carts WHERE user_id = ?").get(userId);
  if (!row) {
    getDb()
      .prepare("INSERT INTO carts (user_id, restaurant_id, updated_at) VALUES (?, NULL, ?)")
      .run(userId, nowIso());
  }
}

function invalidateConfirmations(userId: string): void {
  getDb().prepare("UPDATE confirmations SET used = 1 WHERE user_id = ? AND used = 0").run(userId);
}

export function viewCart(user: User): CartView {
  ensureCart(user.id);
  const cart = getDb().prepare("SELECT * FROM carts WHERE user_id = ?").get(user.id) as {
    restaurant_id: string | null;
  };
  const items = getDb()
    .prepare(
      `SELECT ci.dish_id, ci.quantity, d.* FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id WHERE ci.user_id = ?`,
    )
    .all(user.id) as Record<string, unknown>[];

  const viewItems = items.map((row) => {
    const dish = rowToDish(row);
    const quantity = Number(row.quantity);
    return {
      dish_id: dish.id,
      name: dish.name,
      quantity,
      unit_price: dish.price,
      line_total: dish.price * quantity,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      prep_minutes: dish.prep_minutes,
    };
  });

  const subtotal = viewItems.reduce((sum, item) => sum + item.line_total, 0);
  const delivery_fee = viewItems.length ? DELIVERY_FEE : 0;
  let eta: number | null = null;
  let restaurantName: string | null = null;
  if (cart.restaurant_id && viewItems.length) {
    const restaurant = getRestaurant(cart.restaurant_id);
    restaurantName = restaurant.name;
    const prep = Math.max(...viewItems.map((item) => item.prep_minutes));
    eta = restaurantEta(restaurant, user, prep);
  }

  return {
    restaurant_id: cart.restaurant_id,
    restaurant_name: restaurantName,
    items: viewItems,
    item_count: viewItems.reduce((sum, item) => sum + item.quantity, 0),
    subtotal,
    delivery_fee,
    total: subtotal + delivery_fee,
    eta_minutes: eta,
    address: user.address,
    city: user.city,
  };
}

export function addToCart(user: User, dishId: string, quantity = 1): CartView {
  if (!Number.isInteger(quantity) || quantity === 0) {
    throw new AppError(400, "INVALID_QUANTITY", "Quantity must be a non-zero integer.");
  }
  const dish = getDish(dishId);
  const restaurant = getRestaurant(dish.restaurant_id);
  if (restaurant.city !== user.city) {
    throw new AppError(409, "CITY_MISMATCH", `${restaurant.name} does not deliver in ${user.city}.`);
  }
  if (!restaurant.is_open) {
    throw new AppError(409, "RESTAURANT_CLOSED", `${restaurant.name} (${restaurant.id}) is closed and cannot take orders.`);
  }
  if (quantity > 0) assertDishSafe(user, dish);

  ensureCart(user.id);
  const cart = getDb().prepare("SELECT * FROM carts WHERE user_id = ?").get(user.id) as {
    restaurant_id: string | null;
  };
  if (cart.restaurant_id && cart.restaurant_id !== restaurant.id && quantity > 0) {
    throw new AppError(
      409,
      "MIXED_RESTAURANT",
      `Cart already has items from ${cart.restaurant_id}. Clear the cart before ordering from ${restaurant.id}.`,
    );
  }

  const existing = getDb()
    .prepare("SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?")
    .get(user.id, dishId) as { quantity: number } | undefined;
  const nextQty = (existing?.quantity ?? 0) + quantity;
  if (nextQty <= 0) {
    getDb().prepare("DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?").run(user.id, dishId);
  } else if (existing) {
    getDb()
      .prepare("UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?")
      .run(nextQty, user.id, dishId);
  } else {
    getDb()
      .prepare("INSERT INTO cart_items (user_id, dish_id, quantity) VALUES (?, ?, ?)")
      .run(user.id, dishId, nextQty);
  }

  const remaining = getDb()
    .prepare("SELECT COUNT(*) AS n FROM cart_items WHERE user_id = ?")
    .get(user.id) as { n: number };
  getDb()
    .prepare("UPDATE carts SET restaurant_id = ?, updated_at = ? WHERE user_id = ?")
    .run(remaining.n ? restaurant.id : null, nowIso(), user.id);
  invalidateConfirmations(user.id);
  return viewCart(user);
}

export function cartConflictsWithProfile(user: User): string | null {
  const cart = viewCart(user);
  if (!cart.items.length || !cart.restaurant_id) return null;
  const restaurant = getRestaurant(cart.restaurant_id);
  if (restaurant.city !== user.city) return "city";
  for (const item of cart.items) {
    if (!dishIsSafe(user, getDish(item.dish_id))) return "diet";
  }
  return null;
}

export function syncCartToProfile(user: User): { cart: CartView; cleared: boolean; reason: string | null } {
  const reason = cartConflictsWithProfile(user);
  if (!reason) return { cart: viewCart(user), cleared: false, reason: null };
  return { cart: clearCart(user), cleared: true, reason };
}

export function clearCart(user: User): CartView {
  getDb().prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
  getDb()
    .prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE user_id = ?")
    .run(nowIso(), user.id);
  invalidateConfirmations(user.id);
  return viewCart(user);
}

export function setCartQuantity(user: User, dishId: string, quantity: number): CartView {
  const current = getDb()
    .prepare("SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?")
    .get(user.id, dishId) as { quantity: number } | undefined;
  if (!current) throw new AppError(404, "CART_ITEM_NOT_FOUND", `${dishId} is not in the cart.`);
  return addToCart(user, dishId, quantity - current.quantity);
}

function cartHash(user: User): string {
  const cart = viewCart(user);
  const payload = JSON.stringify({
    restaurant_id: cart.restaurant_id,
    items: cart.items.map((item) => [item.dish_id, item.quantity]).sort(),
    total: cart.total,
    address: user.address,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

export function previewOrder(user: User) {
  const cart = viewCart(user);
  if (!cart.items.length || !cart.restaurant_id) {
    throw new AppError(409, "EMPTY_CART", "Cart is empty.");
  }
  const restaurant = getRestaurant(cart.restaurant_id);
  if (!restaurant.is_open) {
    throw new AppError(409, "RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders.`);
  }
  for (const item of cart.items) {
    assertDishSafe(user, getDish(item.dish_id));
  }

  const confirmationId = `conf_${crypto.randomBytes(24).toString("hex")}`;
  const expiresAt = Date.now() + CONFIRMATION_TTL_MS;
  getDb()
    .prepare(
      `INSERT INTO confirmations (id, user_id, cart_hash, total, expires_at, used, high_value_attempts, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
    )
    .run(confirmationId, user.id, cartHash(user), cart.total, expiresAt, nowIso());

  return {
    confirmation_id: confirmationId,
    expires_at: new Date(expiresAt).toISOString(),
    expires_in_seconds: Math.floor(CONFIRMATION_TTL_MS / 1000),
    requires_high_value_reconfirm: cart.total > HIGH_VALUE_LIMIT,
    high_value_limit: HIGH_VALUE_LIMIT,
    cart,
    delivery_address: user.address,
    city: user.city,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    message:
      cart.total > HIGH_VALUE_LIMIT
        ? `Total ₹${cart.total} is above ₹${HIGH_VALUE_LIMIT}. Ask the user to confirm again before placing.`
        : "Show this preview to the user and wait for an explicit yes before place_order.",
  };
}

export function placeOrder(
  user: User,
  confirmationId: string | undefined,
  reconfirmHighValue = false,
) {
  if (!confirmationId) {
    throw new AppError(400, "CONFIRMATION_REQUIRED", "place_order requires a confirmation_id from preview_order.");
  }
  const row = getDb()
    .prepare("SELECT * FROM confirmations WHERE id = ?")
    .get(confirmationId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new AppError(409, "INVALID_CONFIRMATION", "Unknown confirmation id.");
  }
  if (String(row.user_id) !== user.id) {
    throw new AppError(403, "CONFIRMATION_USER_MISMATCH", "This confirmation id belongs to another user.");
  }
  if (Number(row.used) === 1) {
    throw new AppError(409, "CONFIRMATION_USED", "This confirmation id has already been used or invalidated.");
  }
  if (Date.now() > Number(row.expires_at)) {
    throw new AppError(409, "CONFIRMATION_EXPIRED", "This confirmation id has expired. Call preview_order again.");
  }
  if (String(row.cart_hash) !== cartHash(user)) {
    throw new AppError(409, "CART_CHANGED", "The cart changed after preview. Call preview_order again.");
  }

  const cart = viewCart(user);
  if (!cart.items.length || !cart.restaurant_id) {
    throw new AppError(409, "EMPTY_CART", "Cart is empty.");
  }
  const restaurant = getRestaurant(cart.restaurant_id);
  if (!restaurant.is_open) {
    throw new AppError(409, "RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders.`);
  }
  for (const item of cart.items) assertDishSafe(user, getDish(item.dish_id));

  if (cart.total > HIGH_VALUE_LIMIT && !reconfirmHighValue) {
    getDb()
      .prepare("UPDATE confirmations SET high_value_attempts = high_value_attempts + 1 WHERE id = ?")
      .run(confirmationId);
    throw new AppError(
      409,
      "HIGH_VALUE_RECONFIRM_REQUIRED",
      `Cart total ₹${cart.total} is above ₹${HIGH_VALUE_LIMIT}. Ask the user again, then call place_order with reconfirm_high_value=true.`,
    );
  }

  const orderId = `ORD-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const created = nowIso();
  getDb().exec("BEGIN");
  try {
    getDb()
      .prepare(
        `INSERT INTO orders (id, user_id, restaurant_id, status, address, city, lat, lng, subtotal, delivery_fee, total, eta_minutes, confirmation_id, created_at, updated_at)
         VALUES (?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        orderId,
        user.id,
        restaurant.id,
        user.address,
        user.city,
        user.lat,
        user.lng,
        cart.subtotal,
        cart.delivery_fee,
        cart.total,
        cart.eta_minutes ?? 30,
        confirmationId,
        created,
        created,
      );
    const insertItem = getDb().prepare(
      "INSERT INTO order_items (order_id, dish_id, name, quantity, unit_price) VALUES (?, ?, ?, ?, ?)",
    );
    for (const item of cart.items) {
      insertItem.run(orderId, item.dish_id, item.name, item.quantity, item.unit_price);
    }
    getDb()
      .prepare("INSERT INTO order_events (order_id, status, at) VALUES (?, 'PLACED', ?)")
      .run(orderId, created);
    getDb().prepare("UPDATE confirmations SET used = 1 WHERE id = ?").run(confirmationId);
    getDb().prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
    getDb()
      .prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE user_id = ?")
      .run(created, user.id);

    const last = cart.items[cart.items.length - 1];
    getDb()
      .prepare(
        `INSERT INTO preference_memory (user_id, last_restaurant_id, last_dish_id, last_dish_name, order_count)
         VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(user_id) DO UPDATE SET
           last_restaurant_id = excluded.last_restaurant_id,
           last_dish_id = excluded.last_dish_id,
           last_dish_name = excluded.last_dish_name,
           order_count = preference_memory.order_count + 1`,
      )
      .run(user.id, restaurant.id, last.dish_id, last.name);
    getDb().exec("COMMIT");
  } catch (error) {
    getDb().exec("ROLLBACK");
    throw error;
  }

  return trackOrder(user, orderId);
}

function loadOrder(user: User, orderId: string) {
  const row = getDb().prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new AppError(404, "ORDER_NOT_FOUND", `Order ${orderId} was not found.`);
  if (String(row.user_id) !== user.id) {
    throw new AppError(403, "ORDER_FORBIDDEN", "You cannot access another user's order.");
  }
  return row;
}

const TIMELINE_STEPS: Array<{ status: OrderStatus; label: string }> = [
  { status: "PLACED", label: "Order placed" },
  { status: "ACCEPTED", label: "Restaurant accepted" },
  { status: "PREPARING", label: "Kitchen preparing" },
  { status: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { status: "DELIVERED", label: "Delivered" },
];

function orderPrepMinutes(orderId: string): number {
  const rows = getDb()
    .prepare(
      `SELECT d.prep_minutes AS prep_minutes
       FROM order_items oi
       JOIN dishes d ON d.id = oi.dish_id
       WHERE oi.order_id = ?`,
    )
    .all(orderId) as Array<{ prep_minutes: number }>;
  if (!rows.length) return 18;
  return Math.max(...rows.map((row) => Number(row.prep_minutes) || 18));
}

export const SIM_MS_PER_MINUTE = 1000;

export function orderTimelinePlan(createdAt: string, etaMinutes: number, prepMinutes: number) {
  const created = Date.parse(createdAt);
  const acceptMin = 2;
  const preparingMin = 4;
  const outMin = Math.max(prepMinutes, 12);
  const deliveredMin = Math.max(etaMinutes, outMin + 8);
  const offsets: Record<string, number> = {
    PLACED: 0,
    ACCEPTED: acceptMin,
    PREPARING: preparingMin,
    OUT_FOR_DELIVERY: outMin,
    DELIVERED: deliveredMin,
  };
  return TIMELINE_STEPS.map((step) => ({
    status: step.status,
    label: step.label,
    expected_at: new Date(created + offsets[step.status] * 60_000).toISOString(),
    offset_minutes: offsets[step.status],
  }));
}

function buildTimeline(
  status: string,
  createdAt: string,
  etaMinutes: number,
  prepMinutes: number,
  events: Array<{ status: string; at: string }>,
) {
  const plan = orderTimelinePlan(createdAt, etaMinutes, prepMinutes);
  const eventMap = new Map(events.map((event) => [event.status, event.at]));
  const currentIndex = plan.findIndex((step) => step.status === status);
  return plan.map((step, index) => {
    const actual = eventMap.get(step.status) ?? null;
    const done = Boolean(actual) || (status === "CANCELLED" ? false : currentIndex >= index);
    return {
      status: step.status,
      label: step.label,
      expected_at: step.expected_at,
      at: actual,
      done: status === "CANCELLED" ? Boolean(actual) : done,
      current: step.status === status,
    };
  });
}

export function trackOrder(user: User, orderId: string) {
  const row = loadOrder(user, orderId);
  const items = getDb()
    .prepare("SELECT dish_id, name, quantity, unit_price FROM order_items WHERE order_id = ?")
    .all(orderId);
  const events = getDb()
    .prepare("SELECT status, at FROM order_events WHERE order_id = ? ORDER BY id")
    .all(orderId) as Array<{ status: string; at: string }>;
  const restaurant = getRestaurant(String(row.restaurant_id));
  const etaMinutes = Number(row.eta_minutes);
  const prepMinutes = orderPrepMinutes(orderId);
  const createdAt = String(row.created_at);
  const status = String(row.status);
  return {
    order_id: String(row.id),
    status,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    address: String(row.address),
    city: String(row.city),
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    total: Number(row.total),
    eta_minutes: etaMinutes,
    prep_minutes: prepMinutes,
    items,
    events,
    timeline: buildTimeline(status, createdAt, etaMinutes, prepMinutes, events),
    created_at: createdAt,
    updated_at: String(row.updated_at),
  };
}

export function listOrders(user: User) {
  const rows = getDb()
    .prepare("SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC")
    .all(user.id) as { id: string }[];
  return rows.map((row) => trackOrder(user, row.id));
}

export function orderHistory(user: User, limit = 50) {
  const capped = Math.max(1, Math.min(Number(limit) || 50, 100));
  const orders = listOrders(user).slice(0, capped);
  return {
    count: orders.length,
    orders: orders.map((order) => ({
      order_id: order.order_id,
      status: order.status,
      restaurant_id: order.restaurant_id,
      restaurant_name: order.restaurant_name,
      items: order.items,
      subtotal: order.subtotal,
      delivery_fee: order.delivery_fee,
      total: order.total,
      address: order.address,
      city: order.city,
      eta_minutes: order.eta_minutes,
      created_at: order.created_at,
      updated_at: order.updated_at,
    })),
  };
}

export function cancelOrder(user: User, orderId: string) {
  const row = loadOrder(user, orderId);
  const status = String(row.status) as OrderStatus;
  if (status === "CANCELLED") {
    throw new AppError(409, "ALREADY_CANCELLED", "Order is already cancelled.");
  }
  if (status === "OUT_FOR_DELIVERY" || status === "DELIVERED") {
    throw new AppError(409, "CANCEL_TOO_LATE", `Cannot cancel an order that is ${status}.`);
  }
  const updated = nowIso();
  getDb()
    .prepare("UPDATE orders SET status = 'CANCELLED', updated_at = ? WHERE id = ?")
    .run(updated, orderId);
  getDb()
    .prepare("INSERT INTO order_events (order_id, status, at) VALUES (?, 'CANCELLED', ?)")
    .run(orderId, updated);
  return trackOrder(user, orderId);
}

export function advanceOrders(): number {
  const rows = getDb()
    .prepare("SELECT id, status, created_at, eta_minutes FROM orders WHERE status NOT IN ('DELIVERED', 'CANCELLED')")
    .all() as { id: string; status: OrderStatus; created_at: string; eta_minutes: number }[];
  let changed = 0;
  const now = Date.now();
  for (const row of rows) {
    const plan = orderTimelinePlan(row.created_at, Number(row.eta_minutes), orderPrepMinutes(row.id));
    const elapsedDisplayMin = (now - Date.parse(row.created_at)) / SIM_MS_PER_MINUTE;
    const due = [...plan].reverse().find((step) => step.offset_minutes <= elapsedDisplayMin);
    if (!due) continue;
    const currentIndex = STATUS_FLOW.indexOf(row.status);
    const dueIndex = STATUS_FLOW.indexOf(due.status);
    if (dueIndex <= currentIndex) continue;
    for (let index = currentIndex + 1; index <= dueIndex; index++) {
      const next = STATUS_FLOW[index];
      const step = plan.find((item) => item.status === next);
      const at = step?.expected_at ?? nowIso();
      getDb().prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(next, at, row.id);
      getDb()
        .prepare("INSERT INTO order_events (order_id, status, at) VALUES (?, ?, ?)")
        .run(row.id, next, at);
      changed += 1;
    }
  }
  return changed;
}

export function getPreferenceMemory(user: User) {
  const row = getDb()
    .prepare("SELECT * FROM preference_memory WHERE user_id = ?")
    .get(user.id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    last_restaurant_id: row.last_restaurant_id ? String(row.last_restaurant_id) : null,
    last_dish_id: row.last_dish_id ? String(row.last_dish_id) : null,
    last_dish_name: row.last_dish_name ? String(row.last_dish_name) : null,
    order_count: Number(row.order_count),
  };
}

export function findDishes(
  user: User,
  query: {
    nameIncludes?: string;
    cuisine?: string;
    restaurantName?: string;
    minSpice?: number;
    maxPrice?: number;
    maxEta?: number;
    jain?: boolean;
    veg?: boolean;
    excludeAllergens?: string[];
  },
) {
  const restaurants = searchRestaurants(user, {
    cuisine: query.cuisine,
    query: query.restaurantName,
    open_only: true,
    max_eta_minutes: query.maxEta,
  }).restaurants;

  const hits: Array<Dish & { restaurant_name: string; eta_minutes: number; cuisine: string }> = [];
  for (const restaurant of restaurants) {
    const menu = getMenu(user, restaurant.id, { safe_only: true });
    for (const dish of menu.dishes) {
      if (query.nameIncludes && !dish.name.toLowerCase().includes(query.nameIncludes.toLowerCase())) continue;
      if (query.minSpice != null && dish.spice_level < query.minSpice) continue;
      if (query.maxPrice != null && dish.price > query.maxPrice) continue;
      if (query.maxEta != null && dish.eta_minutes > query.maxEta) continue;
      if (query.jain && !dish.jain_friendly) continue;
      if (query.veg && dish.veg_type !== "veg") continue;
      if (query.excludeAllergens?.some((allergen) => dish.allergens.includes(allergen as never))) continue;
      hits.push({
        ...getDish(dish.id),
        restaurant_name: restaurant.name,
        eta_minutes: dish.eta_minutes,
        cuisine: restaurant.cuisine,
      });
    }
  }
  hits.sort((a, b) => b.rating - a.rating || a.price - b.price);
  return hits;
}

export { HIGH_VALUE_LIMIT, CONFIRMATION_TTL_MS, DELIVERY_FEE };
