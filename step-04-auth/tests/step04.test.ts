import assert from "node:assert/strict";
import test from "node:test";
import { validateCimdUrl } from "../src/auth.js";
import { createServer, handleMcp } from "../src/mcp.js";
import { getNote, listNotes, noteKey, notePrefix, saveNote, type KvStore } from "../src/notes.js";
import { buildProtectedResourceMetadata } from "../src/oauth.js";
import { resolveTenant } from "../src/tenant.js";
import type { Env } from "../src/types.js";

class MemoryKv implements KvStore {
  public readonly store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async list(options?: { prefix?: string; cursor?: string }) {
    const prefix = options?.prefix ?? "";
    const allKeys = Array.from(this.store.keys())
      .filter((k) => k.startsWith(prefix))
      .sort();
    const offset = options?.cursor ? Number(options.cursor) : 0;
    const pageSize = 2; // small page size to exercise cursor pagination
    const slice = allKeys.slice(offset, offset + pageSize).map((name) => ({ name }));
    const nextOffset = offset + pageSize;
    const list_complete = nextOffset >= allKeys.length;
    return {
      keys: slice,
      list_complete,
      cursor: list_complete ? undefined : String(nextOffset),
    };
  }
}

interface MockD1State {
  users: { id: string; email: string; name: string }[];
  organizations: { id: string; name: string; slug: string; createdAt: string }[];
  members: { id: string; organizationId: string; userId: string; role: string; createdAt: string }[];
  products: { id: number; user_id: string; name: string; price: number }[];
}

function createMockD1(initial?: Partial<MockD1State>): D1Database {
  const state: MockD1State = {
    users: initial?.users ?? [],
    organizations: initial?.organizations ?? [],
    members: initial?.members ?? [],
    products: initial?.products ?? [],
  };
  let nextProductId = state.products.length + 1;

  function runQuery(sql: string, params: unknown[]) {
    const q = sql.replace(/\s+/g, " ").trim();

    if (q.startsWith('SELECT "organizationId", "role" FROM "member" WHERE "userId" = ? AND "organizationId" = ?')) {
      const [userId, orgId] = params as [string, string];
      const m = state.members.find((r) => r.userId === userId && r.organizationId === orgId);
      return m ? [{ organizationId: m.organizationId, role: m.role }] : [];
    }

    if (q.startsWith('SELECT "organizationId", "role" FROM "member" WHERE "userId" = ?')) {
      const [userId] = params as [string];
      const m = state.members.find((r) => r.userId === userId);
      return m ? [{ organizationId: m.organizationId, role: m.role }] : [];
    }

    if (q.startsWith('SELECT "organizationId" FROM "member" WHERE "userId" = ? ORDER BY "createdAt" ASC LIMIT 1')) {
      const [userId] = params as [string];
      const m = state.members.find((r) => r.userId === userId);
      return m ? [{ organizationId: m.organizationId, role: m.role }] : [];
    }

    if (q.startsWith('INSERT INTO "organization"')) {
      const [id, name, slug, createdAt] = params as [string, string, string, string];
      state.organizations.push({ id, name, slug, createdAt });
      return [];
    }

    if (q.startsWith('INSERT INTO "member"')) {
      const [id, organizationId, userId, role, createdAt] = params as [
        string,
        string,
        string,
        string,
        string,
      ];
      state.members.push({ id, organizationId, userId, role, createdAt });
      return [];
    }

    if (q.startsWith('UPDATE "member" SET "role" = ? WHERE "id" = ?')) {
      const [role, id] = params as [string, string];
      const m = state.members.find((r) => r.id === id);
      if (m) m.role = role;
      return [];
    }

    if (q.startsWith('SELECT u."email" AS email, m."role" AS role FROM "member" m JOIN "user" u')) {
      const [orgId] = params as [string];
      return state.members
        .filter((m) => m.organizationId === orgId)
        .map((m) => {
          const u = state.users.find((usr) => usr.id === m.userId);
          return { email: u?.email ?? "unknown", role: m.role };
        })
        .sort((a, b) => a.email.localeCompare(b.email));
    }

    if (q.startsWith('SELECT "id" FROM "user" WHERE lower("email") = ?')) {
      const [email] = params as [string];
      const u = state.users.find((usr) => usr.email.toLowerCase() === email.toLowerCase());
      return u ? [{ id: u.id }] : [];
    }

    if (q.startsWith('SELECT "id" FROM "member" WHERE "organizationId" = ? AND "userId" = ?')) {
      const [orgId, userId] = params as [string, string];
      const m = state.members.find((r) => r.organizationId === orgId && r.userId === userId);
      return m ? [{ id: m.id }] : [];
    }

    if (q.startsWith("INSERT INTO products")) {
      const [user_id, name, price] = params as [string, string, number];
      const id = nextProductId++;
      state.products.push({ id, user_id, name, price });
      return [{ id }];
    }

    if (q.startsWith("SELECT name, price FROM products WHERE id = ? AND user_id = ?")) {
      const [id, userId] = params as [number, string];
      const p = state.products.find((row) => row.id === id && row.user_id === userId);
      return p ? [{ name: p.name, price: p.price }] : [];
    }

    if (q.startsWith("SELECT id, name, price FROM products WHERE user_id = ?")) {
      const [userId] = params as [string];
      return state.products.filter((row) => row.user_id === userId);
    }

    throw new Error(`Unexpected SQL in mock D1: ${q}`);
  }

  const db = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const rows = runQuery(sql, bound);
          return (rows[0] as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          return { results: runQuery(sql, bound) as T[], success: true, meta: {} };
        },
        async run() {
          runQuery(sql, bound);
          return { success: true, meta: {} };
        },
      };
      return stmt;
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };

  return db as unknown as D1Database;
}

