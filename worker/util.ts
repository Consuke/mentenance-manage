export interface Stmt {
  sql: string;
  params: unknown[];
}

/** 採番表を1つ進める文。行の書き込みの直前に置く */
export const BUMP: Stmt = { sql: "UPDATE sync_counter SET v = v + 1 WHERE id = 1", params: [] };
/** 進めた後の番号を参照する式 */
export const SEQ = "(SELECT v FROM sync_counter WHERE id = 1)";

export function placeholders(n: number): string {
  return Array.from({ length: n }, () => "?").join(", ");
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...init.headers },
  });
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function runBatch(db: D1Database, stmts: Stmt[]): Promise<D1Result[]> {
  if (stmts.length === 0) return [];
  return db.batch(stmts.map((s) => db.prepare(s.sql).bind(...s.params)));
}

export async function all<T>(db: D1Database, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await db
    .prepare(sql)
    .bind(...params)
    .all<T>();
  return r.results ?? [];
}

export async function first<T>(db: D1Database, sql: string, params: unknown[] = []): Promise<T | null> {
  return db
    .prepare(sql)
    .bind(...params)
    .first<T>();
}

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(bytes = 24): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return toBase64Url(a);
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
