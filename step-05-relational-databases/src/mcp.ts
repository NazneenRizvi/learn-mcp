// MCP server: har request par ek naya server banta hai, userId ke saath.
// Isliye tools/resource/prompt sirf us user ka data dekhte hain jo logged in hai.
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { Env } from "./auth.js";

function createServer(env: Env, userId: string): McpServer {
  const server = new McpServer({
    name: "step-04-auth-products",
    version: "1.0.0",
  });

  // Tool 1: Add Product (sirf is user ke liye save hota hai)
  server.tool(
    "add-product",
    "Add a new product",
    { name: z.string(), price: z.number() },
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

  // Tool 2: Calculate Total (stateless, lekin auth ke peeche hai)
  server.tool(
    "calculate-total",
    "Calculate total price",
    { price: z.number(), quantity: z.number() },
    async ({ price, quantity }) => ({
      content: [{ type: "text", text: `Total: $${price * quantity}` }],
    })
  );

  // Resource: product://{id} - sirf apna product dikhta hai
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

  // Prompt: summarize_products (is user ke products ke saath)
  server.prompt("summarize_products", "Summarize all products", {}, async () => {
    const { results } = await env.DB.prepare(
      "SELECT id, name, price FROM products WHERE user_id = ? ORDER BY id"
    )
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

// Worker ke liye stateless MCP request handler
export async function handleMcp(req: Request, env: Env, userId: string): Promise<Response> {
  const server = createServer(env, userId);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: har request independent
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}
