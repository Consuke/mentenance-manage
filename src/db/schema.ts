/**
 * D1（SQLite）のテーブル定義。マイグレーションは `npm run db:generate` で drizzle/ に作る。
 * 同期対象のテーブルは createdAt / updatedAt / deletedAt / seq を持つ。
 */
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/* ---------- Better Auth が使うテーブル（自分では触らない） ---------- */

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("emailVerified").notNull().default(0),
  image: text("image"),
  createdAt: text("createdAt").notNull(),
  updatedAt: text("updatedAt").notNull(),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: text("expiresAt").notNull(),
    token: text("token").notNull().unique(),
    createdAt: text("createdAt").notNull(),
    updatedAt: text("updatedAt").notNull(),
    ipAddress: text("ipAddress"),
    userAgent: text("userAgent"),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_userId_idx").on(t.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("accountId").notNull(),
    providerId: text("providerId").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("accessToken"),
    refreshToken: text("refreshToken"),
    idToken: text("idToken"),
    accessTokenExpiresAt: text("accessTokenExpiresAt"),
    refreshTokenExpiresAt: text("refreshTokenExpiresAt"),
    scope: text("scope"),
    password: text("password"),
    createdAt: text("createdAt").notNull(),
    updatedAt: text("updatedAt").notNull(),
  },
  (t) => [index("account_userId_idx").on(t.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: text("expiresAt").notNull(),
    createdAt: text("createdAt").notNull(),
    updatedAt: text("updatedAt").notNull(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/* ---------- アプリのテーブル ---------- */

const syncCols = {
  createdAt: text("createdAt").notNull(),
  updatedAt: text("updatedAt").notNull(),
  deletedAt: text("deletedAt"),
  seq: integer("seq").notNull().default(0),
};

export const spaces = sqliteTable(
  "spaces",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["personal", "shared"] }).notNull(),
    createdBy: text("createdBy").notNull(),
    ...syncCols,
  },
  (t) => [index("spaces_seq_idx").on(t.seq)],
);

export const spaceMembers = sqliteTable(
  "space_members",
  {
    id: text("id").primaryKey(),
    spaceId: text("spaceId").notNull(),
    userId: text("userId").notNull(),
    role: text("role", { enum: ["owner", "member"] }).notNull(),
    joinedAt: text("joinedAt").notNull(),
    ...syncCols,
  },
  (t) => [
    uniqueIndex("space_members_space_user_idx").on(t.spaceId, t.userId),
    index("space_members_user_idx").on(t.userId),
    index("space_members_space_seq_idx").on(t.spaceId, t.seq),
  ],
);

export const invites = sqliteTable(
  "invites",
  {
    id: text("id").primaryKey(),
    spaceId: text("spaceId").notNull(),
    tokenHash: text("tokenHash").notNull().unique(),
    createdBy: text("createdBy").notNull(),
    createdAt: text("createdAt").notNull(),
    expiresAt: text("expiresAt").notNull(),
    usedAt: text("usedAt"),
    usedBy: text("usedBy"),
    revokedAt: text("revokedAt"),
  },
  (t) => [index("invites_space_idx").on(t.spaceId)],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    spaceId: text("spaceId").notNull(),
    title: text("title").notNull(),
    place: text("place"),
    category: text("category"),
    presetKey: text("presetKey"),
    intervalValue: integer("intervalValue"),
    intervalUnit: text("intervalUnit", { enum: ["day", "week", "month", "year"] }),
    scheduleMode: text("scheduleMode", { enum: ["from_last_done", "fixed"] })
      .notNull()
      .default("from_last_done"),
    anchorDate: text("anchorDate"),
    nextDueOn: text("nextDueOn"),
    snoozedUntil: text("snoozedUntil"),
    assigneeUserId: text("assigneeUserId"),
    note: text("note"),
    partInfo: text("partInfo"),
    remindDaysBefore: integer("remindDaysBefore"),
    archivedAt: text("archivedAt"),
    ...syncCols,
  },
  (t) => [index("tasks_space_seq_idx").on(t.spaceId, t.seq), index("tasks_next_due_idx").on(t.nextDueOn)],
);

export const completions = sqliteTable(
  "completions",
  {
    id: text("id").primaryKey(),
    taskId: text("taskId").notNull(),
    spaceId: text("spaceId").notNull(),
    doneOn: text("doneOn").notNull(),
    doneBy: text("doneBy").notNull(),
    note: text("note"),
    cost: integer("cost"),
    ...syncCols,
  },
  (t) => [index("completions_space_seq_idx").on(t.spaceId, t.seq), index("completions_task_idx").on(t.taskId)],
);

export const shoppingItems = sqliteTable(
  "shopping_items",
  {
    id: text("id").primaryKey(),
    spaceId: text("spaceId").notNull(),
    title: text("title").notNull(),
    note: text("note"),
    taskId: text("taskId"),
    checkedAt: text("checkedAt"),
    checkedBy: text("checkedBy"),
    createdBy: text("createdBy").notNull(),
    ...syncCols,
  },
  (t) => [index("shopping_items_space_seq_idx").on(t.spaceId, t.seq)],
);

/** 別のスペースへ移動したタスクなどを、移動元のメンバーの端末から消すための印 */
export const tombstones = sqliteTable(
  "tombstones",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    spaceId: text("spaceId").notNull(),
    tableName: text("tableName", { enum: ["tasks", "completions"] }).notNull(),
    rowId: text("rowId").notNull(),
    seq: integer("seq").notNull(),
  },
  (t) => [index("tombstones_space_seq_idx").on(t.spaceId, t.seq)],
);

/** 1行だけの採番表。同期の書き込みのたびに v を1つ進め、その値を行の seq にする */
export const syncCounter = sqliteTable("sync_counter", {
  id: integer("id").primaryKey(),
  v: integer("v").notNull().default(0),
});

/** 受信済みの mutationId（再送で二重にならないように） */
export const appliedMutations = sqliteTable("applied_mutations", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull(),
  appliedAt: text("appliedAt").notNull(),
});

/** Webプッシュの宛先（通知の段階で使う。同期の対象外） */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("userId").notNull(),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: text("createdAt").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/** 通知の設定（ユーザーごと） */
export const notificationPrefs = sqliteTable(
  "notification_prefs",
  {
    userId: text("userId").primaryKey(),
    /** 日本時間の何時に送るか（0〜23）。null は送らない */
    hour: integer("hour"),
    scope: text("scope", { enum: ["all", "mine", "personal"] }).notNull().default("all"),
    /** 最後に送った日（日本時間の YYYY-MM-DD）。同じ日に2回送らないため */
    lastSentOn: text("lastSentOn"),
    updatedAt: text("updatedAt").notNull(),
  },
  (t) => [index("notification_prefs_hour_idx").on(t.hour)],
);
