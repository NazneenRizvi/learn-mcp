import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "1.0.0",
  });

  // ---- OLD TOOLS - wahi rehne do ----
  server.registerTool(
    "greet",
    {
      description: "Greet a person by name",
      inputSchema: { name: z.string().describe("Name of person to greet") },
    },
    async ({ name }) => ({
      content: [{ type: "text", text: `Hello, ${name}! Welcome to Stockroom!` }],
    })
  );

  // ---- NEW: RESOURCE 1 ----
  server.registerResource(
    "inventory",
    "stockroom://inventory",
    {
      title: "Stockroom Inventory",
      description: "List of all items in stockroom",
      mimeType: "text/plain",
    },
    async (uri) => ({
      contents: [{
        uri: uri.href,
        mimeType: "text/plain",
        text: `STOCKROOM INVENTORY:
1. Rice - 50 bags
2. Oil - 20 bottles
3. Sugar - 30 kg
4. Tea - 15 packets
5. Soap - 40 pieces`,
      }],
    })
  );

  // ---- NEW: RESOURCE 2 ----
  server.registerResource(
    "shop-info",
    "stockroom://info",
    {
      title: "Shop Info",
      description: "Info about Stockroom shop",
      mimeType: "text/plain",
    },
    async (uri) => ({
      contents: [{
        uri: uri.href,
        mimeType: "text/plain",
        text: `Shop: Nazneen Stockroom
Location: Karachi, Pakistan
Owner: Nazneen
Timing: 9am - 10pm`,
      }],
    })
  );

  return server;
}

const handler = createMcpHandler(createServer);

export default {
  fetch(request: Request, env: any, ctx: any) {
    return handler(request, env, ctx);
  },
};