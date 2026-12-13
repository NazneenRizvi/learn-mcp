// Cloudflare Worker entry point
//   Discovery : /.well-known/oauth-protected-resource, /.well-known/oauth-authorization-server
//   OAuth     : /register, /authorize (login page), /token
//   Old login : /signup, /login (Bearer token, Claude ke liye purana tareeka)
//   MCP       : /mcp (Bearer token zaroori, warna 401 + metadata ka pata)
import { authenticate, jsonResponse, login, signup, type Env } from "./auth.js";
import { handleMcp } from "./mcp.js";
import { membershipFor } from "./tenant.js";
import {
  authorizationServerMetadata,
  authorizeGet,
  authorizePost,
  cors,
  protectedResourceMetadata,
  registerClient,
  token,
} from "./oauth.js";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const origin = url.origin;

    try {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

      if (req.method === "GET" && url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
        return jsonResponse(protectedResourceMetadata(origin), 200, cors);
      }
      if (req.method === "GET" && url.pathname === "/.well-known/oauth-authorization-server") {
        return jsonResponse(authorizationServerMetadata(origin), 200, cors);
      }
      if (req.method === "POST" && url.pathname === "/register") return registerClient(req, env);
      if (url.pathname === "/authorize" && req.method === "GET") return authorizeGet(url.searchParams, env);
      if (url.pathname === "/authorize" && req.method === "POST") return authorizePost(req, env);
      if (req.method === "POST" && url.pathname === "/token") return token(req, env);

      if (req.method === "POST" && url.pathname === "/signup") return await signup(req, env);
      if (req.method === "POST" && url.pathname === "/login") return await login(req, env);

      if (url.pathname === "/mcp") {
        const user = await authenticate(req, env, `${origin}/mcp`);
        if (!user) {
          return jsonResponse({ error: "Unauthorized: valid Bearer token required" }, 401, {
            "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
          });
        }
        const tenant = await membershipFor(env, user.id, user.email);
        return await handleMcp(req, env, { id: user.id, email: user.email, ...tenant });
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      console.error("Unhandled error:", err);
      return jsonResponse({ error: "Internal server error" }, 500);
    }
  },
};
