/**
 * 同期API。
 * - push: 端末の送信待ちキューを受け取り、D1 の batch 1回でまとめて反映する
 * - pull: seq が since より大きい行のうち、自分がメンバーのスペースの行だけを返す
 */
import { computeNextDue, type IntervalUnit, type ScheduleMode } from "../src/lib/schedule";
import {
  MAX_MUTATIONS_PER_PUSH,
  type Mutation,
  type PullResponse,
  type PushResult,
  type Space,
  type SpaceMember,
  type Task,
  type Completion,
  type ShoppingItem,
  type Tombstone,
} from "../src/shared/types";
import { sanitizeCompletionPatch, sanitizeShoppingPatch, sanitizeTaskPatch } from "../src/shared/validate";
import { all, BUMP, HttpError, nowIso, placeholders, runBatch, SEQ, type Stmt } from "./util";

/* ------------------------------------------------------------------ */
/* メンバーシップ                                                      */
/* ------------------------------------------------------------------ */

export async function memberSpaceIds(db: D1Database, userId: string): Promise<string[]> {
  const rows = await all<{ spaceId: string }>(
    db,
    `SELECT m.spaceId FROM space_members m JOIN spaces s ON s.id = m.spaceId
     WHERE m.userId = ? AND m.deletedAt IS NULL AND s.deletedAt IS NULL`,
    [userId],
  );
  return rows.map((r) => r.spaceId);
}

export async function assertMember(db: D1Database, userId: string, spaceId: string): Promise<{ role: string; kind: string }> {
  const rows = await all<{ role: string; kind: string }>(
    db,
    `SELECT m.role, s.kind FROM space_members m JOIN spaces s ON s.id = m.spaceId
     WHERE m.userId = ? AND m.spaceId = ? AND m.deletedAt IS NULL AND s.deletedAt IS NULL`,
    [userId, spaceId],
  );
  if (!rows[0]) throw new HttpError(403, "not a member");
  return rows[0];
}

/** 個人用スペースが無ければ作る（初回ログイン時） */
export async function ensurePersonalSpace(db: D1Database, userId: string): Promise<void> {
  const id = `personal-${userId}`;
  const exists = await all<{ id: string }>(db, "SELECT id FROM spaces WHERE id = ?", [id]);
  if (exists.length) return;
  const now = nowIso();
  await runBatch(db, [
    BUMP,
    {
      sql: `INSERT OR IGNORE INTO spaces (id, name, kind, createdBy, createdAt, updatedAt, seq)
            VALUES (?, '個人', 'personal', ?, ?, ?, ${SEQ})`,
      params: [id, userId, now, now],
    },
    BUMP,
    {
      sql: `INSERT OR IGNORE INTO space_members (id, spaceId, userId, role, joinedAt, createdAt, updatedAt, seq)
            VALUES (?, ?, ?, 'owner', ?, ?, ?, ${SEQ})`,
      params: [`${id}-owner`, id, userId, now, now, now],
    },
  ]);
}

/* ------------------------------------------------------------------ */
/* push                                                                */
/* ------------------------------------------------------------------ */

interface TaskState {
  spaceId: string;
  deletedAt: string | null;
}
interface CompletionState {
  spaceId: string;
  taskId: string;
  deletedAt: string | null;
}

interface ShoppingState {
  spaceId: string;
  deletedAt: string | null;
}

export interface PushState {
  memberSpaceIds: Set<string>;
  applied: Set<string>;
  tasks: Map<string, TaskState>;
  completions: Map<string, CompletionState>;
  shopping: Map<string, ShoppingState>;
}

export interface PushPlan {
  statements: Stmt[];
  results: PushResult[];
  affectedTaskIds: Set<string>;
}

/**
 * 受け取った変更を順に検証し、実行する SQL の列を作る（DBには触らない）。
 * 競合ルール:
 * - 変更した項目だけを UPDATE するので、項目ごとに後から届いたほうが勝つ
 * - 削除済みの行への変更は無視する（削除が勝つ）
 * - 完了記録は追記のみ。誤操作は deletedAt で取り消す
 */
