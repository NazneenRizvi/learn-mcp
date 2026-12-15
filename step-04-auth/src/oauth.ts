// OAuth 2.1 discovery metadata (RFC 9728 Protected Resource + RFC 8414 Authorization Server)
// and CORS headers for remote MCP clients (Claude and ChatGPT).
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { jsonResponse, MCP_SCOPES, type AppAuth } from "./auth.js";

export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version, DPoP",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function buildProtectedResourceMetadata(baseOrigin: string) {
  return {
    resource: `${baseOrigin}/mcp`,
    authorization_servers: [baseOrigin],
    bearer_methods_supported: ["header"],
    scopes_supported: [...MCP_SCOPES],
  };
}

export function protectedResourceMetadataResponse(baseOrigin: string): Response {
  return jsonResponse(buildProtectedResourceMetadata(baseOrigin), 200, corsHeaders);
}

export async function authorizationServerMetadataResponse(
  req: Request,
  auth: AppAuth,
  baseOrigin: string
): Promise<Response> {
  const handler = oauthProviderAuthServerMetadata(auth, {
    headers: corsHeaders,
  });
  const res = await handler(req);
  if (res.ok) {
    const body = (await res.json()) as Record<string, unknown>;
    // Ensure CIMD support and registration endpoint are explicitly advertised per MCP 2026-07-28.
    return jsonResponse(
      {
        ...body,
        issuer: body.issuer ?? baseOrigin,
        client_id_metadata_document_supported: true,
        registration_endpoint: body.registration_endpoint ?? `${baseOrigin}/api/auth/oauth2/register`,
      },
      200,
      corsHeaders
    );
  }
  return withCors(res);
}

export async function openIdConfigurationResponse(req: Request, auth: AppAuth): Promise<Response> {
  const handler = oauthProviderOpenIdConfigMetadata(auth, {
    headers: corsHeaders,
  });
  return withCors(await handler(req));
}
