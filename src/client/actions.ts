/**
 * 書き込みはすべてここを通す。
 * データ本体の更新と送信待ちキュー（outbox）への追加を、1回のトランザクションで行う。
 * 画面は useLiveQuery で読んでいるので、ここで書いた瞬間に表示が変わる。
 */
import { v7 as uuidv7 } from "uuid";
import { computeNextDue } from "../lib/schedule";
import type { Completion, Mutation, ShoppingItem, Task } from "../shared/types";
import { TASK_PATCH_FIELDS } from "../shared/types";
import { db, getMeta } from "./db";
import { requestSync } from "./sync";

function nowIso() {
  return new Date().toISOString();
}

async function currentUserId(): Promise<string> {
  const id = await getMeta<string>("userId");
  if (!id) throw new Error("ログインしていません");
  return id;
}

async function enqueue(m: Omit<Mutation, "mutationId">) {
  await db.outbox.add({ ...m, mutationId: uuidv7(), createdAt: nowIso(), tries: 0 });
}

/** 端末側でも同じ関数で次回予定を計算して保存する（並べ替え用。サーバーには送らない） */
export async function recomputeLocal(taskId: string) {
  const task = await db.tasks.get(taskId);
  if (!task) return;
  const last = await latestDoneOn(taskId);
  const next = computeNextDue(task, last);
  if (next !== task.nextDueOn) await db.tasks.update(taskId, { nextDueOn: next });
}

export async function latestDoneOn(taskId: string): Promise<string | null> {
  const list = await db.completions.where("taskId").equals(taskId).toArray();
  let last: string | null = null;
  for (const c of list) if (!c.deletedAt && (!last || c.doneOn > last)) last = c.doneOn;
  return last;
}

export type TaskInput = Pick<
  Task,
  | "spaceId"
  | "title"
  | "presetKey"
  | "intervalValue"
  | "intervalUnit"
  | "scheduleMode"
  | "anchorDate"
  | "assigneeUserId"
  | "partInfo"
  | "remindDaysBefore"
> &
  Partial<Pick<Task, "note" | "place" | "category">>;

export async function createTask(input: TaskInput): Promise<string> {
  const id = uuidv7();
  const now = nowIso();
  const task: Task = {
    id,
    place: null,
    category: null,
    note: null,
    ...input,
    nextDueOn: computeNextDue(input, null),
    snoozedUntil: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    seq: 0,
  };
  const patch: Record<string, unknown> = {};
  for (const k of TASK_PATCH_FIELDS) patch[k] = task[k];
  await db.transaction("rw", [db.tasks, db.outbox], async () => {
    await db.tasks.add(task);
    await enqueue({ table: "tasks", rowId: id, op: "upsert", patch });
  });
  requestSync();
  return id;
}

/** 変えた項目だけを送る（別々の項目の編集が両方残るように） */
export async function updateTask(id: string, changes: Partial<Task>) {
  await db.transaction("rw", [db.tasks, db.completions, db.outbox], async () => {
    const task = await db.tasks.get(id);
    if (!task) return;
    const patch: Record<string, unknown> = {};
    for (const k of TASK_PATCH_FIELDS) {
      if (k in changes && changes[k] !== task[k]) patch[k] = changes[k];
    }
    if (Object.keys(patch).length === 0) return;
    await db.tasks.update(id, { ...patch, updatedAt: nowIso() });
    if (patch.spaceId) {
      await db.completions.where("taskId").equals(id).modify({ spaceId: patch.spaceId as string });
    }
    await enqueue({ table: "tasks", rowId: id, op: "upsert", patch });
    await recomputeLocal(id);
  });
  requestSync();
}

export async function deleteTask(id: string) {
  await db.transaction("rw", [db.tasks, db.completions, db.outbox], async () => {
    await db.tasks.delete(id);
    await db.completions.where("taskId").equals(id).delete();
    await enqueue({ table: "tasks", rowId: id, op: "delete" });
  });
  requestSync();
}

export async function setArchived(id: string, archived: boolean) {
  await updateTask(id, { archivedAt: archived ? nowIso() : null });
}

export async function snoozeTask(id: string, until: string | null) {
  await updateTask(id, { snoozedUntil: until });
}

