// Company (tenant) aur role. Har request par membership DB se padhi jati hai, token se nahi.
import type { Env } from "./auth.js";

export type Role = "admin" | "member";

export interface Tenant {
  orgId: string;
  role: Role;
}

// Agar user ki koi company nahi, to pehli dafa uski personal company bana dete hain (wo admin hota hai)
export async function membershipFor(env: Env, userId: string, email: string): Promise<Tenant> {
  const row = await env.DB.prepare("SELECT org_id, role FROM members WHERE user_id = ?")
    .bind(userId)
    .first<{ org_id: string; role: string }>();
  if (row) return { orgId: row.org_id, role: row.role as Role };

  const orgId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO orgs (id, name) VALUES (?, ?)").bind(orgId, `${email.split("@")[0]} company`),
    env.DB.prepare("INSERT INTO members (user_id, org_id, role) VALUES (?, ?, 'admin')").bind(userId, orgId),
  ]);
  return { orgId, role: "admin" };
}
