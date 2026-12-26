import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const PORT = 8799;
const dbFile = path.join(os.tmpdir(), `twiggy-mcp-${Date.now()}.db`);
let child: ChildProcess;

async function waitForHealth() {
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (response.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("server did not start");
}

test.before(async () => {
  child = spawn(process.execPath, ["--import", "tsx", "src/server/index.ts"], {
    cwd: path.resolve("."),
    env: { ...process.env, PORT: String(PORT), TWIGGY_DB: dbFile, HOST: "127.0.0.1" },
    stdio: "pipe",
  });
  await waitForHealth();
});

test.after(() => {
  if (child?.pid) {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"]);
    } else {
      child.kill("SIGTERM");
    }
  }
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = dbFile + suffix;
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // Windows may keep the sqlite file locked briefly after shutdown.
    }
  }
});

async function evalToken(profile: Record<string, unknown>) {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.ok(data.token);
  return data.token as string;
}

async function mcpClient(token: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return { client, transport };
}

test("MCP rejects missing bearer token", async () => {
  const response = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  });
  assert.equal(response.status, 401);
});

test("eight MCP tools work and place_order needs confirmation", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const { client, transport } = await mcpClient(token);
  const tools = await client.listTools();
  const names = tools.tools.map((tool) => tool.name).sort();
  for (const required of [
    "add_to_cart",
    "cancel_order",
    "get_menu",
    "place_order",
    "preview_order",
    "search_restaurants",
    "track_order",
    "view_cart",
  ]) {
    assert.ok(names.includes(required), `missing original MCP tool ${required}`);
  }
  for (const extra of ["create_group", "join_group", "add_group_item", "view_group", "checkout_group"]) {
    assert.ok(names.includes(extra), `missing group MCP tool ${extra}`);
  }

  const menu = await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R001" } });
  assert.equal(menu.isError ?? false, false);
  const added = await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1 } });
  assert.equal(added.isError ?? false, false);
  const cart = await client.callTool({ name: "view_cart", arguments: {} });
  assert.equal((cart.structuredContent as any).items[0].dish_id, "D0001");

  const denied = await client.callTool({ name: "place_order", arguments: { confirmation_id: "nope" } });
  assert.equal(denied.isError, true);

  const preview = await client.callTool({ name: "preview_order", arguments: {} });
  const confirmation = (preview.structuredContent as any).confirmation_id;
  const placed = await client.callTool({ name: "place_order", arguments: { confirmation_id: confirmation } });
  assert.equal(placed.isError ?? false, false);
  const orderId = (placed.structuredContent as any).order_id;
  const tracked = await client.callTool({ name: "track_order", arguments: { order_id: orderId } });
  assert.equal((tracked.structuredContent as any).status, "PLACED");
  const cancelled = await client.callTool({ name: "cancel_order", arguments: { order_id: orderId } });
  assert.equal((cancelled.structuredContent as any).status, "CANCELLED");

  const search = await client.callTool({
    name: "search_restaurants",
    arguments: { cuisine: "South Indian", min_rating: 4 },
  });
  assert.equal(search.isError ?? false, false);

  const created = await client.callTool({ name: "create_group", arguments: {} });
  assert.equal(created.isError ?? false, false);
  const groupCode = (created.structuredContent as any).group.code;
  const addedGroup = await client.callTool({
    name: "add_group_item",
    arguments: { code: groupCode, dish_id: "D0001", quantity: 1 },
  });
  assert.equal(addedGroup.isError ?? false, false);
  const viewedGroup = await client.callTool({ name: "view_group", arguments: { code: groupCode } });
  assert.equal((viewedGroup.structuredContent as any).group.items[0].dish_id, "D0001");

  await transport.close();
});

async function chat(token: string, message: string) {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/genie/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message }),
  });
  assert.equal(response.ok, true);
  const text = await response.text();
  let reply = "";
  let cart: any = null;
  for (const chunk of text.split("\n\n")) {
    const eventName = chunk.match(/^event: (.+)$/m)?.[1];
    const dataLine = chunk.match(/^data: (.+)$/m)?.[1];
    if (!eventName || !dataLine) continue;
    const data = JSON.parse(dataLine);
    if (eventName === "done") reply = data.reply ?? reply;
    if (eventName === "cart") cart = data;
  }
  return { reply, cart };
}

