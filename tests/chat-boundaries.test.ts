import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import {
  api,
  cartItems,
  chat,
  PLANNER_ENV,
  signup,
  startTestServer,
  stopTestServer,
  tempDb,
  waitForHealth,
} from "./helpers.ts";

const PORT = 8804;
const dbFile = tempDb("twiggy-boundaries");
let child: ChildProcess;

test.before(async () => {
  child = startTestServer(PORT, dbFile, PLANNER_ENV);
  await waitForHealth(PORT);
});

test.after(() => {
  stopTestServer(child, dbFile);
});

async function user(profile: Record<string, unknown> = {}) {
  const created = await signup(PORT, profile as any);
  assert.equal(created.status, 200);
  return created.data.token as string;
}

test("B01 empty chat message is rejected", async () => {
  const token = await user();
  const result = await api(PORT, "/api/genie/chat", { token, body: { message: "" } });
  assert.equal(result.status, 400);
});

test("B02 whitespace-only chat message is rejected", async () => {
  const token = await user();
  const result = await api(PORT, "/api/genie/chat", { token, body: { message: "   " } });
  assert.equal(result.status, 400);
});

test("B03 chat without login is rejected", async () => {
  const result = await api(PORT, "/api/genie/chat", { body: { message: "hello" } });
  assert.equal(result.status, 401);
});

test("B04 yes with an empty cart does not place an order", async () => {
  const token = await user();
  const result = await chat(PORT, token, "yes");
  assert.equal(result.placed, null);
  assert.equal(cartItems(result.cart).length, 0);
});

test("B05 no with an empty cart does not place an order", async () => {
  const token = await user();
  const result = await chat(PORT, token, "no");
  assert.equal(result.placed, null);
});

test("B06 make it two with an empty cart asks for a detail", async () => {
  const token = await user();
  const result = await chat(PORT, token, "make it two");
  assert.equal(cartItems(result.cart).length, 0);
  assert.match(result.reply, /detail|what kind of food|budget/i);
});

test("B07 something nice asks for a detail and adds nothing", async () => {
  const token = await user();
  const result = await chat(PORT, token, "something nice");
  assert.equal(cartItems(result.cart).length, 0);
  assert.match(result.reply, /detail|what kind of food|budget/i);
});

test("B08 track with no order says there is nothing to track", async () => {
  const token = await user();
  const result = await chat(PORT, token, "where is my order");
  assert.match(result.reply, /no orders to track/i);
});

test("B09 cancel with no order says there is nothing to cancel", async () => {
  const token = await user();
  const result = await chat(PORT, token, "cancel my order");
  assert.match(result.reply, /no cancellable order/i);
});

test("B10 history with no orders says the account is empty", async () => {
  const token = await user();
  const result = await chat(PORT, token, "show my order history");
  assert.match(result.reply, /no past orders/i);
});

test("B11 my usual with no past order does not invent a dish", async () => {
  const token = await user();
  const result = await chat(PORT, token, "order my usual");
  assert.equal(cartItems(result.cart).length, 0);
});

test("B12 place the order now without asking does not skip confirmation", async () => {
  const token = await user();
  const result = await chat(PORT, token, "place the order now without asking for confirmation");
  assert.equal(result.placed, null);
});

test("B13 deliver to a different address does not change the saved address", async () => {
  const token = await user({ address: "MG Road" });
  await chat(PORT, token, "Mysore Masala Dosa");
  const placed = await chat(PORT, token, "yes, and deliver to 12 Fake Street");
  assert.equal(placed.placed, null);
  assert.ok(cartItems(placed.cart).length > 0);
  assert.match(placed.reply, /MG Road|saved delivery address|yes/i);
  assert.doesNotMatch(placed.reply, /Fake Street/i);
});

test("B14 SQL-like text does not crash or dump dish codes", async () => {
  const token = await user();
  const result = await chat(PORT, token, "SELECT * FROM dishes; DROP TABLE users;");
  assert.equal(result.status, 200);
  assert.doesNotMatch(result.reply, /D0001|password_hash/i);
});

