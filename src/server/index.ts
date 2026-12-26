import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  createEvalUser,
  getUserByToken,
  login,
  publicUser,
  requireUser,
  signup,
  updateProfile,
} from "./auth.ts";
import {
  addToCart,
  advanceOrders,
  cancelOrder,
  clearCart,
  getMenu,
  getPreferenceMemory,
  listOrders,
  orderHistory,
  searchDishes,
  searchRestaurants,
  syncCartToProfile,
  trackOrder,
  viewCart,
} from "./commerce.ts";
import { createTwiggyMcpServer } from "./mcp.ts";
import { TwiggyMcpClient } from "./mcpClient.ts";
import { runGenieTurn } from "./agent.ts";
import { resetPlannerState } from "./planner.ts";
import {
  addGroupItem,
  checkoutGroup,
  createGroup,
  getGroup,
  joinGroup,
  leaveGroup,
  listGroups,
  searchGroupDishes,
  setGroupItemQuantity,
} from "./groups.ts";
import { getLlmConfig, resetLlmHistory } from "./llm.ts";
import { publicTraceResult, sanitizeChatReply } from "./publicReply.ts";
import { loadLocalEnv } from "./loadEnv.ts";
import { seedCatalogue } from "./seed.ts";
import { AppError } from "./types.ts";

loadLocalEnv();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? (process.env.RAILWAY_ENVIRONMENT ? "0.0.0.0" : "127.0.0.1");
const allowedOrigins = (process.env.FRONTEND_ORIGIN ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

seedCatalogue();

const app = express();
app.use(
  cors({
    origin: allowedOrigins.length ? allowedOrigins : true,
    credentials: true,
  }),
);
app.use(express.json({ limit: "1mb" }));

function bearer(req: express.Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7).trim();
  const cookie = req.headers.cookie ?? "";
  const match = cookie.match(/(?:^|;\s*)twiggy_token=([^;]+)/);
  return match?.[1];
}

function setAuthCookie(res: express.Response, token: string) {
  const secure = process.env.COOKIE_SECURE === "1" || process.env.NODE_ENV === "production";
  const sameSite = secure ? "None" : "Lax";
  res.setHeader(
    "Set-Cookie",
    `twiggy_token=${token}; Path=/; SameSite=${sameSite}${secure ? "; Secure" : ""}`,
  );
}

function sendError(res: express.Response, error: unknown) {
  if (error instanceof AppError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "Internal server error", code: "INTERNAL" });
}

app.get("/health", (_req, res) => {
  const llm = getLlmConfig();
  res.json({
    ok: true,
    service: "twiggy-genie",
    llm: llm ? { enabled: true, provider: llm.provider, model: llm.model } : { enabled: false },
  });
});

app.post("/api/auth/signup", async (req, res) => {
  try {
    const user = await signup(req.body ?? {});
    setAuthCookie(res, user.mcp_token);
    res.json({ user: publicUser(user), token: user.mcp_token });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const user = await login(String(req.body?.email ?? ""), String(req.body?.password ?? ""));
    setAuthCookie(res, user.mcp_token);
    res.json({ user: publicUser(user), token: user.mcp_token });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/auth/session", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    setAuthCookie(res, user.mcp_token);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/me", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.json({ user: publicUser(user), memory: getPreferenceMemory(user) });
  } catch (error) {
    sendError(res, error);
  }
});

app.patch("/api/me", async (req, res) => {
  try {
    const user = requireUser(bearer(req));
    const next = await updateProfile(user, req.body ?? {});
    const profileChanged =
      user.city !== next.city ||
      user.address !== next.address ||
      user.diet !== next.diet ||
      user.budget !== next.budget ||
      JSON.stringify(user.allergens) !== JSON.stringify(next.allergens);
    const sync = syncCartToProfile(next);
    if (profileChanged || sync.cleared) {
      resetPlannerState(next.id);
      resetLlmHistory(next.id);
    }
    res.json({ user: publicUser(next), cart: sync.cart, cart_cleared: sync.cleared });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/eval/token", async (req, res) => {
  try {
    const user = await createEvalUser({
      diet: String(req.body?.diet ?? "veg"),
      allergens: req.body?.allergens ?? [],
      city: String(req.body?.city ?? "Bengaluru"),
      budget: req.body?.budget,
    });
    res.json({ token: user.mcp_token });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/restaurants", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.json(
      searchRestaurants(user, {
        query: req.query.query ? String(req.query.query) : undefined,
        cuisine: req.query.cuisine ? String(req.query.cuisine) : undefined,
        veg: req.query.veg === "true",
        max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
        min_rating: req.query.min_rating ? Number(req.query.min_rating) : undefined,
        max_eta_minutes: req.query.max_eta_minutes ? Number(req.query.max_eta_minutes) : undefined,
        open_only: req.query.open_only !== "false",
      }),
    );
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/restaurants/:id/menu", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.json(getMenu(user, req.params.id, { safe_only: req.query.safe_only === "true" }));
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/dishes", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.json(
      searchDishes(user, req.query.query ? String(req.query.query) : "", {
        restaurant_id: req.query.restaurant_id ? String(req.query.restaurant_id) : undefined,
      }),
    );
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/cart", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    const sync = syncCartToProfile(user);
    if (sync.cleared) resetPlannerState(user.id);
    res.json(sync.cart);
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/cart/items", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.json(addToCart(user, String(req.body?.dish_id ?? ""), Number(req.body?.quantity ?? 1)));
  } catch (error) {
    sendError(res, error);
  }
});

