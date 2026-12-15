// MCP server: created per request with authenticated user, verified company (orgId), and D1-backed role.
// Tenant scope: orgId and userId come only from the verified token + D1 membership, never from tool arguments.
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { getNote, listNotes, saveNote } from "./notes.js";
import type { Env, McpUser } from "./types.js";

const forbidden = (msg: string) => ({
  content: [{ type: "text" as const, text: `403 Forbidden: ${msg}` }],
  isError: true,
});

const missingKv = () => ({
  content: [
    {
      type: "text" as const,
      text: "Workers KV namespace NOTES is not configured. Create it with `npx wrangler kv namespace create NOTES` and bind it in wrangler.toml.",
    },
  ],
  isError: true,
});

export function createServer(env: Env, user: McpUser): McpServer {
  const server = new McpServer({ name: "step-04-notes", version: "1.0.0" });
  const { id: userId, orgId, role } = user;

  // ---------- products (D1, scoped per user) ----------
  server.tool(
    "add-product",
    "Add a new product",
    { name: z.string().min(1), price: z.number() },
    async ({ name, price }) => {
      const row = await env.DB.prepare(
        "INSERT INTO products (user_id, name, price) VALUES (?, ?, ?) RETURNING id"
      )
        .bind(userId, name, price)
        .first<{ id: number }>();
      return {
        content: [{ type: "text", text: `Product added: ${name} - Price: $${price} - ID: ${row?.id}` }],
      };
    }
  );

  server.tool(
    "calculate-total",
    "Calculate total price",
    { price: z.number(), quantity: z.number() },
    async ({ price, quantity }) => ({
      content: [{ type: "text", text: `Total: $${price * quantity}` }],
    })
  );

  // ---------- private notes in Workers KV (org:<orgId>:user:<userId>:note:<noteId>) ----------
  server.tool(
    "save-note",
    "Save a private note in Workers KV. Only you can see it.",
    { title: z.string().min(1), body: z.string() },
    async ({ title, body }) => {
      if (!env.NOTES) return missingKv();
      const note = await saveNote(env.NOTES, orgId, userId, title, body);
      return { content: [{ type: "text", text: `Note saved: ID ${note.id}` }] };
    }
  );

  server.tool("list-notes", "List your own private notes", {}, async () => {
    if (!env.NOTES) return missingKv();
    const notes = await listNotes(env.NOTES, orgId, userId);
    const text = notes.map((n) => `ID ${n.id}: ${n.title}`).join("\n") || "(no notes)";
    return { content: [{ type: "text", text }] };
  });

  server.tool(
    "get-note",
    "Get one of your own private notes by ID",
    { id: z.union([z.string().min(1), z.number().transform((n) => String(n))]) },
    async ({ id }) => {
      if (!env.NOTES) return missingKv();
      const note = await getNote(env.NOTES, orgId, userId, id);
      return {
        content: [{ type: "text", text: note ? `${note.title}\n\n${note.body}` : "Note not found" }],
      };
    }
  );

  // ---------- admin-only company tools ----------
  server.tool("list_company_members", "Admin only: list members of your company", {}, async () => {
    if (role !== "admin") return forbidden("admin role required");
    const { results } = await env.DB.prepare(
      'SELECT u."email" AS email, m."role" AS role FROM "member" m JOIN "user" u ON u."id" = m."userId" WHERE m."organizationId" = ? ORDER BY u."email"'
    )
      .bind(orgId)
      .all<{ email: string; role: string }>();
    const text = results.map((r) => `${r.email} (${r.role})`).join("\n") || "(no members)";
    return { content: [{ type: "text", text }] };
  });

  server.tool(
    "invite_member",
    "Admin only: add an existing user to your company as a member",
    { email: z.string().email() },
    async ({ email }) => {
      if (role !== "admin") return forbidden("admin role required");
      const normalized = email.trim().toLowerCase();
      const target = await env.DB.prepare('SELECT "id" FROM "user" WHERE lower("email") = ?')
        .bind(normalized)
        .first<{ id: string }>();
      if (!target) {
        return { content: [{ type: "text" as const, text: "User not found" }], isError: true };
      }
      const existing = await env.DB.prepare(
        'SELECT "id" FROM "member" WHERE "organizationId" = ? AND "userId" = ?'
      )
        .bind(orgId, target.id)
        .first<{ id: string }>();

      if (existing) {
        await env.DB.prepare('UPDATE "member" SET "role" = ? WHERE "id" = ?')
          .bind("member", existing.id)
          .run();
      } else {
        await env.DB.prepare(
          'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)'
        )
          .bind(crypto.randomUUID(), orgId, target.id, "member", new Date().toISOString())
          .run();
      }
      return { content: [{ type: "text", text: `${normalized} added as member` }] };
    }
  );

  // ---------- resource + prompt (products, scoped per user) ----------
  server.resource(
    "product",
    new ResourceTemplate("product://{id}", { list: undefined }),
    async (uri, { id }) => {
      const productId = Number(String(id));
      const row = Number.isInteger(productId)
        ? await env.DB.prepare("SELECT name, price FROM products WHERE id = ? AND user_id = ?")
            .bind(productId, userId)
            .first<{ name: string; price: number }>()
        : null;
      const text = row ? `Product: ${row.name} - Price: $${row.price}` : "Product not found";
      return { contents: [{ uri: uri.href, text }] };
    }
  );

  server.prompt("summarize_products", "Summarize all products", {}, async () => {
    const { results } = await env.DB.prepare(
      "SELECT id, name, price FROM products WHERE user_id = ? ORDER BY id"
    )
      .bind(userId)
      .all<{ id: number; name: string; price: number }>();
    const list =
      results.map((p) => `- ID ${p.id}: ${p.name} - $${p.price}`).join("\n") || "(no products yet)";
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Please summarize all the products added so far, with their names, prices and total count.\n\nProducts:\n${list}`,
          },
        },
      ],
    };
  });

  return server;
}

export async function handleMcp(req: Request, env: Env, user: McpUser): Promise<Response> {
  const server = createServer(env, user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}
