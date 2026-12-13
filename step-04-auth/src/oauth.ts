// Minimal OAuth 2.1 authorization server for MCP.
// Flow: client register -> /authorize (login page) -> code -> /token (PKCE S256) -> access token (JWT).
// Token ka format wahi hai jo /login deta hai, is liye /mcp dono ko accept karta hai.
import { jsonResponse, recordFailure, signToken, tooManyAttempts, verifyPassword, type Env } from "./auth.js";

const CODE_TTL_MS = 5 * 60 * 1000;
const encoder = new TextEncoder();

export const cors: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

interface AuthRequest {
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  state: string;
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomId(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function sha256B64url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return b64url(new Uint8Array(digest));
}

function htmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Redirect sirf https ya local testing (localhost) par allowed hai
function isAllowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

// ---------- discovery metadata ----------

export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mcp"],
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/authorize`,
    token_endpoint: `${origin}/token`,
    registration_endpoint: `${origin}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["mcp"],
  };
}

// ---------- dynamic client registration (RFC 7591) ----------

export async function registerClient(req: Request, env: Env): Promise<Response> {
  let body: { client_name?: unknown; redirect_uris?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_client_metadata" }, 400, cors);
  }
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || !uris.every((u) => typeof u === "string" && isAllowedRedirect(u))) {
    return jsonResponse({ error: "invalid_redirect_uri" }, 400, cors);
  }
  const clientId = randomId(16);
  const name = typeof body.client_name === "string" ? body.client_name.slice(0, 200) : "MCP client";
  await env.DB.prepare("INSERT INTO oauth_clients (client_id, client_name, redirect_uris) VALUES (?, ?, ?)")
    .bind(clientId, name, JSON.stringify(uris))
    .run();

  return jsonResponse(
    {
      client_id: clientId,
      client_name: name,
      redirect_uris: uris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"],
      response_types: ["code"],
    },
    201,
    cors
  );
}

// ---------- /authorize ----------

async function validateAuthRequest(
  params: URLSearchParams,
  env: Env
): Promise<{ ok: true; req: AuthRequest } | { ok: false; error: string }> {
  if (params.get("response_type") !== "code") return { ok: false, error: "response_type must be code" };
  if (params.get("code_challenge_method") !== "S256") return { ok: false, error: "PKCE S256 required" };
  const challenge = params.get("code_challenge") ?? "";
  if (!challenge) return { ok: false, error: "code_challenge missing" };

  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const client = await env.DB.prepare("SELECT redirect_uris FROM oauth_clients WHERE client_id = ?")
    .bind(clientId)
    .first<{ redirect_uris: string }>();
  if (!client) return { ok: false, error: "unknown client_id" };

  const allowed: string[] = JSON.parse(client.redirect_uris);
  if (!allowed.includes(redirectUri)) return { ok: false, error: "redirect_uri not registered" };

  return {
    ok: true,
    req: { client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, state: params.get("state") ?? "" },
  };
}

function loginPage(values: Record<string, string>, error?: string): Response {
  const hidden = Object.entries(values)
    .map(([k, v]) => `<input type="hidden" name="${htmlEscape(k)}" value="${htmlEscape(v)}">`)
    .join("\n");
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in</title></head>
<body style="font-family:system-ui;max-width:360px;margin:40px auto">
<h2>learn-mcp: sign in</h2>
${error ? `<p style="color:#b00">${htmlEscape(error)}</p>` : ""}
<form method="POST" action="/authorize">
${hidden}
<label>Email<br><input name="email" type="email" required style="width:100%"></label><br><br>
<label>Password<br><input name="password" type="password" required style="width:100%"></label><br><br>
<button type="submit">Sign in and allow</button>
</form>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export async function authorizeGet(params: URLSearchParams, env: Env): Promise<Response> {
  const v = await validateAuthRequest(params, env);
  if (!v.ok) return new Response(`Invalid request: ${v.error}`, { status: 400 });
  return loginPage({
    response_type: "code",
    code_challenge_method: "S256",
    client_id: v.req.client_id,
    redirect_uri: v.req.redirect_uri,
    code_challenge: v.req.code_challenge,
    state: v.req.state,
  });
}

export async function authorizePost(req: Request, env: Env): Promise<Response> {
  const form = await req.formData();
  const params = new URLSearchParams();
  for (const [k, v] of form.entries()) if (typeof v === "string") params.set(k, v);

  const v = await validateAuthRequest(params, env);
  if (!v.ok) return new Response(`Invalid request: ${v.error}`, { status: 400 });

  const hiddenValues = {
    response_type: "code",
    code_challenge_method: "S256",
    client_id: v.req.client_id,
    redirect_uri: v.req.redirect_uri,
    code_challenge: v.req.code_challenge,
    state: v.req.state,
  };

  const email = (params.get("email") ?? "").trim().toLowerCase();
  const password = params.get("password") ?? "";
  if (await tooManyAttempts(env, email)) {
    return loginPage(hiddenValues, "Bahut zyada koshish. 15 minute baad dobara try karein.");
  }
  const user = await env.DB.prepare("SELECT id, email, password_hash FROM users WHERE email = ?")
    .bind(email)
    .first<{ id: string; email: string; password_hash: string }>();

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    await recordFailure(env, email);
    return loginPage(hiddenValues, "Email ya password galat hai");
  }

  const code = randomId(32);
  await env.DB.prepare(
    "INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, user_id, email, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(
      await sha256B64url(code),
      v.req.client_id,
      v.req.redirect_uri,
      v.req.code_challenge,
      user.id,
      user.email,
      Date.now() + CODE_TTL_MS
    )
    .run();

  const dest = new URL(v.req.redirect_uri);
  dest.searchParams.set("code", code);
  if (v.req.state) dest.searchParams.set("state", v.req.state);
  return new Response(null, { status: 302, headers: { Location: dest.toString() } });
}