export function planPush(userId: string, mutations: Mutation[], state: PushState, now: string): PushPlan {
  const statements: Stmt[] = [];
  const results: PushResult[] = [];
  const affectedTaskIds = new Set<string>();
  const isMember = (spaceId: string) => state.memberSpaceIds.has(spaceId);

  const ok = (m: Mutation) => {
    results.push({ mutationId: m.mutationId, status: "ok" });
    statements.push({
      sql: "INSERT OR IGNORE INTO applied_mutations (id, userId, appliedAt) VALUES (?, ?, ?)",
      params: [m.mutationId, userId, now],
    });
    state.applied.add(m.mutationId);
  };
  const reject = (m: Mutation, reason: string) => {
    results.push({ mutationId: m.mutationId, status: "rejected", reason });
  };

  for (const m of mutations) {
    if (state.applied.has(m.mutationId)) {
      results.push({ mutationId: m.mutationId, status: "ok" });
      continue;
    }

    if (m.table === "tasks") {
      const existing = state.tasks.get(m.rowId);

      if (m.op === "delete") {
        if (!existing) {
          ok(m);
          continue;
        }
        if (!isMember(existing.spaceId)) {
          reject(m, "forbidden");
          continue;
        }
        if (!existing.deletedAt) {
          statements.push(BUMP, {
            sql: `UPDATE tasks SET deletedAt = ?, updatedAt = ?, seq = ${SEQ} WHERE id = ? AND deletedAt IS NULL`,
            params: [now, now, m.rowId],
          });
          existing.deletedAt = now;
        }
        ok(m);
        continue;
      }

      const parsed = sanitizeTaskPatch(m.patch ?? {});
      if (!parsed.ok) {
        reject(m, parsed.reason);
        continue;
      }
      const patch = parsed.value;

      if (!existing) {
        const spaceId = patch.spaceId as string | undefined;
        if (!spaceId || !patch.title) {
          reject(m, "missing spaceId or title");
          continue;
        }
        if (!isMember(spaceId)) {
          reject(m, "forbidden");
          continue;
        }
        const cols = Object.keys(patch);
        if (!cols.includes("scheduleMode")) {
          cols.push("scheduleMode");
          patch.scheduleMode = "from_last_done";
        }
        statements.push(BUMP, {
          sql: `INSERT INTO tasks (id, ${cols.join(", ")}, createdAt, updatedAt, seq)
                VALUES (?, ${placeholders(cols.length)}, ?, ?, ${SEQ}) ON CONFLICT(id) DO NOTHING`,
          params: [m.rowId, ...cols.map((c) => patch[c]), now, now],
        });
        state.tasks.set(m.rowId, { spaceId, deletedAt: null });
        affectedTaskIds.add(m.rowId);
        ok(m);
        continue;
      }

      if (!isMember(existing.spaceId)) {
        reject(m, "forbidden");
        continue;
      }
      if (existing.deletedAt) {
        // 削除が勝つ。変更は捨てるが、端末には受け付けたと返してキューから消させる
        ok(m);
        continue;
      }
      const newSpaceId = patch.spaceId as string | undefined;
      const moving = newSpaceId !== undefined && newSpaceId !== existing.spaceId;
      if (moving && !isMember(newSpaceId)) {
        reject(m, "forbidden");
        continue;
      }
      const cols = Object.keys(patch);
      if (cols.length > 0) {
        statements.push(BUMP, {
          sql: `UPDATE tasks SET ${cols.map((c) => `${c} = ?`).join(", ")}, updatedAt = ?, seq = ${SEQ}
                WHERE id = ? AND deletedAt IS NULL`,
          params: [...cols.map((c) => patch[c]), now, m.rowId],
        });
      }
      if (moving) {
        const oldSpaceId = existing.spaceId;
        // 移動元のメンバーの端末から消すための印（完了記録の分も）
        statements.push(
          BUMP,
          {
            sql: `INSERT INTO tombstones (spaceId, tableName, rowId, seq) VALUES (?, 'tasks', ?, ${SEQ})`,
            params: [oldSpaceId, m.rowId],
          },
          {
            sql: `INSERT INTO tombstones (spaceId, tableName, rowId, seq)
                  SELECT ?, 'completions', id, ${SEQ} FROM completions WHERE taskId = ?`,
            params: [oldSpaceId, m.rowId],
          },
          BUMP,
          {
            sql: `UPDATE completions SET spaceId = ?, seq = ${SEQ} WHERE taskId = ?`,
            params: [newSpaceId, m.rowId],
          },
        );
        existing.spaceId = newSpaceId;
        for (const c of state.completions.values()) if (c.taskId === m.rowId) c.spaceId = newSpaceId;
      }
      affectedTaskIds.add(m.rowId);
      ok(m);
      continue;
    }

    if (m.table === "completions") {
      const existing = state.completions.get(m.rowId);

      if (m.op === "delete") {
        if (!existing) {
          ok(m);
          continue;
        }
        if (!isMember(existing.spaceId)) {
          reject(m, "forbidden");
          continue;
        }
        if (!existing.deletedAt) {
          statements.push(BUMP, {
            sql: `UPDATE completions SET deletedAt = ?, updatedAt = ?, seq = ${SEQ} WHERE id = ? AND deletedAt IS NULL`,
            params: [now, now, m.rowId],
          });
          existing.deletedAt = now;
          affectedTaskIds.add(existing.taskId);
        }
        ok(m);
        continue;
      }

      const parsed = sanitizeCompletionPatch(m.patch ?? {});
      if (!parsed.ok) {
        reject(m, parsed.reason);
        continue;
      }
      const patch = parsed.value;

      if (!existing) {
        const taskId = patch.taskId as string | undefined;
        const task = taskId ? state.tasks.get(taskId) : undefined;
        if (!taskId || !task || !patch.doneOn) {
          reject(m, "missing task or doneOn");
          continue;
        }
        if (!isMember(task.spaceId)) {
          reject(m, "forbidden");
          continue;
        }
        if (task.deletedAt) {
          ok(m);
          continue;
        }
        statements.push(BUMP, {
          sql: `INSERT INTO completions (id, taskId, spaceId, doneOn, doneBy, note, cost, createdAt, updatedAt, seq)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${SEQ}) ON CONFLICT(id) DO NOTHING`,
          params: [m.rowId, taskId, task.spaceId, patch.doneOn, userId, patch.note ?? null, patch.cost ?? null, now, now],
        });
        state.completions.set(m.rowId, { spaceId: task.spaceId, taskId, deletedAt: null });
        affectedTaskIds.add(taskId);
        ok(m);
        continue;
      }

      if (!isMember(existing.spaceId)) {
        reject(m, "forbidden");
        continue;
      }
      if (existing.deletedAt) {
        ok(m);
        continue;
      }
      delete patch.taskId; // 付け替えはさせない
      const cols = Object.keys(patch);
      if (cols.length > 0) {
        statements.push(BUMP, {
          sql: `UPDATE completions SET ${cols.map((c) => `${c} = ?`).join(", ")}, updatedAt = ?, seq = ${SEQ}
                WHERE id = ? AND deletedAt IS NULL`,
          params: [...cols.map((c) => patch[c]), now, m.rowId],
        });
        affectedTaskIds.add(existing.taskId);
      }
      ok(m);
      continue;
    }

    if (m.table === "shopping_items") {
      const existing = state.shopping.get(m.rowId);

      if (m.op === "delete") {
        if (!existing) {
          ok(m);
          continue;
        }
        if (!isMember(existing.spaceId)) {
          reject(m, "forbidden");
          continue;
        }
        if (!existing.deletedAt) {
          statements.push(BUMP, {
            sql: `UPDATE shopping_items SET deletedAt = ?, updatedAt = ?, seq = ${SEQ} WHERE id = ? AND deletedAt IS NULL`,
            params: [now, now, m.rowId],
          });
          existing.deletedAt = now;
        }
        ok(m);
        continue;
      }

      const parsed = sanitizeShoppingPatch(m.patch ?? {});
      if (!parsed.ok) {
        reject(m, parsed.reason);
        continue;
      }
      const patch = parsed.value;
      // 買った印を付けたら、付けた人を記録する
      if ("checkedAt" in patch) patch.checkedBy = patch.checkedAt ? userId : null;

      if (!existing) {
        const spaceId = patch.spaceId as string | undefined;
        if (!spaceId || !patch.title) {
          reject(m, "missing spaceId or title");
          continue;
        }
        if (!isMember(spaceId)) {
          reject(m, "forbidden");
          continue;
        }
        const cols = Object.keys(patch);
        statements.push(BUMP, {
          sql: `INSERT INTO shopping_items (id, ${cols.join(", ")}, createdBy, createdAt, updatedAt, seq)
                VALUES (?, ${placeholders(cols.length)}, ?, ?, ?, ${SEQ}) ON CONFLICT(id) DO NOTHING`,
          params: [m.rowId, ...cols.map((c) => patch[c]), userId, now, now],
        });
        state.shopping.set(m.rowId, { spaceId, deletedAt: null });
        ok(m);
        continue;
      }

      if (!isMember(existing.spaceId)) {
        reject(m, "forbidden");
        continue;
      }
      if (existing.deletedAt) {
        ok(m);
        continue;
      }
      delete patch.spaceId; // 別のスペースへの移動はさせない
      const cols = Object.keys(patch);
      if (cols.length > 0) {
        statements.push(BUMP, {
          sql: `UPDATE shopping_items SET ${cols.map((c) => `${c} = ?`).join(", ")}, updatedAt = ?, seq = ${SEQ}
                WHERE id = ? AND deletedAt IS NULL`,
          params: [...cols.map((c) => patch[c]), now, m.rowId],
        });
      }
      ok(m);
      continue;
    }

    reject(m, "unknown table");
  }

  return { statements, results, affectedTaskIds };
}

