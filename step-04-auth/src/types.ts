// Shared types across Worker entry point, Better Auth config, tenant lookup, KV notes, and MCP tools.

export interface Env {
  DB: D1Database;
  NOTES?: KVNamespace;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
}

export type Role = "admin" | "member";

export interface Tenant {
  orgId: string;
  role: Role;
}

export interface McpUser extends Tenant {
  id: string;
  email: string;
}

export interface NoteRecord {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}
