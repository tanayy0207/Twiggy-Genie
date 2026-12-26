import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { getDb, publicUser, rowToUser } from "./db.ts";
import { geocodeAddress } from "./geocode.ts";
import { normalizeAllergens, normalizeDiet } from "./guardrails.ts";
import {
  AppError,
  CITIES,
  CITY_CENTROIDS,
  type City,
  type User,
} from "./types.ts";

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString("hex")}`;
}

export function newToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function assertCity(city: string): City {
  if (!CITIES.includes(city as City)) {
    throw new AppError(400, "INVALID_CITY", `City must be one of: ${CITIES.join(", ")}`);
  }
  return city as City;
}

export function getUserByToken(token: string | undefined | null): User | null {
  if (!token) return null;
  const row = getDb().prepare("SELECT * FROM users WHERE mcp_token = ?").get(token) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToUser(row) : null;
}

export function getUserById(id: string): User | null {
  const row = getDb().prepare("SELECT * FROM users WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToUser(row) : null;
}

export function requireUser(token: string | undefined | null): User {
  const user = getUserByToken(token);
  if (!user) throw new AppError(401, "UNAUTHENTICATED", "Valid bearer token required.");
  return user;
}

export async function signup(input: {
  email: string;
  password: string;
  name?: string;
  city: string;
  address?: string;
  diet?: string;
  allergens?: unknown;
  budget?: number | null;
  lat?: number;
  lng?: number;
}): Promise<User> {
  const email = input.email.trim().toLowerCase();
  if (!email || !input.password || input.password.length < 6) {
    throw new AppError(400, "INVALID_SIGNUP", "Email and a password of at least 6 characters are required.");
  }
  const city = assertCity(input.city);
  const diet = normalizeDiet(input.diet ?? "veg");
  const allergens = normalizeAllergens(input.allergens ?? []);
  const address = (input.address ?? CITY_CENTROIDS[city].address).trim();
  const coords = await geocodeAddress(address, city, { lat: input.lat, lng: input.lng });
  const existing = getDb().prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) throw new AppError(409, "EMAIL_TAKEN", "That email is already registered.");

  const user: User = {
    id: newId("usr"),
    email,
    password_hash: await bcrypt.hash(input.password, 10),
    name: (input.name ?? email.split("@")[0]).trim(),
    city,
    address,
    lat: coords.lat,
    lng: coords.lng,
    diet,
    allergens,
    budget: input.budget == null ? null : Number(input.budget),
    mcp_token: newToken(),
    created_at: new Date().toISOString(),
  };

  getDb()
    .prepare(
      `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, mcp_token, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      user.id,
      user.email,
      user.password_hash,
      user.name,
      user.city,
      user.address,
      user.lat,
      user.lng,
      user.diet,
      JSON.stringify(user.allergens),
      user.budget,
      user.mcp_token,
      user.created_at,
    );
  getDb()
    .prepare("INSERT INTO carts (user_id, restaurant_id, updated_at) VALUES (?, NULL, ?)")
    .run(user.id, user.created_at);
  return user;
}

export async function login(email: string, password: string): Promise<User> {
  const row = getDb()
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
  if (!row) throw new AppError(401, "BAD_CREDENTIALS", "Email or password is incorrect.");
  const user = rowToUser(row);
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) throw new AppError(401, "BAD_CREDENTIALS", "Email or password is incorrect.");
  return user;
}

export async function updateProfile(
  user: User,
  patch: {
    name?: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: unknown;
    budget?: number | null;
    lat?: number;
    lng?: number;
  },
): Promise<User> {
  const city = patch.city ? assertCity(patch.city) : user.city;
  const address = patch.address?.trim() || (city !== user.city ? CITY_CENTROIDS[city].address : user.address);
  const locationChanged = city !== user.city || address !== user.address || patch.lat != null || patch.lng != null;
  const coords = locationChanged
    ? await geocodeAddress(address, city, { lat: patch.lat, lng: patch.lng })
    : { lat: user.lat, lng: user.lng };
  const next: User = {
    ...user,
    name: patch.name?.trim() || user.name,
    city,
    address,
    lat: coords.lat,
    lng: coords.lng,
    diet: patch.diet ? normalizeDiet(patch.diet) : user.diet,
    allergens: patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : user.allergens,
    budget: patch.budget === undefined ? user.budget : patch.budget,
  };
  getDb()
    .prepare(
      `UPDATE users SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens = ?, budget = ? WHERE id = ?`,
    )
    .run(
      next.name,
      next.city,
      next.address,
      next.lat,
      next.lng,
      next.diet,
      JSON.stringify(next.allergens),
      next.budget,
      user.id,
    );
  return getUserById(user.id)!;
}

export async function createEvalUser(profile: {
  diet: string;
  allergens?: unknown;
  city: string;
  budget?: number;
}): Promise<User> {
  const suffix = crypto.randomBytes(6).toString("hex");
  return signup({
    email: `eval-${suffix}@twiggy.local`,
    password: crypto.randomBytes(12).toString("hex"),
    name: `Eval ${suffix}`,
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens ?? [],
    budget: profile.budget ?? null,
  });
}

export function rotateToken(user: User): User {
  const token = newToken();
  getDb().prepare("UPDATE users SET mcp_token = ? WHERE id = ?").run(token, user.id);
  return getUserById(user.id)!;
}

export { publicUser };
