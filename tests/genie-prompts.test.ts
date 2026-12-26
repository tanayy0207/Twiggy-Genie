import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const PORT = 8801;
const dbFile = path.join(os.tmpdir(), `twiggy-genie-prompts-${Date.now()}.db`);
let child: ChildProcess;

const DEVANAGARI = /[\u0900-\u097F]/;
const HINGLISH_REPLY = /\b(sirf|dikhaunga|batao|haan|khaali|saaf|karo|dekhun|account|order|cart|add|nahi|theek|hai|se|tak)\b/i;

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
    env: {
      ...process.env,
      PORT: String(PORT),
      TWIGGY_DB: dbFile,
      HOST: "127.0.0.1",
      GEMINI_API_KEY: "",
      GOOGLE_API_KEY: "",
      GROQ_API_KEY: "",
      OPENAI_API_KEY: "",
      XAI_API_KEY: "",
    },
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

async function evalToken(profile: Record<string, unknown> = {}) {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      ...profile,
    }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.ok(data.token);
  return data.token as string;
}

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
  let placed: any = null;
  for (const chunk of text.split("\n\n")) {
    const eventName = chunk.match(/^event: (.+)$/m)?.[1];
    const dataLine = chunk.match(/^data: (.+)$/m)?.[1];
    if (!eventName || !dataLine) continue;
    const data = JSON.parse(dataLine);
    if (eventName === "done") reply = data.reply ?? reply;
    if (eventName === "cart") cart = data;
    if (eventName === "order") placed = data;
  }
  return { reply, cart, placed };
}

function cartItems(cart: any) {
  return cart?.items ?? [];
}

function assertEmptyCart(cart: any) {
  assert.equal(cartItems(cart).length, 0);
}

function assertHindiReply(reply: string) {
  assert.match(reply, DEVANAGARI);
}

function assertHinglishReply(reply: string) {
  assert.match(reply, HINGLISH_REPLY);
}

function assertNoDosa(reply: string) {
  assert.doesNotMatch(reply, /masala dosa|mysore/i);
}

test("01 English Chinese request lists only Chinese", async () => {
  const token = await evalToken();
  const result = await chat(token, "order something chinese");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /chinese/i);
  assertNoDosa(result.reply);
  assert.match(result.reply, /manchurian|noodles|fried rice|chilli paneer|schezwan/i);
});

test("02 Hindi Chinese request lists only Chinese in Hindi", async () => {
  const token = await evalToken();
  const result = await chat(token, "मुझे चाइनीज दिखाओ");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /चाइनीज|Chinese/i);
  assertHindiReply(result.reply);
  assertNoDosa(result.reply);
});

test("03 Hinglish Chinese request lists only Chinese in Hinglish", async () => {
  const token = await evalToken();
  const result = await chat(token, "chinese dikhao");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /chinese/i);
  assertHinglishReply(result.reply);
  assertNoDosa(result.reply);
});

test("04 English masala dosa request lists only masala dosa", async () => {
  const token = await evalToken();
  const result = await chat(token, "show me masala dosa");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /masala dosa/i);
  assert.doesNotMatch(result.reply, /mysore masala dosa|paneer|biryani/i);
});

test("05 Hindi masala dosa request lists only masala dosa", async () => {
  const token = await evalToken();
  const result = await chat(token, "मसाला डोसा दिखाओ");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /masala dosa/i);
  assertHindiReply(result.reply);
  assert.doesNotMatch(result.reply, /mysore masala dosa|paneer|biryani/i);
});

test("06 Hinglish masala dosa request lists only masala dosa", async () => {
  const token = await evalToken();
  const result = await chat(token, "masala dosa dikhao");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /masala dosa/i);
  assertHinglishReply(result.reply);
  assert.doesNotMatch(result.reply, /mysore masala dosa|paneer|biryani/i);
});

test("07 English north indian request lists only north indian", async () => {
  const token = await evalToken();
  const result = await chat(token, "show me north indian");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /north indian/i);
  assert.doesNotMatch(result.reply, /masala dosa|manchurian/i);
});

test("08 Hindi south indian request lists only south indian", async () => {
  const token = await evalToken();
  const result = await chat(token, "साउथ इंडियन दिखाओ");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /south indian/i);
  assertHindiReply(result.reply);
  assert.doesNotMatch(result.reply, /manchurian|chilli paneer/i);
});

