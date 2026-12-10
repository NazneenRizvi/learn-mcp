// Auth helpers: password hashing (PBKDF2), JWT (HS256), signup/login handlers.
// Ab D1 nahi, Neon + Drizzle use ho raha hai.

import { eq } from "drizzle-orm";
import { getDb } from "./db/index.js";
import { users } from "./db/schema.js";

export interface Env {
  DATABASE_URL: string;
  DB: D1Database;
  JWT_SECRET: string;
}

const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 ghante
const PBKDF2_ITERATIONS = 100_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// ---------- small helpers ----------

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array {
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.includes("@") && email.length <= 254 ? email : null;
}

// ---------- password hashing ----------

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    key,
    256
  );
  return new Uint8Array(bits);
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterations, saltB64, hashB64] = stored.split("$");
  if (scheme !== "pbkdf2" || !iterations || !saltB64 || !hashB64) return false;
  const actual = await pbkdf2(password, fromBase64Url(saltB64), Number(iterations));
  return timingSafeEqual(actual, fromBase64Url(hashB64));
}

// ---------- JWT (HS256) ----------

async function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function signToken(userId: string, email: string, secret: string): Promise<string> {
  const header = toBase64Url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const now = Math.floor(Date.now() / 1000);
  const payload = toBase64Url(
    encoder.encode(JSON.stringify({ sub: userId, email, iat: now, exp: now + TOKEN_TTL_SECONDS }))
  );
  const data = `${header}.${payload}`;
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(data));
  return `${data}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifyToken(token: string, secret: string): Promise<{ sub: string; email: string } | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;

  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret, "verify"),
    fromBase64Url(signature) as BufferSource,
    encoder.encode(`${header}.${payload}`)
  );
  if (!valid) return null;

  try {
    const claims = JSON.parse(decoder.decode(fromBase64Url(payload))) as { sub: string; email: string; exp: number };
    if (claims.exp < Math.floor(Date.now() / 1000)) return null;
    return { sub: claims.sub, email: claims.email };
  } catch {
    return null;
  }
}

// ---------- request authentication ----------

export async function authenticate(req: Request, env: Env): Promise<{ id: string; email: string } | null> {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.get("Authorization") ?? "");
  if (!match) return null;
  const claims = await verifyToken(match[1], env.JWT_SECRET);
  return claims ? { id: claims.sub, email: claims.email } : null;
}

// ---------- handlers ----------

export async function signup(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const email = normalizeEmail(body?.email);
  const password = body?.password;
  const name = typeof body?.name === "string" && body.name.trim() ? body.name.trim() : email?.split("@")[0] ?? "User";

  if (!email || typeof password !== "string" || password.length < 8) {
    return jsonResponse({ error: "A valid email and a password of at least 8 characters are required" }, 400);
  }

  const passwordHash = await hashPassword(password);
  const db = getDb(env.DATABASE_URL);

  try {
    const [newUser] = await db.insert(users).values({ name, email, passwordHash }).returning();
    if (!newUser) throw new Error("Insert failed");
    const token = await signToken(String(newUser.id), newUser.email, env.JWT_SECRET);
    return jsonResponse({ token, user: { id: newUser.id, email: newUser.email } }, 201);
  } catch (err) {
    if (String(err).includes("UNIQUE") || String(err).includes("duplicate") || String(err).includes("already exists")) {
      return jsonResponse({ error: "Email already registered" }, 409);
    }
    throw err;
  }
}

export async function login(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const email = normalizeEmail(body?.email);
  const password = body?.password;

  if (!email || typeof password !== "string") {
    return jsonResponse({ error: "Email and password are required" }, 400);
  }

  const db = getDb(env.DATABASE_URL);
  const [user] = await db.select().from(users).where(eq(users.email, email));

  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return jsonResponse({ error: "Invalid email or password" }, 401);
  }

  const token = await signToken(String(user.id), user.email, env.JWT_SECRET);
  return jsonResponse({ token, user: { id: user.id, email: user.email } });
}
