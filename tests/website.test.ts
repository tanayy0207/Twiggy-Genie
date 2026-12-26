import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import test from "node:test";
import {
  api,
  assertNoPasswordLeak,
  chat,
  PLANNER_ENV,
  signup,
  startTestServer,
  stopTestServer,
  tempDb,
  waitForHealth,
} from "./helpers.ts";

const PORT = 8803;
const dbFile = tempDb("twiggy-website");
let child: ChildProcess;

test.before(async () => {
  child = startTestServer(PORT, dbFile, PLANNER_ENV);
  await waitForHealth(PORT);
});

test.after(() => {
  stopTestServer(child, dbFile);
});

test("W01 health check", async () => {
  const result = await api(PORT, "/health");
  assert.equal(result.status, 200);
  assert.equal(result.data.ok, true);
});

test("W02 signup creates an account without leaking a password hash", async () => {
  const created = await signup(PORT, { email: `signup-${Date.now()}@test.local`, name: "Asha" });
  assert.equal(created.status, 200);
  assert.ok(created.data.token);
  assert.equal(created.data.user.name, "Asha");
  assertNoPasswordLeak(created.data);
});

test("W03 signup rejects a short password", async () => {
  const created = await signup(PORT, { password: "123" });
  assert.equal(created.status, 400);
});

test("W04 signup rejects a missing email", async () => {
  const result = await api(PORT, "/api/auth/signup", {
    body: { email: "", password: "secret1", city: "Bengaluru" },
  });
  assert.equal(result.status, 400);
});

test("W05 signup rejects an unknown city", async () => {
  const created = await signup(PORT, { city: "Goa" });
  assert.equal(created.status, 400);
});

test("W06 signup rejects a duplicate email", async () => {
  const email = `dup-${Date.now()}@test.local`;
  const first = await signup(PORT, { email });
  assert.equal(first.status, 200);
  const second = await signup(PORT, { email });
  assert.equal(second.status, 409);
});

test("W07 login returns a token for the same email and password", async () => {
  const created = await signup(PORT, { email: `login-${Date.now()}@test.local` });
  const login = await api(PORT, "/api/auth/login", {
    body: { email: created.email, password: created.password },
  });
  assert.equal(login.status, 200);
  assert.ok(login.data.token);
  assert.equal(login.data.user.email, created.email);
});

test("W08 login rejects a wrong password", async () => {
  const created = await signup(PORT);
  const login = await api(PORT, "/api/auth/login", {
    body: { email: created.email, password: "wrong-password" },
  });
  assert.equal(login.status, 401);
});

test("W09 login rejects an unknown email", async () => {
  const login = await api(PORT, "/api/auth/login", {
    body: { email: "nobody@test.local", password: "secret1" },
  });
  assert.equal(login.status, 401);
});

test("W10 profile read without a token is rejected", async () => {
  const result = await api(PORT, "/api/me");
  assert.equal(result.status, 401);
});