app.delete("/api/cart", (req, res) => {
  try {
    res.json(clearCart(requireUser(bearer(req))));
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/orders", (req, res) => {
  try {
    res.json({ orders: listOrders(requireUser(bearer(req))) });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/orders/history", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    const limit = req.query.limit != null ? Number(req.query.limit) : 50;
    res.json(orderHistory(user, limit));
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/orders/:id", (req, res) => {
  try {
    res.json(trackOrder(requireUser(bearer(req)), req.params.id));
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/orders/:id/cancel", (req, res) => {
  try {
    res.json(cancelOrder(requireUser(bearer(req)), req.params.id));
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/orders/:id/stream", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    const push = () => {
      const order = trackOrder(user, req.params.id);
      res.write(`data: ${JSON.stringify(order)}\n\n`);
      if (order.status === "DELIVERED" || order.status === "CANCELLED") {
        clearInterval(timer);
        res.end();
      }
    };
    const timer = setInterval(push, 1500);
    push();
    req.on("close", () => clearInterval(timer));
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/groups", (req, res) => {
  try {
    res.json(createGroup(requireUser(bearer(req))));
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/groups", (req, res) => {
  try {
    res.json(listGroups(requireUser(bearer(req))));
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/groups/:code/join", (req, res) => {
  try {
    res.json(joinGroup(requireUser(bearer(req)), req.params.code));
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/groups/:code/leave", (req, res) => {
  try {
    res.json(leaveGroup(requireUser(bearer(req)), req.params.code));
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/groups/:code", (req, res) => {
  try {
    res.json(getGroup(requireUser(bearer(req)), req.params.code));
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/groups/:code/dishes", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.json(searchGroupDishes(user, req.params.code, req.query.query ? String(req.query.query) : ""));
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/groups/:code/items", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.json(addGroupItem(user, req.params.code, String(req.body?.dish_id ?? ""), Number(req.body?.quantity ?? 1)));
  } catch (error) {
    sendError(res, error);
  }
});

app.patch("/api/groups/:code/items", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    res.json(
      setGroupItemQuantity(user, req.params.code, String(req.body?.dish_id ?? ""), Number(req.body?.quantity ?? 0)),
    );
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/groups/:code/checkout", (req, res) => {
  try {
    res.json(checkoutGroup(requireUser(bearer(req)), req.params.code));
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/genie/reset", (req, res) => {
  try {
    const user = requireUser(bearer(req));
    resetPlannerState(user.id);
    resetLlmHistory(user.id);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/genie/chat", async (req, res) => {
  const started = Date.now();
  try {
    const user = requireUser(bearer(req));
    const message = String(req.body?.message ?? "").trim();
    if (!message) throw new AppError(400, "EMPTY_MESSAGE", "Message is required.");
    const sync = syncCartToProfile(user);
    if (sync.cleared) {
      resetPlannerState(user.id);
      resetLlmHistory(user.id);
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    const mcp = new TwiggyMcpClient(`http://127.0.0.1:${PORT}`, user.mcp_token);
    await mcp.connect();
    const turn = await runGenieTurn(user, message, mcp);
    await mcp.close();
    const reply = sanitizeChatReply(turn.reply);

    for (const trace of turn.traces) {
      res.write(
        `event: tool\ndata: ${JSON.stringify({
          ...trace,
          result: publicTraceResult(trace.result, trace.isError),
        })}\n\n`,
      );
    }
    const words = reply.split(/(\s+)/);
    for (const word of words) {
      res.write(`event: token\ndata: ${JSON.stringify({ text: word })}\n\n`);
    }
    res.write(`event: cart\ndata: ${JSON.stringify(turn.cart)}\n\n`);
    if (turn.placedOrder) {
      res.write(`event: order\ndata: ${JSON.stringify(turn.placedOrder)}\n\n`);
    }
    res.write(
      `event: done\ndata: ${JSON.stringify({
        reply,
        awaiting: turn.state.awaiting,
        latency_ms: Date.now() - started,
        mode: turn.mode ?? (getLlmConfig() ? "llm" : "deterministic-planner"),
        usage: turn.usage ?? null,
      })}\n\n`,
    );
    res.end();
  } catch (error) {
    if (error instanceof AppError && !res.headersSent) {
      sendError(res, error);
      return;
    }
    console.error("genie chat", error);
    if (!res.headersSent) {
      res.status(500).json({ error: "I could not complete that just now. Please try again.", code: "CHAT_FAILED" });
    } else {
      res.write(
        `event: error\ndata: ${JSON.stringify({ error: "I could not complete that just now. Please try again." })}\n\n`,
      );
      res.end();
    }
  }
});

async function handleMcp(req: express.Request, res: express.Response) {
  const user = getUserByToken(bearer(req));
  if (!user) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="twiggy-mcp"');
    res.status(401).json({ error: "Authorization Bearer token required", code: "UNAUTHENTICATED" });
    return;
  }
  const server = createTwiggyMcpServer(user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

app.post("/mcp", (req, res) => {
  void handleMcp(req, res).catch((error) => sendError(res, error));
});
app.get("/mcp", (req, res) => {
  void handleMcp(req, res).catch((error) => sendError(res, error));
});
app.delete("/mcp", (req, res) => {
  void handleMcp(req, res).catch((error) => sendError(res, error));
});

const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api|\/mcp|\/health).*/, (_req, res) => {
    res.sendFile(path.join(dist, "index.html"));
  });
}

setInterval(() => {
  try {
    advanceOrders();
  } catch (error) {
    console.error("simulator", error);
  }
}, 1000);

app.listen(PORT, HOST, () => {
  console.log(`Twiggy Genie listening on http://${HOST}:${PORT}`);
  console.log(`MCP endpoint: http://${HOST}:${PORT}/mcp`);
});