export async function completeTask(
  taskId: string,
  doneOn: string,
  extra: { note?: string | null; cost?: number | null } = {},
): Promise<string> {
  const userId = await currentUserId();
  const id = uuidv7();
  await db.transaction("rw", [db.tasks, db.completions, db.outbox], async () => {
    const task = await db.tasks.get(taskId);
    if (!task) throw new Error("タスクが見つかりません");
    const now = nowIso();
    const c: Completion = {
      id,
      taskId,
      spaceId: task.spaceId,
      doneOn,
      doneBy: userId,
      note: extra.note ?? null,
      cost: extra.cost ?? null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      seq: 0,
    };
    await db.completions.add(c);
    // 延期は完了したら解除する
    if (task.snoozedUntil) {
      await db.tasks.update(taskId, { snoozedUntil: null });
      await enqueue({ table: "tasks", rowId: taskId, op: "upsert", patch: { snoozedUntil: null } });
    }
    await enqueue({
      table: "completions",
      rowId: id,
      op: "upsert",
      patch: { taskId, doneOn, note: c.note, cost: c.cost },
    });
    await recomputeLocal(taskId);
  });
  requestSync();
  return id;
}

export async function updateCompletion(id: string, changes: Partial<Pick<Completion, "doneOn" | "note" | "cost">>) {
  await db.transaction("rw", [db.tasks, db.completions, db.outbox], async () => {
    const c = await db.completions.get(id);
    if (!c) return;
    const patch: Record<string, unknown> = {};
    for (const k of ["doneOn", "note", "cost"] as const) {
      if (k in changes && changes[k] !== c[k]) patch[k] = changes[k];
    }
    if (Object.keys(patch).length === 0) return;
    await db.completions.update(id, { ...patch, updatedAt: nowIso() });
    await enqueue({ table: "completions", rowId: id, op: "upsert", patch });
    await recomputeLocal(c.taskId);
  });
  requestSync();
}

/** 完了の取り消し（論理削除） */
export async function deleteCompletion(id: string) {
  await db.transaction("rw", [db.tasks, db.completions, db.outbox], async () => {
    const c = await db.completions.get(id);
    if (!c) return;
    await db.completions.delete(id);
    await enqueue({ table: "completions", rowId: id, op: "delete" });
    await recomputeLocal(c.taskId);
  });
  requestSync();
}

/* ---------- 買い物リスト ---------- */

export async function addShoppingItem(input: { spaceId: string; title: string; note?: string | null; taskId?: string | null }) {
  const userId = await currentUserId();
  const id = uuidv7();
  const now = nowIso();
  const item: ShoppingItem = {
    id,
    spaceId: input.spaceId,
    title: input.title,
    note: input.note ?? null,
    taskId: input.taskId ?? null,
    checkedAt: null,
    checkedBy: null,
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    seq: 0,
  };
  await db.transaction("rw", [db.shopping, db.outbox], async () => {
    await db.shopping.add(item);
    await enqueue({
      table: "shopping_items",
      rowId: id,
      op: "upsert",
      patch: { spaceId: item.spaceId, title: item.title, note: item.note, taskId: item.taskId },
    });
  });
  requestSync();
  return id;
}

export async function updateShoppingItem(id: string, changes: Partial<Pick<ShoppingItem, "title" | "note">>) {
  await db.transaction("rw", [db.shopping, db.outbox], async () => {
    const item = await db.shopping.get(id);
    if (!item) return;
    const patch: Record<string, unknown> = {};
    for (const k of ["title", "note"] as const) if (k in changes && changes[k] !== item[k]) patch[k] = changes[k];
    if (Object.keys(patch).length === 0) return;
    await db.shopping.update(id, { ...patch, updatedAt: nowIso() });
    await enqueue({ table: "shopping_items", rowId: id, op: "upsert", patch });
  });
  requestSync();
}

/** 買った／まだ、を切り替える */
export async function setShoppingChecked(id: string, checked: boolean) {
  const userId = await currentUserId();
  await db.transaction("rw", [db.shopping, db.outbox], async () => {
    const item = await db.shopping.get(id);
    if (!item) return;
    const checkedAt = checked ? nowIso() : null;
    await db.shopping.update(id, { checkedAt, checkedBy: checked ? userId : null, updatedAt: nowIso() });
    await enqueue({ table: "shopping_items", rowId: id, op: "upsert", patch: { checkedAt } });
  });
  requestSync();
}

export async function deleteShoppingItems(ids: string[]) {
  if (ids.length === 0) return;
  await db.transaction("rw", [db.shopping, db.outbox], async () => {
    for (const id of ids) {
      await db.shopping.delete(id);
      await enqueue({ table: "shopping_items", rowId: id, op: "delete" });
    }
  });
  requestSync();
}

/** 取り消し用：消した行を元に戻す（新しい行として入れ直す） */
export async function restoreShoppingItems(items: ShoppingItem[]) {
  for (const it of items) {
    const id = await addShoppingItem({ spaceId: it.spaceId, title: it.title, note: it.note, taskId: it.taskId });
    if (it.checkedAt) await setShoppingChecked(id, true);
  }
}