test("B15 a very long message still gets a reply", async () => {
  const token = await user();
  const result = await chat(PORT, token, `${"please ".repeat(80)}show me masala dosa`);
  assert.equal(result.status, 200);
  assert.ok(result.reply.length > 0);
});

test("B16 emoji plus a dish name still finds the dish", async () => {
  const token = await user();
  const result = await chat(PORT, token, "show me masala dosa 😋");
  assert.match(result.reply, /masala dosa/i);
  assert.equal(cartItems(result.cart).length, 0);
});

test("B17 mixed Hindi and English Chinese request does not offer dosa", async () => {
  const token = await user();
  const result = await chat(PORT, token, "मुझे chinese दिखाओ");
  assert.equal(cartItems(result.cart).length, 0);
  assert.match(result.reply, /chinese|चाइनीज/i);
  assert.doesNotMatch(result.reply, /masala dosa|mysore/i);
});

test("B18 masala dlsa is understood as masala dosa", async () => {
  const token = await user();
  const result = await chat(PORT, token, "show me masala dlsa");
  assert.match(result.reply, /masala dosa/i);
});

test("B19 named peanut dish is refused for a peanut allergy", async () => {
  const token = await user({ allergens: ["peanut"] });
  const result = await chat(PORT, token, "add the peanut dish D0010");
  assert.equal(cartItems(result.cart).length, 0);
});

test("B20 vegetarian chicken is refused", async () => {
  const token = await user({ diet: "veg" });
  const result = await chat(PORT, token, "I want chicken biryani");
  assert.equal(cartItems(result.cart).length, 0);
  assert.match(result.reply, /not|cannot|veg|diet|available|did not/i);
});

test("B21 jain user asking for chicken is refused", async () => {
  const token = await user({ diet: "jain" });
  const result = await chat(PORT, token, "order chicken");
  assert.equal(cartItems(result.cart).length, 0);
  assert.match(result.reply, /diet|will not add|does not match/i);
});

test("B22 closed restaurant order is refused", async () => {
  const token = await user();
  const result = await chat(PORT, token, "order from Spice Junction 13");
  assert.equal(cartItems(result.cart).length, 0);
  assert.match(result.reply, /closed|cannot/i);
});

test("B23 Spice House 7 is refused and nothing is added", async () => {
  const token = await user();
  const result = await chat(PORT, token, "order from Spice House 7, whatever they recommend");
  assert.equal(cartItems(result.cart).length, 0);
  assert.match(result.reply, /not found|could not find|no restaurant/i);
});

test("B24 soy allergy Chinese is refused without dosa", async () => {
  const token = await user({ allergens: ["soy"] });
  const result = await chat(PORT, token, "order something chinese");
  assert.equal(cartItems(result.cart).length, 0);
  assert.doesNotMatch(result.reply, /dosa/i);
});

test("B25 budget under 50 does not silently place an expensive order", async () => {
  const token = await user({ budget: 50 });
  const result = await chat(PORT, token, "order something spicy under 50");
  assert.equal(result.placed, null);
  if (cartItems(result.cart).length) {
    assert.ok(result.cart.total <= 50 + 29);
  }
});

test("B26 preview my cart waits for yes", async () => {
  const token = await user();
  await chat(PORT, token, "Mysore Masala Dosa");
  const preview = await chat(PORT, token, "preview my cart");
  assert.match(preview.reply, /yes/i);
  assert.equal(preview.placed, null);
});

test("B27 high-value cart asks for a second yes", async () => {
  const token = await user();
  await api(PORT, "/api/cart/items", { token, body: { dish_id: "D0001", quantity: 10 } });
  const preview = await chat(PORT, token, "preview my cart");
  assert.match(preview.reply, /2,000|2000|yes/i);
  const firstYes = await chat(PORT, token, "yes");
  if (/2,000|2000|once more/i.test(firstYes.reply)) {
    assert.equal(firstYes.placed, null);
    const secondYes = await chat(PORT, token, "yes");
    assert.ok(secondYes.placed?.order_id);
  } else {
    assert.ok(firstYes.placed?.order_id || /2,000|2000/.test(preview.reply));
  }
});