function isMutation(v: unknown): v is Mutation {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.mutationId === "string" &&
    m.mutationId.length <= 100 &&
    typeof m.rowId === "string" &&
    m.rowId.length <= 100 &&
    (m.table === "tasks" || m.table === "completions" || m.table === "shopping_items") &&
    (m.op === "upsert" || m.op === "delete") &&
    (m.patch === undefined || (typeof m.patch === "object" && m.patch !== null))
  );
}

export async function handlePush(db: D1Database, userId: string, body: unknown): Promise<{ results: PushResult[] }> {
  const raw = (body as { mutations?: unknown })?.mutations;
  if (!Array.isArray(raw) || raw.length > MAX_MUTATIONS_PER_PUSH || !raw.every(isMutation)) {
    throw new HttpError(400, "invalid mutations");
  }
  const mutations = raw as Mutation[];
  if (mutations.length === 0) return { results: [] };

  const mutationIds = mutations.map((m) => m.mutationId);
  const taskIds = new Set<string>();
  const completionIds = new Set<string>();
  const shoppingIds = new Set<string>();
  for (const m of mutations) {
    if (m.table === "tasks") taskIds.add(m.rowId);
    else if (m.table === "shopping_items") shoppingIds.add(m.rowId);
    else {
      completionIds.add(m.rowId);
      const t = m.patch?.taskId;
      if (typeof t === "string") taskIds.add(t);
    }
  }
  const tIds = [...taskIds];
  const cIds = [...completionIds];
  const sIds = [...shoppingIds];

  // 読み込みは1往復にまとめる
  const reads: Stmt[] = [
    {
      sql: `SELECT m.spaceId FROM space_members m JOIN spaces s ON s.id = m.spaceId
            WHERE m.userId = ? AND m.deletedAt IS NULL AND s.deletedAt IS NULL`,
      params: [userId],
    },
    { sql: `SELECT id FROM applied_mutations WHERE id IN (${placeholders(mutationIds.length)})`, params: mutationIds },
    tIds.length
      ? { sql: `SELECT id, spaceId, deletedAt FROM tasks WHERE id IN (${placeholders(tIds.length)})`, params: tIds }
      : { sql: "SELECT NULL AS id, NULL AS spaceId, NULL AS deletedAt WHERE 0", params: [] },
    cIds.length
      ? {
          sql: `SELECT id, spaceId, taskId, deletedAt FROM completions WHERE id IN (${placeholders(cIds.length)})`,
          params: cIds,
        }
      : { sql: "SELECT NULL AS id, NULL AS spaceId, NULL AS taskId, NULL AS deletedAt WHERE 0", params: [] },
    sIds.length
      ? { sql: `SELECT id, spaceId, deletedAt FROM shopping_items WHERE id IN (${placeholders(sIds.length)})`, params: sIds }
      : { sql: "SELECT NULL AS id, NULL AS spaceId, NULL AS deletedAt WHERE 0", params: [] },
  ];
  const [membersR, appliedR, tasksR, compsR, shopR] = await runBatch(db, reads);

  const state: PushState = {
    memberSpaceIds: new Set((membersR.results as { spaceId: string }[]).map((r) => r.spaceId)),
    applied: new Set((appliedR.results as { id: string }[]).map((r) => r.id)),
    tasks: new Map((tasksR.results as ({ id: string } & TaskState)[]).map((r) => [r.id, { spaceId: r.spaceId, deletedAt: r.deletedAt }])),
    completions: new Map(
      (compsR.results as ({ id: string } & CompletionState)[]).map((r) => [
        r.id,
        { spaceId: r.spaceId, taskId: r.taskId, deletedAt: r.deletedAt },
      ]),
    ),
    shopping: new Map(
      (shopR.results as ({ id: string } & ShoppingState)[]).map((r) => [r.id, { spaceId: r.spaceId, deletedAt: r.deletedAt }]),
    ),
  };

  const now = nowIso();
  const plan = planPush(userId, mutations, state, now);
  if (Math.random() < 0.02) {
    // 古い受信記録をときどき掃除する
    plan.statements.push({
      sql: "DELETE FROM applied_mutations WHERE appliedAt < ?",
      params: [new Date(Date.now() - 30 * 86_400_000).toISOString()],
    });
  }
  await runBatch(db, plan.statements);
  await recomputeNextDue(db, [...plan.affectedTaskIds], now);
  return { results: plan.results };
}