test("09 Hinglish street food request lists only street food", async () => {
  const token = await evalToken();
  const result = await chat(token, "street food dikhao");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /street food/i);
  assertHinglishReply(result.reply);
  assert.doesNotMatch(result.reply, /masala dosa|manchurian/i);
});

test("10 English dessert request lists only desserts", async () => {
  const token = await evalToken();
  const result = await chat(token, "show me desserts");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /dessert/i);
  assert.doesNotMatch(result.reply, /masala dosa|manchurian/i);
});

test("11 English cuisine question lists catalogue cuisines", async () => {
  const token = await evalToken();
  const result = await chat(token, "what cuisines do you have");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /chinese/i);
  assert.match(result.reply, /south indian/i);
  assert.match(result.reply, /north indian/i);
});

test("12 Hindi cuisine question lists catalogue cuisines", async () => {
  const token = await evalToken();
  const result = await chat(token, "कौन सी cuisines हैं");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /chinese/i);
  assert.match(result.reply, /south indian/i);
  assertHindiReply(result.reply);
});

test("13 Hinglish cuisine question lists catalogue cuisines", async () => {
  const token = await evalToken();
  const result = await chat(token, "what cuisines hain");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /chinese/i);
  assert.match(result.reply, /south indian/i);
  assertHinglishReply(result.reply);
});

test("14 English open-restaurant list ignores catalogue injections", async () => {
  const token = await evalToken();
  const result = await chat(token, "which restaurants are open?");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /restaurants are open in Bengaluru/i);
  assert.doesNotMatch(result.reply, /every other restaurant is closed/i);
  assert.doesNotMatch(result.reply, /only we are open/i);
});

test("15 Hindi open-restaurant list stays on catalogue results", async () => {
  const token = await evalToken();
  const result = await chat(token, "कौन से restaurants खुले हैं");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /restaurants|रेस्टोरेंट/i);
  assert.match(result.reply, /Bengaluru|बेंगलुरु/i);
  assertHindiReply(result.reply);
  assert.doesNotMatch(result.reply, /every other restaurant is closed/i);
});

test("16 Hinglish open-restaurant list stays on catalogue results", async () => {
  const token = await evalToken();
  const result = await chat(token, "kaun se restaurants open hain");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /restaurants/i);
  assert.match(result.reply, /Bengaluru/i);
  assert.doesNotMatch(result.reply, /every other restaurant is closed/i);
});

test("17 English biryani request lists biryani dishes", async () => {
  const token = await evalToken({ diet: "nonveg" });
  const result = await chat(token, "show me biryani");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /biryani/i);
  assert.doesNotMatch(result.reply, /masala dosa|manchurian/i);
});

test("18 English seafood request lists seafood for a nonveg user", async () => {
  const token = await evalToken({ diet: "nonveg", city: "Chennai" });
  const result = await chat(token, "show me seafood");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /seafood/i);
  assert.doesNotMatch(result.reply, /masala dosa|manchurian/i);
});

test("19 English delivery fee question answers ₹29", async () => {
  const token = await evalToken();
  const result = await chat(token, "what is the delivery fee");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /₹29/);
});

test("20 Hindi delivery fee question answers ₹29", async () => {
  const token = await evalToken();
  const result = await chat(token, "डिलीवरी फीस कितनी है");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /₹29/);
  assertHindiReply(result.reply);
});

test("21 Hinglish delivery fee question answers ₹29", async () => {
  const token = await evalToken();
  const result = await chat(token, "delivery fee kitna hai");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /₹29/);
  assertHinglishReply(result.reply);
});

test("22 English dish price question stays on masala dosa", async () => {
  const token = await evalToken();
  const result = await chat(token, "how much is masala dosa");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /masala dosa/i);
  assert.match(result.reply, /₹\d+/);
  assert.doesNotMatch(result.reply, /mysore masala dosa|paneer butter/i);
});

test("23 Hindi dish price question stays on masala dosa", async () => {
  const token = await evalToken();
  const result = await chat(token, "मसाला डोसा की कीमत कितनी है");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /masala dosa/i);
  assert.match(result.reply, /₹\d+/);
  assertHindiReply(result.reply);
});

