/** 端末とサーバーで共有する型 */
import type { IntervalUnit, ScheduleMode } from "../lib/schedule";

export type SpaceKind = "personal" | "shared";
export type Role = "owner" | "member";

interface SyncRow {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  seq: number;
}

export interface Space extends SyncRow {
  id: string;
  name: string;
  kind: SpaceKind;
  createdBy: string;
}

export interface SpaceMember extends SyncRow {
  id: string;
  spaceId: string;
  userId: string;
  role: Role;
  joinedAt: string;
  /** user テーブルから結合した表示用の値 */
  name?: string | null;
  image?: string | null;
}

export interface Task extends SyncRow {
  id: string;
  spaceId: string;
  title: string;
  place: string | null;
  category: string | null;
  presetKey: string | null;
  intervalValue: number | null;
  intervalUnit: IntervalUnit | null;
  scheduleMode: ScheduleMode;
  anchorDate: string | null;
  nextDueOn: string | null;
  snoozedUntil: string | null;
  assigneeUserId: string | null;
  note: string | null;
  partInfo: string | null;
  remindDaysBefore: number | null;
  archivedAt: string | null;
}

export interface Completion extends SyncRow {
  id: string;
  taskId: string;
  spaceId: string;
  doneOn: string;
  doneBy: string;
  note: string | null;
  cost: number | null;
}

/** 買い物リストの1行。checkedAt があれば「買った」 */
export interface ShoppingItem extends SyncRow {
  id: string;
  spaceId: string;
  title: string;
  note: string | null;
  /** どのタスクのために買うか（任意） */
  taskId: string | null;
  checkedAt: string | null;
  checkedBy: string | null;
  createdBy: string;
}

export type SyncTable = "tasks" | "completions" | "shopping_items";
export type MutationOp = "upsert" | "delete";

export interface Mutation {
  mutationId: string;
  table: SyncTable;
  rowId: string;
  op: MutationOp;
  /** upsert のとき、変えた項目だけ */
  patch?: Record<string, unknown>;
}

export interface PushRequest {
  mutations: Mutation[];
}

export interface PushResult {
  mutationId: string;
  status: "ok" | "rejected";
  reason?: string;
}

export interface PushResponse {
  results: PushResult[];
}

export interface Tombstone {
  table: "tasks" | "completions";
  rowId: string;
  seq: number;
}

export interface PullResponse {
  /** 次回の since に使う値 */
  cursor: number;
  /** まだ続きがある */
  more: boolean;
  /** 自分が今メンバーになっているスペース */
  spaceIds: string[];
  userId: string;
  spaces: Space[];
  members: SpaceMember[];
  tasks: Task[];
  completions: Completion[];
  shoppingItems: ShoppingItem[];
  tombstones: Tombstone[];
}

/** 端末から送ってよいタスクの項目 */
export const TASK_PATCH_FIELDS = [
  "spaceId",
  "title",
  "place",
  "category",
  "presetKey",
  "intervalValue",
  "intervalUnit",
  "scheduleMode",
  "anchorDate",
  "snoozedUntil",
  "assigneeUserId",
  "note",
  "partInfo",
  "remindDaysBefore",
  "archivedAt",
] as const;

/** 端末から送ってよい完了記録の項目（taskId は新規作成時だけ） */
export const COMPLETION_PATCH_FIELDS = ["taskId", "doneOn", "note", "cost"] as const;

/** 端末から送ってよい買い物リストの項目（spaceId は新規作成時だけ） */
export const SHOPPING_PATCH_FIELDS = ["spaceId", "title", "note", "taskId", "checkedAt"] as const;

export type NotifyScope = "all" | "mine" | "personal";

/** 通知の設定（ユーザーごと。サーバーに保存） */
export interface NotifyPrefs {
  /** 日本時間の何時に送るか。null は送らない */
  hour: number | null;
  scope: NotifyScope;
}

export const MAX_MUTATIONS_PER_PUSH = 100;
