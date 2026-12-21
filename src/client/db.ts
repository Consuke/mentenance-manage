/**
 * 端末内のデータ（IndexedDB / Dexie）。画面はここだけを読み書きする。
 */
import Dexie, { type EntityTable } from "dexie";
import type { Completion, Mutation, ShoppingItem, Space, SpaceMember, Task } from "../shared/types";

export interface OutboxRow extends Mutation {
  localId?: number;
  createdAt: string;
  tries: number;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export interface LocalUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

export class AppDB extends Dexie {
  spaces!: EntityTable<Space, "id">;
  members!: EntityTable<SpaceMember, "id">;
  tasks!: EntityTable<Task, "id">;
  completions!: EntityTable<Completion, "id">;
  shopping!: EntityTable<ShoppingItem, "id">;
  outbox!: EntityTable<OutboxRow, "localId">;
  meta!: EntityTable<MetaRow, "key">;

  constructor() {
    super("sumai-mente");
    this.version(1).stores({
      spaces: "id",
      members: "id, spaceId, userId",
      tasks: "id, spaceId, nextDueOn",
      completions: "id, taskId, spaceId, doneOn",
      outbox: "++localId, rowId",
      meta: "key",
    });
    this.version(2).stores({
      shopping: "id, spaceId",
    });
  }
}

export const db = new AppDB();

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

/** ログアウトや別のユーザーでのログイン時に、端末のデータを全部消す */
export async function clearAllData(): Promise<void> {
  await db.transaction("rw", [db.spaces, db.members, db.tasks, db.completions, db.shopping, db.outbox, db.meta], async () => {
    await Promise.all([
      db.spaces.clear(),
      db.members.clear(),
      db.tasks.clear(),
      db.completions.clear(),
      db.shopping.clear(),
      db.outbox.clear(),
      db.meta.clear(),
    ]);
  });
}