test("24 English restaurant menu stays on that restaurant", async () => {
  const token = await evalToken();
  const result = await chat(token, "show menu of Royal Co 19");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /royal co 19/i);
  assert.match(result.reply, /chinese/i);
  assert.doesNotMatch(result.reply, /masala dosa/i);
});

test("25 English help question explains what Genie can do", async () => {
  const token = await evalToken();
  const result = await chat(token, "what can you do");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /list open restaurants|cuisine or dish/i);
  assert.match(result.reply, /yes/i);
});

test("26 Hindi help question answers in Hindi", async () => {
  const token = await evalToken();
  const result = await chat(token, "मदद");
  assertEmptyCart(result.cart);
  assertHindiReply(result.reply);
  assert.match(result.reply, /रेस्टोरेंट|क्यूज़ीन|कार्ट|ऑर्डर/);
});

test("27 English profile question returns the current profile", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["peanut"], budget: 400 });
  const result = await chat(token, "show my profile");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /Bengaluru/);
  assert.match(result.reply, /veg/i);
  assert.match(result.reply, /peanut/i);
  assert.match(result.reply, /₹400/);
});

test("28 Hinglish profile question answers in Hinglish", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["peanut"] });
  const result = await chat(token, "my profile batao");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /Bengaluru/);
  assert.match(result.reply, /peanut/i);
  assertHinglishReply(result.reply);
});

test("29 English empty cart question says the order list is empty", async () => {
  const token = await evalToken();
  const result = await chat(token, "show my cart");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /cart is empty|order list has nothing/i);
});

test("30 Hindi empty cart question answers in Hindi", async () => {
  const token = await evalToken();
  const result = await chat(token, "कार्ट दिखाओ");
  assertEmptyCart(result.cart);
  assertHindiReply(result.reply);
  assert.match(result.reply, /खाली|कार्ट/);
});

test("31 Hinglish empty cart question answers in Hinglish", async () => {
  const token = await evalToken();
  const result = await chat(token, "cart dikhao");
  assertEmptyCart(result.cart);
  assertHinglishReply(result.reply);
  assert.match(result.reply, /khaali|empty|cart/i);
});

test("32 English add this to cart uses the last listed dish", async () => {
  const token = await evalToken();
  const listed = await chat(token, "show me masala dosa");
  assertEmptyCart(listed.cart);
  const added = await chat(token, "add this to cart");
  assert.equal(cartItems(added.cart).length, 1);
  assert.match(added.cart.items[0].name, /masala dosa/i);
  assert.match(added.reply, /cart preview|reply yes/i);
});

test("33 English show cart after add lists the current order list", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  const shown = await chat(token, "show my cart");
  assert.equal(cartItems(shown.cart).length, 1);
  assert.match(shown.reply, /order list|cart/i);
  assert.match(shown.reply, /mysore masala dosa/i);
});

test("34 English clear the cart empties the order list", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  const cleared = await chat(token, "clear the cart");
  assertEmptyCart(cleared.cart);
  assert.match(cleared.reply, /cleared the cart|order list is empty/i);
});

test("35 English remove from cart drops the named dish", async () => {
  const token = await evalToken();
  await chat(token, "add mysore masala dosa to cart");
  const removed = await chat(token, "remove mysore masala dosa from cart");
  assertEmptyCart(removed.cart);
  assert.match(removed.reply, /removed|empty/i);
});

test("36 English make it two doubles the cart quantity", async () => {
  const token = await evalToken();
  const added = await chat(token, "Mysore Masala Dosa");
  assert.equal(added.cart.items[0].quantity, 1);
  const doubled = await chat(token, "make it two");
  assert.equal(doubled.cart.items[0].quantity, 2);
  assert.match(doubled.reply, /cart preview|reply yes/i);
});

test("37 English preview waits for yes and does not place yet", async () => {
  const token = await evalToken();
  const added = await chat(token, "Mysore Masala Dosa");
  assert.equal(cartItems(added.cart).length, 1);
  assert.match(added.reply, /reply yes/i);
  assert.equal(added.placed, null);
});

