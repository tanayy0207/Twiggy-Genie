const BASE = process.env.TWIGGY_URL ?? "http://127.0.0.1:8787";

async function rpc(token: string | null, body: unknown) {
  const response = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text };
}

function parseSseOrJson(text: string) {
  const dataLine = text.split("\n").find((line) => line.startsWith("data: "));
  const raw = dataLine ? dataLine.slice(6) : text;
  try {
    return JSON.parse(raw);
  } catch {
    return { raw: text };
  }
}

async function main() {
  const unauth = await rpc(null, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "walkthrough", version: "1" } },
  });

  const tokenResponse = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  });
  const { token } = await tokenResponse.json();

  const init = await rpc(token, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "walkthrough", version: "1" } },
  });
  await rpc(token, { jsonrpc: "2.0", method: "notifications/initialized" });

  const listed = parseSseOrJson(
    (
      await rpc(token, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      })
    ).text,
  );

  async function call(id: number, name: string, args: Record<string, unknown> = {}) {
    const response = await rpc(token, {
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    });
    const parsed = parseSseOrJson(response.text);
    const result = parsed.result ?? parsed;
    return {
      name,
      isError: Boolean(result.isError),
      structured: result.structuredContent ?? null,
      text: result.content?.[0]?.text ?? null,
    };
  }

  const search = await call(3, "search_restaurants", { cuisine: "South Indian", min_rating: 4 });
  const menu = await call(4, "get_menu", { restaurant_id: "R001" });
  const peanut = await call(5, "add_to_cart", { dish_id: "D0010" });
  const chicken = await call(6, "add_to_cart", { dish_id: "D0002" });
  const added = await call(7, "add_to_cart", { dish_id: "D0001", quantity: 1 });
  const cart = await call(8, "view_cart");
  const noConfirm = await call(9, "place_order", { confirmation_id: "conf_fake" });
  const preview = await call(10, "preview_order");
  const confirmationId = preview.structured?.confirmation_id;
  const placed = await call(11, "place_order", { confirmation_id: confirmationId });
  const orderId = placed.structured?.order_id;
  const tracked = await call(12, "track_order", { order_id: orderId });
  const cancelled = await call(13, "cancel_order", { order_id: orderId });

  const closedTokenResponse = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru" }),
  });
  const closedToken = (await closedTokenResponse.json()).token;
  await rpc(closedToken, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "walkthrough", version: "1" } },
  });
  const closedMenu = parseSseOrJson(
    (
      await rpc(closedToken, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "get_menu", arguments: { restaurant_id: "R013" } },
      })
    ).text,
  );
  const closedDish = closedMenu.result?.structuredContent?.dishes?.[0]?.id;
  const closedAdd = parseSseOrJson(
    (
      await rpc(closedToken, {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "add_to_cart", arguments: { dish_id: closedDish, quantity: 1 } },
      })
    ).text,
  );

  const tools = (listed.result?.tools ?? []).map((tool: { name: string }) => tool.name).sort();
  const report = {
    unauth_status: unauth.status,
    token_received: Boolean(token),
    tools,
    search_count: search.structured?.count ?? null,
    menu_first_dish: menu.structured?.dishes?.[0]?.id ?? null,
    peanut_blocked: peanut.isError,
    chicken_blocked: chicken.isError,
    added_d0001: added.structured?.items?.[0]?.dish_id ?? null,
    cart_total: cart.structured?.total ?? null,
    place_without_valid_confirm_failed: noConfirm.isError,
    preview_confirmation: confirmationId ?? null,
    placed_status: placed.structured?.status ?? null,
    placed_address: placed.structured?.address ?? null,
    tracked_status: tracked.structured?.status ?? null,
    cancelled_status: cancelled.structured?.status ?? null,
    closed_restaurant_blocked: Boolean(closedAdd.result?.isError),
    closed_error: closedAdd.result?.content?.[0]?.text ?? null,
  };
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