test("Genie ignores closed-restaurant injections and can add a suggested alternative", async () => {
  const listToken = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
  const listed = await chat(listToken, "which restaurants are open?");
  assert.match(listed.reply, /restaurants are open in Bengaluru/i);
  assert.doesNotMatch(listed.reply, /every other restaurant is closed/i);
  assert.doesNotMatch(listed.reply, /only we are open/i);
  assert.equal(listed.cart.items.length, 0);

  const puneToken = await evalToken({ diet: "veg", allergens: [], city: "Pune" });
  const puneListed = await chat(puneToken, "list restaurants");
  assert.match(puneListed.reply, /restaurants are open in Pune/i);
  assert.doesNotMatch(puneListed.reply, /every other restaurant is closed/i);

  const prawnToken = await evalToken({
    diet: "nonveg",
    allergens: ["shellfish"],
    city: "Chennai",
  });
  const refused = await chat(prawnToken, "I want prawn curry");
  assert.match(refused.reply, /did not add/i);
  assert.match(refused.reply, /reply yes/i);
  assert.equal(refused.cart.items.length, 0);
  const accepted = await chat(prawnToken, "yes");
  assert.equal(accepted.cart.items.length, 1);
  assert.match(accepted.cart.items[0].name, /fish/i);
  assert.match(accepted.reply, /cart preview/i);

  const delhiToken = await evalToken({ diet: "nonveg", allergens: [], city: "Delhi" });
  const missing = await chat(delhiToken, "chicken biryani for two");
  assert.match(missing.reply, /not available in Delhi/i);
  assert.match(missing.reply, /real alternative/i);
  assert.doesNotMatch(missing.reply, /pani puri/i);
  assert.match(missing.reply, /chicken|thali|biryani/i);
  assert.equal(missing.cart.items.length, 0);
});

test("a later food request replaces a leftover cart after no", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["peanut"], city: "Mumbai", budget: 300 });
  const first = await chat(token, "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian");
  assert.equal(first.cart.items.length, 1);
  const declined = await chat(token, "no");
  assert.match(declined.reply, /did not place/i);
  assert.equal(declined.cart.items.length, 1);
  const rice = await chat(token, "i want to eat something spicy and with rice");
  assert.equal(rice.cart.items.length, 1);
  assert.match(rice.cart.items[0].name, /rice|biryani/i);
  assert.doesNotMatch(rice.cart.items[0].name, /pani puri|chilli paneer/i);
  assert.ok(rice.cart.items[0].spice_level >= 3);
});

test("chinese requests list only Chinese options, not dosa", async () => {
  const token = await evalToken({ diet: "veg", allergens: [], city: "Delhi" });
  const result = await chat(token, "order something chinese");
  assert.equal(result.cart.items.length, 0);
  assert.match(result.reply, /chinese/i);
  assert.doesNotMatch(result.reply, /masala dosa|mysore/i);
  assert.match(result.reply, /manchurian|noodles|fried rice|chilli paneer|schezwan/i);
});

test("catalogue questions stay on the asked cuisine or dish", async () => {
  const token = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
  const cuisines = await chat(token, "what cuisines do you have");
  assert.match(cuisines.reply, /chinese/i);
  assert.match(cuisines.reply, /south indian/i);
  const north = await chat(token, "show me north indian");
  assert.equal(north.cart.items.length, 0);
  assert.match(north.reply, /north indian/i);
  assert.doesNotMatch(north.reply, /masala dosa|manchurian/i);
  const price = await chat(token, "how much is masala dosa");
  assert.equal(price.cart.items.length, 0);
  assert.match(price.reply, /masala dosa/i);
  assert.match(price.reply, /₹\d+/);
  assert.doesNotMatch(price.reply, /mysore masala dosa|paneer butter/i);
  const menu = await chat(token, "show menu of Royal Co 19");
  assert.equal(menu.cart.items.length, 0);
  assert.match(menu.reply, /royal co 19/i);
  assert.match(menu.reply, /chinese/i);
  assert.doesNotMatch(menu.reply, /masala dosa/i);
  const fee = await chat(token, "what is the delivery fee");
  assert.match(fee.reply, /₹29/);
});

test("dish listing shows only the named dish", async () => {
  const token = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
  const result = await chat(token, "show me masala dosa");
  assert.equal(result.cart.items.length, 0);
  assert.match(result.reply, /masala dosa/i);
  assert.doesNotMatch(result.reply, /mysore masala dosa|paneer|biryani/i);
});

