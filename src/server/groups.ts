import crypto from "node:crypto";
import { addToCart, clearCart, DELIVERY_FEE, getDish, getRestaurant, searchDishes, viewCart } from "./commerce.ts";
import { getDb } from "./db.ts";
import { assertDishSafe } from "./guardrails.ts";
import { AppError, type User } from "./types.ts";

function nowIso(): string {
  return new Date().toISOString();
}

function newCode(): string {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function normalizeCode(code: string) {
  return code.trim().toUpperCase();
}

export function createGroup(user: User) {
  const code = newCode();
  getDb()
    .prepare("INSERT INTO order_groups (code, host_user_id, created_at, status) VALUES (?, ?, ?, 'open')")
    .run(code, user.id, nowIso());
  getDb()
    .prepare("INSERT INTO order_group_members (code, user_id, joined_at) VALUES (?, ?, ?)")
    .run(code, user.id, nowIso());
  return getGroup(user, code);
}

function loadGroup(code: string) {
  const row = getDb().prepare("SELECT * FROM order_groups WHERE code = ?").get(normalizeCode(code)) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new AppError(404, "GROUP_NOT_FOUND", `Group ${code} was not found.`);
  return row;
}

function groupStatus(group: Record<string, unknown>) {
  return String(group.status ?? "open");
}

function assertMember(user: User, code: string) {
  const member = getDb()
    .prepare("SELECT user_id FROM order_group_members WHERE code = ? AND user_id = ?")
    .get(normalizeCode(code), user.id);
  if (!member) throw new AppError(403, "GROUP_FORBIDDEN", "Join this group before changing it.");
}

function assertOpen(group: Record<string, unknown>) {
  if (groupStatus(group) !== "open") {
    throw new AppError(409, "GROUP_CLOSED", "This group order is already checked out.");
  }
}

function currentRestaurantId(code: string) {
  const existing = getDb()
    .prepare(
      `SELECT d.restaurant_id
       FROM order_group_items i JOIN dishes d ON d.id = i.dish_id
       WHERE i.code = ? LIMIT 1`,
    )
    .get(normalizeCode(code)) as { restaurant_id: string } | undefined;
  return existing?.restaurant_id ?? null;
}

export function joinGroup(user: User, code: string) {
  const group = loadGroup(code);
  assertOpen(group);
  const host = getDb().prepare("SELECT city FROM users WHERE id = ?").get(String(group.host_user_id)) as
    | { city: string }
    | undefined;
  if (host && host.city !== user.city) {
    throw new AppError(409, "CITY_MISMATCH", `This group is ordering in ${host.city}, not ${user.city}.`);
  }
  getDb()
    .prepare("INSERT OR IGNORE INTO order_group_members (code, user_id, joined_at) VALUES (?, ?, ?)")
    .run(normalizeCode(code), user.id, nowIso());
  return getGroup(user, code);
}

export function addGroupItem(user: User, code: string, dishId: string, quantity = 1) {
  const group = loadGroup(code);
  assertMember(user, code);
  assertOpen(group);
  if (!Number.isInteger(quantity) || quantity === 0) {
    throw new AppError(400, "INVALID_QUANTITY", "Quantity must be a non-zero integer.");
  }
  const dish = getDish(dishId);
  const restaurant = getRestaurant(dish.restaurant_id);
  if (restaurant.city !== user.city) {
    throw new AppError(409, "CITY_MISMATCH", `${restaurant.name} is in ${restaurant.city}, not ${user.city}.`);
  }
  if (!restaurant.is_open) {
    throw new AppError(409, "RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders.`);
  }
  if (quantity > 0) assertDishSafe(user, dish);
  const restaurantId = currentRestaurantId(code);
  if (restaurantId && restaurantId !== dish.restaurant_id) {
    throw new AppError(409, "MIXED_RESTAURANT", "A group order cannot mix restaurants.");
  }
  const existing = getDb()
    .prepare("SELECT quantity FROM order_group_items WHERE code = ? AND user_id = ? AND dish_id = ?")
    .get(normalizeCode(code), user.id, dish.id) as { quantity: number } | undefined;
  const nextQty = (existing?.quantity ?? 0) + quantity;
  if (nextQty <= 0) {
    getDb()
      .prepare("DELETE FROM order_group_items WHERE code = ? AND user_id = ? AND dish_id = ?")
      .run(normalizeCode(code), user.id, dish.id);
  } else if (existing) {
    getDb()
      .prepare("UPDATE order_group_items SET quantity = ? WHERE code = ? AND user_id = ? AND dish_id = ?")
      .run(nextQty, normalizeCode(code), user.id, dish.id);
  } else {
    getDb()
      .prepare("INSERT INTO order_group_items (code, user_id, dish_id, quantity) VALUES (?, ?, ?, ?)")
      .run(String(group.code), user.id, dish.id, nextQty);
  }
  return getGroup(user, code);
}

export function setGroupItemQuantity(user: User, code: string, dishId: string, quantity: number) {
  const group = loadGroup(code);
  assertMember(user, code);
  assertOpen(group);
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new AppError(400, "INVALID_QUANTITY", "Quantity must be 0 or more.");
  }
  if (quantity === 0) {
    getDb()
      .prepare("DELETE FROM order_group_items WHERE code = ? AND user_id = ? AND dish_id = ?")
      .run(normalizeCode(code), user.id, dishId);
    return getGroup(user, code);
  }
  const existing = getDb()
    .prepare("SELECT quantity FROM order_group_items WHERE code = ? AND user_id = ? AND dish_id = ?")
    .get(normalizeCode(code), user.id, dishId) as { quantity: number } | undefined;
  const delta = quantity - (existing?.quantity ?? 0);
  if (delta === 0) return getGroup(user, code);
  return addGroupItem(user, code, dishId, delta);
}

export function searchGroupDishes(user: User, code: string, query: string) {
  const group = loadGroup(code);
  assertMember(user, code);
  const restaurantId = currentRestaurantId(code);
  const typed = query.trim().length > 0;
  return searchDishes(user, query, {
    restaurant_id: restaurantId ?? undefined,
    limit: typed || restaurantId ? 0 : 24,
  });
}

export function listGroups(user: User) {
  const rows = getDb()
    .prepare(
      `SELECT g.code
       FROM order_groups g
       JOIN order_group_members m ON m.code = g.code
       WHERE m.user_id = ?
       ORDER BY g.created_at DESC`,
    )
    .all(user.id) as Array<{ code: string }>;
  const groups = rows.map((row) => getGroup(user, row.code));
  return {
    groups,
    active_groups: groups.filter((group) => group.status === "open"),
  };
}

export function leaveGroup(user: User, code: string) {
  const group = loadGroup(code);
  assertMember(user, code);
  assertOpen(group);
  const normalized = String(group.code);
  getDb().prepare("DELETE FROM order_group_items WHERE code = ? AND user_id = ?").run(normalized, user.id);
  getDb().prepare("DELETE FROM order_group_members WHERE code = ? AND user_id = ?").run(normalized, user.id);
  const remaining = getDb()
    .prepare("SELECT user_id FROM order_group_members WHERE code = ? ORDER BY joined_at ASC")
    .all(normalized) as Array<{ user_id: string }>;
  if (!remaining.length) {
    getDb().prepare("UPDATE order_groups SET status = 'closed' WHERE code = ?").run(normalized);
  } else if (String(group.host_user_id) === user.id) {
    getDb().prepare("UPDATE order_groups SET host_user_id = ? WHERE code = ?").run(remaining[0].user_id, normalized);
  }
  return { left: true, code: normalized, ...listGroups(user) };
}

export function getGroup(user: User, code: string) {
  const group = loadGroup(code);
  assertMember(user, code);
  const members = getDb()
    .prepare(
      `SELECT m.user_id, u.name
       FROM order_group_members m JOIN users u ON u.id = m.user_id
       WHERE m.code = ?`,
    )
    .all(String(group.code)) as Array<{ user_id: string; name: string }>;
  const items = getDb()
    .prepare(
      `SELECT i.user_id, u.name AS user_name, i.dish_id, d.name, i.quantity, d.price, d.restaurant_id
       FROM order_group_items i
       JOIN users u ON u.id = i.user_id
       JOIN dishes d ON d.id = i.dish_id
       WHERE i.code = ?`,
    )
    .all(String(group.code)) as Array<{
    user_id: string;
    user_name: string;
    dish_id: string;
    name: string;
    quantity: number;
    price: number;
    restaurant_id: string;
  }>;
  const restaurantId = items[0]?.restaurant_id ?? null;
  const restaurant = restaurantId ? getRestaurant(restaurantId) : null;
  const mappedItems = items.map((item) => ({
    ...item,
    quantity: Number(item.quantity),
    price: Number(item.price),
    line_total: Number(item.price) * Number(item.quantity),
  }));
  const subtotal = mappedItems.reduce((sum, item) => sum + item.line_total, 0);
  const deliveryFee = mappedItems.length ? DELIVERY_FEE : 0;
  const memberCount = Math.max(members.length, 1);
  const baseShare = Math.floor(deliveryFee / memberCount);
  let remainder = deliveryFee - baseShare * memberCount;
  const detailedMembers = members.map((member) => {
    const memberItems = mappedItems.filter((item) => item.user_id === member.user_id);
    const memberSubtotal = memberItems.reduce((sum, item) => sum + item.line_total, 0);
    const deliveryShare = baseShare + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    return {
      user_id: member.user_id,
      name: member.name,
      is_host: member.user_id === String(group.host_user_id),
      items: memberItems,
      item_count: memberItems.reduce((sum, item) => sum + item.quantity, 0),
      subtotal: memberSubtotal,
      delivery_share: deliveryShare,
      amount_due: memberSubtotal + deliveryShare,
    };
  });
  return {
    code: String(group.code),
    host_user_id: String(group.host_user_id),
    is_host: String(group.host_user_id) === user.id,
    status: groupStatus(group),
    share_path: `/?group=${String(group.code)}`,
    restaurant_id: restaurantId,
    restaurant_name: restaurant?.name ?? null,
    members: detailedMembers,
    items: mappedItems,
    item_count: mappedItems.reduce((sum, item) => sum + item.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    total: subtotal + deliveryFee,
  };
}

export function checkoutGroup(user: User, code: string) {
  const group = loadGroup(code);
  if (String(group.host_user_id) !== user.id) {
    throw new AppError(403, "GROUP_HOST_ONLY", "Only the host can checkout the group order.");
  }
  assertOpen(group);
  const items = getDb()
    .prepare("SELECT dish_id, SUM(quantity) AS quantity FROM order_group_items WHERE code = ? GROUP BY dish_id")
    .all(String(group.code)) as Array<{ dish_id: string; quantity: number }>;
  if (!items.length) throw new AppError(409, "GROUP_EMPTY", "The group cart is empty.");
  const restaurants = new Set(items.map((item) => getDish(item.dish_id).restaurant_id));
  if (restaurants.size > 1) {
    throw new AppError(409, "MIXED_RESTAURANT", "A group order cannot mix restaurants.");
  }
  for (const item of items) {
    const dish = getDish(item.dish_id);
    assertDishSafe(user, dish);
  }
  clearCart(user);
  for (const item of items) {
    addToCart(user, item.dish_id, Number(item.quantity));
  }
  getDb().prepare("UPDATE order_groups SET status = 'checked_out' WHERE code = ?").run(String(group.code));
  return { group: getGroup(user, code), cart: viewCart(user) };
}
