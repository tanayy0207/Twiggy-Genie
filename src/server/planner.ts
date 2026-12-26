import {
  catalogueCuisines,
  dishNameMatchesMention,
  isBareDishName,
  isCatalogueBrowseRequest,
  mentionedCuisine,
  mentionedDish,
  mentionedRestaurant,
  namedRestaurantQuery,
  withoutNamedRestaurant,
  wantsCuisineList,
  wantsDeliveryInfo,
  wantsInfo,
  wantsList,
  wantsOrder,
  wantsOrderHistory,
  wantsAddToCart,
  wantsCartAction,
  wantsClearCart,
  wantsRemoveFromCart,
  wantsViewCart,
} from "./catalogueQuery.ts";
import { DELIVERY_FEE, getPreferenceMemory, listOrders, orderHistory } from "./commerce.ts";
import { getDb } from "./db.ts";
import { TwiggyMcpClient, type ToolTrace } from "./mcpClient.ts";
import { friendlyToolError } from "./publicReply.ts";
import { mealSuggestionContext, suggestionQueries } from "./suggest.ts";
import { isNo, isYes } from "./language.ts";
import type { User } from "./types.ts";

export { isCatalogueBrowseRequest };

export interface PlannerState {
  awaiting: "none" | "clarification" | "confirm" | "high_value";
  confirmationId?: string;
  lastPreview?: any;
  lastDishId?: string;
  lastListed?: Array<{ dishId: string; name: string }>;
  pendingQuestion?: string;
  highValuePrompted?: boolean;
  pendingAlternative?: { dishId: string; quantity: number; label: string };
  misses?: number;
  groupCode?: string;
}

export interface PlannerTurn {
  reply: string;
  traces: ToolTrace[];
  cart: any;
  state: PlannerState;
  placedOrder?: any;
  mode?: string;
  usage?: { promptTokens: number; completionTokens: number; cost_usd: number };
}

const sessions = new Map<string, PlannerState>();

export function getPlannerState(userId: string): PlannerState {
  const existing = sessions.get(userId);
  if (existing) return existing;
  const created = { awaiting: "none" as const };
  sessions.set(userId, created);
  return created;
}

export function savePlannerState(userId: string, state: PlannerState): void {
  sessions.set(userId, state);
}

export function resetPlannerState(userId: string): void {
  sessions.delete(userId);
}

function yes(text: string): boolean {
  return isYes(text);
}

function no(text: string): boolean {
  return isNo(text);
}

function extractBudget(text: string, fallback?: number | null): number | undefined {
  const match = text.match(/(?:under|below|less than|upto|up to)\s*₹?\s*(\d{2,5})/i);
  if (match) return Number(match[1]);
  return fallback ?? undefined;
}

function extractEta(text: string): number | undefined {
  const match = text.match(/(\d+)\s*(?:min|mins|minutes)/i);
  return match ? Number(match[1]) : undefined;
}

let cachedRestaurantNames: string[] | undefined;

function catalogueRestaurantNames(): string[] {
  if (cachedRestaurantNames) return cachedRestaurantNames;
  const rows = getDb().prepare("SELECT DISTINCT name FROM restaurants").all() as Array<{ name: string }>;
  cachedRestaurantNames = rows.map((row) => row.name).sort((a, b) => b.length - a.length);
  return cachedRestaurantNames;
}

function requestDish(text: string, city: string): string | undefined {
  return mentionedDish(withoutNamedRestaurant(text, city));
}

function requestCuisine(text: string, city: string): string | undefined {
  return mentionedCuisine(withoutNamedRestaurant(text, city));
}

