// Cloudflare Worker entry point for Step 04 (Better Auth + OAuth 2.1 + D1 + KV).
//   Discovery : /.well-known/oauth-protected-resource, /.well-known/oauth-authorization-server, /.well-known/openid-configuration
//   Auth UI   : /login, /consent
//   Auth API  : /api/auth/* (Better Auth: sign-up, sign-in, OAuth2 authorize/token/register/consent, organization, jwks)
//   MCP       : /mcp (protected by Better Auth requireMcpAuth with audience validation)
import { requireMcpAuth } from "@better-auth/mcp";
import { createAuth, jsonResponse } from "./auth.js";
import { handleMcp } from "./mcp.js";
import {
  authorizationServerMetadataResponse,
  corsHeaders,
  openIdConfigurationResponse,
  protectedResourceMetadataResponse,
  withCors,
} from "./oauth.js";
import { resolveTenant } from "./tenant.js";
import type { Env } from "./types.js";
import { renderConsentPage, renderLoginPage } from "./ui.js";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    try {
      if (req.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      const { auth, baseOrigin, resource } = createAuth(env, url.origin);

      if (
        req.method === "GET" &&
        (url.pathname === "/.well-known/oauth-protected-resource" ||
          url.pathname === "/.well-known/oauth-protected-resource/mcp")
      ) {
        return protectedResourceMetadataResponse(baseOrigin);
      }

      if (
        req.method === "GET" &&
        (url.pathname === "/.well-known/oauth-authorization-server" ||
          url.pathname === "/.well-known/oauth-authorization-server/api/auth")
      ) {
        return await authorizationServerMetadataResponse(req, auth, baseOrigin);
      }

      if (req.method === "GET" && url.pathname === "/.well-known/openid-configuration") {
        return await openIdConfigurationResponse(req, auth);
      }

      if (req.method === "GET" && url.pathname === "/login") {
        return renderLoginPage();
      }

      if (req.method === "GET" && url.pathname === "/consent") {
        return renderConsentPage();
      }

      if (url.pathname.startsWith("/api/auth")) {
        return withCors(await auth.handler(req));
      }

      if (url.pathname === "/mcp") {
        const protectedHandler = requireMcpAuth(
          auth,
          async (authedReq, claims) => {
            const userId = typeof claims.sub === "string" ? claims.sub : "";
            if (!userId) {
              return jsonResponse({ error: "Unauthorized: missing token subject" }, 401, {
                ...corsHeaders,
                "WWW-Authenticate": `Bearer resource_metadata="${baseOrigin}/.well-known/oauth-protected-resource"`,
              });
            }

            let email = typeof claims.email === "string" ? claims.email : "";
            if (!email) {
              const userRow = await env.DB.prepare('SELECT "email" FROM "user" WHERE "id" = ?')
                .bind(userId)
                .first<{ email: string }>();
              if (!userRow?.email) {
                return jsonResponse({ error: "Unauthorized: user not found" }, 401, {
                  ...corsHeaders,
                  "WWW-Authenticate": `Bearer resource_metadata="${baseOrigin}/.well-known/oauth-protected-resource"`,
                });
              }
              email = userRow.email;
            }

            const tokenOrgId = typeof claims.org_id === "string" ? claims.org_id : undefined;
            const tenant = await resolveTenant(env, userId, email, tokenOrgId);
            if (!tenant) {
              return jsonResponse(
                { error: "Forbidden: user is no longer a member of the authorized company" },
                403,
                corsHeaders
              );
            }

            return withCors(
              await handleMcp(authedReq, env, {
                id: userId,
                email,
                ...tenant,
              })
            );
          },
          { resource }
        );

        const mcpResponse = await protectedHandler(req);
        if (mcpResponse.status === 401 && !mcpResponse.headers.has("WWW-Authenticate")) {
          const headers = new Headers(mcpResponse.headers);
          headers.set(
            "WWW-Authenticate",
            `Bearer resource_metadata="${baseOrigin}/.well-known/oauth-protected-resource"`
          );
          return withCors(
            new Response(mcpResponse.body, {
              status: mcpResponse.status,
              statusText: mcpResponse.statusText,
              headers,
            })
          );
        }
        return withCors(mcpResponse);
      }

      return jsonResponse({ error: "Not found" }, 404, corsHeaders);
    } catch (err) {
      console.error("Unhandled error:", err);
      return jsonResponse({ error: "Internal server error" }, 500, corsHeaders);
    }
  },
};