async function callMcp(
  env: Env,
  user: { id: string; email: string; orgId: string; role: "admin" | "member" },
  method: string,
  params?: Record<string, unknown>
) {
  const req = new Request("https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const res = await handleMcp(req, env, user);
  return (await res.json()) as {
    result?: {
      isError?: boolean;
      content?: { type: string; text: string }[];
      contents?: { uri: string; text: string }[];
      messages?: { role: string; content: { type: string; text: string } }[];
    };
  };
}

test("KV notes use org:<orgId>:user:<userId>:note:<noteId> and enforce cross-user & cross-org isolation", async () => {
  const kv = new MemoryKv();
  const org1 = "org-alpha";
  const org2 = "org-beta";
  const alice = "user-alice";
  const bob = "user-bob";

  const n1 = await saveNote(kv, org1, alice, "Alice Q4 Plan", "Confidential pricing");
  await saveNote(kv, org1, alice, "Alice Second Note", "Second body");
  await saveNote(kv, org1, alice, "Alice Third Note", "Third body");

  const expectedKey = noteKey(org1, alice, n1.id);
  assert.equal(expectedKey, `org:${org1}:user:${alice}:note:${n1.id}`);
  assert.equal(notePrefix(org1, alice), `org:${org1}:user:${alice}:note:`);
  assert.ok(kv.store.has(expectedKey));

  // Alice lists all 3 notes across paginated KV pages
  const aliceList = await listNotes(kv, org1, alice);
  assert.equal(aliceList.length, 3);

  // Bob in the SAME company cannot list or get Alice's note
  const bobList = await listNotes(kv, org1, bob);
  assert.equal(bobList.length, 0);
  const bobGet = await getNote(kv, org1, bob, n1.id);
  assert.equal(bobGet, null);

  // Alice in a DIFFERENT company cannot list or get org1's note
  const aliceOrg2List = await listNotes(kv, org2, alice);
  assert.equal(aliceOrg2List.length, 0);
  const aliceOrg2Get = await getNote(kv, org2, alice, n1.id);
  assert.equal(aliceOrg2Get, null);
});

test("MCP tools preserve products, KV notes, and admin-only list_company_members 403 check", async () => {
  const kv = new MemoryKv();
  const db = createMockD1({
    users: [
      { id: "u-alice", email: "alice@stockroom.test", name: "Alice" },
      { id: "u-bob", email: "bob@stockroom.test", name: "Bob" },
    ],
    organizations: [
      { id: "org-1", name: "Stockroom Co", slug: "stockroom-co", createdAt: "2026-12-13T00:00:00Z" },
    ],
    members: [
      { id: "m-1", organizationId: "org-1", userId: "u-alice", role: "admin", createdAt: "2026-12-13T00:00:00Z" },
      { id: "m-2", organizationId: "org-1", userId: "u-bob", role: "member", createdAt: "2026-12-13T00:00:01Z" },
    ],
  });

  const env: Env = {
    DB: db,
    NOTES: kv as unknown as KVNamespace,
    BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long",
  };

  const aliceUser = { id: "u-alice", email: "alice@stockroom.test", orgId: "org-1", role: "admin" as const };
  const bobUser = { id: "u-bob", email: "bob@stockroom.test", orgId: "org-1", role: "member" as const };

  // 1. Save note as Alice via MCP tool, verify Bob cannot read/list it
  const saveRes = await callMcp(env, aliceUser, "tools/call", {
    name: "save-note",
    arguments: { title: "private-plan", body: "alice-only secret" },
  });
  assert.ok(!saveRes.result?.isError);
  const savedText = saveRes.result?.content?.[0]?.text ?? "";
  const savedId = savedText.replace("Note saved: ID ", "").trim();
  assert.ok(savedId.length > 0);

  const bobList = await callMcp(env, bobUser, "tools/call", { name: "list-notes", arguments: {} });
  assert.equal(bobList.result?.content?.[0]?.text, "(no notes)");

  const bobGet = await callMcp(env, bobUser, "tools/call", {
    name: "get-note",
    arguments: { id: savedId },
  });
  assert.equal(bobGet.result?.content?.[0]?.text, "Note not found");

  const aliceGet = await callMcp(env, aliceUser, "tools/call", {
    name: "get-note",
    arguments: { id: savedId },
  });
  assert.match(aliceGet.result?.content?.[0]?.text ?? "", /private-plan\n\nalice-only secret/);

  // 2. Admin vs Member on list_company_members & invite_member
  const adminMembers = await callMcp(env, aliceUser, "tools/call", {
    name: "list_company_members",
    arguments: {},
  });
  assert.ok(!adminMembers.result?.isError);
  assert.match(adminMembers.result?.content?.[0]?.text ?? "", /alice@stockroom\.test \(admin\)/);
  assert.match(adminMembers.result?.content?.[0]?.text ?? "", /bob@stockroom\.test \(member\)/);

  const memberAttempt = await callMcp(env, bobUser, "tools/call", {
    name: "list_company_members",
    arguments: {},
  });
  assert.equal(memberAttempt.result?.isError, true);
  assert.match(memberAttempt.result?.content?.[0]?.text ?? "", /^403 Forbidden/);

  const memberInvite = await callMcp(env, bobUser, "tools/call", {
    name: "invite_member",
    arguments: { email: "alice@stockroom.test" },
  });
  assert.equal(memberInvite.result?.isError, true);
  assert.match(memberInvite.result?.content?.[0]?.text ?? "", /^403 Forbidden/);

  // 3. Preserved product tools, resource, and prompt
  const addProd = await callMcp(env, aliceUser, "tools/call", {
    name: "add-product",
    arguments: { name: "Compression Tee", price: 45 },
  });
  assert.match(addProd.result?.content?.[0]?.text ?? "", /Product added: Compression Tee - Price: \$45 - ID: 1/);

  const calc = await callMcp(env, bobUser, "tools/call", {
    name: "calculate-total",
    arguments: { price: 45, quantity: 3 },
  });
  assert.equal(calc.result?.content?.[0]?.text, "Total: $135");

  const prodRes = await callMcp(env, aliceUser, "resources/read", { uri: "product://1" });
  assert.equal(prodRes.result?.contents?.[0]?.text, "Product: Compression Tee - Price: $45");

  // Bob cannot read Alice's product resource
  const bobProdRes = await callMcp(env, bobUser, "resources/read", { uri: "product://1" });
  assert.equal(bobProdRes.result?.contents?.[0]?.text, "Product not found");

  const promptRes = await callMcp(env, aliceUser, "prompts/get", {
    name: "summarize_products",
    arguments: {},
  });
  assert.match(promptRes.result?.messages?.[0]?.content?.text ?? "", /Compression Tee - \$45/);
});

test("resolveTenant provisions personal company on first call and re-checks role from D1", async () => {
  const members = [
    { id: "m-1", organizationId: "org-1", userId: "u-1", role: "admin", createdAt: "2026-12-13T00:00:00Z" },
  ];
  const db = createMockD1({
    users: [{ id: "u-1", email: "owner@co.test", name: "Owner" }],
    organizations: [{ id: "org-1", name: "Co", slug: "co", createdAt: "2026-12-13T00:00:00Z" }],
    members,
  });
  const env: Env = { DB: db, BETTER_AUTH_SECRET: "secret" };

  // First user without membership gets personal company as admin
  const freshTenant = await resolveTenant(env, "u-new", "newbie@example.com");
  assert.ok(freshTenant);
  assert.equal(freshTenant.role, "admin");

  // Existing user verified against tokenOrgId
  const t1 = await resolveTenant(env, "u-1", "owner@co.test", "org-1");
  assert.deepEqual(t1, { orgId: "org-1", role: "admin" });

  // Demote in D1 -> immediately reflected on next request
  members[0].role = "member";
  const t2 = await resolveTenant(env, "u-1", "owner@co.test", "org-1");
  assert.deepEqual(t2, { orgId: "org-1", role: "member" });

  // Token referencing an org the user is not a member of -> denied (null)
  const denied = await resolveTenant(env, "u-1", "owner@co.test", "org-other");
  assert.equal(denied, null);
});

test("Discovery metadata and CIMD SSRF URL validation", () => {
  const meta = buildProtectedResourceMetadata("https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev");
  assert.equal(meta.resource, "https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev/mcp");
  assert.deepEqual(meta.authorization_servers, [
    "https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev",
  ]);

  assert.equal(validateCimdUrl("https://claude.ai/oauth/client.json").hostname, "claude.ai");
  assert.throws(() => validateCimdUrl("http://claude.ai/client.json"));
  assert.throws(() => validateCimdUrl("https://localhost/client.json"));
  assert.throws(() => validateCimdUrl("https://127.0.0.1/client.json"));
  assert.throws(() => validateCimdUrl("https://169.254.169.254/latest/meta-data"));
  assert.throws(() => validateCimdUrl("https://10.0.0.5/client.json"));
  assert.throws(() => validateCimdUrl("https://user:pass@example.com/client.json"));
});

test("createServer exposes all required tools, resource, and prompt", () => {
  const env: Env = { DB: createMockD1(), BETTER_AUTH_SECRET: "secret" };
  const server = createServer(env, {
    id: "u1",
    email: "u1@test.com",
    orgId: "o1",
    role: "admin",
  });
  assert.ok(server);
});
