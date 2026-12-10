// MCP server: har request par ek naya server banta hai, userId ke saath.
// Isliye tools/resource/prompt sirf us user ka data dekhte hain jo logged in hai.
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { drizzle } from "drizzle-orm/neon-http";
import { neon } from "@neondatabase/serverless";
import { eq, and } from "drizzle-orm";
import { products } from "./db/schema.js";
import type { Env } from "./auth.js";

function createServer(env: Env, userId: string): McpServer {
  const server = new McpServer({
    name: "step-04-auth-products",
    version: "1.0.0",
  });

  const userIdNum = Number(userId);
  const sql = neon(env.DATABASE_URL);
  const db = drizzle(sql);

  // Tool 1: Add Product (sirf is user ke liye save hota hai)
  server.tool(
    "add-product",
    "Add a new product",
    { name: z.string(), price: z.number() },
    async ({ name, price }) => {
      const rows = await db
        .insert(products)
        .values({ userId: userIdNum, name, price })
        .returning({ id: products.id });

      return {
        content: [{ type: "text", text: `Product added: ${name} - Price: $${price} - ID: ${rows[0]?.id}` }],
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
      const rows = Number.isInteger(productId)
        ? await db
            .select({ name: products.name, price: products.price })
            .from(products)
            .where(and(eq(products.id, productId), eq(products.userId, userIdNum)))
        : [];

      const row = rows[0];
      const text = row ? `Product: ${row.name} - Price: $${row.price}` : "Product not found";
      return { contents: [{ uri: uri.href, text }] };
    }
  );

  // Prompt: summarize_products (is user ke products ke saath)
  server.prompt("summarize_products", "Summarize all products", {}, async () => {
    const results = await db
      .select({ id: products.id, name: products.name, price: products.price })
      .from(products)
      .where(eq(products.userId, userIdNum))
      .orderBy(products.id);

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