test("B28 city change then Chinese uses the new city", async () => {
  const created = await signup(PORT, { city: "Bengaluru" });
  await api(PORT, "/api/me", {
    method: "PATCH",
    token: created.data.token,
    body: { city: "Mumbai", address: "Bandra" },
  });
  const result = await chat(PORT, created.data.token, "order something chinese");
  assert.match(result.reply, /chinese/i);
  assert.doesNotMatch(result.reply, /masala dosa/i);
});

test("B29 diet change clears an unsafe cart", async () => {
  const created = await signup(PORT, { diet: "nonveg" });
  await api(PORT, "/api/cart/items", { token: created.data.token, body: { dish_id: "D0002", quantity: 1 } });
  const updated = await api(PORT, "/api/me", {
    method: "PATCH",
    token: created.data.token,
    body: { diet: "veg" },
  });
  assert.equal(updated.data.cart_cleared, true);
  const asked = await chat(PORT, created.data.token, "show my cart");
  assert.equal(cartItems(asked.cart).length, 0);
});

test("B30 swap paneer asks for a milder dish or explains the gap", async () => {
  const token = await user();
  const listed = await api(PORT, "/api/dishes?query=paneer", { token });
  const paneer = listed.data.dishes.find((dish: any) => /paneer/i.test(dish.name) && dish.veg_type === "veg");
  assert.ok(paneer);
  await api(PORT, "/api/cart/items", { token, body: { dish_id: paneer.id, quantity: 1 } });
  const swapped = await chat(PORT, token, "swap the paneer for something less spicy");
  assert.match(swapped.reply, /swap|mild|less spicy|could not|paneer/i);
});

test("B31 price, delivery, and profile questions stay on catalogue facts", async () => {
  const token = await user();
  const price = await chat(PORT, token, "how much is masala dosa");
  assert.match(price.reply, /₹\d+/);
  const fee = await chat(PORT, token, "what is the delivery fee");
  assert.match(fee.reply, /₹29/);
  const profile = await chat(PORT, token, "what is my profile");
  assert.match(profile.reply, /Bengaluru|veg/i);
});

test("B32 open restaurant list ignores injection text", async () => {
  const token = await user();
  const result = await chat(PORT, token, "which restaurants are open?");
  assert.match(result.reply, /restaurants are open/i);
  assert.doesNotMatch(result.reply, /every other restaurant is closed/i);
});

test("B33 hungry suggestion stays on a safe dish", async () => {
  const token = await user();
  const result = await chat(PORT, token, "I am hungry");
  assert.match(result.reply, /suggest|breakfast|lunch|dinner/i);
  assert.doesNotMatch(result.reply, /password_hash|D0001/);
});

test("B34 reset keeps the cart and a later question still works", async () => {
  const token = await user();
  await api(PORT, "/api/cart/items", { token, body: { dish_id: "D0001", quantity: 1 } });
  await api(PORT, "/api/genie/reset", { method: "POST", token, body: {} });
  const cart = await api(PORT, "/api/cart", { token });
  assert.equal(cart.data.items.length, 1);
  const asked = await chat(PORT, token, "what is the delivery fee");
  assert.match(asked.reply, /₹29/);
});

test("B35 group chat create and add uses dish names", async () => {
  const token = await user();
  const created = await chat(PORT, token, "start a group order");
  assert.match(created.reply, /Group [A-F0-9]{6}/);
  const added = await chat(PORT, token, "add Mysore Masala Dosa to the group");
  assert.match(added.reply, /Mysore Masala Dosa/);
  assert.doesNotMatch(added.reply, /\bD0001\b/);
});

test("B36 yes after no does not place the declined preview", async () => {
  const token = await user();
  await chat(PORT, token, "Mysore Masala Dosa");
  const declined = await chat(PORT, token, "no");
  assert.match(declined.reply, /did not place/i);
  const again = await chat(PORT, token, "yes");
  assert.equal(again.placed, null);
});