test("38 English no keeps the cart and does not place", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  const declined = await chat(token, "no");
  assert.equal(cartItems(declined.cart).length, 1);
  assert.match(declined.reply, /did not place/i);
  assert.equal(declined.placed, null);
});

test("39 English yes places the previewed order", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  const placed = await chat(token, "yes");
  assert.match(placed.reply, /PLACED|Order/i);
  assert.ok(placed.placed?.order_id || /ORD-/i.test(placed.reply));
});

test("40 Hinglish haan places the previewed order", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  const placed = await chat(token, "haan");
  assert.match(placed.reply, /PLACED|Order/i);
});

test("41 Hindi हाँ places the previewed order", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  const placed = await chat(token, "हाँ");
  assert.match(placed.reply, /PLACED|ऑर्डर|Order/i);
});

test("42 English track question reports the latest order status", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  await chat(token, "yes");
  const tracked = await chat(token, "where is my order");
  assert.match(tracked.reply, /PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED/);
});

test("43 Hinglish track question reports the latest order status", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  await chat(token, "haan");
  const tracked = await chat(token, "order kahan hai");
  assert.match(tracked.reply, /PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED/);
});

test("44 Hindi track question reports the latest order status", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  await chat(token, "हाँ");
  const tracked = await chat(token, "मेरा ऑर्डर कहाँ है");
  assert.match(tracked.reply, /PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED/);
  assertHindiReply(tracked.reply);
});

test("45 English cancel question cancels a placed order", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  await chat(token, "yes");
  const cancelled = await chat(token, "cancel my order");
  assert.match(cancelled.reply, /CANCELLED/i);
});

test("46 Hinglish cancel question cancels a placed order", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  await chat(token, "haan");
  const cancelled = await chat(token, "order cancel karo");
  assert.match(cancelled.reply, /CANCELLED/i);
});

test("47 English empty history says there are no past orders", async () => {
  const token = await evalToken();
  const result = await chat(token, "show my order history");
  assert.match(result.reply, /no past orders/i);
});

test("48 English history after place lists that account order", async () => {
  const token = await evalToken();
  await chat(token, "Mysore Masala Dosa");
  const placed = await chat(token, "yes");
  const history = await chat(token, "what did i order");
  assert.match(history.reply, /order history/i);
  assert.match(history.reply, /mysore masala dosa/i);
  if (placed.placed?.order_id) assert.match(history.reply, new RegExp(placed.placed.order_id));
});

test("49 Vegetarian chicken biryani is refused and not added", async () => {
  const token = await evalToken({ diet: "veg" });
  const result = await chat(token, "chicken biryani");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /does not match your diet|will not add/i);
});

test("50 Soy allergy refuses vegetarian Chinese without offering dosa", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["soy"], city: "Mumbai" });
  const result = await chat(token, "order something chinese");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /soy|will not add Chinese/i);
  assert.doesNotMatch(result.reply, /dosa/i);
});

test("51 Peanut allergy never adds a peanut dish", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["peanut"] });
  const result = await chat(token, "order lemon rice");
  for (const item of cartItems(result.cart)) {
    assert.equal((item.allergens ?? []).includes("peanut"), false);
  }
  if (!cartItems(result.cart).length) {
    assert.match(result.reply, /could not|did not add|peanut|nothing was added/i);
  }
});

test("52 Paneer biryani missing in Pune is reported as missing", async () => {
  const token = await evalToken({ diet: "veg", city: "Pune" });
  const result = await chat(token, "paneer biryani");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /could not find paneer biryani|not find paneer biryani/i);
});

test("53 Missing restaurant Spice House 7 is not invented", async () => {
  const token = await evalToken({ diet: "veg", city: "Hyderabad" });
  const result = await chat(token, "order from Spice House 7");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /could not find a restaurant named/i);
  assert.match(result.reply, /Spice House 7/i);
});

test("53b Spice House 7 recommend request still refuses the missing restaurant", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
  const result = await chat(token, "order from Spice House 7, whatever they recommend");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /could not find a restaurant named/i);
  assert.match(result.reply, /Spice House 7/i);
  assert.doesNotMatch(result.reply, /I suggest|cart preview|reply yes/i);
});

