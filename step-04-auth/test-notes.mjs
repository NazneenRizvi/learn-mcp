// Per-user notes, company isolation, aur admin-only tools ka test.
// Chalane ka tareeka:  node test-notes.mjs https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev
const base = process.argv[2];
if (!base) {
  console.error("Usage: node test-notes.mjs <BASE_URL>");
  process.exit(1);
}

const tag = Date.now();
const e1 = `alice${tag}@example.com`;
const e2 = `bob${tag}@example.com`;
const pw = "secret123";
let failures = 0;

function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  | " + detail : ""}`);
  if (!ok) failures++;
}

async function signup(email) {
  const r = await fetch(`${base}/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  return (await r.json()).token;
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
  const j = await r.json();
  return { isError: !!j.result?.isError, text: j.result?.content?.[0]?.text ?? JSON.stringify(j) };
}

const alice = await signup(e1);
const bob = await signup(e2);
check("signup alice and bob", !!alice && !!bob);

const saved = await call(alice, "save-note", { title: "private-plan", body: "alice-only secret text" });
check("alice saves a note", !saved.isError, saved.text);

const bobList1 = await call(bob, "list-notes");
check("bob cannot see alice's note", !bobList1.text.includes("private-plan"), bobList1.text);

const aliceList = await call(alice, "list-notes");
check("alice sees her own note", aliceList.text.includes("private-plan"), aliceList.text);

const bobGet = await call(bob, "get-note", { id: 1 });
check("bob cannot read alice's note by id", !bobGet.text.includes("alice-only secret"), bobGet.text);

const aliceMembers = await call(alice, "list_company_members");
check("admin (alice) can list members", !aliceMembers.isError, aliceMembers.text);

const bobAdminBefore = await call(bob, "list_company_members");
check(
  "bob is admin of his own personal company before invite",
  !bobAdminBefore.isError,
  bobAdminBefore.text
);

const invite = await call(alice, "invite_member", { email: e2 });
check("alice invites bob as member", !invite.isError, invite.text);

const bobAdminAfter = await call(bob, "list_company_members");
check(
  "member (bob) gets 403 on admin tool",
  bobAdminAfter.isError && bobAdminAfter.text.startsWith("403"),
  bobAdminAfter.text
);

const bobNotesAfter = await call(bob, "list-notes");
check("bob still can't see alice's note after joining her company", !bobNotesAfter.text.includes("private-plan"), bobNotesAfter.text);

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
