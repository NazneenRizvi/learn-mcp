// Better Auth refresh token rotation & bad-token 401 test.
// Usage (PowerShell):
//   $env:TEST_EMAIL="live1@example.com"; $env:TEST_PASSWORD="SecretPass123!"; node test-refresh.mjs https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev
// Usage (CMD):
//   set TEST_EMAIL=live1@example.com && set TEST_PASSWORD=SecretPass123! && node test-refresh.mjs https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev
import { createHash, randomBytes } from "node:crypto";

const base = process.argv[2];
const email = process.env.TEST_EMAIL;
const password = process.env.TEST_PASSWORD;
if (!base || !email || !password) {
  console.error("Usage: TEST_EMAIL=... TEST_PASSWORD=... node test-refresh.mjs <BASE_URL>");
  process.exit(1);
}

const origin = new URL(base).origin;
let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  | " + detail : ""}`);
  if (!ok) failures++;
};
const b64 = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const redirect = "http://localhost:9999/callback";

function mergeCookies(existing, res) {
  const map = new Map();
  for (const part of existing.split(";").map((s) => s.trim()).filter(Boolean)) {
    const eq = part.indexOf("=");
    if (eq > 0) map.set(part.slice(0, eq), part.slice(eq + 1));
  }
  const setCookies = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : []);
  for (const sc of setCookies) {
    const pair = sc.split(";")[0]?.trim();
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq > 0) map.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
}

async function readJsonSafe(label, res) {
  const contentType = res.headers.get("content-type") ?? "(none)";
  const raw = await res.text();
  if (!raw.trim()) {
    console.error(`${label}: empty response body (status=${res.status}, content-type=${contentType})`);
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    console.error(`${label}: non-JSON (status=${res.status}, content-type=${contentType}): ${raw.slice(0, 500)}`);
    return null;
  }
}

const prm = (await readJsonSafe("prm", await fetch(`${base}/.well-known/oauth-protected-resource`))) ?? {};
const asm = (await readJsonSafe("asm", await fetch(`${base}/.well-known/oauth-authorization-server`))) ?? {};

let loginRes = await fetch(`${base}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: origin },
  body: JSON.stringify({ email, password }),
});
if (!loginRes.ok) {
  loginRes = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ name: email.split("@")[0], email, password }),
  });
}
let cookie = mergeCookies("", loginRes);

const regRes = await fetch(asm.registration_endpoint || `${base}/api/auth/oauth2/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: origin },
  body: JSON.stringify({
    client_name: "refresh-test",
    application_type: "native",
    redirect_uris: [redirect],
    token_endpoint_auth_method: "none",
  }),
});
const reg = (await readJsonSafe("register", regRes)) ?? {};
if (!reg.client_id) process.exit(1);

const verifier = b64(randomBytes(32));
const challenge = b64(createHash("sha256").update(verifier).digest());
const authUrl = new URL(asm.authorization_endpoint || `${base}/api/auth/oauth2/authorize`);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("client_id", reg.client_id);
authUrl.searchParams.set("redirect_uri", redirect);
authUrl.searchParams.set("code_challenge", challenge);
authUrl.searchParams.set("code_challenge_method", "S256");
authUrl.searchParams.set("scope", "openid profile email offline_access mcp");
authUrl.searchParams.set("resource", prm.resource);
authUrl.searchParams.set("state", "s");

const ar = await fetch(authUrl, { headers: { Cookie: cookie, Origin: origin }, redirect: "manual" });
cookie = mergeCookies(cookie, ar);
let loc = ar.headers.get("location");
if (!loc) {
  const arJson = await readJsonSafe("authorize", ar);
  loc = arJson?.url || arJson?.redirectURI || null;
}
if (loc && loc.includes("/consent")) {
  const consentUrl = new URL(loc, base);
  const oauthQuery = consentUrl.searchParams.get("oauth_query") || consentUrl.search.replace(/^\?/, "");
  const cRes = await fetch(`${base}/api/auth/oauth2/consent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: origin },
    body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
  });
  const cData = await readJsonSafe("consent", cRes);
  loc = cData?.url || cData?.redirectURI || null;
}
if (!loc) process.exit(1);

const code = new URL(loc, base).searchParams.get("code");
const tokenEndpoint = asm.token_endpoint || `${base}/api/auth/oauth2/token`;

const t1Res = await fetch(tokenEndpoint, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: reg.client_id,
    redirect_uri: redirect,
    code_verifier: verifier,
    resource: prm.resource,
  }),
});
const t1 = (await readJsonSafe("token", t1Res)) ?? {};
check("1. access_token + refresh_token issued", !!t1.access_token && !!t1.refresh_token);

const mcpCall = (token) =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
check("2. access token works on /mcp", (await mcpCall(t1.access_token)).status === 200);

const r2 = await fetch(tokenEndpoint, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: t1.refresh_token,
    client_id: reg.client_id,
    resource: prm.resource,
  }),
});
const t2 = (await readJsonSafe("refresh", r2)) ?? {};
check("3. refresh returns new access + refresh token", r2.status === 200 && !!t2.access_token && !!t2.refresh_token);
check("4. refreshed access token works on /mcp", (await mcpCall(t2.access_token)).status === 200);

const bad = await mcpCall("abc.def.ghi");
check("5. invalid token returns 401", bad.status === 401, `status ${bad.status}`);

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
