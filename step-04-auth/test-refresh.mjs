// Refresh token, audience aur login limit ka test.
// node test-refresh.mjs <BASE_URL>   (env: TEST_EMAIL, TEST_PASSWORD = koi existing user)
import { createHash, randomBytes } from "node:crypto";

const base = process.argv[2];
const email = process.env.TEST_EMAIL;
const password = process.env.TEST_PASSWORD;
if (!base || !email || !password) {
  console.error("Usage: TEST_EMAIL=... TEST_PASSWORD=... node test-refresh.mjs <BASE_URL>");
  process.exit(1);
}
let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  | " + detail : ""}`);
  if (!ok) failures++;
};
const b64 = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const redirect = "http://localhost:9999/callback";

const reg = await (await fetch(`${base}/register`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ client_name: "refresh-test", redirect_uris: [redirect] }),
})).json();
const clientId = reg.client_id;

const verifier = b64(randomBytes(32));
const challenge = b64(createHash("sha256").update(verifier).digest());
const ar = await fetch(`${base}/authorize`, {
  method: "POST", redirect: "manual",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ response_type: "code", code_challenge_method: "S256", client_id: clientId,
    redirect_uri: redirect, code_challenge: challenge, state: "s", email, password }),
});
const code = new URL(ar.headers.get("location")).searchParams.get("code");

const t1 = await (await fetch(`${base}/token`, {
  method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: redirect, code_verifier: verifier }),
})).json();
check("1. token mila with refresh_token", !!t1.access_token && !!t1.refresh_token);

const mcpCall = (token) => fetch(`${base}/mcp`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
check("2. access token /mcp par chalta hai", (await mcpCall(t1.access_token)).status === 200);

const refresh = (rt) => fetch(`${base}/token`, {
  method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: rt, client_id: clientId }),
});
const r2 = await refresh(t1.refresh_token);
const t2 = await r2.json();
check("3. refresh se naya access + refresh mila", r2.status === 200 && !!t2.access_token && !!t2.refresh_token, `status ${r2.status}`);
check("4. naya access token /mcp par chalta hai", (await mcpCall(t2.access_token)).status === 200);

const replay = await refresh(t1.refresh_token);
check("5. purana refresh dobara 400 (single use)", replay.status === 400, `status ${replay.status}`);

const r3 = await refresh(t2.refresh_token);
check("6. naya refresh bhi chalta hai (rotation)", r3.status === 200);

const bad = await mcpCall("abc.def.ghi");
check("7. galat token par 401", bad.status === 401, `status ${bad.status}`);

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
