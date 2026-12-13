// OAuth flow ka end-to-end test.
// Chalane ka tareeka (CMD mein):
//   set TEST_EMAIL=live1@example.com
//   set TEST_PASSWORD=secret123
//   node test-oauth.mjs https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev
import { createHash, randomBytes } from "node:crypto";

const base = process.argv[2];
const email = process.env.TEST_EMAIL;
const password = process.env.TEST_PASSWORD;
if (!base || !email || !password) {
  console.error("Usage: TEST_EMAIL=... TEST_PASSWORD=... node test-oauth.mjs <BASE_URL>");
  process.exit(1);
}

const redirect = "http://localhost:9999/callback";
const b64 = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function exchange(code, verifier) {
  const r = await fetch(`${base}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: redirect,
      code_verifier: verifier,
    }),
  });
  return { status: r.status, body: await r.json() };
}

// 1. Discovery
const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
const asm = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
console.log("1. discovery  resource:", prm.resource, "| token_endpoint:", asm.token_endpoint);

// 2. /mcp bina token -> 401 + WWW-Authenticate
const r401 = await fetch(`${base}/mcp`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
console.log("2. /mcp no token  status:", r401.status, "| header:", r401.headers.get("www-authenticate"));

// 3. Client register
const reg = await (
  await fetch(`${base}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "oauth-test", redirect_uris: [redirect] }),
  })
).json();
const clientId = reg.client_id;
console.log("3. register      client_id:", clientId ? "ok" : JSON.stringify(reg));

// 4. PKCE pair
const verifier = b64(randomBytes(32));
const challenge = b64(createHash("sha256").update(verifier).digest());

// 5. Login form submit (redirect follow nahi karte, Location header lete hain)
const form = new URLSearchParams({
  response_type: "code",
  code_challenge_method: "S256",
  client_id: clientId,
  redirect_uri: redirect,
  code_challenge: challenge,
  state: "xyz",
  email,
  password,
});
const ar = await fetch(`${base}/authorize`, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: form,
  redirect: "manual",
});
const loc = ar.headers.get("location");
if (!loc) {
  console.error("5. authorize FAILED, status:", ar.status, await ar.text());
  process.exit(1);
}
const locUrl = new URL(loc);
const code = locUrl.searchParams.get("code");
console.log("5. authorize     code:", code ? "ok" : "missing", "| state ok:", locUrl.searchParams.get("state") === "xyz");

// 6. Token exchange
const t1 = await exchange(code, verifier);
console.log("6. token         status:", t1.status, "| access_token:", t1.body.access_token ? "ok" : JSON.stringify(t1.body));

// 7. Code dobara use -> fail hona chahiye (single use)
const t2 = await exchange(code, verifier);
console.log("7. replay        status:", t2.status, "(expect 400 invalid_grant)", t2.body.error ?? "");

// 8. Galat PKCE verifier -> fail (naya code chahiye)
const ar2 = await fetch(`${base}/authorize`, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: form,
  redirect: "manual",
});
const code2 = new URL(ar2.headers.get("location")).searchParams.get("code");
const t3 = await exchange(code2, "wrong-verifier-value-that-is-long-enough-1234567890");
console.log("8. bad verifier  status:", t3.status, "(expect 400 invalid_grant)", t3.body.error ?? "");

// 9. Token ke saath /mcp -> tools list
const mcp = await fetch(`${base}/mcp`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${t1.body.access_token}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  },
  body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
});
console.log("9. /mcp with OAuth token  status:", mcp.status, "|", (await mcp.text()).slice(0, 160));