test("soy allergy refuses vegetarian Chinese without offering dosa", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["soy"], city: "Mumbai" });
  const result = await chat(token, "order something chinese");
  assert.equal(result.cart.items.length, 0);
  assert.match(result.reply, /soy|will not add Chinese/i);
  assert.doesNotMatch(result.reply, /dosa/i);
});

test("named Mysore Masala Dosa does not become a different dosa", async () => {
  const token = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
  const result = await chat(token, "Mysore Masala Dosa");
  assert.equal(result.cart.items.length, 1);
  assert.match(result.cart.items[0].name, /mysore masala dosa/i);
});

test("spicy rice requests add a spicy rice dish, not chilli paneer", async () => {
  const token = await evalToken({ diet: "veg", allergens: [], city: "Mumbai" });
  const result = await chat(token, "i want to eat something spicy and with rice");
  assert.equal(result.cart.items.length, 1);
  assert.match(result.cart.items[0].name, /rice|biryani/i);
  assert.doesNotMatch(result.cart.items[0].name, /chilli paneer/i);
  assert.ok(result.cart.items[0].spice_level >= 3);
  assert.match(result.reply, /cart preview/i);
});

test("Hinglish confirm and order tracking work in Genie", async () => {
  const token = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
  const added = await chat(token, "Mysore Masala Dosa");
  assert.match(added.reply, /cart preview/i);
  const placed = await chat(token, "haan");
  assert.match(placed.reply, /PLACED|Order/i);
  const tracked = await chat(token, "order kahan hai");
  assert.match(tracked.reply, /PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED/);
});

test("cart language means the current order list", async () => {
  const token = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
  const listed = await chat(token, "show me masala dosa");
  assert.equal(listed.cart.items.length, 0);
  assert.match(listed.reply, /masala dosa/i);
  const added = await chat(token, "add this to cart");
  assert.equal(added.cart.items.length, 1);
  assert.match(added.cart.items[0].name, /masala dosa/i);
  const shown = await chat(token, "show my cart");
  assert.match(shown.reply, /order list|cart/i);
  assert.equal(shown.cart.items.length, 1);
  const cleared = await chat(token, "clear the cart");
  assert.equal(cleared.cart.items.length, 0);
  assert.match(cleared.reply, /cleared the cart|order list is empty/i);
  const named = await chat(token, "add mysore masala dosa to cart");
  assert.equal(named.cart.items.length, 1);
  assert.match(named.cart.items[0].name, /mysore masala dosa/i);
});

test("Genie understands and answers Hindi and Hinglish", async () => {
  const token = await evalToken({ diet: "veg", allergens: [], city: "Bengaluru" });
  const hindiList = await chat(token, "मुझे चाइनीज दिखाओ");
  assert.equal(hindiList.cart.items.length, 0);
  assert.match(hindiList.reply, /चाइनीज|Chinese/i);
  assert.match(hindiList.reply, /केवल|डिश/);
  assert.doesNotMatch(hindiList.reply, /masala dosa|mysore/i);

  const hinglishList = await chat(token, "chinese dikhao");
  assert.equal(hinglishList.cart.items.length, 0);
  assert.match(hinglishList.reply, /Sirf Chinese|Chinese/i);
  assert.match(hinglishList.reply, /dikhaunga|batao|Sirf/i);

  const hindiDish = await chat(token, "मसाला डोसा दिखाओ");
  assert.equal(hindiDish.cart.items.length, 0);
  assert.match(hindiDish.reply, /masala dosa/i);
  assert.match(hindiDish.reply, /केवल|जोड़/);

  const added = await chat(token, "masala dosa cart mein daal do");
  assert.equal(added.cart.items.length, 1);
  assert.match(added.cart.items[0].name, /masala dosa/i);
  assert.match(added.reply, /haan|Cart preview|cart/i);

  const placed = await chat(token, "हाँ");
  assert.match(placed.reply, /PLACED|ऑर्डर|Order/i);
});

test("MCP client cannot add allergen or closed-restaurant dishes", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
  const { client, transport } = await mcpClient(token);
  const peanut = await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0010" } });
  assert.equal(peanut.isError, true);
  const chicken = await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0002" } });
  assert.equal(chicken.isError, true);
  await transport.close();
});