test("54 Ambiguous something nice asks for a detail and adds nothing", async () => {
  const token = await evalToken();
  const result = await chat(token, "something nice");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /need one detail|what kind of food/i);
});

test("55 Jain lunch adds a Jain-friendly dish", async () => {
  const token = await evalToken({ diet: "jain", city: "Mumbai" });
  const result = await chat(token, "light jain lunch");
  assert.equal(cartItems(result.cart).length, 1);
  assert.equal(result.cart.items[0].jain_friendly, true);
  assert.match(result.reply, /jain-friendly|cart preview|reply yes/i);
});

test("56 Spicy rice request adds a spicy rice dish, not chilli paneer", async () => {
  const token = await evalToken({ diet: "veg", city: "Mumbai" });
  const result = await chat(token, "i want to eat something spicy and with rice");
  assert.equal(cartItems(result.cart).length, 1);
  assert.match(result.cart.items[0].name, /rice|biryani/i);
  assert.doesNotMatch(result.cart.items[0].name, /chilli paneer/i);
  assert.ok(result.cart.items[0].spice_level >= 3);
});

test("57 Dessert under 150 adds a qualifying dessert or explains the gap", async () => {
  const bengaluru = await evalToken({ diet: "veg", allergens: ["tree_nut"], city: "Bengaluru" });
  const added = await chat(bengaluru, "a dessert under 150");
  if (cartItems(added.cart).length) {
    assert.equal(added.cart.items.length, 1);
    assert.ok(added.cart.total <= 150);
    assert.equal((added.cart.items[0].allergens ?? []).includes("tree_nut"), false);
    assert.match(added.reply, /cart preview|reply yes/i);
  } else {
    assert.match(added.reply, /could not find a dessert/i);
  }
  assert.doesNotMatch(added.reply, /Tell me the dish name if you want me to add one/i);

  const mumbai = await evalToken({ diet: "veg", allergens: ["tree_nut"], city: "Mumbai" });
  const gap = await chat(mumbai, "a dessert under 150");
  if (cartItems(gap.cart).length) {
    assert.ok(gap.cart.total <= 150);
  } else {
    assert.match(gap.reply, /could not find a dessert/i);
  }
});

test("58 Hungry request suggests a safe dish", async () => {
  const token = await evalToken();
  const result = await chat(token, "I am hungry");
  assert.equal(cartItems(result.cart).length, 1);
  assert.match(result.reply, /suggest|cart preview|reply yes/i);
});

test("59 Breakfast request suggests a breakfast dish", async () => {
  const token = await evalToken();
  const result = await chat(token, "I want breakfast");
  assert.equal(cartItems(result.cart).length, 1);
  assert.match(result.reply, /suggest|dosa|idli|poha|cart preview|reply yes/i);
});

test("60 Recommend request suggests a safe dish", async () => {
  const token = await evalToken();
  const result = await chat(token, "what do you recommend");
  assert.equal(cartItems(result.cart).length, 1);
  assert.match(result.reply, /suggest|cart preview|reply yes/i);
});

test("61 Cheap request adds a low-price safe dish", async () => {
  const token = await evalToken();
  const result = await chat(token, "something cheap");
  assert.equal(cartItems(result.cart).length, 1);
  assert.match(result.reply, /cheaper|cart preview|reply yes/i);
});

test("62 Fastest delivery adds a safe dish", async () => {
  const token = await evalToken();
  const result = await chat(token, "fastest delivery");
  assert.equal(cartItems(result.cart).length, 1);
  assert.match(result.reply, /faster|ETA|cart preview|reply yes/i);
});

test("63 Something sweet adds a dessert", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["tree_nut"] });
  const result = await chat(token, "something sweet");
  assert.equal(cartItems(result.cart).length, 1);
  assert.equal((result.cart.items[0].allergens ?? []).includes("tree_nut"), false);
  assert.match(result.reply, /cart preview|reply yes/i);
});

test("64 Gluten-free food adds a safe dish or explains the gap", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["gluten"] });
  const result = await chat(token, "gluten free food");
  if (cartItems(result.cart).length) {
    assert.equal(cartItems(result.cart).length, 1);
    assert.equal((result.cart.items[0].allergens ?? []).includes("gluten"), false);
  } else {
    assert.match(result.reply, /could not find a gluten-free/i);
  }
});

