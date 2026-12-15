// Company (tenant) and role resolution against Better Auth's D1 tables (`organization`, `member`).
// Membership and role are re-checked from D1 on every /mcp request so removals/demotions take effect immediately.
import type { Env, Role, Tenant } from "./types.js";

function normalizeRole(rawRole: string | null | undefined): Role {
  // Better Auth organization creatorRole is configured as "admin", and "owner" is also treated as admin.
  if (rawRole === "admin" || rawRole === "owner") return "admin";
  return "member";
}

function buildOrgSlug(email: string): string {
  const local = email.split("@")[0]?.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "company";
  const cleaned = local.replace(/^-+|-+$/g, "") || "company";
  return `${cleaned}-${crypto.randomUUID().slice(0, 6)}`;
}

/**
 * Ensures a user has a personal company (as admin) if they have no organization membership yet.
 */
export async function ensurePersonalOrganization(db: D1Database, userId: string, email: string): Promise<string> {
  const existing = await db
    .prepare('SELECT "organizationId" FROM "member" WHERE "userId" = ? ORDER BY "createdAt" ASC LIMIT 1')
    .bind(userId)
    .first<{ organizationId: string }>();
  if (existing?.organizationId) return existing.organizationId;

  const orgId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const now = new Date().toISOString();
  const companyName = `${email.split("@")[0] || "Personal"} company`;
  const slug = buildOrgSlug(email);

  await db.batch([
    db
      .prepare('INSERT INTO "organization" ("id", "name", "slug", "createdAt") VALUES (?, ?, ?, ?)')
      .bind(orgId, companyName, slug, now),
    db
      .prepare('INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)')
      .bind(memberId, orgId, userId, "admin", now),
  ]);

  return orgId;
}

/**
 * Resolves the active company and current role for an authenticated MCP user.
 * If `tokenOrgId` is present (from the verified OAuth token), membership in that specific
 * company is verified in D1; otherwise falls back to the user's existing/personal company.
 */
export async function resolveTenant(
  env: Env,
  userId: string,
  email: string,
  tokenOrgId?: string
): Promise<Tenant | null> {
  if (tokenOrgId) {
    const row = await env.DB.prepare('SELECT "organizationId", "role" FROM "member" WHERE "userId" = ? AND "organizationId" = ?')
      .bind(userId, tokenOrgId)
      .first<{ organizationId: string; role: string }>();
    if (!row) {
      // User was removed from the company encoded in the token -> deny access
      return null;
    }
    return { orgId: row.organizationId, role: normalizeRole(row.role) };
  }

  const row = await env.DB.prepare('SELECT "organizationId", "role" FROM "member" WHERE "userId" = ? ORDER BY "createdAt" ASC LIMIT 1')
    .bind(userId)
    .first<{ organizationId: string; role: string }>();
  if (row) {
    return { orgId: row.organizationId, role: normalizeRole(row.role) };
  }

  const orgId = await ensurePersonalOrganization(env.DB, userId, email);
  return { orgId, role: "admin" };
}
