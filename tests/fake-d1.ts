/** テスト用：node:sqlite の上に D1 の最小限のAPIを載せたもの */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

class Stmt {
  constructor(
    private db: DatabaseSync,
    private sql: string,
    private params: unknown[] = [],
  ) {}
  bind(...params: unknown[]) {
    return new Stmt(this.db, this.sql, params);
  }
  private p() {
    return this.params.map((v) => (v === undefined ? null : v)) as never[];
  }
  run() {
    const isSelect = /^\s*(SELECT|WITH)/i.test(this.sql);
    if (isSelect) {
      const rows = this.db.prepare(this.sql).all(...this.p());
      return { results: rows.map((r) => ({ ...r })), success: true, meta: { changes: 0 } };
    }
    const r = this.db.prepare(this.sql).run(...this.p());
    return { results: [], success: true, meta: { changes: Number(r.changes) } };
  }
  async all() {
    return this.run();
  }
  async first() {
    const r = this.db.prepare(this.sql).get(...this.p());
    return r ? { ...r } : null;
  }
}

export function createFakeD1() {
  const db = new DatabaseSync(":memory:");
  const dir = join(__dirname, "..", "drizzle");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    for (const part of readFileSync(join(dir, f), "utf8").split("--> statement-breakpoint")) {
      if (part.trim()) db.exec(part);
    }
  }
  const d1 = {
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    exec: (sql: string) => db.exec(sql),
  };
  return { d1: d1 as unknown as D1Database, raw: db };
}

export function addUser(raw: DatabaseSync, id: string, name: string) {
  const now = new Date().toISOString();
  raw
    .prepare("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)")
    .run(id, name, `${id}@example.com`, now, now);
}
