// Better Auth configuration for Cloudflare Workers + D1.
// Enables OAuth 2.1 + PKCE via @better-auth/mcp, CIMD via @better-auth/cimd (edge-safe fetch),
// DCR fallback for older MCP clients, JWT/JWKS signing, and multi-tenant organizations.
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { Kysely } from "kysely";
import { D1Dialect } from "kysely-d1";
import { ensurePersonalOrganization } from "./tenant.js";
import type { Env } from "./types.js";

export const MCP_SCOPES = ["openid", "profile", "email", "offline_access", "mcp"] as const;

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host === "0.0.0.0"
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const match172 = /^172\.(\d+)\./.exec(host);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^(fc|fd|fe80)/i.test(host)) {
    return true;
  }
  return false;
}

/**
 * Validates that a CIMD client_id URL is a safe public HTTPS endpoint (SSRF protection).
 */
export function validateCimdUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("CIMD client_id must use HTTPS");
  }
  if (parsed.username || parsed.password) {
    throw new Error("CIMD client_id must not contain credentials");
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error("CIMD client_id cannot target private or local addresses");
  }
  return parsed;
}

/**
 * Edge-compatible CIMD fetcher for Cloudflare Workers (no Node.js net/dns modules).
 * Rejects redirects and private/local hosts per the CIMD specification.
 */
export const edgeFetchClientMetadataResource: ClientMetadataResourceFetch = async (input, init) => {
  const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const safeUrl = validateCimdUrl(rawUrl);
  const method = init?.method?.toUpperCase() === "HEAD" ? "HEAD" : "GET";
  const response = await fetch(safeUrl.toString(), {
    ...init,
    method,
    redirect: "manual",
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error("CIMD metadata fetch must not follow redirects");
  }
  return response;
};

export function resolveBaseOrigin(env: Env, requestOrigin: string): string {
  if (!env.BETTER_AUTH_URL) return requestOrigin;
  try {
    return new URL(env.BETTER_AUTH_URL).origin;
  } catch {
    return requestOrigin;
  }
}

export function createAuth(env: Env, requestOrigin: string) {
  const baseOrigin = resolveBaseOrigin(env, requestOrigin);
  const resource = `${baseOrigin}/mcp`;

  // Do not attach CamelCasePlugin: Better Auth's Kysely queries and joins expect
  // camelCase column names directly in SQLite/D1.
  const db = new Kysely({
    dialect: new D1Dialect({ database: env.DB }),
  });

  const trustedOrigins = Array.from(
    new Set([requestOrigin, baseOrigin, "https://claude.ai", "https://chatgpt.com"])
  );

  const auth = betterAuth({
    baseURL: baseOrigin,
    secret: env.BETTER_AUTH_SECRET,
    database: {
      db,
      type: "sqlite",
      transaction: false,
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
    },
    // Prevent JWT plugin's /token endpoint from colliding with OAuth 2.1 /oauth2/token.
    disabledPaths: ["/token"],
    trustedOrigins,
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await ensurePersonalOrganization(env.DB, user.id, user.email);
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const activeOrg = (session as Record<string, unknown>).activeOrganizationId;
            if (typeof activeOrg === "string" && activeOrg) {
              return { data: session };
            }
            const memberRow = await env.DB.prepare(
              'SELECT "organizationId" FROM "member" WHERE "userId" = ? ORDER BY "createdAt" ASC LIMIT 1'
            )
              .bind(session.userId)
              .first<{ organizationId: string }>();
            if (memberRow?.organizationId) {
              return {
                data: {
                  ...session,
                  activeOrganizationId: memberRow.organizationId,
                },
              };
            }
            return { data: session };
          },
        },
      },
    },
    plugins: [
      jwt({
        disableSettingJwtHeader: true,
      }),
      organization({
        creatorRole: "admin",
        allowUserToCreateOrganization: true,
      }),
      mcp({
        loginPage: "/login",
        consentPage: "/consent",
        resource,
        scopes: [...MCP_SCOPES],
        // Keep DCR enabled as the spec-allowed fallback alongside CIMD for ChatGPT/older clients.
        // "infer" treats loopback http://localhost redirect URIs as native clients without weakening web policy.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        postLogin: {
          page: "/consent",
          shouldRedirect: async () => false,
          consentReferenceId: async ({ user, session }) => {
            const activeOrg = (session as { activeOrganizationId?: string | null } | null)
              ?.activeOrganizationId;
            if (activeOrg) return activeOrg;
            return await ensurePersonalOrganization(env.DB, user.id, user.email);
          },
        },
        customAccessTokenClaims: async ({ user, referenceId }) => {
          if (!user) return {};
          const orgId = referenceId || (await ensurePersonalOrganization(env.DB, user.id, user.email));
          return {
            org_id: orgId,
            email: user.email,
          };
        },
      }),
      cimd({
        fetchClientMetadataResource: edgeFetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
  });

  return { auth, baseOrigin, resource };
}

export type AppAuth = ReturnType<typeof createAuth>["auth"];