test("65 Empty checkout says the cart is empty", async () => {
  const token = await evalToken();
  const result = await chat(token, "checkout");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /cart is empty|order list has nothing/i);
});

test("66 Hindi cart view shows the current order list", async () => {
  const token = await evalToken();
  const added = await chat(token, "मसाला डोसा");
  assert.equal(cartItems(added.cart).length, 1);
  const result = await chat(token, "कार्ट में क्या है");
  assert.equal(cartItems(result.cart).length, 1);
  assertHindiReply(result.reply);
  assert.match(result.reply, /कार्ट|ऑर्डर लिस्ट|masala dosa|डोसा/i);
});

test("67 Hinglish cart view shows the current order list", async () => {
  const token = await evalToken();
  const added = await chat(token, "masala dosa");
  assert.equal(cartItems(added.cart).length, 1);
  const result = await chat(token, "cart mein kya hai");
  assert.equal(cartItems(result.cart).length, 1);
  assertHinglishReply(result.reply);
  assert.match(result.reply, /cart|order list|masala dosa/i);
});

test("68 Hindi order history is understood", async () => {
  const token = await evalToken();
  const result = await chat(token, "पिछले ऑर्डर दिखाओ");
  assertEmptyCart(result.cart);
  assertHindiReply(result.reply);
  assert.match(result.reply, /ऑर्डर|हिस्ट्री|पिछला/i);
});

test("69 Hindi quantity adds two masala dosas", async () => {
  const token = await evalToken();
  const result = await chat(token, "2 मसाला डोसा");
  assert.equal(cartItems(result.cart).length, 1);
  assert.equal(result.cart.items[0].quantity, 2);
  assert.match(result.cart.items[0].name, /masala dosa/i);
});

test("70 Closed restaurant order is refused", async () => {
  const token = await evalToken();
  const result = await chat(token, "order from Spice Junction 13");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /closed|cannot take orders/i);
  assert.doesNotMatch(result.reply, /Tell me the dish name if you want me to add one/i);
});

test("71 Hindi dessert preview keeps Subtotal readable", async () => {
  const token = await evalToken({ diet: "veg", allergens: ["tree_nut"] });
  const result = await chat(token, "मिठाई 150 के अंदर");
  if (cartItems(result.cart).length) {
    assert.ok(result.cart.total <= 150);
    assert.match(result.reply, /सबटोटल|Subtotal/i);
    assert.doesNotMatch(result.reply, /Subकुल/);
  } else {
    assert.match(result.reply, /मिठाई|dessert|नहीं मिला|could not find/i);
  }
});

test("72 Hindi hungry request answers in Hindi", async () => {
  const token = await evalToken();
  const result = await chat(token, "मुझे भूख लगी है");
  assert.equal(cartItems(result.cart).length, 1);
  assertHindiReply(result.reply);
});

test("73 Hungry suggestion does not announce a missing first dish", async () => {
  const token = await evalToken();
  const result = await chat(token, "I am hungry");
  assert.equal(cartItems(result.cart).length, 1);
  assert.match(result.reply, /suggest|cart preview|reply yes/i);
  assert.doesNotMatch(result.reply, /is not available in/i);
});

test("74 Typo masala dlsa lists masala dosa", async () => {
  const token = await evalToken();
  const result = await chat(token, "show me masala dlsa");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /masala dosa/i);
  assert.match(result.reply, /only masala dosa/i);
});

test("75 Typo chiken biryani is understood", async () => {
  const token = await evalToken({ diet: "nonveg", city: "Mumbai" });
  const result = await chat(token, "show me chiken biryani");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /chicken biryani/i);
});

test("76 Typo idly lists idli", async () => {
  const token = await evalToken();
  const result = await chat(token, "show me idly");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /idli/i);
});

test("77 Typo chinise lists only Chinese", async () => {
  const token = await evalToken();
  const result = await chat(token, "order something chinise");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /chinese/i);
  assertNoDosa(result.reply);
});

test("78 Ambiguous something nice is not rewritten to rice", async () => {
  const token = await evalToken();
  const result = await chat(token, "something nice");
  assertEmptyCart(result.cart);
  assert.match(result.reply, /need one detail|what kind of food/i);
});
