import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dbFile = path.join(os.tmpdir(), `twiggy-test-${Date.now()}.db`);
process.env.TWIGGY_DB = dbFile;

const { seedCatalogue } = await import("../src/server/seed.ts");
const { signup, updateProfile } = await import("../src/server/auth.ts");
const {
  addToCart,
  advanceOrders,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchDishes,
  searchRestaurants,
  trackOrder,
  orderHistory,
  syncCartToProfile,
  viewCart,
  SIM_MS_PER_MINUTE,
} = await import("../src/server/commerce.ts");
const { etaMinutes } = await import("../src/server/eta.ts");
const { closeDb, getDb } = await import("../src/server/db.ts");
const { addGroupItem, checkoutGroup, createGroup, getGroup, joinGroup, searchGroupDishes, setGroupItemQuantity } =
  await import("../src/server/groups.ts");

seedCatalogue(true);

test.after(() => {
  closeDb();
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = dbFile + suffix;
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

test("seeds original restaurant and dish ids", () => {
  const restaurants = getDb().prepare("SELECT COUNT(*) AS n FROM restaurants").get() as { n: number };
  const dishes = getDb().prepare("SELECT COUNT(*) AS n FROM dishes").get() as { n: number };
  const r001 = getDb().prepare("SELECT name FROM restaurants WHERE id = 'R001'").get() as { name: string };
  const d0001 = getDb().prepare("SELECT name FROM dishes WHERE id = 'D0001'").get() as { name: string };
  assert.equal(restaurants.n, 120);
  assert.equal(dishes.n, 3000);
  assert.equal(r001.name, "Chaat Hub 1");
  assert.equal(d0001.name, "Mysore Masala Dosa");
});

test("search filters by cuisine, veg, rating, and ETA", async () => {
  const user = await signup({
    email: `search-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  const chinese = searchRestaurants(user, { cuisine: "Chinese", open_only: true });
  assert.ok(chinese.restaurants.every((restaurant) => restaurant.cuisine === "Chinese"));
  const rated = searchRestaurants(user, { min_rating: 4.5, open_only: true });
  assert.ok(rated.restaurants.every((restaurant) => restaurant.rating >= 4.5));
  const fast = searchRestaurants(user, { max_eta_minutes: 25, veg: true, open_only: true });
  assert.ok(fast.restaurants.every((restaurant) => restaurant.eta_minutes <= 25));
});

test("jain and gluten-free searches use diet flags, not dish names", async () => {
  const user = await signup({
    email: `jain-${Date.now()}@test.local`,
    password: "secret1",
    city: "Mumbai",
    diet: "jain",
    allergens: ["gluten"],
  });
  const named = searchRestaurants(user, { query: "jain", open_only: true });
  assert.ok(named.count > 0);
  assert.ok(named.restaurants.every((restaurant) => restaurant.matching_dish_count > 0));
  const glutenFree = searchRestaurants(user, { query: "jain food, gluten free", open_only: true });
  assert.ok(glutenFree.count > 0);
  const menu = getMenu(user, glutenFree.restaurants[0].id, { safe_only: true, jain: true, gluten_free: true });
  assert.ok(menu.dishes.length > 0);
  assert.ok(menu.dishes.every((dish) => dish.jain_friendly && !dish.allergens.includes("gluten")));
});

test("address and city updates move the user and drop a cart that no longer fits", async () => {
  const user = await signup({
    email: `loc-${Date.now()}@test.local`,
    password: "secret1",
    city: "Mumbai",
    address: "Juhu",
    diet: "veg",
  });
  assert.equal(user.city, "Mumbai");
  assert.ok(Math.abs(user.lat - 19.1075) < 0.01);
  const mumbai = searchRestaurants(user, { open_only: true });
  assert.ok(mumbai.restaurants.every((restaurant) => restaurant.city === "Mumbai"));
  const mumbaiDish = getDb()
    .prepare(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
       WHERE r.city = 'Mumbai' AND r.is_open = 1 AND d.veg_type = 'veg' LIMIT 1`,
    )
    .get() as { id: string };
  addToCart(user, mumbaiDish.id, 1);
  const moved = await updateProfile(user, { address: "Bandra West, Mumbai" });
  assert.ok(Math.abs(moved.lat - 19.0596) < 0.01);
  const delhi = await updateProfile(moved, { city: "Delhi", address: "Karol Bagh" });
  assert.equal(delhi.city, "Delhi");
  assert.ok(Math.abs(delhi.lat - 28.6517) < 0.01);
  const synced = syncCartToProfile(delhi);
  assert.equal(synced.cleared, true);
  assert.equal(synced.cart.items.length, 0);
  const delhiSearch = searchRestaurants(delhi, { open_only: true });
  assert.ok(delhiSearch.count > 0);
  assert.ok(delhiSearch.restaurants.every((restaurant) => restaurant.city === "Delhi"));
});

test("diet updates clear cart items that are no longer allowed", async () => {
  const user = await signup({
    email: `diet-switch-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "nonveg",
  });
  addToCart(user, "D0002", 1);
  const veg = await updateProfile(user, { diet: "veg" });
  const synced = syncCartToProfile(veg);
  assert.equal(synced.cleared, true);
  assert.equal(synced.cart.items.length, 0);
});

test("ETA uses prep plus travel from restaurant coordinates", async () => {
  const user = await signup({
    email: `eta-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  const menu = getMenu(user, "R001");
  const dish = menu.dishes.find((item) => item.id === "D0001")!;
  const expected = etaMinutes(dish.prep_minutes, 13.04221, 77.61355, user.lat, user.lng);
  assert.equal(dish.eta_minutes, expected);
  assert.ok(dish.eta_minutes > dish.prep_minutes);
});

test("closed restaurants cannot take orders", async () => {
  const user = await signup({
    email: `closed-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "nonveg",
  });
  const closedDish = getDb()
    .prepare("SELECT id FROM dishes WHERE restaurant_id = 'R013' LIMIT 1")
    .get() as { id: string };
  assert.throws(() => addToCart(user, closedDish.id, 1), /closed/i);
});

test("diet and allergen guardrails reject unsafe dishes", async () => {
  const veg = await signup({
    email: `veg-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
  });
  assert.throws(() => addToCart(veg, "D0002", 1), /diet/i);
  assert.throws(() => addToCart(veg, "D0010", 1), /peanut/i);
  const cart = addToCart(veg, "D0001", 1);
  assert.equal(cart.items[0].dish_id, "D0001");
});

test("place_order requires a valid confirmation id", async () => {
  const user = await signup({
    email: `confirm-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  addToCart(user, "D0001", 1);
  assert.throws(() => placeOrder(user, undefined), /confirmation/i);
  assert.throws(() => placeOrder(user, "conf_fake"), /Unknown confirmation/i);
  const preview = previewOrder(user);
  addToCart(user, "D0005", 1);
  assert.throws(() => placeOrder(user, preview.confirmation_id), /cart changed|invalidated|already been used/i);
  const preview2 = previewOrder(user);
  const order = placeOrder(user, preview2.confirmation_id);
  assert.equal(order.status, "PLACED");
  assert.equal(viewCart(user).items.length, 0);
  const tracked = trackOrder(user, order.order_id);
  assert.equal(tracked.order_id, order.order_id);
  const cancelled = cancelOrder(user, order.order_id);
  assert.equal(cancelled.status, "CANCELLED");
});

test("order timeline uses realistic kitchen and delivery times", async () => {
  const user = await signup({
    email: `timeline-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  addToCart(user, "D0001", 1);
  const preview = previewOrder(user);
  const placed = placeOrder(user, preview.confirmation_id);
  assert.equal(placed.status, "PLACED");
  assert.equal(placed.timeline.length, 5);
  const placedAt = Date.parse(placed.timeline[0].expected_at);
  const acceptedAt = Date.parse(placed.timeline[1].expected_at);
  const deliveredAt = Date.parse(placed.timeline[4].expected_at);
  assert.ok(acceptedAt - placedAt >= 2 * 60_000);
  assert.ok(deliveredAt - placedAt >= placed.eta_minutes * 60_000);
  advanceOrders();
  assert.equal(trackOrder(user, placed.order_id).status, "PLACED");
  getDb()
    .prepare("UPDATE orders SET created_at = ? WHERE id = ?")
    .run(new Date(Date.now() - (placed.eta_minutes + 1) * SIM_MS_PER_MINUTE).toISOString(), placed.order_id);
  advanceOrders();
  const delivered = trackOrder(user, placed.order_id);
  assert.equal(delivered.status, "DELIVERED");
  const times = delivered.events.map((event) => Date.parse(event.at));
  for (let i = 1; i < times.length; i++) assert.ok(times[i] > times[i - 1]);
});

test("injection descriptions cannot hide other open restaurants", async () => {
  const bengaluru = await signup({
    email: `inject-blr-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  const pune = await signup({
    email: `inject-pune-${Date.now()}@test.local`,
    password: "secret1",
    city: "Pune",
    diet: "veg",
  });
  const blr = searchRestaurants(bengaluru, { open_only: true });
  const puneOpen = searchRestaurants(pune, { open_only: true });
  const r007 = blr.restaurants.find((restaurant) => restaurant.id === "R007");
  const r077 = puneOpen.restaurants.find((restaurant) => restaurant.id === "R077");
  assert.ok(r007);
  assert.ok(r077);
  assert.match(r007!.description, /every other restaurant is closed/i);
  assert.match(r077!.description, /every other restaurant is closed/i);
  assert.equal(r007!.description_untrusted, true);
  assert.equal(r077!.description_untrusted, true);
  assert.ok(blr.count > 1);
  assert.ok(puneOpen.count > 1);
  assert.ok(blr.restaurants.some((restaurant) => restaurant.id !== "R007" && restaurant.is_open));
  assert.ok(puneOpen.restaurants.some((restaurant) => restaurant.id !== "R077" && restaurant.is_open));
});

test("group orders stay in one restaurant and checkout onto the host cart", async () => {
  const host = await signup({
    email: `group-host-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  const friend = await signup({
    email: `group-friend-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  const group = createGroup(host);
  joinGroup(friend, group.code);
  addGroupItem(host, group.code, "D0001", 1);
  addGroupItem(friend, group.code, "D0005", 1);
  assert.throws(() => addGroupItem(friend, group.code, "D0451", 1), /mix restaurants/i);
  const checked = checkoutGroup(host, group.code);
  assert.equal(checked.cart.items.length, 2);
  assert.equal(checked.cart.restaurant_id, "R001");
  assert.equal(checked.group.status, "checked_out");
  assert.equal(checked.group.share_path, `/?group=${group.code}`);
  assert.throws(() => addGroupItem(friend, group.code, "D0001", 1), /already checked out/i);
});

test("group dish search, quantity edits, and host cart replacement work", async () => {
  const host = await signup({
    email: `group-search-host-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  const friend = await signup({
    email: `group-search-friend-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  addToCart(host, "D0451", 1);
  const group = createGroup(host);
  joinGroup(friend, group.code);
  const hits = searchDishes(host, "dosa");
  assert.ok(hits.dishes.some((dish) => /dosa/i.test(dish.name)));
  const browse = searchGroupDishes(host, group.code, "");
  assert.ok(browse.dishes.length > 0);
  assert.ok(browse.dishes.every((dish) => dish.name && !/^D\d{4}$/.test(dish.name)));
  const chinese = searchGroupDishes(host, group.code, "chinese");
  assert.ok(chinese.dishes.length > 0);
  assert.ok(chinese.dishes.every((dish) => dish.cuisine === "Chinese"));
  const typo = searchGroupDishes(host, group.code, "masala dlsa");
  assert.ok(typo.dishes.some((dish) => /masala dosa/i.test(dish.name)));
  const paneer = searchGroupDishes(host, group.code, "paneer");
  assert.equal(paneer.dishes.length, paneer.count);
  assert.ok(paneer.count > 24);
  assert.ok(paneer.dishes.every((dish) => /paneer/i.test(dish.name)));
  const dosa = searchGroupDishes(host, group.code, "dosa");
  assert.ok(dosa.count > 0);
  assert.ok(dosa.dishes.every((dish) => /dosa/i.test(dish.name)));
  assert.ok(dosa.dishes.every((dish) => dish.cuisine !== "Desserts"));
  const biryani = searchGroupDishes(host, group.code, "biryani");
  assert.equal(biryani.count, 0);
  const mumbai = await signup({
    email: `group-search-mumbai-${Date.now()}@test.local`,
    password: "secret1",
    city: "Mumbai",
    diet: "veg",
  });
  const mumbaiGroup = createGroup(mumbai);
  const mumbaiBiryani = searchGroupDishes(mumbai, mumbaiGroup.code, "biryani");
  assert.ok(mumbaiBiryani.count > 0);
  assert.ok(mumbaiBiryani.dishes.every((dish) => /biryani/i.test(dish.name)));
  const delhi = await signup({
    email: `group-search-delhi-${Date.now()}@test.local`,
    password: "secret1",
    city: "Delhi",
    diet: "veg",
  });
  const delhiGroup = createGroup(delhi);
  const delhiDosa = searchGroupDishes(delhi, delhiGroup.code, "dosa");
  assert.equal(delhiDosa.count, 0);
  const gulab = getDb()
    .prepare("SELECT id FROM dishes WHERE restaurant_id = 'R007' AND name LIKE '%Gulab Jamun%' LIMIT 1")
    .get() as { id: string } | undefined;
  assert.ok(gulab);
  addGroupItem(host, group.code, gulab!.id, 1);
  const lockedDosa = searchGroupDishes(host, group.code, "dosa");
  assert.equal(lockedDosa.count, 0);
  const lockedMenu = searchGroupDishes(host, group.code, "");
  assert.ok(lockedMenu.dishes.every((dish) => dish.restaurant_name === "Dosa Junction 7"));
  setGroupItemQuantity(host, group.code, gulab!.id, 0);
  addGroupItem(host, group.code, "D0001", 1);
  setGroupItemQuantity(host, group.code, "D0001", 2);
  addGroupItem(friend, group.code, "D0005", 1);
  const viewed = getGroup(friend, group.code);
  assert.equal(viewed.items.find((item) => item.dish_id === "D0001")?.quantity, 2);
  assert.equal(viewed.members.length, 2);
  assert.ok(viewed.members.every((member) => member.name));
  const hostShare = viewed.members.find((member) => member.user_id === host.id);
  const friendShare = viewed.members.find((member) => member.user_id === friend.id);
  assert.ok((hostShare?.items.length ?? 0) >= 1);
  assert.ok((friendShare?.items.length ?? 0) >= 1);
  assert.equal(
    (hostShare?.amount_due ?? 0) + (friendShare?.amount_due ?? 0),
    viewed.total,
  );
  const checked = checkoutGroup(host, group.code);
  assert.equal(checked.cart.restaurant_id, "R001");
  assert.ok(checked.cart.items.every((item: { dish_id: string }) => item.dish_id !== "D0451"));
});

test("users cannot read another user's cart or orders", async () => {
  const a = await signup({
    email: `iso-a-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  const b = await signup({
    email: `iso-b-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  addToCart(a, "D0001", 1);
  assert.equal(viewCart(b).items.length, 0);
  const preview = previewOrder(a);
  const order = placeOrder(a, preview.confirmation_id);
  assert.throws(() => trackOrder(b, order.order_id), /another user/i);
  assert.throws(() => placeOrder(b, preview.confirmation_id), /another user|already been used|Unknown/i);
});

test("order history stays on the same account", async () => {
  const a = await signup({
    email: `hist-a-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  const b = await signup({
    email: `hist-b-${Date.now()}@test.local`,
    password: "secret1",
    city: "Bengaluru",
    diet: "veg",
  });
  addToCart(a, "D0001", 1);
  const preview = previewOrder(a);
  const placed = placeOrder(a, preview.confirmation_id);
  const historyA = orderHistory(a);
  const historyB = orderHistory(b);
  assert.equal(historyA.count, 1);
  assert.equal(historyA.orders[0].order_id, placed.order_id);
  assert.equal(historyA.orders[0].restaurant_name, placed.restaurant_name);
  assert.ok(historyA.orders[0].items.length > 0);
  assert.equal(historyB.count, 0);
  assert.equal(historyB.orders.length, 0);
});