/** 完了記録や周期が変わったタスクの nextDueOn を共通関数で計算し直して保存する */
export async function recomputeNextDue(db: D1Database, taskIds: string[], now: string): Promise<void> {
  if (taskIds.length === 0) return;
  const ph = placeholders(taskIds.length);
  const [tasksR, lastR] = await runBatch(db, [
    {
      sql: `SELECT id, intervalValue, intervalUnit, scheduleMode, anchorDate, nextDueOn FROM tasks
            WHERE id IN (${ph}) AND deletedAt IS NULL`,
      params: taskIds,
    },
    {
      sql: `SELECT taskId, MAX(doneOn) AS last FROM completions
            WHERE taskId IN (${ph}) AND deletedAt IS NULL GROUP BY taskId`,
      params: taskIds,
    },
  ]);
  const last = new Map((lastR.results as { taskId: string; last: string }[]).map((r) => [r.taskId, r.last]));
  const updates: Stmt[] = [];
  for (const t of tasksR.results as {
    id: string;
    intervalValue: number | null;
    intervalUnit: IntervalUnit | null;
    scheduleMode: ScheduleMode;
    anchorDate: string | null;
    nextDueOn: string | null;
  }[]) {
    const next = computeNextDue(t, last.get(t.id) ?? null);
    if (next !== t.nextDueOn) {
      updates.push(BUMP, {
        sql: `UPDATE tasks SET nextDueOn = ?, updatedAt = ?, seq = ${SEQ} WHERE id = ?`,
        params: [next, now, t.id],
      });
    }
  }
  await runBatch(db, updates);
}

