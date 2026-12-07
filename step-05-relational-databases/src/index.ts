// Cloudflare Worker entry point (fetch handler)
//   POST /signup  -> account banao, JWT do
//   POST /login   -> login, JWT do
//   POST /mcp     -> MCP endpoint, sirf valid Bearer token ke saath
import { authenticate, jsonResponse, login, signup, type Env } from "./auth.js";
import { handleMcp } from "./mcp.js";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    try {
      if (req.method === "POST" && url.pathname === "/signup") return await signup(req, env);
      if (req.method === "POST" && url.pathname === "/login") return await login(req, env);

      if (url.pathname === "/mcp") {
        const user = await authenticate(req, env);
        if (!user) {
          return jsonResponse({ error: "Unauthorized: valid Bearer token required" }, 401, {
            "WWW-Authenticate": 'Bearer realm="mcp"',
          });
        }
        return await handleMcp(req, env, user.id);
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      console.error("Unhandled error:", err);
      return jsonResponse({ error: "Internal server error" }, 500);
    }
  },
};
