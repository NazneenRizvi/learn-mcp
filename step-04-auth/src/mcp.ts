// MCP server: har request par naya server, auth user + company ke saath.
// Tenant scope: org_id aur user_id sirf token + membership se aate hain, tool input se kabhi nahi.
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { Env } from "./auth.js";
import type { Tenant } from "./tenant.js";

export interface McpUser extends Tenant {
  id: string;
  email: string;
}

const forbidden = (msg: string) => ({
  content: [{ type: "text" as const, text: `403 Forbidden: ${msg}` }],
  isError: true,
});

function createServer(env: Env, user: McpUser): McpServer {
  const server = new McpServer({ name: "step-04-notes", version: "1.0.0" });
  const { id: userId, orgId, role } = user;

  // ---------- products (purana kaam, user ke hisaab se) ----------
  server.tool("add-product", "Add a new product", { name: z.string(), price: z.number() }, async ({ name, price }) => {
    const row = await env.DB.prepare("INSERT INTO products (user_id, name, price) VALUES (?, ?, ?) RETURNING id")
      .bind(userId, name, price)
      .first<{ id: number }>();
    return { content: [{ type: "text", text: `Product added: ${name} - Price: $${price} - ID: ${row?.id}` }] };
  });

  server.tool("calculate-total", "Calculate total price", { price: z.number(), quantity: z.number() }, async ({ price, quantity }) => ({
    content: [{ type: "text", text: `Total: $${price * quantity}` }],
  }));

  // ---------- notes: sirf apne notes (org + user dono se filter) ----------
  server.tool(
    "save-note",
    "Save a note. Only you can see it.",
    { title: z.string().min(1), body: z.string() },
    async ({ title, body }) => {
      const row = await env.DB.prepare("INSERT INTO notes (org_id, user_id, title, body) VALUES (?, ?, ?, ?) RETURNING id")
        .bind(orgId, userId, title, body)
        .first<{ id: number }>();
      return { content: [{ type: "text", text: `Note saved: ID ${row?.id}` }] };
    }
  );

  server.tool("list-notes", "List your own notes", {}, async () => {
    const { results } = await env.DB.prepare("SELECT id, title FROM notes WHERE org_id = ? AND user_id = ? ORDER BY id")
      .bind(orgId, userId)
      .all<{ id: number; title: string }>();
    const text = results.map((n) => `ID ${n.id}: ${n.title}`).join("\n") || "(no notes)";
    return { content: [{ type: "text", text }] };
  });

  server.tool("get-note", "Get one of your own notes by ID", { id: z.number() }, async ({ id }) => {
    const row = await env.DB.prepare("SELECT title, body FROM notes WHERE id = ? AND org_id = ? AND user_id = ?")
      .bind(id, orgId, userId)
      .first<{ title: string; body: string }>();
    return { content: [{ type: "text", text: row ? `${row.title}\n\n${row.body}` : "Note not found" }] };
  });

  // ---------- admin-only tools ----------
  server.tool("list_company_members", "Admin only: list members of your company", {}, async () => {
    if (role !== "admin") return forbidden("admin role required");
    const { results } = await env.DB.prepare(
      "SELECT u.email, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY u.email"
    )
      .bind(orgId)
      .all<{ email: string; role: string }>();
    return { content: [{ type: "text", text: results.map((r) => `${r.email} (${r.role})`).join("\n") }] };
  });

  server.tool(
    "invite_member",
    "Admin only: add an existing user to your company as a member",
    { email: z.string().email() },
    async ({ email }) => {
      if (role !== "admin") return forbidden("admin role required");
      const target = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
        .bind(email.trim().toLowerCase())
        .first<{ id: string }>();
      if (!target) return { content: [{ type: "text" as const, text: "User not found" }], isError: true };
      await env.DB.prepare(
        "INSERT INTO members (user_id, org_id, role) VALUES (?, ?, 'member') ON CONFLICT(user_id) DO UPDATE SET org_id = excluded.org_id, role = 'member'"
      )
        .bind(target.id, orgId)
        .run();
      return { content: [{ type: "text", text: `${email} added as member` }] };
    }
  );

  // ---------- resource + prompt (products, user ke hisaab se) ----------
  server.resource("product", new ResourceTemplate("product://{id}", { list: undefined }), async (uri, { id }) => {
    const productId = Number(String(id));
    const row = Number.isInteger(productId)
      ? await env.DB.prepare("SELECT name, price FROM products WHERE id = ? AND user_id = ?")
          .bind(productId, userId)
          .first<{ name: string; price: number }>()
      : null;
    const text = row ? `Product: ${row.name} - Price: $${row.price}` : "Product not found";
    return { contents: [{ uri: uri.href, text }] };
  });

  server.prompt("summarize_products", "Summarize all products", {}, async () => {
    const { results } = await env.DB.prepare("SELECT id, name, price FROM products WHERE user_id = ? ORDER BY id")
      .bind(userId)
      .all<{ id: number; name: string; price: number }>();
    const list = results.map((p) => `- ID ${p.id}: ${p.name} - $${p.price}`).join("\n") || "(no products yet)";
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