// ---------- /token ----------

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 din

async function issueTokens(env: Env, origin: string, userId: string, email: string, clientId: string): Promise<Response> {
  const accessToken = await signToken(userId, email, env.JWT_SECRET, `${origin}/mcp`);
  const refreshToken = randomId(32);
  await env.DB.prepare("INSERT INTO refresh_tokens (token_hash, user_id, client_id, expires_at, revoked) VALUES (?, ?, ?, ?, 0)")
    .bind(await sha256B64url(refreshToken), userId, clientId, Date.now() + REFRESH_TTL_MS)
    .run();
  return jsonResponse(
    { access_token: accessToken, token_type: "Bearer", expires_in: 86400, refresh_token: refreshToken },
    200,
    cors
  );
}

export async function token(req: Request, env: Env): Promise<Response> {
  const form = await req.formData().catch(() => null);
  if (!form) return jsonResponse({ error: "invalid_request" }, 400, cors);
  const origin = new URL(req.url).origin;
  const clientId = String(form.get("client_id") ?? "");

  // Refresh token: purana ek dafa chalta hai (revoke aur read ek hi query mein)
  if (form.get("grant_type") === "refresh_token") {
    const old = String(form.get("refresh_token") ?? "");
    if (!old) return jsonResponse({ error: "invalid_request" }, 400, cors);
    const row = await env.DB.prepare(
      "UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ? AND revoked = 0 RETURNING user_id, client_id, expires_at"
    )
      .bind(await sha256B64url(old))
      .first<{ user_id: string; client_id: string; expires_at: number }>();
    if (!row || row.expires_at < Date.now() || (clientId && clientId !== row.client_id)) {
      return jsonResponse({ error: "invalid_grant" }, 400, cors);
    }
    const u = await env.DB.prepare("SELECT email FROM users WHERE id = ?")
      .bind(row.user_id)
      .first<{ email: string }>();
    if (!u) return jsonResponse({ error: "invalid_grant" }, 400, cors);
    return issueTokens(env, origin, row.user_id, u.email, row.client_id);
  }

  if (form.get("grant_type") !== "authorization_code") {
    return jsonResponse({ error: "unsupported_grant_type" }, 400, cors);
  }

  const code = String(form.get("code") ?? "");
  const redirectUri = String(form.get("redirect_uri") ?? "");
  const verifier = String(form.get("code_verifier") ?? "");
  if (!code || !verifier) return jsonResponse({ error: "invalid_request" }, 400, cors);

  // Code ek dafa chalta hai: DELETE ... RETURNING se atomic delete aur read
  const row = await env.DB.prepare(
    "DELETE FROM oauth_codes WHERE code_hash = ? RETURNING client_id, redirect_uri, code_challenge, user_id, email, expires_at"
  )
    .bind(await sha256B64url(code))
    .first<{
      client_id: string;
      redirect_uri: string;
      code_challenge: string;
      user_id: string;
      email: string;
      expires_at: number;
    }>();

  if (!row || row.expires_at < Date.now() || row.client_id !== clientId || row.redirect_uri !== redirectUri) {
    return jsonResponse({ error: "invalid_grant" }, 400, cors);
  }
  // PKCE: SHA256(code_verifier) == code_challenge
  if ((await sha256B64url(verifier)) !== row.code_challenge) {
    return jsonResponse({ error: "invalid_grant" }, 400, cors);
  }
  return issueTokens(env, origin, row.user_id, row.email, row.client_id);
}