/* ------------------------------------------------------------------ */
/* pull                                                                */
/* ------------------------------------------------------------------ */

const PULL_LIMIT = 1000;

export async function handlePull(db: D1Database, userId: string, url: URL): Promise<PullResponse> {
  const since = Math.max(0, Number(url.searchParams.get("since") ?? 0) || 0);
  const fullParam = url.searchParams.get("full");

  await ensurePersonalSpace(db, userId);
  const spaceIds = await memberSpaceIds(db, userId);

  // full=<id,id> のときは、そのスペースだけを返す（参加直後に since=0 から全件取る用）
  let targetIds = spaceIds;
  const from = since;
  if (fullParam) {
    const wanted = new Set(fullParam.split(",").filter(Boolean));
    targetIds = spaceIds.filter((id) => wanted.has(id));
  }

  const empty: PullResponse = {
    cursor: since,
    more: false,
    spaceIds,
    userId,
    spaces: [],
    members: [],
    tasks: [],
    completions: [],
    shoppingItems: [],
    tombstones: [],
  };
  if (targetIds.length === 0) return empty;

  const ph = placeholders(targetIds.length);
  const lim = PULL_LIMIT;
  const [spacesR, membersR, tasksR, compsR, shopR, tombR] = await runBatch(db, [
    {
      sql: `SELECT * FROM spaces WHERE id IN (${ph}) AND seq > ? ORDER BY seq LIMIT ${lim}`,
      params: [...targetIds, from],
    },
    {
      sql: `SELECT m.*, u.name AS name, u.image AS image FROM space_members m LEFT JOIN user u ON u.id = m.userId
            WHERE m.spaceId IN (${ph}) AND m.seq > ? ORDER BY m.seq LIMIT ${lim}`,
      params: [...targetIds, from],
    },
    {
      sql: `SELECT * FROM tasks WHERE spaceId IN (${ph}) AND seq > ? ORDER BY seq LIMIT ${lim}`,
      params: [...targetIds, from],
    },
    {
      sql: `SELECT * FROM completions WHERE spaceId IN (${ph}) AND seq > ? ORDER BY seq LIMIT ${lim}`,
      params: [...targetIds, from],
    },
    {
      sql: `SELECT * FROM shopping_items WHERE spaceId IN (${ph}) AND seq > ? ORDER BY seq LIMIT ${lim}`,
      params: [...targetIds, from],
    },
    {
      sql: `SELECT tableName AS "table", rowId, seq FROM tombstones WHERE spaceId IN (${ph}) AND seq > ? ORDER BY seq LIMIT ${lim}`,
      params: [...targetIds, from],
    },
  ]);

  const lists = [spacesR, membersR, tasksR, compsR, shopR, tombR].map((r) => (r.results ?? []) as { seq: number }[]);
  let cursor = from;
  let limitedCursor = Infinity;
  for (const list of lists) {
    if (list.length === 0) continue;
    const maxSeq = list[list.length - 1].seq;
    cursor = Math.max(cursor, maxSeq);
    if (list.length >= lim) limitedCursor = Math.min(limitedCursor, maxSeq);
  }
  const more = limitedCursor !== Infinity;
  if (more) cursor = limitedCursor;

  return {
    cursor,
    more,
    spaceIds,
    userId,
    spaces: lists[0] as unknown as Space[],
    members: lists[1] as unknown as SpaceMember[],
    tasks: lists[2] as unknown as Task[],
    completions: lists[3] as unknown as Completion[],
    shoppingItems: lists[4] as unknown as ShoppingItem[],
    tombstones: lists[5] as unknown as Tombstone[],
  };
}
