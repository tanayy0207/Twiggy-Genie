import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function tempDb(prefix: string) {
  return path.join(os.tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
}

export async function waitForHealth(port: number) {
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`server on ${port} did not start`);
}

export function startTestServer(port: number, dbFile: string, extraEnv: Record<string, string> = {}) {
  return spawn(process.execPath, ["--import", "tsx", "src/server/index.ts"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      PORT: String(port),
      TWIGGY_DB: dbFile,
      HOST: "127.0.0.1",
      ...extraEnv,
    },
    stdio: "pipe",
  });
}

export function stopTestServer(child: ChildProcess | undefined, dbFile: string) {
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
}

export const PLANNER_ENV = {
  GEMINI_API_KEY: "",
  GOOGLE_API_KEY: "",
  GROQ_API_KEY: "",
  OPENAI_API_KEY: "",
  XAI_API_KEY: "",
};

export async function api(
  port: number,
  pathname: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
    headers: {
      "Content-Type": "application/json",
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: response.status, data, headers: response.headers, text };
}

export async function signup(
  port: number,
  input: {
    email?: string;
    password?: string;
    name?: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    budget?: number | null;
  } = {},
) {
  const email = input.email ?? `user-${Date.now()}-${Math.random().toString(16).slice(2)}@test.local`;
  const result = await api(port, "/api/auth/signup", {
    body: {
      email,
      password: input.password ?? "secret1",
      name: input.name ?? "Test User",
      city: input.city ?? "Bengaluru",
      address: input.address ?? "MG Road",
      diet: input.diet ?? "veg",
      allergens: input.allergens ?? [],
      budget: input.budget ?? null,
    },
  });
  return { email, password: input.password ?? "secret1", ...result };
}

export async function chat(port: number, token: string, message: string) {
  const response = await fetch(`http://127.0.0.1:${port}/api/genie/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message }),
  });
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
  return { status: response.status, reply, cart, placed, text };
}

export function cartItems(cart: any) {
  return cart?.items ?? [];
}

export function assertNoPasswordLeak(payload: unknown) {
  const text = JSON.stringify(payload);
  assert.doesNotMatch(text, /password_hash/);
}
