import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({
  name: "step-03-resources-and-prompts",
  version: "1.0.0",
});

// Products ko yaad rakhne ke liye list
const products: { id: number; name: string; price: number }[] = [];
let nextId = 1;

// Tool 1: Add Product
server.tool(
  "add-product",
  "Add a new product",
  {
    name: z.string(),
    price: z.number(),
  },
  async ({ name, price }) => {
    const product = { id: nextId++, name, price };
    products.push(product);
    return {
      content: [{ type: "text", text: `Product added: ${name} - Price: $${price} - ID: ${product.id}` }],
    };
  }
);

// Tool 2: Calculate Total
server.tool(
  "calculate-total",
  "Calculate total price",
  {
    price: z.number(),
    quantity: z.number(),
  },
  async ({ price, quantity }) => {
    const total = price * quantity;
    return {
      content: [{ type: "text", text: `Total: $${total}` }],
    };
  }
);

// RESOURCE: Har product ko ek URI de diya - product://{id}
server.resource(
  "product",
  "product://{id}",
  async (uri) => {
    const id = Number(uri.pathname.replace("/", ""));
    const product = products.find((p) => p.id === id);
    if (!product) {
      return { contents: [{ uri: uri.href, text: "Product not found" }] };
    }
    return {
      contents: [{ uri: uri.href, text: `Product: ${product.name} - Price: $${product.price}` }],
    };
  }
);

// PROMPT: summarize_products
server.prompt(
  "summarize_products",
  "Summarize all products",
  {},
  async () => {
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Please summarize all the products added so far, with their names, prices and total count. Use the products data.",
          },
        },
      ],
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
main();