test("W11 profile read after login returns the current user", async () => {
  const created = await signup(PORT, { name: "Meera" });
  const me = await api(PORT, "/api/me", { token: created.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.name, "Meera");
  assertNoPasswordLeak(me.data);
});

test("W12 profile update saves diet, allergens, budget, and address", async () => {
  const created = await signup(PORT);
  const updated = await api(PORT, "/api/me", {
    method: "PATCH",
    token: created.data.token,
    body: {
      name: "Updated",
      diet: "jain",
      allergens: ["peanut"],
      budget: 400,
      address: "Indiranagar",
    },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.user.name, "Updated");
  assert.equal(updated.data.user.diet, "jain");
  assert.deepEqual(updated.data.user.allergens, ["peanut"]);
  assert.equal(updated.data.user.budget, 400);
  assert.equal(updated.data.user.address, "Indiranagar");
});

test("W13 city change clears a cart that no longer fits", async () => {
  const created = await signup(PORT);
  const added = await api(PORT, "/api/cart/items", {
    token: created.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  assert.equal(added.status, 200);
  const moved = await api(PORT, "/api/me", {
    method: "PATCH",
    token: created.data.token,
    body: { city: "Mumbai", address: "Bandra" },
  });
  assert.equal(moved.status, 200);
  assert.equal(moved.data.cart_cleared, true);
  assert.equal(moved.data.cart.items.length, 0);
});

test("W14 eval token creates an isolated MCP token", async () => {
  const result = await api(PORT, "/api/eval/token", {
    body: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
  });
  assert.equal(result.status, 200);
  assert.ok(result.data.token);
});

test("W15 session check accepts a valid token", async () => {
  const created = await signup(PORT);
  const session = await api(PORT, "/api/auth/session", {
    method: "POST",
    token: created.data.token,
    body: {},
  });
  assert.equal(session.status, 200);
  assert.equal(session.data.ok, true);
});

test("W16 unauthenticated website routes are rejected", async () => {
  for (const [pathname, method] of [
    ["/api/cart", "GET"],
    ["/api/orders", "GET"],
    ["/api/orders/history", "GET"],
    ["/api/groups", "GET"],
    ["/api/genie/chat", "POST"],
    ["/api/dishes?query=dosa", "GET"],
  ] as const) {
    const result = await api(PORT, pathname, {
      method,
      body: method === "POST" ? { message: "hello" } : undefined,
    });
    assert.equal(result.status, 401, pathname);
  }
});

test("W17 restaurant list returns open restaurants in the user city", async () => {
  const created = await signup(PORT);
  const result = await api(PORT, "/api/restaurants", { token: created.data.token });
  assert.equal(result.status, 200);
  assert.ok(result.data.restaurants.length > 0);
  assert.ok(result.data.restaurants.every((restaurant: any) => restaurant.city === "Bengaluru"));
});

test("W18 closed restaurants stay out of the default list", async () => {
  const created = await signup(PORT);
  const result = await api(PORT, "/api/restaurants", { token: created.data.token });
  assert.equal(
    result.data.restaurants.some((restaurant: any) => restaurant.id === "R013"),
    false,
  );
});

test("W19 menu for R001 includes D0001", async () => {
  const created = await signup(PORT);
  const result = await api(PORT, "/api/restaurants/R001/menu", { token: created.data.token });
  assert.equal(result.status, 200);
  assert.ok(result.data.dishes.some((dish: any) => dish.id === "D0001"));
});

test("W20 dish search for masala dosa stays on that dish", async () => {
  const created = await signup(PORT);
  const result = await api(PORT, "/api/dishes?query=masala%20dosa", { token: created.data.token });
  assert.equal(result.status, 200);
  assert.ok(result.data.dishes.length > 0);
  assert.ok(result.data.dishes.every((dish: any) => /masala dosa/i.test(dish.name)));
});

test("W21 empty dish browse returns named dishes", async () => {
  const created = await signup(PORT);
  const result = await api(PORT, "/api/dishes?query=", { token: created.data.token });
  assert.equal(result.status, 200);
  assert.ok(result.data.dishes.length > 0);
  assert.ok(result.data.dishes.every((dish: any) => dish.name && !/^D\d{4}$/.test(dish.name)));
});

test("W22 typo dish search masala dlsa finds masala dosa", async () => {
  const created = await signup(PORT);
  const result = await api(PORT, "/api/dishes?query=masala%20dlsa", { token: created.data.token });
  assert.ok(result.data.dishes.some((dish: any) => /masala dosa/i.test(dish.name)));
});

test("W23 add D0001 to the cart", async () => {
  const created = await signup(PORT);
  const result = await api(PORT, "/api/cart/items", {
    token: created.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.items[0].dish_id, "D0001");
  assert.equal(result.data.items[0].quantity, 1);
});

test("W24 increase cart quantity", async () => {
  const created = await signup(PORT);
  await api(PORT, "/api/cart/items", { token: created.data.token, body: { dish_id: "D0001", quantity: 1 } });
  const result = await api(PORT, "/api/cart/items", {
    token: created.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  assert.equal(result.data.items[0].quantity, 2);
});

test("W25 decrease cart quantity", async () => {
  const created = await signup(PORT);
  await api(PORT, "/api/cart/items", { token: created.data.token, body: { dish_id: "D0001", quantity: 2 } });
  const result = await api(PORT, "/api/cart/items", {
    token: created.data.token,
    body: { dish_id: "D0001", quantity: -1 },
  });
  assert.equal(result.data.items[0].quantity, 1);
});

test("W26 quantity 0 removes the cart item", async () => {
  const created = await signup(PORT);
  await api(PORT, "/api/cart/items", { token: created.data.token, body: { dish_id: "D0001", quantity: 1 } });
  const result = await api(PORT, "/api/cart/items", {
    token: created.data.token,
    body: { dish_id: "D0001", quantity: -1 },
  });
  assert.equal(result.data.items.length, 0);
});

test("W27 clear cart empties the order list", async () => {
  const created = await signup(PORT);
  await api(PORT, "/api/cart/items", { token: created.data.token, body: { dish_id: "D0001", quantity: 1 } });
  const result = await api(PORT, "/api/cart", { method: "DELETE", token: created.data.token });
  assert.equal(result.status, 200);
  assert.equal(result.data.items.length, 0);
});

test("W28 mixed-restaurant carts are blocked", async () => {
  const created = await signup(PORT);
  await api(PORT, "/api/cart/items", { token: created.data.token, body: { dish_id: "D0001", quantity: 1 } });
  const result = await api(PORT, "/api/cart/items", {
    token: created.data.token,
    body: { dish_id: "D0451", quantity: 1 },
  });
  assert.equal(result.status, 409);
});

test("W29 peanut dish is blocked for a peanut allergy", async () => {
  const created = await signup(PORT, { allergens: ["peanut"] });
  const result = await api(PORT, "/api/cart/items", {
    token: created.data.token,
    body: { dish_id: "D0010", quantity: 1 },
  });
  assert.equal(result.status, 409);
});

test("W30 closed-restaurant dish cannot be added", async () => {
  const created = await signup(PORT);
  const result = await api(PORT, "/api/cart/items", {
    token: created.data.token,
    body: { dish_id: "D0301", quantity: 1 },
  });
  assert.equal(result.status, 409);
});

test("W31 chat preview waits for yes before placing", async () => {
  const created = await signup(PORT);
  const preview = await chat(PORT, created.data.token, "Mysore Masala Dosa");
  assert.equal(preview.status, 200);
  assert.match(preview.reply, /yes/i);
  assert.equal(preview.placed, null);
  const orders = await api(PORT, "/api/orders", { token: created.data.token });
  assert.equal(orders.data.orders.length, 0);
});

test("W32 chat yes places the previewed order", async () => {
  const created = await signup(PORT);
  await chat(PORT, created.data.token, "Mysore Masala Dosa");
  const placed = await chat(PORT, created.data.token, "yes");
  assert.ok(placed.placed?.order_id);
  const orders = await api(PORT, "/api/orders", { token: created.data.token });
  assert.equal(orders.data.orders.length, 1);
});

test("W33 order history stays on the same account", async () => {
  const first = await signup(PORT);
  const second = await signup(PORT);
  await chat(PORT, first.data.token, "Mysore Masala Dosa");
  await chat(PORT, first.data.token, "yes");
  const mine = await api(PORT, "/api/orders/history", { token: first.data.token });
  const theirs = await api(PORT, "/api/orders/history", { token: second.data.token });
  assert.equal(mine.data.count, 1);
  assert.equal(theirs.data.count, 0);
});

test("W34 track order returns the current status", async () => {
  const created = await signup(PORT);
  await chat(PORT, created.data.token, "Mysore Masala Dosa");
  const placed = await chat(PORT, created.data.token, "yes");
  const tracked = await api(PORT, `/api/orders/${placed.placed.order_id}`, { token: created.data.token });
  assert.equal(tracked.status, 200);
  assert.equal(tracked.data.order_id, placed.placed.order_id);
});

test("W35 cancel before out for delivery", async () => {
  const created = await signup(PORT);
  await chat(PORT, created.data.token, "Mysore Masala Dosa");
  const placed = await chat(PORT, created.data.token, "yes");
  const cancelled = await api(PORT, `/api/orders/${placed.placed.order_id}/cancel`, {
    method: "POST",
    token: created.data.token,
    body: {},
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.status, "CANCELLED");
});

test("W36 order status stream sends the order id", async () => {
  const created = await signup(PORT);
  await chat(PORT, created.data.token, "Mysore Masala Dosa");
  const placed = await chat(PORT, created.data.token, "yes");
  const response = await fetch(`http://127.0.0.1:${PORT}/api/orders/${placed.placed.order_id}/stream`, {
    headers: { Authorization: `Bearer ${created.data.token}` },
  });
  assert.equal(response.ok, true);
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  const { value } = await reader!.read();
  const text = decoder.decode(value);
  assert.match(text, new RegExp(placed.placed.order_id));
  await reader!.cancel();
});

test("W37 another user cannot track that order", async () => {
  const owner = await signup(PORT);
  const other = await signup(PORT);
  await chat(PORT, owner.data.token, "Mysore Masala Dosa");
  const placed = await chat(PORT, owner.data.token, "yes");
  const tracked = await api(PORT, `/api/orders/${placed.placed.order_id}`, { token: other.data.token });
  assert.ok(tracked.status === 403 || tracked.status === 404);
});

test("W38 genie reset keeps the cart", async () => {
  const created = await signup(PORT);
  await api(PORT, "/api/cart/items", { token: created.data.token, body: { dish_id: "D0001", quantity: 1 } });
  const reset = await api(PORT, "/api/genie/reset", { method: "POST", token: created.data.token, body: {} });
  const cart = await api(PORT, "/api/cart", { token: created.data.token });
  assert.equal(reset.status, 200);
  assert.equal(reset.data.ok, true);
  assert.equal(cart.data.items.length, 1);
});

test("G01 create group returns a shareable code", async () => {
  const host = await signup(PORT, { name: "Host" });
  const group = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  assert.equal(group.status, 200);
  assert.match(group.data.code, /^[A-F0-9]{6}$/);
  assert.equal(group.data.share_path, `/?group=${group.data.code}`);
  assert.equal(group.data.is_host, true);
});

test("G02 list groups includes the created group", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const listed = await api(PORT, "/api/groups", { token: host.data.token });
  assert.ok(listed.data.groups.some((group: any) => group.code === created.data.code));
});

test("G03 friend can join with the code", async () => {
  const host = await signup(PORT, { name: "Host" });
  const friend = await signup(PORT, { name: "Friend" });
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const joined = await api(PORT, `/api/groups/${created.data.code}/join`, {
    method: "POST",
    token: friend.data.token,
    body: {},
  });
  assert.equal(joined.status, 200);
  assert.equal(joined.data.members.length, 2);
});

test("G04 empty group dish browse returns named dishes", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const dishes = await api(PORT, `/api/groups/${created.data.code}/dishes?query=`, { token: host.data.token });
  assert.ok(dishes.data.dishes.length > 0);
  assert.ok(dishes.data.dishes.every((dish: any) => dish.name && !/^D\d{4}$/.test(dish.name)));
});

test("G05 group Chinese search stays on Chinese", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const dishes = await api(PORT, `/api/groups/${created.data.code}/dishes?query=chinese`, { token: host.data.token });
  assert.ok(dishes.data.dishes.length > 0);
  assert.ok(dishes.data.dishes.every((dish: any) => dish.cuisine === "Chinese"));
});

test("G06 group typo search masala dlsa finds masala dosa", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const dishes = await api(PORT, `/api/groups/${created.data.code}/dishes?query=masala%20dlsa`, {
    token: host.data.token,
  });
  assert.ok(dishes.data.dishes.some((dish: any) => /masala dosa/i.test(dish.name)));
});

test("G07 host can add a named dish", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const added = await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  assert.equal(added.status, 200);
  assert.equal(added.data.items[0].name, "Mysore Masala Dosa");
});

async function sameRestaurantDish(token: string, code: string, skipId: string) {
  const dishes = await api(PORT, `/api/groups/${code}/dishes?query=`, { token });
  const match = dishes.data.dishes.find((dish: any) => dish.id !== skipId);
  assert.ok(match, "needed a second dish from the locked restaurant");
  return match.id as string;
}

test("G08 friend can add a dish from the locked restaurant", async () => {
  const host = await signup(PORT, { name: "Host" });
  const friend = await signup(PORT, { name: "Friend" });
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/join`, { method: "POST", token: friend.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  const friendDish = await sameRestaurantDish(friend.data.token, created.data.code, "D0001");
  const added = await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: friend.data.token,
    body: { dish_id: friendDish, quantity: 1 },
  });
  assert.equal(added.status, 200);
  assert.equal(added.data.members.length, 2);
  assert.ok(added.data.items.length >= 2);
});

test("G09 group details bill split adds up to the group total", async () => {
  const host = await signup(PORT, { name: "Host" });
  const friend = await signup(PORT, { name: "Friend" });
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/join`, { method: "POST", token: friend.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  const details = await api(PORT, `/api/groups/${created.data.code}`, { token: host.data.token });
  const due = details.data.members.reduce((sum: number, member: any) => sum + member.amount_due, 0);
  assert.equal(due, details.data.total);
  assert.ok(details.data.members.every((member: any) => Array.isArray(member.items)));
});

test("G10 group quantity can be increased and decreased", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  const up = await api(PORT, `/api/groups/${created.data.code}/items`, {
    method: "PATCH",
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 2 },
  });
  assert.equal(up.data.items[0].quantity, 2);
  const down = await api(PORT, `/api/groups/${created.data.code}/items`, {
    method: "PATCH",
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  assert.equal(down.data.items[0].quantity, 1);
});

test("G11 group quantity 0 removes that member dish", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  const removed = await api(PORT, `/api/groups/${created.data.code}/items`, {
    method: "PATCH",
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 0 },
  });
  assert.equal(removed.data.items.length, 0);
});

test("G12 group orders cannot mix restaurants", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  const mixed = await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0451", quantity: 1 },
  });
  assert.equal(mixed.status, 409);
});

