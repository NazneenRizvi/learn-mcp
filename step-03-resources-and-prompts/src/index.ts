import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({
  name: "step-03-tools",
  version: "1.0.0",
});

// Tool 1: Add Product
server.tool(
  "add-product",
  "Add a new product",
  {
    name: z.string(),
    price: z.number(),
  },
  async ({ name, price }) => {
    return {
      content: [{ type: "text", text: `Product added: ${name} - Price: $${price}` }],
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

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
main();