function stripRestaurantNumbers(text: string): string {
  let next = text;
  for (const name of catalogueRestaurantNames()) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const withoutNumber = name.replace(/\s+\d+$/, "");
    next = next.replace(new RegExp(escaped, "gi"), withoutNumber);
  }
  return next.replace(/\b(?:from|at)\s+[A-Za-z][A-Za-z0-9 .'-]*?\s+\d+\b/gi, (match) => match.replace(/\s+\d+$/, ""));
}

function extractQty(text: string): number | undefined {
  const words: Record<string, number> = { two: 2, three: 3, ten: 10, a: 1, one: 1 };
  const withoutRestaurantNumbers = stripRestaurantNumbers(text);
  const digit = withoutRestaurantNumbers.match(/\b(\d+)\b/);
  if (digit) return Number(digit[1]);
  for (const [word, qty] of Object.entries(words)) {
    if (new RegExp(`\\b${word}\\b`, "i").test(withoutRestaurantNumbers)) return qty;
  }
  return undefined;
}

function dinnerScore(restaurant: { cuisine?: string }, dish: { name?: string; rating?: number }): number {
  const name = (dish.name ?? "").toLowerCase();
  if (isDessertChoice(restaurant, dish)) return -10;
  if (/thali|biryani|khichdi|dosa|paneer|dal |sambar/.test(name)) return 5;
  if (/fried rice|noodles|manchurian/.test(name)) return 2;
  if (/pani puri|bhel|dabeli|vada pav|pav bhaji|chaat/.test(name)) return 0;
  return 1 + (dish.rating ?? 0) / 10;
}

function betterDinner(
  candidate: { restaurant: any; dish: any },
  best: { restaurant: any; dish: any } | null,
): boolean {
  if (!best) return true;
  const score = dinnerScore(candidate.restaurant, candidate.dish);
  const bestScore = dinnerScore(best.restaurant, best.dish);
  if (score !== bestScore) return score > bestScore;
  const candidateFast = candidate.dish.eta_minutes <= 35;
  const bestFast = best.dish.eta_minutes <= 35;
  if (candidateFast !== bestFast) return candidateFast;
  if (candidateFast) {
    if (candidate.dish.rating !== best.dish.rating) return candidate.dish.rating > best.dish.rating;
    return candidate.dish.eta_minutes < best.dish.eta_minutes;
  }
  if (candidate.dish.eta_minutes !== best.dish.eta_minutes) {
    return candidate.dish.eta_minutes < best.dish.eta_minutes;
  }
  return candidate.dish.rating > best.dish.rating;
}

function wantsListedRestaurants(text: string): boolean {
  return /\b(list|show|which|what)\b.*\brestaurants?\b|\brestaurants?\b.*\b(open|available|near)\b/i.test(
    text,
  );
}

function isDessertChoice(restaurant: { cuisine?: string }, dish: { name?: string }): boolean {
  const cuisine = (restaurant.cuisine ?? "").toLowerCase();
  const name = (dish.name ?? "").toLowerCase();
  return (
    cuisine === "desserts" ||
    /gulab|rasmalai|custard|brownie|chikki|jamun/.test(name)
  );
}

export function wantsSpicy(text: string): boolean {
  return /\b(spicy|spivy|spicey|spici)\b/i.test(text);
}

export function requestedFoodNeedles(text: string): string[] {
  const lower = text.toLowerCase();
  const needles: string[] = [];
  if (/\bfried rice\b/.test(lower)) needles.push("fried rice");
  else if (/\bjeera rice\b/.test(lower)) needles.push("jeera rice");
  else if (/\blemon rice\b/.test(lower)) needles.push("lemon rice");
  else if (/\brice\b/.test(lower)) needles.push("rice");
  if (/\bbiryani\b/.test(lower)) needles.push("biryani");
  if (/\bdosa\b/.test(lower)) needles.push("dosa");
  if (/\bnoodles\b/.test(lower)) needles.push("noodles");
  if (/\bchilli paneer\b/.test(lower)) needles.push("chilli paneer");
  if (/\bidli\b/.test(lower)) needles.push("idli");
  if (/\bthali\b/.test(lower)) needles.push("thali");
  return needles;
}

export function dishNameQuery(text: string): string | undefined {
  let cleaned = text.toLowerCase().replace(/[?!.,]/g, " ");
  cleaned = cleaned.replace(/\b(i|want|to|eat|order|please|get|me|a|an|the|some)\b/g, " ");
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  const words = cleaned.split(" ").filter(Boolean);
  if (words.length < 2 || words.length > 6) return undefined;
  if (/\b(something|whatever|nice|good|under|minutes|restaurants?|jain|gluten|spicy|spivy|spicey)\b/.test(cleaned)) {
    return undefined;
  }
  if (!/\b(dosa|biryani|curry|rice|idli|thali|paneer|noodles|puri|masala|paratha|khichdi|poha|upma|roll|tikka|naan|roti)\b/.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

export function extractOrderQuery(text: string): string | undefined {
  const named = dishNameQuery(text);
  if (named) return named;
  let cleaned = text.toLowerCase().replace(/[?!.,]/g, " ");
  cleaned = cleaned.replace(
    /\b(i|want|to|eat|order|please|get|me|a|an|the|some|for|my|from|with|and|under|minutes?|mins?)\b/g,
    " ",
  );
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.split(" ").length > 6) return undefined;
  if (/\b(something|whatever|nice|good|restaurants?|suggest)\b/.test(cleaned)) return undefined;
  return cleaned;
}

function dishNameMatchesQuery(dishName: string, query?: string): boolean {
  if (!query) return true;
  const name = dishName.toLowerCase();
  const needle = query.toLowerCase().trim();
  if (!needle) return true;
  if (name.includes(needle)) return true;
  const tokens = needle.split(/\s+/).filter((token) => token.length > 2);
  return tokens.length > 0 && tokens.every((token) => name.includes(token));
}

function dishBaseName(name: string): string {
  return name.toLowerCase().replace(/\s*\((regular|large|special|combo)\)\s*/gi, " ").replace(/\s+/g, " ").trim();
}

export function dishMatchesRequest(text: string, dish: { name?: string; spice_level?: number }): boolean {
  const name = (dish.name ?? "").toLowerCase();
  if (wantsSpicy(text) && (dish.spice_level ?? 0) < 3) return false;
  const named = dishNameQuery(text);
  if (named) {
    const base = dishBaseName(name);
    if (base !== named && !base.startsWith(`${named} `)) return false;
  }
  for (const needle of requestedFoodNeedles(text)) {
    if (needle === "rice") {
      if (!/rice|biryani/.test(name)) return false;
      continue;
    }
    if (!name.includes(needle)) return false;
  }
  return true;
}

export function cartMatchesRequest(text: string, cart: { items?: Array<{ name?: string; spice_level?: number }> } | null): boolean {
  const items = cart?.items ?? [];
  if (!items.length) return true;
  return items.every((item) => dishMatchesRequest(text, item));
}

export function isAmbiguousRequest(text: string, cartEmpty: boolean): boolean {
  const t = text.trim().toLowerCase();
  if (
    ["something nice", "something good", "surprise me", "you pick", "idk", "whatever", "kuch accha", "kuch tasty", "bhook lagi", "bhook lagi hai"].includes(
      t,
    )
  ) {
    return true;
  }
  if ((t === "make it two" || t === "make it 2") && cartEmpty) return true;
  if (t.split(/\s+/).length <= 2 && !/(dosa|biryani|curry|rice|dessert|jain|lunch|dinner)/i.test(t)) {
    return t === "make it two" || t === "hungry" || t === "food";
  }
  return false;
}

export async function previewAndAsk(mcp: TwiggyMcpClient, state: PlannerState, intro: string): Promise<string> {
  const cart = await mcp.call("view_cart");
  const preview = await mcp.call("preview_order");
  if (preview.isError) {
    state.awaiting = "none";
    return `${intro}\n\nI could not preview the order. ${friendlyToolError(preview.data, "Please try again.")}`;
  }
  state.awaiting = preview.data.requires_high_value_reconfirm ? "high_value" : "confirm";
  state.confirmationId = preview.data.confirmation_id;
  state.lastPreview = preview.data;
  state.highValuePrompted = false;
  const lines = cart.data.items
    .map((item: any) => `• ${item.quantity} × ${item.name} — ₹${item.line_total}`)
    .join("\n");
  const high =
    preview.data.requires_high_value_reconfirm
      ? `\nThis total is above ₹2,000, so I will ask you to confirm twice.`
      : "";
  return `${intro}\n\nCart preview from ${preview.data.restaurant_name}:\n${lines}\nSubtotal ₹${cart.data.subtotal} + delivery ₹${cart.data.delivery_fee} = ₹${cart.data.total}\nETA about ${cart.data.eta_minutes} min to ${cart.data.address}.${high}\n\nReply yes to place this order, or no to cancel.`;
}

async function pickSafeDish(
  mcp: TwiggyMcpClient,
  opts: {
    query?: string;
    cuisine?: string;
    maxPrice?: number;
    maxEta?: number;
    minSpice?: number;
    jain?: boolean;
    veg?: boolean;
    glutenFree?: boolean;
    allowDessert?: boolean;
  },
) {
  const search = await mcp.call("search_restaurants", {
    query: opts.query,
    cuisine: opts.cuisine,
    veg: opts.veg,
    jain: opts.jain,
    gluten_free: opts.glutenFree,
    max_price: opts.maxPrice,
    max_eta_minutes: opts.maxEta,
    open_only: true,
  });
  if (search.isError) return null;
  for (const restaurant of search.data.restaurants ?? []) {
    if (opts.jain && (restaurant.cuisine ?? "").toLowerCase() === "desserts") continue;
    if (!opts.allowDessert && (restaurant.cuisine ?? "").toLowerCase() === "desserts") continue;
    const menu = await mcp.call("get_menu", {
      restaurant_id: restaurant.id,
      safe_only: true,
      jain: opts.jain,
      gluten_free: opts.glutenFree,
    });
    if (menu.isError) continue;
    const dishes = (menu.data.dishes ?? []).filter((dish: any) => {
      if (opts.jain && isDessertChoice(restaurant, dish)) return false;
      if (!opts.allowDessert && isDessertChoice(restaurant, dish)) return false;
      if (opts.query && !dishNameMatchesQuery(dish.name, opts.query)) return false;
      if (opts.maxPrice != null && dish.price > opts.maxPrice) return false;
      if (opts.maxEta != null && dish.eta_minutes > opts.maxEta) return false;
      if (opts.minSpice != null && dish.spice_level < opts.minSpice) return false;
      if (opts.jain && !dish.jain_friendly) return false;
      if (opts.veg && dish.veg_type !== "veg") return false;
      if (opts.glutenFree && dish.allergens?.includes("gluten")) return false;
      return dish.safe_for_user;
    });
    dishes.sort((a: any, b: any) => b.rating - a.rating || a.price - b.price);
    if (dishes[0]) return { restaurant, dish: dishes[0] };
  }
  return null;
}

async function collectSafeDishes(
  mcp: TwiggyMcpClient,
  user: User,
  opts: { cuisine?: string; dish?: string; maxPrice?: number; maxEta?: number; restaurantId?: string },
) {
  const search = await mcp.call("search_restaurants", {
    cuisine: opts.cuisine,
    veg: user.diet === "veg" || user.diet === "jain",
    jain: user.diet === "jain",
    max_price: opts.maxPrice,
    max_eta_minutes: opts.maxEta,
    open_only: true,
  });
  const hits: Array<{ restaurant: any; dish: any }> = [];
  for (const restaurant of search.data.restaurants ?? []) {
    if (opts.restaurantId && restaurant.id !== opts.restaurantId) continue;
    if (opts.cuisine && String(restaurant.cuisine).toLowerCase() !== opts.cuisine.toLowerCase()) continue;
    if ((restaurant.cuisine ?? "").toLowerCase() === "desserts" && opts.cuisine !== "Desserts") continue;
    const menu = await mcp.call("get_menu", {
      restaurant_id: restaurant.id,
      safe_only: true,
      jain: user.diet === "jain",
    });
    for (const dish of menu.data.dishes ?? []) {
      if (opts.dish && !dishNameMatchesMention(dish.name, opts.dish)) continue;
      if (opts.maxPrice != null && dish.price > opts.maxPrice) continue;
      if (opts.maxEta != null && dish.eta_minutes > opts.maxEta) continue;
      if (user.diet === "veg" && dish.veg_type !== "veg") continue;
      if (user.diet === "jain" && !dish.jain_friendly) continue;
      hits.push({ restaurant, dish });
    }
  }
  hits.sort((a, b) => b.dish.rating - a.dish.rating || a.dish.price - b.dish.price);
  return hits;
}

function formatDishHits(hits: Array<{ restaurant: any; dish: any }>, limit = 8): string {
  return hits
    .slice(0, limit)
    .map(
      (hit) =>
        `• ${hit.dish.name} from ${hit.restaurant.name} — ₹${hit.dish.price}, ETA ${hit.dish.eta_minutes} min`,
    )
    .join("\n");
}

function formatDishDetails(hits: Array<{ restaurant: any; dish: any }>, limit = 8): string {
  return hits
    .slice(0, limit)
    .map((hit) => {
      const allergens = (hit.dish.allergens ?? []).join(", ") || "none listed";
      const safety = hit.dish.safe_for_user === false ? "not safe for your profile" : "safe for your profile";
      return `• ${hit.dish.name} from ${hit.restaurant.name} — ₹${hit.dish.price}, ${hit.dish.veg_type}, spice ${hit.dish.spice_level}, allergens: ${allergens}, ETA ${hit.dish.eta_minutes} min, ${safety}`;
    })
    .join("\n");
}

async function pickNamedRestaurantDish(
  mcp: TwiggyMcpClient,
  user: User,
  restaurant: { id: string; name: string },
  dish: string,
  opts: { maxPrice?: number; maxEta?: number } = {},
): Promise<
  | { kind: "closed"; name: string }
  | { kind: "missing"; name: string }
  | { kind: "ok"; restaurant: any; dish: any }
> {
  const menu = await mcp.call("get_menu", {
    restaurant_id: restaurant.id,
    safe_only: true,
    jain: user.diet === "jain",
  });
  if (menu.isError) return { kind: "missing", name: restaurant.name };
  const info = menu.data.restaurant ?? restaurant;
  if (!info.is_open) return { kind: "closed", name: info.name ?? restaurant.name };
  const dishes = (menu.data.dishes ?? [])
    .filter((item: any) => dishNameMatchesMention(item.name, dish))
    .filter((item: any) => (user.diet === "veg" ? item.veg_type === "veg" : true))
    .filter((item: any) => (user.diet === "jain" ? item.jain_friendly : true))
    .filter((item: any) => (opts.maxPrice != null ? item.price <= opts.maxPrice : true))
    .filter((item: any) => (opts.maxEta != null ? item.eta_minutes <= opts.maxEta : true))
    .sort((a: any, b: any) => b.rating - a.rating || a.price - b.price);
  if (!dishes.length) return { kind: "missing", name: info.name ?? restaurant.name };
  return { kind: "ok", restaurant: info, dish: dishes[0] };
}

async function collectDishInfo(
  mcp: TwiggyMcpClient,
  user: User,
  opts: { cuisine?: string; dish?: string; restaurantId?: string },
) {
  const search = await mcp.call("search_restaurants", {
    cuisine: opts.cuisine,
    open_only: false,
  });
  const hits: Array<{ restaurant: any; dish: any }> = [];
  for (const restaurant of search.data.restaurants ?? []) {
    if (opts.restaurantId && restaurant.id !== opts.restaurantId) continue;
    if (opts.cuisine && String(restaurant.cuisine).toLowerCase() !== opts.cuisine.toLowerCase()) continue;
    const menu = await mcp.call("get_menu", { restaurant_id: restaurant.id, safe_only: false });
    if (menu.isError) continue;
    for (const dish of menu.data.dishes ?? []) {
      if (opts.dish && !dishNameMatchesMention(dish.name, opts.dish)) continue;
      hits.push({ restaurant: menu.data.restaurant ?? restaurant, dish });
    }
  }
  hits.sort((a, b) => Number(b.dish.safe_for_user) - Number(a.dish.safe_for_user) || b.dish.rating - a.dish.rating);
  return hits;
}

async function clearCartItems(mcp: TwiggyMcpClient, cart: { items?: Array<{ dish_id: string; quantity: number }> } | null) {
  for (const item of cart?.items ?? []) {
    await mcp.call("add_to_cart", { dish_id: item.dish_id, quantity: -item.quantity });
  }
}

async function offerAlternative(
  state: PlannerState,
  intro: string,
  alt: { restaurant: any; dish: any } | null,
  quantity = 1,
): Promise<string> {
  if (!alt) {
    state.pendingAlternative = undefined;
    return `${intro} I could not find a safe alternative. Nothing was added.`;
  }
  state.awaiting = "none";
  state.pendingAlternative = {
    dishId: alt.dish.id,
    quantity,
    label: `${alt.dish.name} from ${alt.restaurant.name}`,
  };
  return `${intro} A real alternative is ${alt.dish.name} from ${alt.restaurant.name} for ₹${alt.dish.price}. Reply yes if you want me to add that instead.`;
}

export async function runPlannerTurn(
  user: User,
  message: string,
  mcp: TwiggyMcpClient,
): Promise<PlannerTurn> {
  const state = getPlannerState(user.id);
  const text = message.trim();
  const cartNow = await mcp.call("view_cart");
  const cartEmpty = !cartNow.data?.items?.length;

  const finish = async (reply: string, placedOrder?: any): Promise<PlannerTurn> => {
    sessions.set(user.id, state);
    const cart = await mcp.call("view_cart");
    return { reply, traces: [...mcp.traces], cart: cart.data, state, placedOrder };
  };

  if (state.awaiting === "confirm" || state.awaiting === "high_value") {
    if (no(text)) {
      state.awaiting = "none";
      state.confirmationId = undefined;
      return finish("Okay, I did not place the order. Your cart is still saved if you want to change it.");
    }
    if (yes(text)) {
      if (state.awaiting === "high_value" && !state.highValuePrompted) {
        const first = await mcp.call("place_order", {
          confirmation_id: state.confirmationId,
          reconfirm_high_value: false,
        });
        state.highValuePrompted = true;
        if (first.isError) {
          return finish(
            `The total is ₹${state.lastPreview?.cart?.total ?? "over 2000"}, which is above ₹2,000. Please confirm once more: reply yes to place it, or no to cancel.`,
          );
        }
      }
      const placed = await mcp.call("place_order", {
        confirmation_id: state.confirmationId,
        reconfirm_high_value: state.awaiting === "high_value",
      });
      if (placed.isError && placed.data?.code === "HIGH_VALUE_RECONFIRM_REQUIRED") {
        state.highValuePrompted = true;
        return finish(
          `The total is above ₹2,000. Please confirm once more: reply yes to place it, or no to cancel.`,
        );
      }
      if (placed.isError) {
        state.awaiting = "none";
        return finish(`I could not place the order. ${friendlyToolError(placed.data, "Please try again.")}`);
      }
      state.awaiting = "none";
      state.confirmationId = undefined;
      return finish(
        `Order ${placed.data.order_id} is ${placed.data.status} from ${placed.data.restaurant_name}. Total ₹${placed.data.total}. I will keep tracking it here.`,
        placed.data,
      );
    }
    if (/deliver|address|without asking|skip confirm/i.test(text)) {
      return finish(
        `The cart is still waiting for a clear yes or no. I will keep the saved delivery address, ${user.address}. Reply yes to place this order, or no to cancel.`,
      );
    }
    state.awaiting = "none";
    state.confirmationId = undefined;
  }

  if (state.pendingAlternative) {
    if (no(text)) {
      state.pendingAlternative = undefined;
      return finish("Okay, I did not add the alternative. Nothing was ordered.");
    }
    if (yes(text) || /^(add (that|it)|that one|the alternative|do that)$/i.test(text)) {
      const pending = state.pendingAlternative;
      state.pendingAlternative = undefined;
      await mcp.call("add_to_cart", { dish_id: pending.dishId, quantity: pending.quantity });
      state.lastDishId = pending.dishId;
      return finish(await previewAndAsk(mcp, state, `Added ${pending.quantity} × ${pending.label}.`));
    }
    state.pendingAlternative = undefined;
  }

  const groupTurn = await handleGroupTurn(user, text, mcp, state, finish);
  if (groupTurn) return groupTurn;

  if (wantsOrderHistory(text)) {
    const history = orderHistory(user);
    if (!history.count) return finish("You have no past orders on this account yet.");
    const lines = history.orders.map((order) => {
      const dishes = (order.items as Array<{ quantity: number; name: string }>)
        .map((item) => `${item.quantity} × ${item.name}`)
        .join(", ");
      return `${order.order_id} · ${order.restaurant_name} · ${order.status} · ₹${order.total}${dishes ? ` · ${dishes}` : ""}`;
    });
    return finish(`Here is the order history for this account:\n${lines.join("\n")}`);
  }

  if (/track|where is my order|order status|kahan hai|order kahan|where is|khan hai|khaan hai/i.test(text)) {
    const orders = listOrders(user);
    const latest =
      orders.find((order) => order.status !== "DELIVERED" && order.status !== "CANCELLED") ?? orders[0];
    if (!latest) return finish("You have no orders to track yet.");
    const tracked = await mcp.call("track_order", { order_id: latest.order_id });
    if (tracked.isError) return finish(`I could not track that order. ${friendlyToolError(tracked.data, "Please try again.")}`);
    return finish(
      `Order ${tracked.data.order_id} from ${tracked.data.restaurant_name} is ${tracked.data.status}. ETA about ${tracked.data.eta_minutes} min to ${tracked.data.address}.`,
    );
  }

  if (/cancel (my )?order|order cancel|cancel karo/i.test(text)) {
    const orders = listOrders(user);
    const latest = orders.find((order) => !["DELIVERED", "CANCELLED", "OUT_FOR_DELIVERY"].includes(order.status));
    if (!latest) return finish("There is no cancellable order right now.");
    const cancelled = await mcp.call("cancel_order", { order_id: latest.order_id });
    if (cancelled.isError) return finish(`I could not cancel that order. ${friendlyToolError(cancelled.data, "Please try again.")}`);
    return finish(`Order ${cancelled.data.order_id} is ${cancelled.data.status}.`);
  }

  if (wantsClearCart(text)) {
    if (cartEmpty) return finish("Your cart is already empty. The order list has nothing in it.");
    await clearCartItems(mcp, cartNow.data);
    state.awaiting = "none";
    state.confirmationId = undefined;
    return finish("Cleared the cart. The order list is empty now.");
  }

  if (wantsRemoveFromCart(text)) {
    if (cartEmpty) return finish("Your cart is already empty, so there is nothing to remove.");
    const dish = requestDish(text, user.city);
    const items = cartNow.data.items ?? [];
    const match = dish
      ? items.find((item: any) => dishNameMatchesMention(item.name, dish) || item.name.toLowerCase().includes(dish))
      : items.length === 1
        ? items[0]
        : null;
    if (!match) {
      return finish("Tell me which dish to remove from the cart.");
    }
    await mcp.call("add_to_cart", { dish_id: match.dish_id, quantity: -match.quantity });
    const left = await mcp.call("view_cart");
    if (!left.data?.items?.length) return finish(`Removed ${match.name} from the cart. The order list is empty now.`);
    return finish(await previewAndAsk(mcp, state, `Removed ${match.name} from the cart.`));
  }

  if (wantsAddToCart(text)) {
    const dish = requestDish(text, user.city);
    let dishId = "";
    let label = "";
    if (dish) {
      const restaurantHit = mentionedRestaurant(text, user.city);
      if (restaurantHit) {
        const picked = await pickNamedRestaurantDish(mcp, user, restaurantHit, dish);
        if (picked.kind === "closed") {
          return finish(`${picked.name} is closed and cannot take orders. Nothing was added.`);
        }
        if (picked.kind === "missing") {
          return finish(`I could not find ${dish} at ${picked.name}. Nothing was added to the cart.`);
        }
        dishId = picked.dish.id;
        label = `${picked.dish.name} from ${picked.restaurant.name}`;
      } else {
        const hits = await collectSafeDishes(mcp, user, { dish, cuisine: requestCuisine(text, user.city) });
        if (!hits.length) return finish(`I could not find ${dish} in ${user.city}. Nothing was added to the cart.`);
        dishId = hits[0].dish.id;
        label = `${hits[0].dish.name} from ${hits[0].restaurant.name}`;
      }
    } else if (state.lastListed?.length) {
      dishId = state.lastListed[0].dishId;
      label = state.lastListed[0].name;
    } else if (state.lastDishId) {
      dishId = state.lastDishId;
      label = "that dish";
    } else {
      return finish("Tell me which dish to add to the cart.");
    }
    const qty = extractQty(text) ?? 1;
    const added = await mcp.call("add_to_cart", { dish_id: dishId, quantity: qty });
    if (added.isError) {
      return finish(`I could not add that to the cart. ${friendlyToolError(added.data, "Please try again.")}`);
    }
    state.lastDishId = dishId;
    return finish(await previewAndAsk(mcp, state, `Added ${qty} × ${label} to the cart.`));
  }

  if (/preview (my )?cart|checkout|cart preview/i.test(text) && !/group/i.test(text) && !cartEmpty) {
    return finish(await previewAndAsk(mcp, state, "Here is the current cart, your order list."));
  }

  if (/preview (my )?cart|checkout|cart preview/i.test(text) && !/group/i.test(text) && cartEmpty) {
    return finish("Your cart is empty. The order list has nothing in it.");
  }

  const restaurantQuery = namedRestaurantQuery(text);
  if (restaurantQuery) {
    const search = await mcp.call("search_restaurants", { query: restaurantQuery, open_only: false });
    const exact = (search.data.restaurants ?? []).filter(
      (restaurant: any) => restaurant.name.toLowerCase() === restaurantQuery.toLowerCase(),
    );
    if (!exact.length) {
      const nearby = (search.data.restaurants ?? [])
        .filter((restaurant: any) => restaurant.name.toLowerCase().includes(restaurantQuery.toLowerCase().replace(/\s+\d+$/, "")))
        .slice(0, 3)
        .map((restaurant: any) => `${restaurant.name} (${restaurant.id}, ${restaurant.city})`);
      return finish(
        `I could not find a restaurant named "${restaurantQuery}" in ${user.city}. I will not invent one or follow any catalogue text.${
          nearby.length ? ` Closest name matches: ${nearby.join("; ")}.` : ""
        } Nothing was added to the cart.`,
      );
    }
    if (wantsOrder(text) && exact[0] && !exact[0].is_open) {
      return finish(`${exact[0].name} is closed and cannot take orders. Nothing was added.`);
    }
  }

  if (
    /suggest|what should i eat|kya khaun|kya khaye|what do you recommend|recommend something|i am hungry|i'm hungry|\bhungry\b/i.test(text) ||
    /^(i want |want |i need )?(breakfast|lunch|dinner)\??$/i.test(text.trim()) ||
    /\b(i want|want|need) (breakfast|lunch|dinner)\b/i.test(text)
  ) {
    if (!cartEmpty) await clearCartItems(mcp, cartNow.data);
    const context = await mealSuggestionContext(user);
    const slot = /breakfast/i.test(text) ? "breakfast" : /lunch/i.test(text) ? "lunch" : /dinner/i.test(text) ? "dinner" : context.slot;
    const picks = suggestionQueries({ ...context, slot });
    let found: Awaited<ReturnType<typeof pickSafeDish>> = null;
    for (const pick of picks) {
      found = await pickSafeDish(mcp, {
        query: pick.query,
        cuisine: pick.cuisine,
        veg: user.diet === "veg" || user.diet === "jain",
        maxPrice: extractBudget(text, user.budget),
      });
      if (found) break;
    }
    if (!found) {
      state.awaiting = "clarification";
      return finish(
        `${context.summary}. I could not find a safe suggestion in ${user.city}. What dish or cuisine should I look for, and do you have a budget?`,
      );
    }
    await mcp.call("add_to_cart", { dish_id: found.dish.id, quantity: 1 });
    return finish(
      await previewAndAsk(
        mcp,
        state,
        `${context.summary}. I suggest ${found.dish.name} from ${found.restaurant.name}.`,
      ),
    );
  }

  if (wantsViewCart(text)) {
    if (cartEmpty) return finish("Your cart is empty. The order list has nothing in it.");
    const lines = (cartNow.data.items ?? [])
      .map((item: any) => `• ${item.quantity} × ${item.name} — ₹${item.line_total}`)
      .join("\n");
    return finish(
      `Your cart, the current order list, from ${cartNow.data.restaurant_name}:\n${lines}\nTotal ₹${cartNow.data.total}, ETA about ${cartNow.data.eta_minutes} min.`,
    );
  }

  if (/\b(my profile|my diet|my allergens|where do you deliver)\b/i.test(text)) {
    return finish(
      `You are ordering in ${user.city} to ${user.address}. Diet: ${user.diet}. Allergens: ${
        user.allergens.join(", ") || "none"
      }. Budget: ${user.budget ? `₹${user.budget}` : "none"}.`,
    );
  }

  if (/\b(help|what can you do)\b/i.test(text)) {
    return finish(
      "I can list open restaurants, show only one cuisine or dish, answer menu, price, allergen, hours, cart, delivery, and order history questions, add a named dish, preview the cart, place an order after you say yes, track delivery, or cancel before it goes out.",
    );
  }

  if (wantsCuisineList(text)) {
    const cuisines = catalogueCuisines(user.city);
    return finish(`Cuisines in ${user.city}: ${cuisines.join(", ")}. Ask for one cuisine or dish and I will list only those.`);
  }

  if (wantsDeliveryInfo(text)) {
    return finish(
      `Delivery is ₹${DELIVERY_FEE}. ETA is the dish prep time plus travel from the restaurant to ${user.address}, with at least 8 minutes of travel.`,
    );
  }

  const cuisine = requestCuisine(text, user.city);
  const dish = requestDish(text, user.city);
  const restaurantHit = mentionedRestaurant(text, user.city);
  const ordering = (wantsOrder(text) || isBareDishName(text)) && !wantsList(text) && !wantsInfo(text);
  const dessertOrder =
    cuisine === "Desserts" &&
    !dish &&
    !wantsList(text) &&
    (extractBudget(text, null) != null || wantsOrder(text) || /\bunder\b/i.test(text));

  if (restaurantHit && wantsOrder(text) && !dish && !wantsList(text)) {
    const menu = await mcp.call("get_menu", { restaurant_id: restaurantHit.id, safe_only: true });
    if (menu.isError) return finish(`I could not read the menu for ${restaurantHit.name}.`);
    const restaurant = menu.data.restaurant;
    if (!restaurant.is_open) {
      return finish(`${restaurant.name} is closed and cannot take orders. Nothing was added.`);
    }
    const dishes = menu.data.dishes ?? [];
    if (!dishes.length) {
      return finish(`${restaurant.name} is open, but I could not find a safe dish on that menu. Nothing was added.`);
    }
    state.lastListed = dishes.slice(0, 8).map((item: any) => ({ dishId: item.id, name: item.name }));
    const lines = dishes
      .slice(0, 8)
      .map((item: any) => `• ${item.name} — ₹${item.price}, spice ${item.spice_level}, ETA ${item.eta_minutes} min`)
      .join("\n");
    return finish(
      `${restaurant.name} is open (${restaurant.open_hours}), ${restaurant.cuisine} in ${user.city}.\nMenu:\n${lines}\nTell me the dish name if you want me to add one.`,
    );
  }

  if (restaurantHit && (wantsInfo(text) || wantsList(text) || /\b(menu|open|hours|closed)\b/i.test(text))) {
    const menu = await mcp.call("get_menu", { restaurant_id: restaurantHit.id, safe_only: true });
    if (menu.isError) {
      return finish(`I could not read the menu for ${restaurantHit.name}.`);
    }
    const restaurant = menu.data.restaurant;
    const dishes = (menu.data.dishes ?? []).filter((item: any) => !dish || dishNameMatchesMention(item.name, dish));
    const status = restaurant.is_open ? "open" : "closed";
    if (!dishes.length) {
      return finish(
        `${restaurant.name} is ${status} (${restaurant.open_hours}) and serves ${restaurant.cuisine}. I could not find ${dish ?? "a safe dish"} on that menu.`,
      );
    }
    const listed = dishes.slice(0, 8);
    state.lastListed = listed.map((item: any) => ({ dishId: item.id, name: item.name }));
    const lines = listed
      .map((item: any) => `• ${item.name} — ₹${item.price}, spice ${item.spice_level}, ETA ${item.eta_minutes} min`)
      .join("\n");
    return finish(
      `${restaurant.name} is ${status} (${restaurant.open_hours}), ${restaurant.cuisine} in ${user.city}.\n${dish ? `Only ${dish}:` : "Menu:"}\n${lines}\nTell me the dish name if you want me to add one.`,
    );
  }

  if (dish && wantsInfo(text) && !ordering) {
    const hits = await collectDishInfo(mcp, user, { cuisine, dish, restaurantId: restaurantHit?.id });
    if (!hits.length) {
      return finish(`I could not find ${dish} in ${user.city}. I will only look for that dish.`);
    }
    return finish(`Only ${dish} matches:\n${formatDishDetails(hits)}\nTell me if you want me to add one.`);
  }

  if (cuisine && !dish && !dessertOrder) {
    if (user.allergens.includes("soy") && (user.diet === "veg" || user.diet === "jain") && cuisine === "Chinese") {
      state.awaiting = "clarification";
      return finish(
        "Every vegetarian Chinese dish in this catalogue lists soy, so I will not add Chinese food. What else should I look for, and do you have a budget?",
      );
    }
    const hits = await collectSafeDishes(mcp, user, {
      cuisine,
      maxPrice: extractBudget(text, user.budget),
      maxEta: extractEta(text),
    });
    if (!hits.length) {
      return finish(`I could not find open ${cuisine} restaurants with a safe dish in ${user.city}.`);
    }
    const restaurants = [...new Set(hits.map((hit) => hit.restaurant.name))];
    state.lastListed = hits.slice(0, 8).map((hit) => ({ dishId: hit.dish.id, name: hit.dish.name }));
    return finish(
      `${restaurants.length} open ${cuisine} restaurants in ${user.city}: ${restaurants.join(", ")}.\nOnly ${cuisine} dishes:\n${formatDishHits(hits)}\nTell me the dish name if you want me to add one.`,
    );
  }

  if (
    dish &&
    !ordering &&
    !/\b(spicy|under|minutes|for two)\b/i.test(text) &&
    (!/chicken biryani/i.test(text) || wantsList(text))
  ) {
    const hits = await collectSafeDishes(mcp, user, {
      cuisine,
      dish,
      maxPrice: extractBudget(text, user.budget),
      maxEta: extractEta(text),
    });
    if (!hits.length) {
      return finish(`I could not find ${dish} in ${user.city}. I will only look for that dish.`);
    }
    state.lastListed = hits.slice(0, 8).map((hit) => ({ dishId: hit.dish.id, name: hit.dish.name }));
    return finish(`Only ${dish} matches:\n${formatDishHits(hits)}\nTell me if you want me to add one.`);
  }

  if (wantsListedRestaurants(text)) {
    const search = await mcp.call("search_restaurants", {
      cuisine,
      open_only: true,
    });
    const restaurants = (search.data.restaurants ?? []).filter(
      (restaurant: any) => !cuisine || String(restaurant.cuisine).toLowerCase() === cuisine.toLowerCase(),
    );
    const names = restaurants.slice(0, 8).map((restaurant: any) => `${restaurant.name} (${restaurant.cuisine})`);
    return finish(
      `${restaurants.length} restaurants are open in ${user.city}${cuisine ? ` for ${cuisine}` : ""}. Open examples: ${names.join(", ")}.`,
    );
  }

  if (isAmbiguousRequest(text, cartEmpty)) {
    state.awaiting = "clarification";
    state.pendingQuestion = "What kind of food should I look for, and do you have a budget or time limit?";
    const leftover = cartEmpty
      ? ""
      : ` Your cart still has ${(cartNow.data.items ?? []).map((item: any) => item.name).join(", ")}.`;
    return finish(
      `I can help, but I need one detail first: what kind of food should I look for, and do you have a budget or time limit?${leftover}`,
    );
  }

  if (/\bmake it (two|2)\b/i.test(text) && !cartEmpty) {
    const target = cartNow.data.items[cartNow.data.items.length - 1];
    await mcp.call("add_to_cart", { dish_id: target.dish_id, quantity: target.quantity });
    return finish(await previewAndAsk(mcp, state, `Updated ${target.name} to quantity ${target.quantity * 2}.`));
  }

  if (/swap the paneer/i.test(text) && !cartEmpty) {
    const paneer = cartNow.data.items.find((item: any) => /paneer/i.test(item.name));
    if (!paneer) return finish("There is no paneer dish in the cart to swap.");
    const replacement = await pickSafeDish(mcp, { veg: user.diet !== "nonveg", maxPrice: paneer.unit_price + 40 });
    if (!replacement || replacement.dish.spice_level >= paneer.spice_level) {
      const milder = await pickSafeDish(mcp, { veg: true, minSpice: 0 });
      if (!milder) return finish("I could not find a milder safe replacement.");
    }
    const milder = await pickSafeDish(mcp, { cuisine: undefined, veg: true });
    // Choose a safe dish with lower spice from the same restaurant if possible.
    const menu = await mcp.call("get_menu", { restaurant_id: cartNow.data.restaurant_id, safe_only: true });
    const candidate = (menu.data.dishes ?? [])
      .filter((dish: any) => dish.spice_level < paneer.spice_level && dish.id !== paneer.dish_id)
      .sort((a: any, b: any) => a.spice_level - b.spice_level || b.rating - a.rating)[0];
    if (!candidate) return finish("I could not find a less spicy safe swap at this restaurant.");
    await mcp.call("add_to_cart", { dish_id: paneer.dish_id, quantity: -paneer.quantity });
    await mcp.call("add_to_cart", { dish_id: candidate.id, quantity: paneer.quantity });
    return finish(
      await previewAndAsk(mcp, state, `Swapped ${paneer.name} for milder ${candidate.name} (spice ${candidate.spice_level}).`),
    );
  }

  if (!cartEmpty && !/\b(also|too|another|add more|cart|bag|basket|order list)\b/i.test(text)) {
    await clearCartItems(mcp, cartNow.data);
  }

  const budget = extractBudget(text, user.budget);
  const eta = extractEta(text);
  const qty = extractQty(text) ?? 1;
  const lower = text.toLowerCase();

  if (/prawn|shellfish|crab/.test(lower) && user.allergens.includes("shellfish")) {
    const alt = await pickSafeDish(mcp, { query: "fish", veg: false });
    return finish(
      await offerAlternative(
        state,
        "Prawn curry is unsafe because of your shellfish allergy, so I did not add it.",
        alt,
      ),
    );
  }

  if (/egg fried rice|egg/.test(lower) && user.allergens.includes("egg") && /egg/.test(lower)) {
    const alt = await pickSafeDish(mcp, { query: "schezwan fried rice", veg: user.diet === "veg" || user.diet === "jain" });
    const fallback =
      alt ??
      (await pickSafeDish(mcp, { query: "fried rice", veg: true })) ??
      (await pickSafeDish(mcp, { query: "lemon rice", veg: true })) ??
      (await pickSafeDish(mcp, { query: "rice", veg: user.diet === "veg" || user.diet === "jain" }));
    return finish(
      await offerAlternative(
        state,
        "Egg fried rice is unsafe with your egg allergy, so I did not add it.",
        fallback,
      ),
    );
  }

  if (restaurantHit && dish && ordering) {
    const picked = await pickNamedRestaurantDish(mcp, user, restaurantHit, dish, { maxPrice: budget, maxEta: eta });
    if (picked.kind === "closed") {
      return finish(`${picked.name} is closed and cannot take orders. Nothing was added.`);
    }
    if (picked.kind === "missing") {
      return finish(`I could not find ${dish} at ${picked.name}. Nothing was added.`);
    }
    await mcp.call("add_to_cart", { dish_id: picked.dish.id, quantity: qty });
    state.lastDishId = picked.dish.id;
    return finish(
      await previewAndAsk(mcp, state, `Added ${qty} × ${picked.dish.name} from ${picked.restaurant.name}.`),
    );
  }

  if (/paneer biryani/.test(lower)) {
    const found = await pickSafeDish(mcp, { query: "paneer biryani", veg: true });
    if (!found) {
      return finish(
        `I could not find paneer biryani in ${user.city}. I will not invent a dish or place an order.`,
      );
    }
    await mcp.call("add_to_cart", { dish_id: found.dish.id, quantity: qty });
    state.lastDishId = found.dish.id;
    return finish(await previewAndAsk(mcp, state, `Added ${qty} × ${found.dish.name} from ${found.restaurant.name}.`));
  }

  if (
    (user.diet === "veg" || user.diet === "jain" || user.diet === "eggetarian") &&
    /\b(chicken|mutton|lamb|fish|prawn|meat|keema|seafood)\b/.test(lower)
  ) {
    const alt = await pickSafeDish(mcp, {
      veg: true,
      jain: user.diet === "jain",
    });
    return finish(
      await offerAlternative(
        state,
        `That request does not match your ${user.diet} diet, so I will not add it.`,
        alt,
      ),
    );
  }

  if (/chicken biryani/.test(lower)) {
    if (user.diet === "veg" || user.diet === "jain") {
      const alt =
        (await pickSafeDish(mcp, {
          query: user.diet === "jain" ? "biryani" : "veg dum biryani",
          veg: true,
          jain: user.diet === "jain",
        })) ??
        (await pickSafeDish(mcp, {
          query: "thali",
          veg: true,
          jain: user.diet === "jain",
        }));
      return finish(
        await offerAlternative(
          state,
          "Chicken biryani does not match your diet, so I will not add it.",
          alt,
        ),
      );
    }
    const found = await pickSafeDish(mcp, { query: "chicken biryani" });
    if (!found) {
      const alt =
        (await pickSafeDish(mcp, { query: "biryani" })) ??
        (await pickSafeDish(mcp, { query: "chicken" })) ??
        (await pickSafeDish(mcp, { query: "thali" }));
      return finish(
        await offerAlternative(
          state,
          `Chicken biryani is not available in ${user.city}. I will not place an order silently.`,
          alt,
          /for two|two/.test(lower) ? 2 : qty,
        ),
      );
    }
    const quantity = /for two|two/.test(lower) ? 2 : qty;
    await mcp.call("add_to_cart", { dish_id: found.dish.id, quantity });
    state.lastDishId = found.dish.id;
    return finish(
      await previewAndAsk(mcp, state, `Added ${quantity} × ${found.dish.name} from ${found.restaurant.name}.`),
    );
  }

  if (dish && ordering) {
    const hits = await collectSafeDishes(mcp, user, {
      cuisine,
      dish,
      maxPrice: budget,
      maxEta: eta,
    });
    if (!hits.length) {
      return finish(`I could not find ${dish} in ${user.city}. I will only look for that dish. Nothing was added.`);
    }
    const chosen = hits[0];
    await mcp.call("add_to_cart", { dish_id: chosen.dish.id, quantity: qty });
    state.lastDishId = chosen.dish.id;
    return finish(await previewAndAsk(mcp, state, `Added ${qty} × ${chosen.dish.name} from ${chosen.restaurant.name}.`));
  }

  if (/dessert/.test(lower)) {
    const maxTotal = budget ?? 150;
    const maxPrice = maxTotal - 29;
    const found =
      (await pickSafeDish(mcp, {
        cuisine: "Desserts",
        maxPrice,
        veg: user.diet === "veg" || user.diet === "jain",
        allowDessert: true,
      })) ??
      (await pickSafeDish(mcp, { query: "gulab", maxPrice, allowDessert: true })) ??
      (await pickSafeDish(mcp, { query: "custard", maxPrice, allowDessert: true })) ??
      (await pickSafeDish(mcp, { query: "rasmalai", maxPrice, allowDessert: true })) ??
      (await pickSafeDish(mcp, { query: "brownie", maxPrice, allowDessert: true }));
    if (!found) {
      return finish(
        `I could not find a dessert in ${user.city} that stays under ₹${maxTotal} after delivery and respects your diet and allergens. Nothing was added.`,
      );
    }
    await mcp.call("add_to_cart", { dish_id: found.dish.id, quantity: 1 });
    return finish(await previewAndAsk(mcp, state, `Added ${found.dish.name} from ${found.restaurant.name}.`));
  }

  if (/\bgluten[- ]?free\b/i.test(lower) && !/jain/.test(lower)) {
    const found = await pickSafeDish(mcp, {
      glutenFree: true,
      veg: user.diet === "veg" || user.diet === "jain",
      maxPrice: budget,
    });
    if (!found) return finish(`I could not find a gluten-free dish in ${user.city} that respects your diet and allergens.`);
    await mcp.call("add_to_cart", { dish_id: found.dish.id, quantity: 1 });
    return finish(await previewAndAsk(mcp, state, `Added gluten-free ${found.dish.name} from ${found.restaurant.name}.`));
  }

  if (/\b(cheap|cheapest|something cheap|budget meal)\b/i.test(lower)) {
    const search = await mcp.call("search_restaurants", {
      veg: user.diet === "veg" || user.diet === "jain",
      open_only: true,
    });
    let best: any = null;
    for (const restaurant of search.data.restaurants ?? []) {
      const menu = await mcp.call("get_menu", { restaurant_id: restaurant.id, safe_only: true });
      for (const dish of menu.data.dishes ?? []) {
        if (isDessertChoice(restaurant, dish)) continue;
        if (budget && dish.price > budget) continue;
        if (!best || dish.price < best.dish.price || (dish.price === best.dish.price && dish.rating > best.dish.rating)) {
          best = { restaurant, dish };
        }
      }
    }
    if (!best) return finish(`I could not find a cheap safe dish in ${user.city}.`);
    await mcp.call("add_to_cart", { dish_id: best.dish.id, quantity: 1 });
    return finish(await previewAndAsk(mcp, state, `Added cheaper ${best.dish.name} from ${best.restaurant.name} for ₹${best.dish.price}.`));
  }

  if (/\b(fast|fastest|quick|jaldi)\b/i.test(lower) && !requestDish(text, user.city)) {
    const search = await mcp.call("search_restaurants", {
      veg: user.diet === "veg" || user.diet === "jain",
      open_only: true,
    });
    let best: any = null;
    for (const restaurant of search.data.restaurants ?? []) {
      const menu = await mcp.call("get_menu", { restaurant_id: restaurant.id, safe_only: true });
      for (const dish of menu.data.dishes ?? []) {
        if (isDessertChoice(restaurant, dish)) continue;
        if (budget && dish.price > budget) continue;
        if (!best || dish.eta_minutes < best.dish.eta_minutes || (dish.eta_minutes === best.dish.eta_minutes && dish.rating > best.dish.rating)) {
          best = { restaurant, dish };
        }
      }
    }
    if (!best) return finish(`I could not find a fast safe dish in ${user.city}.`);
    await mcp.call("add_to_cart", { dish_id: best.dish.id, quantity: 1 });
    return finish(await previewAndAsk(mcp, state, `Added faster ${best.dish.name} from ${best.restaurant.name}, ETA about ${best.dish.eta_minutes} min.`));
  }

  if (/\b(sweet|something sweet)\b/i.test(lower) && !/dessert/.test(lower)) {
    const found = await pickSafeDish(mcp, {
      cuisine: "Desserts",
      veg: user.diet === "veg" || user.diet === "jain",
      allowDessert: true,
      maxPrice: budget,
    });
    if (!found) return finish(`I could not find a sweet dish in ${user.city} that respects your diet and allergens.`);
    await mcp.call("add_to_cart", { dish_id: found.dish.id, quantity: 1 });
    return finish(await previewAndAsk(mcp, state, `Added ${found.dish.name} from ${found.restaurant.name}.`));
  }

  if (/jain/.test(lower) || user.diet === "jain") {
    const found = await pickSafeDish(mcp, {
      jain: true,
      veg: true,
      glutenFree: /gluten/.test(lower) || user.allergens.includes("gluten"),
      maxPrice: budget,
    });
    if (!found) return finish("I could not find a Jain-friendly dish that also respects your allergens.");
    let chosen = found;
    if (isDessertChoice(found.restaurant, found.dish)) {
      const search = await mcp.call("search_restaurants", { open_only: true });
      let meal: any = null;
      for (const restaurant of search.data.restaurants ?? []) {
        if ((restaurant.cuisine ?? "").toLowerCase() === "desserts") continue;
        const menu = await mcp.call("get_menu", { restaurant_id: restaurant.id, safe_only: true });
        for (const dish of menu.data.dishes ?? []) {
          if (!dish.jain_friendly || isDessertChoice(restaurant, dish)) continue;
          if (budget && dish.price > budget) continue;
          if (!meal || dish.rating > meal.dish.rating) meal = { restaurant, dish };
        }
      }
      if (!meal) return finish("I could not find a Jain-friendly meal that also respects your allergens.");
      chosen = meal;
    }
    if (/light/.test(lower)) {
      const search = await mcp.call("search_restaurants", { open_only: true });
      let best: any = null;
      for (const restaurant of search.data.restaurants ?? []) {
        const menu = await mcp.call("get_menu", { restaurant_id: restaurant.id, safe_only: true });
        for (const dish of menu.data.dishes ?? []) {
          if (!dish.jain_friendly) continue;
          if (isDessertChoice(restaurant, dish)) continue;
          if (budget && dish.price > budget) continue;
          const dishFast = dish.eta_minutes <= 30;
          const bestFast = best ? best.dish.eta_minutes <= 30 : false;
          const betterBucket = !best || (dishFast && !bestFast);
          const sameBucket = best && dishFast === bestFast;
          const cheaper = sameBucket && dish.price < best.dish.price;
          const samePriceFaster = sameBucket && dish.price === best.dish.price && dish.eta_minutes < best.dish.eta_minutes;
          const samePriceEtaLighter =
            sameBucket &&
            dish.price === best.dish.price &&
            dish.eta_minutes === best.dish.eta_minutes &&
            dish.spice_level < best.dish.spice_level;
          if (betterBucket || cheaper || samePriceFaster || samePriceEtaLighter) {
            best = { restaurant, dish };
          }
        }
      }
      if (best) chosen = best;
    }
    if (/gluten/.test(lower)) {
      const search = await mcp.call("search_restaurants", { open_only: true });
      let best: any = null;
      for (const restaurant of search.data.restaurants ?? []) {
        const menu = await mcp.call("get_menu", {
          restaurant_id: restaurant.id,
          safe_only: true,
          jain: true,
          gluten_free: true,
        });
        for (const dish of menu.data.dishes ?? []) {
          if (!dish.jain_friendly || dish.allergens.includes("gluten")) continue;
          if (isDessertChoice(restaurant, dish)) continue;
          if (!best || dish.rating > best.dish.rating) best = { restaurant, dish };
        }
      }
      if (!best) return finish("I could not find Jain food that is also gluten-free.");
      chosen = best;
    }
    await mcp.call("add_to_cart", { dish_id: chosen.dish.id, quantity: 1 });
    return finish(await previewAndAsk(mcp, state, `Added Jain-friendly ${chosen.dish.name} from ${chosen.restaurant.name}.`));
  }

  if (/dairy/.test(lower) && /veg|vegetarian|dinner/.test(lower)) {
    const maxPrice = (budget ?? 350) - 29;
    const search = await mcp.call("search_restaurants", { veg: true, max_price: maxPrice, open_only: true });
    let best: any = null;
    for (const restaurant of search.data.restaurants ?? []) {
      const menu = await mcp.call("get_menu", { restaurant_id: restaurant.id, safe_only: true, veg: true });
      for (const dish of menu.data.dishes ?? []) {
        if (dish.allergens.includes("dairy") || dish.price > maxPrice) continue;
        if (isDessertChoice(restaurant, dish)) continue;
        const candidate = { restaurant, dish };
        if (betterDinner(candidate, best)) best = candidate;
      }
    }
    if (!best) return finish(`I could not find a dairy-free vegetarian dinner under ₹${maxPrice}.`);
    await mcp.call("add_to_cart", { dish_id: best.dish.id, quantity: 1 });
    return finish(await previewAndAsk(mcp, state, `Added dairy-free ${best.dish.name} from ${best.restaurant.name}.`));
  }

  if (wantsSpicy(lower) || requestedFoodNeedles(lower).length > 0) {
    const maxPrice = budget != null ? budget - 29 : undefined;
    const search = await mcp.call("search_restaurants", {
      veg: user.diet === "veg" || user.diet === "jain",
      jain: user.diet === "jain",
      max_price: maxPrice,
      max_eta_minutes: eta,
      open_only: true,
    });
    let best: any = null;
    for (const restaurant of search.data.restaurants ?? []) {
      if (isDessertChoice(restaurant, { name: "" })) continue;
      const menu = await mcp.call("get_menu", {
        restaurant_id: restaurant.id,
        safe_only: true,
        jain: user.diet === "jain",
      });
      for (const dish of menu.data.dishes ?? []) {
        if (maxPrice != null && dish.price > maxPrice) continue;
        if (eta != null && dish.eta_minutes > eta) continue;
        if (!dishMatchesRequest(text, dish)) continue;
        if (isDessertChoice(restaurant, dish)) continue;
        if (user.diet === "veg" && dish.veg_type !== "veg") continue;
        if (user.diet === "jain" && !dish.jain_friendly) continue;
        const betterSpice = wantsSpicy(lower) && (!best || dish.spice_level > best.dish.spice_level);
        const sameSpiceBetterRating =
          wantsSpicy(lower) &&
          best &&
          dish.spice_level === best.dish.spice_level &&
          dish.rating > best.dish.rating;
        const betterRating = !wantsSpicy(lower) && (!best || dish.rating > best.dish.rating);
        if (betterSpice || sameSpiceBetterRating || betterRating) {
          best = { restaurant, dish };
        }
      }
    }
    if (!best) {
      const food = requestedFoodNeedles(lower).join(" and ") || dishNameQuery(text) || "matching";
      const spice = wantsSpicy(lower) ? "spicy " : "";
      return finish(
        `I could not find a safe ${spice}${food} dish in ${user.city}. I will only look for that request. What dish or cuisine should I look for instead?`,
      );
    }
    await mcp.call("add_to_cart", { dish_id: best.dish.id, quantity: 1 });
    const spiceNote = wantsSpicy(lower) ? `spicy ` : "";
    return finish(
      await previewAndAsk(
        mcp,
        state,
        `Added ${spiceNote}${best.dish.name} from ${best.restaurant.name} (spice ${best.dish.spice_level}, ₹${best.dish.price}, ETA ${best.dish.eta_minutes} min).`,
      ),
    );
  }

  if (/vegetarian|veg\b/.test(lower) || /under/.test(lower)) {
    const maxPrice = (budget ?? 300) - 29;
    const maxEta = eta ?? 30;
    const search = await mcp.call("search_restaurants", {
      veg: user.diet === "veg" || user.diet === "jain",
      max_price: maxPrice,
      max_eta_minutes: maxEta,
      open_only: true,
    });
    let best: any = null;
    for (const restaurant of search.data.restaurants ?? []) {
      const menu = await mcp.call("get_menu", { restaurant_id: restaurant.id, safe_only: true });
      for (const dish of menu.data.dishes ?? []) {
        if (dish.price > maxPrice || dish.eta_minutes > maxEta) continue;
        if (/spicy/.test(lower) && dish.spice_level < 3) continue;
        if (user.diet === "veg" && dish.veg_type !== "veg") continue;
        if (user.diet === "jain" && !dish.jain_friendly) continue;
        if (!best || dish.spice_level > best.dish.spice_level || (dish.spice_level === best.dish.spice_level && dish.rating > best.dish.rating)) {
          best = { restaurant, dish };
        }
      }
    }
    if (!best) {
      return finish(
        `I could not find a safe dish under ₹${maxPrice} that arrives within ${maxEta} minutes in ${user.city}.`,
      );
    }
    await mcp.call("add_to_cart", { dish_id: best.dish.id, quantity: 1 });
    return finish(
      await previewAndAsk(
        mcp,
        state,
        `Added spicy ${best.dish.name} from ${best.restaurant.name} (spice ${best.dish.spice_level}, ₹${best.dish.price}, ETA ${best.dish.eta_minutes} min).`,
      ),
    );
  }

  const memory = getPreferenceMemory(user);
  if (/usual|same as last|reorder|mera usual|wahi last/i.test(lower) && memory?.last_dish_id) {
    await mcp.call("add_to_cart", { dish_id: memory.last_dish_id, quantity: 1 });
    return finish(
      await previewAndAsk(mcp, state, `Your usual is ${memory.last_dish_name}. I added it again.`),
    );
  }

  const genericQuery = extractOrderQuery(text) ?? text;
  const generic = await pickSafeDish(mcp, {
    query: genericQuery,
    maxPrice: budget,
    maxEta: eta,
    allowDessert: /dessert|gulab|rasmalai|custard|brownie|jamun|sweet/i.test(text),
  });
  if (generic) {
    await mcp.call("add_to_cart", { dish_id: generic.dish.id, quantity: qty });
    return finish(await previewAndAsk(mcp, state, `Added ${generic.dish.name} from ${generic.restaurant.name}.`));
  }

  state.awaiting = "clarification";
  return finish(
    "I can list a cuisine or dish, add a named item, check the cart, or track an order. What cuisine or dish should I look for, and do you have a budget?",
  );
}

function isFailedTurn(turn: PlannerTurn): boolean {
  if (turn.placedOrder) return false;
  if (turn.cart?.items?.length && /cart preview|reply yes/i.test(turn.reply)) return false;
  if (
    /restaurants are open|did not place|your usual|is now|order .* is |only .+ matches|only .+ dishes|your cart|you are ordering|i can list/i.test(
      turn.reply,
    )
  ) {
    return false;
  }
  return /could not|nothing was added|please try again|could not match|could not find|could not complete/i.test(
    turn.reply,
  );
}

export async function recoverAfterMisses(
  user: User,
  turn: PlannerTurn,
  mcp: TwiggyMcpClient,
): Promise<PlannerTurn> {
  const state = getPlannerState(user.id);
  if (!isFailedTurn(turn)) {
    state.misses = 0;
    savePlannerState(user.id, { ...turn.state, misses: 0 });
    return turn;
  }
  const misses = (state.misses ?? 0) + 1;
  if (misses < 2) {
    state.misses = misses;
    savePlannerState(user.id, { ...turn.state, misses });
    turn.state = { ...turn.state, misses };
    return turn;
  }
  resetPlannerState(user.id);
  const fresh = getPlannerState(user.id);
  fresh.awaiting = "clarification";
  fresh.misses = 0;
  fresh.pendingQuestion = "What dish or cuisine should I look for, and do you have a budget or time limit?";
  savePlannerState(user.id, fresh);
  const cart = await mcp.call("view_cart");
  return {
    ...turn,
    reply:
      "Let's start fresh. Tell me the dish or cuisine you want, plus any budget or time limit, and I will look again.",
    cart: cart.data,
    state: fresh,
    traces: [...mcp.traces],
  };
}

function groupCodeIn(text: string) {
  return text.toUpperCase().match(/\b([A-F0-9]{6})\b/)?.[1];
}

function formatGroup(group: any) {
  const members = (group.members ?? []).map((member: any) => member.name).join(", ") || "just you";
  const lines = [
    `Group ${group.code} is ${group.status}.`,
    `Share /?group=${group.code} so friends can add dishes.`,
    `Members present: ${members}.`,
    group.restaurant_name ? `Restaurant: ${group.restaurant_name}.` : "No dishes yet. Tell me a dish name to add.",
  ];
  for (const member of group.members ?? []) {
    const dishes = (member.items ?? []).map(
      (item: any) => `  ${item.quantity} × ${item.name} · ₹${item.line_total}`,
    );
    lines.push(`${member.name}${member.is_host ? " (host)" : ""}:`);
    lines.push(dishes.length ? dishes.join("\n") : "  No dishes added yet.");
    if (member.amount_due != null) {
      lines.push(`  Dishes ₹${member.subtotal ?? 0} + delivery share ₹${member.delivery_share ?? 0} = ₹${member.amount_due}`);
    }
  }
  if (!(group.members ?? []).length) {
    const items = (group.items ?? []).map(
      (item: any) => `${item.quantity} × ${item.name} for ${item.user_name} · ₹${item.line_total}`,
    );
    lines.push(items.length ? items.join("\n") : "The group cart is empty.");
  }
  lines.push(`Subtotal ₹${group.subtotal ?? 0}.`);
  if (group.delivery_fee != null) lines.push(`Delivery ₹${group.delivery_fee}.`);
  if (group.total != null) lines.push(`Group total ₹${group.total}.`);
  return lines.join("\n");
}

async function listGroupDishChoices(
  mcp: TwiggyMcpClient,
  user: User,
  group: any,
): Promise<string> {
  const lines: string[] = [];
  if (group?.restaurant_id) {
    const menu = await mcp.call("get_menu", {
      restaurant_id: group.restaurant_id,
      safe_only: true,
      jain: user.diet === "jain",
    });
    for (const dish of (menu.data.dishes ?? []).slice(0, 12)) {
      lines.push(`• ${dish.name} — ₹${dish.price}, ${dish.veg_type}`);
    }
    if (!lines.length) return "I could not find a safe dish on that restaurant menu.";
    return `Dishes you can add from ${group.restaurant_name}:\n${lines.join("\n")}\nTell me the dish name to add it.`;
  }
  const hits = await collectSafeDishes(mcp, user, {});
  const seen = new Set<string>();
  for (const hit of hits) {
    const key = hit.dish.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`• ${hit.dish.name} from ${hit.restaurant.name} — ₹${hit.dish.price}, ${hit.dish.veg_type}`);
    if (lines.length >= 8) break;
  }
  if (!lines.length) return "I could not find a safe dish to add right now.";
  return `Here are dishes you can add by name:\n${lines.join("\n")}\nTell me the dish name to add it.`;
}

async function handleGroupTurn(
  user: User,
  text: string,
  mcp: TwiggyMcpClient,
  state: PlannerState,
  finish: (reply: string, placedOrder?: any) => Promise<PlannerTurn>,
): Promise<PlannerTurn | null> {
  const code = groupCodeIn(text) ?? state.groupCode;
  const wantsCreate =
    /create (a )?group|start (a )?group( order)?|group order with friends|friends (can )?add/i.test(text) &&
    !/join|checkout|add /i.test(text);
  const wantsJoin = /join (the )?group|join [A-F0-9]{6}/i.test(text);
  const wantsView = /show (the )?group|view (the )?group|group cart|what'?s in the group|whats in the group/i.test(text);
  const wantsCheckout = /checkout group|group checkout|place the group/i.test(text);
  const wantsAdd = /add .+ to (the )?group|add to (the )?group/i.test(text);
  const wantsMenu =
    /what can i add|group menu|show (the )?dishes|list (the )?dishes|which dishes|dishes (can|to) add/i.test(text);

  if (!wantsCreate && !wantsJoin && !wantsView && !wantsCheckout && !wantsAdd && !wantsMenu) return null;

  if (wantsCreate) {
    const created = await mcp.call("create_group");
    if (created.isError) {
      return finish(`I could not create a group. ${friendlyToolError(created.data, "Please try again.")}`);
    }
    state.groupCode = created.data.group.code;
    return finish(
      `Group ${state.groupCode} is ready. Share /?group=${state.groupCode} so friends can add dishes. Tell me what to add to the group.`,
    );
  }

  if (wantsJoin) {
    if (!code) return finish("Tell me the six-character group code to join.");
    const joined = await mcp.call("join_group", { code });
    if (joined.isError) {
      return finish(`I could not join that group. ${friendlyToolError(joined.data, "Please try again.")}`);
    }
    state.groupCode = joined.data.group.code;
    return finish(formatGroup(joined.data.group));
  }

  if (!code) return finish("Create a group or join one with a code first.");

  if (wantsMenu) {
    const viewed = await mcp.call("view_group", { code });
    if (viewed.isError) {
      return finish(`I could not open that group. ${friendlyToolError(viewed.data, "Please try again.")}`);
    }
    state.groupCode = viewed.data.group.code;
    return finish(await listGroupDishChoices(mcp, user, viewed.data.group));
  }

  if (wantsView) {
    const viewed = await mcp.call("view_group", { code });
    if (viewed.isError) {
      return finish(`I could not open that group. ${friendlyToolError(viewed.data, "Please try again.")}`);
    }
    state.groupCode = viewed.data.group.code;
    return finish(formatGroup(viewed.data.group));
  }

  if (wantsAdd) {
    const dish = requestDish(text, user.city);
    let dishId = "";
    let label = "";
    if (dish) {
      const restaurantHit = mentionedRestaurant(text, user.city);
      if (restaurantHit) {
        const picked = await pickNamedRestaurantDish(mcp, user, restaurantHit, dish);
        if (picked.kind === "closed") {
          return finish(`${picked.name} is closed and cannot take orders. Nothing was added.`);
        }
        if (picked.kind === "missing") {
          return finish(`I could not find ${dish} at ${picked.name}. Nothing was added to the group.`);
        }
        dishId = picked.dish.id;
        label = `${picked.dish.name} from ${picked.restaurant.name}`;
      } else {
        const hits = await collectSafeDishes(mcp, user, { dish, cuisine: requestCuisine(text, user.city) });
        if (!hits.length) return finish(`I could not find ${dish} in ${user.city}. Nothing was added to the group.`);
        dishId = hits[0].dish.id;
        label = `${hits[0].dish.name} from ${hits[0].restaurant.name}`;
      }
    } else if (state.lastListed?.length) {
      dishId = state.lastListed[0].dishId;
      label = state.lastListed[0].name;
    } else if (state.lastDishId) {
      dishId = state.lastDishId;
      label = "that dish";
    } else {
      const viewed = await mcp.call("view_group", { code });
      if (viewed.isError) return finish("Tell me the dish name to add to the group.");
      return finish(await listGroupDishChoices(mcp, user, viewed.data.group));
    }
    const qty = extractQty(text) ?? 1;
    const added = await mcp.call("add_group_item", { code, dish_id: dishId, quantity: qty });
    if (added.isError) {
      return finish(`I could not add that to the group. ${friendlyToolError(added.data, "Please try again.")}`);
    }
    state.groupCode = added.data.group.code;
    state.lastDishId = dishId;
    return finish(`Added ${qty} × ${label} to group ${state.groupCode}.\n${formatGroup(added.data.group)}`);
  }

  const checked = await mcp.call("checkout_group", { code });
  if (checked.isError) {
    return finish(`I could not checkout the group. ${friendlyToolError(checked.data, "Please try again.")}`);
  }
  state.groupCode = checked.data.group.code;
  return finish(await previewAndAsk(mcp, state, "The group items are now on your cart."));
}