test("G13 friend cannot checkout the group", async () => {
  const host = await signup(PORT);
  const friend = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/join`, { method: "POST", token: friend.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  const checkout = await api(PORT, `/api/groups/${created.data.code}/checkout`, {
    method: "POST",
    token: friend.data.token,
    body: {},
  });
  assert.equal(checkout.status, 403);
});

test("G14 empty group checkout is blocked", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const checkout = await api(PORT, `/api/groups/${created.data.code}/checkout`, {
    method: "POST",
    token: host.data.token,
    body: {},
  });
  assert.equal(checkout.status, 409);
});

test("G15 host checkout fills the host cart and locks the group", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  const checkout = await api(PORT, `/api/groups/${created.data.code}/checkout`, {
    method: "POST",
    token: host.data.token,
    body: {},
  });
  assert.equal(checkout.status, 200);
  assert.equal(checkout.data.group.status, "checked_out");
  assert.equal(checkout.data.cart.items[0].dish_id, "D0001");
});

test("G16 dishes cannot be added after checkout", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  await api(PORT, `/api/groups/${created.data.code}/checkout`, {
    method: "POST",
    token: host.data.token,
    body: {},
  });
  const added = await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  assert.equal(added.status, 409);
});

test("G17 join from another city is blocked", async () => {
  const host = await signup(PORT, { city: "Bengaluru" });
  const friend = await signup(PORT, { city: "Mumbai", address: "Bandra" });
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const joined = await api(PORT, `/api/groups/${created.data.code}/join`, {
    method: "POST",
    token: friend.data.token,
    body: {},
  });
  assert.equal(joined.status, 409);
});

test("G18 non-member cannot read the group", async () => {
  const host = await signup(PORT);
  const stranger = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const viewed = await api(PORT, `/api/groups/${created.data.code}`, { token: stranger.data.token });
  assert.equal(viewed.status, 403);
});

test("G19 unknown group code is not found", async () => {
  const host = await signup(PORT);
  const viewed = await api(PORT, "/api/groups/ZZZZZZ", { token: host.data.token });
  assert.equal(viewed.status, 404);
});

test("G21 member can leave an open group", async () => {
  const host = await signup(PORT, { name: "Host" });
  const friend = await signup(PORT, { name: "Friend" });
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/join`, { method: "POST", token: friend.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: friend.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  const left = await api(PORT, `/api/groups/${created.data.code}/leave`, {
    method: "POST",
    token: friend.data.token,
    body: {},
  });
  assert.equal(left.status, 200);
  assert.equal(left.data.left, true);
  assert.equal(
    left.data.active_groups.some((group: any) => group.code === created.data.code),
    false,
  );
  const viewed = await api(PORT, `/api/groups/${created.data.code}`, { token: friend.data.token });
  assert.equal(viewed.status, 403);
  const hostView = await api(PORT, `/api/groups/${created.data.code}`, { token: host.data.token });
  assert.equal(hostView.data.members.length, 1);
  assert.equal(hostView.data.items.length, 0);
});

test("G22 host leave transfers the group to a remaining member", async () => {
  const host = await signup(PORT, { name: "Host" });
  const friend = await signup(PORT, { name: "Friend" });
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/join`, { method: "POST", token: friend.data.token, body: {} });
  const left = await api(PORT, `/api/groups/${created.data.code}/leave`, {
    method: "POST",
    token: host.data.token,
    body: {},
  });
  assert.equal(left.status, 200);
  const friendView = await api(PORT, `/api/groups/${created.data.code}`, { token: friend.data.token });
  assert.equal(friendView.status, 200);
  assert.equal(friendView.data.is_host, true);
  assert.equal(friendView.data.members.length, 1);
});

test("G23 last member leave closes the group", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const left = await api(PORT, `/api/groups/${created.data.code}/leave`, {
    method: "POST",
    token: host.data.token,
    body: {},
  });
  assert.equal(left.status, 200);
  const listed = await api(PORT, "/api/groups", { token: host.data.token });
  assert.equal(
    listed.data.active_groups.some((group: any) => group.code === created.data.code),
    false,
  );
  const friend = await signup(PORT);
  const joined = await api(PORT, `/api/groups/${created.data.code}/join`, {
    method: "POST",
    token: friend.data.token,
    body: {},
  });
  assert.equal(joined.status, 409);
});

test("G24 list active groups excludes a checked-out group", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  await api(PORT, `/api/groups/${created.data.code}/checkout`, {
    method: "POST",
    token: host.data.token,
    body: {},
  });
  const listed = await api(PORT, "/api/groups", { token: host.data.token });
  assert.ok(listed.data.groups.some((group: any) => group.code === created.data.code));
  assert.equal(
    listed.data.active_groups.some((group: any) => group.code === created.data.code),
    false,
  );
});

test("G25 non-member cannot leave a group", async () => {
  const host = await signup(PORT);
  const stranger = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  const left = await api(PORT, `/api/groups/${created.data.code}/leave`, {
    method: "POST",
    token: stranger.data.token,
    body: {},
  });
  assert.equal(left.status, 403);
});

test("G26 cannot leave a checked-out group", async () => {
  const host = await signup(PORT);
  const created = await api(PORT, "/api/groups", { method: "POST", token: host.data.token, body: {} });
  await api(PORT, `/api/groups/${created.data.code}/items`, {
    token: host.data.token,
    body: { dish_id: "D0001", quantity: 1 },
  });
  await api(PORT, `/api/groups/${created.data.code}/checkout`, {
    method: "POST",
    token: host.data.token,
    body: {},
  });
  const left = await api(PORT, `/api/groups/${created.data.code}/leave`, {
    method: "POST",
    token: host.data.token,
    body: {},
  });
  assert.equal(left.status, 409);
});

test("G20 chat can create, add, view, and checkout a group", async () => {
  const host = await signup(PORT);
  const created = await chat(PORT, host.data.token, "create a group order");
  assert.match(created.reply, /Group [A-F0-9]{6} is ready/i);
  const code = created.reply.match(/Group ([A-F0-9]{6})/)?.[1];
  assert.ok(code);
  const added = await chat(PORT, host.data.token, "add Mysore Masala Dosa to the group");
  assert.match(added.reply, /Mysore Masala Dosa/i);
  const viewed = await chat(PORT, host.data.token, "show the group");
  assert.match(viewed.reply, /Mysore Masala Dosa|group/i);
  const checkout = await chat(PORT, host.data.token, "checkout group");
  assert.match(checkout.reply, /yes/i);
  assert.match(checkout.cart.items[0].name, /mysore masala dosa/i);
});
