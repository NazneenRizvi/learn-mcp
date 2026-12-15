// End-to-end OAuth 2.1 + Better Auth smoke test against local `wrangler dev` or deployed Worker.
// Usage (PowerShell):
//   $env:TEST_EMAIL="live1@example.com"; $env:TEST_PASSWORD="SecretPass123!"; node test-oauth.mjs https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev
// Usage (CMD):
//   set TEST_EMAIL=live1@example.com && set TEST_PASSWORD=SecretPass123! && node test-oauth.mjs https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev
import { createHash, randomBytes } from "node:crypto";

const base = process.argv[2];
const email = process.env.TEST_EMAIL;
const password = process.env.TEST_PASSWORD;
if (!base || !email || !password) {
  console.error("Usage: TEST_EMAIL=... TEST_PASSWORD=... node test-oauth.mjs <BASE_URL>");
  process.exit(1);
}

const origin = new URL(base).origin;
const redirect = "http://localhost:9999/callback";
const b64 = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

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
    return { status: res.status, contentType, raw, body: null };
  }
  try {
    return { status: res.status, contentType, raw, body: JSON.parse(raw) };
  } catch (err) {
    console.error(
      `${label}: non-JSON response (status=${res.status}, content-type=${contentType}):\n${raw.slice(0, 500)}`
    );
    return { status: res.status, contentType, raw, body: null };
  }
}

// 1. Discovery (RFC 9728 + RFC 8414)
const prmRes = await readJsonSafe("1a. protected-resource", await fetch(`${base}/.well-known/oauth-protected-resource`));
const asmRes = await readJsonSafe("1b. authorization-server", await fetch(`${base}/.well-known/oauth-authorization-server`));
const prm = prmRes.body ?? {};
const asm = asmRes.body ?? {};
console.log(
  "1. discovery  resource:",
  prm.resource,
  "| token_endpoint:",
  asm.token_endpoint,
  "| cimd:",
  asm.client_id_metadata_document_supported
);

// 2. /mcp without token -> 401 + WWW-Authenticate
const r401 = await fetch(`${base}/mcp`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
console.log("2. /mcp no token  status:", r401.status, "| header:", r401.headers.get("www-authenticate"));

// 3. Sign up / sign in via Better Auth to obtain session cookie for OAuth authorize + consent
let authRes = await fetch(`${base}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: origin },
  body: JSON.stringify({ email, password }),
});
if (!authRes.ok) {
  authRes = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ name: email.split("@")[0], email, password }),
  });
}
let cookie = mergeCookies("", authRes);
console.log("3. Better Auth session:", authRes.status, cookie ? "cookie ok" : "no cookie");

// 4. Dynamic Client Registration fallback
const regEndpoint = asm.registration_endpoint || `${base}/api/auth/oauth2/register`;
const regHttpRes = await fetch(regEndpoint, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: origin },
  body: JSON.stringify({
    client_name: "oauth-test",
    application_type: "native",
    redirect_uris: [redirect],
    token_endpoint_auth_method: "none",
  }),
});
const regParsed = await readJsonSafe("4. DCR register", regHttpRes);
const reg = regParsed.body ?? {};
const clientId = reg.client_id;
console.log("4. DCR register   status:", regParsed.status, "| client_id:", clientId ? "ok" : (regParsed.raw.slice(0, 500) || "(empty)"));
if (!clientId) {
  process.exit(1);
}

// 5. PKCE pair + authorize
const verifier = b64(randomBytes(32));
const challenge = b64(createHash("sha256").update(verifier).digest());
const authorizeEndpoint = asm.authorization_endpoint || `${base}/api/auth/oauth2/authorize`;
const authUrl = new URL(authorizeEndpoint);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("client_id", clientId);
authUrl.searchParams.set("redirect_uri", redirect);
authUrl.searchParams.set("code_challenge", challenge);
authUrl.searchParams.set("code_challenge_method", "S256");
authUrl.searchParams.set("scope", "openid profile email offline_access mcp");
authUrl.searchParams.set("resource", prm.resource);
authUrl.searchParams.set("state", "xyz");

const ar = await fetch(authUrl, {
  headers: { Cookie: cookie, Origin: origin },
  redirect: "manual",
});
cookie = mergeCookies(cookie, ar);
let loc = ar.headers.get("location");
if (!loc) {
  const arParsed = await readJsonSafe("5. authorize", ar);
  loc = arParsed.body?.url || arParsed.body?.redirectURI || null;
}
if (loc && loc.includes("/consent")) {
  const consentUrl = new URL(loc, base);
  const oauthQuery = consentUrl.searchParams.get("oauth_query") || consentUrl.search.replace(/^\?/, "");
  const consentHttpRes = await fetch(`${base}/api/auth/oauth2/consent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: origin },
    body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
  });
  const consentParsed = await readJsonSafe("5b. consent", consentHttpRes);
  loc = consentParsed.body?.url || consentParsed.body?.redirectURI || null;
}

if (!loc) {
  console.error("5. authorize FAILED, status:", ar.status);
  process.exit(1);
}
const code = new URL(loc, base).searchParams.get("code");
console.log("5. authorize      code:", code ? "ok" : "missing");
if (!code) process.exit(1);

// 6. Token exchange + replay check
const tokenEndpoint = asm.token_endpoint || `${base}/api/auth/oauth2/token`;
async function exchange(c, v) {
  const r = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: c,
      client_id: clientId,
      redirect_uri: redirect,
      code_verifier: v,
      resource: prm.resource,
    }),
  });
  const parsed = await readJsonSafe("6. token", r);
  return { status: parsed.status, body: parsed.body ?? { error: parsed.raw.slice(0, 500) } };
}

const t1 = await exchange(code, verifier);
console.log("6. token          status:", t1.status, "| access_token:", t1.body.access_token ? "ok" : JSON.stringify(t1.body));

const t2 = await exchange(code, verifier);
console.log("7. code replay    status:", t2.status, "(expect 400)", t2.body.error ?? "");

// 8. Authenticated /mcp call
const mcp = await fetch(`${base}/mcp`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${t1.body.access_token}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  },
  body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
});
console.log("8. /mcp authed    status:", mcp.status, "|", (await mcp.text()).slice(0, 160));
