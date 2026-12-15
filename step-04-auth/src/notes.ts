// Per-user, per-company private notes stored in Cloudflare Workers KV.
// Every KV key is prefixed with org:<orgId>:user:<userId>:note:<noteId>
// so one user or company can never list or read another's notes.
import type { NoteRecord } from "./types.js";

export interface KvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string }): Promise<{
    keys: { name: string }[];
    list_complete: boolean;
    cursor?: string;
  }>;
}

function assertSafeSegment(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes(":") || trimmed.includes("/") || trimmed.includes("..")) {
    throw new Error(`Invalid ${label} for KV key`);
  }
  return trimmed;
}

export function notePrefix(orgId: string, userId: string): string {
  const safeOrg = assertSafeSegment(orgId, "orgId");
  const safeUser = assertSafeSegment(userId, "userId");
  return `org:${safeOrg}:user:${safeUser}:note:`;
}

export function noteKey(orgId: string, userId: string, noteId: string): string {
  const safeNote = assertSafeSegment(noteId, "noteId");
  return `${notePrefix(orgId, userId)}${safeNote}`;
}

export async function saveNote(
  kv: KvStore,
  orgId: string,
  userId: string,
  title: string,
  body: string
): Promise<NoteRecord> {
  const id = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  const record: NoteRecord = {
    id,
    title,
    body,
    createdAt: new Date().toISOString(),
  };
  await kv.put(noteKey(orgId, userId, id), JSON.stringify(record));
  return record;
}

export async function listNotes(
  kv: KvStore,
  orgId: string,
  userId: string
): Promise<Pick<NoteRecord, "id" | "title" | "createdAt">[]> {
  const prefix = notePrefix(orgId, userId);
  const keyNames: string[] = [];
  let cursor: string | undefined;

  do {
    const page = await kv.list(cursor ? { prefix, cursor } : { prefix });
    for (const k of page.keys) keyNames.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  const notes: Pick<NoteRecord, "id" | "title" | "createdAt">[] = [];
  for (const key of keyNames) {
    const raw = await kv.get(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as NoteRecord;
      notes.push({ id: parsed.id, title: parsed.title, createdAt: parsed.createdAt });
    } catch {
      // Ignore malformed legacy entries rather than crashing list-notes
    }
  }
  return notes;
}

export async function getNote(
  kv: KvStore,
  orgId: string,
  userId: string,
  noteId: string
): Promise<NoteRecord | null> {
  const raw = await kv.get(noteKey(orgId, userId, noteId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as NoteRecord;
  } catch {
    return null;
  }
}
