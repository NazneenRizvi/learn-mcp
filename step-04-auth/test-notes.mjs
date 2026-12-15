// Live/local Better Auth OAuth + KV notes isolation + admin role check script.
// Usage: node test-notes.mjs <BASE_URL>
import { createHash, randomBytes } from "node:crypto";

const base = process.argv[2];
if (!base) {
  console.error("Usage: node test-notes.mjs <BASE_URL>");
  process.exit(1);
}

const origin = new URL(base).origin;
const tag = Date.now();
const e1 = `alice${tag}@example.com`;
const e2 = `bob${tag}@example.com`;
const pw = "SecretPass123!";
let failures = 0;

function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  | " + detail : ""}`);
  if (!ok) failures++;
}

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

const b64 = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const redirect = "http://localhost:9999/callback";

const prm = (await readJsonSafe("prm", await fetch(`${base}/.well-known/oauth-protected-resource`))) ?? {};
const asm = (await readJsonSafe("asm", await fetch(`${base}/.well-known/oauth-authorization-server`))) ?? {};

async function getOAuthToken(email, pickLastOrg = false) {
  let authRes = await fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ email, password: pw }),
  });
  if (!authRes.ok) {
    authRes = await fetch(`${base}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ name: email.split("@")[0], email, password: pw }),
    });
  }
  let cookie = mergeCookies("", authRes);

  if (pickLastOrg) {
    const orgsRes = await fetch(`${base}/api/auth/organization/list`, {
      headers: { Cookie: cookie, Origin: origin },
    });
    const orgs = (await readJsonSafe("org/list", orgsRes)) ?? [];
    if (Array.isArray(orgs) && orgs.length > 1) {
      await fetch(`${base}/api/auth/organization/set-active`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie, Origin: origin },
        body: JSON.stringify({ organizationId: orgs[orgs.length - 1].id }),
      });
    }
  }

  const regRes = await fetch(asm.registration_endpoint || `${base}/api/auth/oauth2/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({
      client_name: `notes-${email}`,
      application_type: "native",
      redirect_uris: [redirect],
      token_endpoint_auth_method: "none",
    }),
  });
  const reg = await readJsonSafe(`register(${email})`, regRes);
  if (!reg?.client_id) return null;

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
  authUrl.searchParams.set("state", "s1");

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
  if (!loc) return null;
  const code = new URL(loc, base).searchParams.get("code");
  if (!code) return null;
  const tokRes = await fetch(asm.token_endpoint || `${base}/api/auth/oauth2/token`, {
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
  const tok = await readJsonSafe("token", tokRes);
  return tok?.access_token ?? null;
}

async function call(token, name, args = {}) {
  const r = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const j = (await readJsonSafe(`mcp:${name}`, r)) ?? {};
  return { isError: !!j.result?.isError, text: j.result?.content?.[0]?.text ?? JSON.stringify(j) };
}

const alice = await getOAuthToken(e1);
const bob = await getOAuthToken(e2);
check("Better Auth OAuth signup/token for alice and bob", !!alice && !!bob);

const saved = await call(alice, "save-note", { title: "private-plan", body: "alice-only secret text" });
check("alice saves a KV note", !saved.isError, saved.text);
const noteId = saved.text.replace("Note saved: ID ", "").trim();

const bobList1 = await call(bob, "list-notes");
check("bob cannot see alice's note", !bobList1.text.includes("private-plan"), bobList1.text);

const aliceList = await call(alice, "list-notes");
check("alice sees her own note", aliceList.text.includes("private-plan"), aliceList.text);

const bobGet = await call(bob, "get-note", { id: noteId });
check("bob cannot read alice's note by id", !bobGet.text.includes("alice-only secret"), bobGet.text);

const aliceMembers = await call(alice, "list_company_members");
check("admin (alice) can list members", !aliceMembers.isError, aliceMembers.text);

const invite = await call(alice, "invite_member", { email: e2 });
check("alice invites bob as member", !invite.isError, invite.text);

const bobTokenInAliceOrg = await getOAuthToken(e2, true);
const bobAdminAfter = await call(bobTokenInAliceOrg, "list_company_members");
check(
  "member (bob) gets 403 on admin tool",
  bobAdminAfter.isError && bobAdminAfter.text.startsWith("403"),
  bobAdminAfter.text
);

const bobNotesAfter = await call(bobTokenInAliceOrg, "list-notes");
check(
  "bob still cannot see alice's note inside her company",
  !bobNotesAfter.text.includes("private-plan"),
  bobNotesAfter.text
);

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