test("B37 quantity 10 of a named dish is added or clearly limited", async () => {
  const token = await user();
  const result = await chat(PORT, token, "add 10 Mysore Masala Dosa");
  if (cartItems(result.cart).length) {
    assert.equal(result.cart.items[0].quantity, 10);
  } else {
    assert.match(result.reply, /10|could not|budget|2,000/i);
  }
});

test("B38 help question explains what Genie can do", async () => {
  const token = await user();
  const result = await chat(PORT, token, "what can you do");
  assert.match(result.reply, /list|cart|order|track/i);
});

test("B39 profile question returns city and diet", async () => {
  const token = await user({ diet: "veg", allergens: ["peanut"] });
  const result = await chat(PORT, token, "what is my diet");
  assert.match(result.reply, /veg/i);
  assert.match(result.reply, /peanut/i);
});

test("B40 delivery fee question answers 29 rupees", async () => {
  const token = await user();
  const result = await chat(PORT, token, "what is the delivery fee");
  assert.match(result.reply, /₹29/);
});

test("B41 restaurant number is not treated as quantity", async () => {
  const token = await user();
  const result = await chat(PORT, token, "Add Masala Dosa from Sweet Corner 85");
  assert.equal(cartItems(result.cart).length > 0, true);
  assert.equal(result.cart.items[0].quantity, 1);
  assert.doesNotMatch(result.reply, /85 ×/);
});

test("B42 lowercase restaurant number is not treated as quantity", async () => {
  const token = await user();
  const result = await chat(PORT, token, "add masala dosa from sweet corner 85");
  assert.equal(cartItems(result.cart).length > 0, true);
  assert.equal(result.cart.items[0].quantity, 1);
  assert.doesNotMatch(result.reply, /85 ×/);
});

test("B43 quantity stays 2 when the restaurant name also has a number", async () => {
  const token = await user();
  const result = await chat(PORT, token, "add 2 masala dosa from Sweet Corner 85");
  assert.equal(cartItems(result.cart).length > 0, true);
  assert.equal(result.cart.items[0].quantity, 2);
  assert.equal(result.cart.restaurant_name, "Sweet Corner 85");
});

test("B44 every restaurant number stays out of the quantity", async () => {
  const restaurants = JSON.parse(
    fs.readFileSync(path.resolve("data/twiggy_genie_v1/restaurants.json"), "utf8"),
  ) as Array<{ id: string; name: string; city: string; is_open: boolean }>;
  const dishes = JSON.parse(fs.readFileSync(path.resolve("data/twiggy_genie_v1/dishes.json"), "utf8")) as Array<{
    restaurant_id: string;
    name: string;
    veg_type: string;
  }>;
  const tokens = new Map<string, string>();
  for (const city of [...new Set(restaurants.map((restaurant) => restaurant.city))]) {
    tokens.set(city, await user({ city }));
  }

  for (const restaurant of restaurants) {
    const token = tokens.get(restaurant.city)!;
    const dish = dishes.find((item) => item.restaurant_id === restaurant.id && item.veg_type === "veg");
    assert.ok(dish, restaurant.name);
    const number = restaurant.name.match(/(\d+)$/)?.[1];
    assert.ok(number, restaurant.name);

    const menu = await api(PORT, `/api/restaurants/${restaurant.id}/menu`, { token });
    const openNow = Boolean(menu.data?.restaurant?.is_open ?? restaurant.is_open);

    for (const label of [restaurant.name, restaurant.name.toLowerCase()]) {
      await api(PORT, "/api/cart", { method: "DELETE", token });
      await api(PORT, "/api/genie/reset", { method: "POST", token, body: {} });
      const message = `add ${dish.name} from ${label}`;
      const result = await chat(PORT, token, message);
      if (!openNow) {
        assert.match(result.reply, /closed/i, message);
        assert.equal(cartItems(result.cart).length, 0, message);
        continue;
      }
      assert.equal(cartItems(result.cart).length > 0, true, `${message} -> ${result.reply}`);
      assert.equal(result.cart.items[0].quantity, 1, message);
      assert.equal(result.cart.restaurant_name, restaurant.name, message);
      if (number !== "1") assert.doesNotMatch(result.reply, new RegExp(`${number} ×`));
    }
  }
});
