/**
 * 期限のお知らせ。
 * - 端末の宛先（購読情報）と通知の設定を保存するAPI
 * - 1時間ごとの Cron Trigger で、設定した時刻（日本時間）になった人に、期限が近いタスクをまとめて1通送る
 */
import { addDays, diffDays, maxYmd } from "../src/lib/date";
import type { NotifyPrefs, NotifyScope } from "../src/shared/types";
import type { Env } from "./env";
import { all, HttpError, nowIso, placeholders, runBatch, type Stmt } from "./util";
import { isAllowedEndpoint, sendPush, type PushSubscriptionKeys, type SendResult, type VapidKeys } from "./webpush";

const DEFAULT_PREFS: NotifyPrefs = { hour: 7, scope: "all" };
const SCOPES = new Set<NotifyScope>(["all", "mine", "personal"]);

export function vapidKeys(env: Env): VapidKeys {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) throw new HttpError(503, "push is not configured");
  return {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT || new URL(env.BETTER_AUTH_URL).origin,
  };
}

/** 日本時間の今日の日付と時（0〜23） */
export function jstNow(now = new Date()): { ymd: string; hour: number } {
  const d = new Date(now.getTime() + 9 * 3600_000);
  const ymd = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  return { ymd, hour: d.getUTCHours() };
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

export function pushConfig(env: Env) {
  return { publicKey: env.VAPID_PUBLIC_KEY ?? null };
}

export async function subscribe(db: D1Database, userId: string, body: unknown) {
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = b?.endpoint;
  const p256dh = b?.keys?.p256dh;
  const auth = b?.keys?.auth;
  if (!isAllowedEndpoint(endpoint)) throw new HttpError(400, "unsupported push endpoint");
  if (typeof p256dh !== "string" || p256dh.length > 200 || typeof auth !== "string" || auth.length > 100) {
    throw new HttpError(400, "invalid keys");
  }
  const now = nowIso();
  await runBatch(db, [
    {
      // 同じ端末を別の人が使い始めたら、その人の宛先に付け替える
      sql: `INSERT INTO push_subscriptions (id, userId, endpoint, p256dh, auth, createdAt) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(endpoint) DO UPDATE SET userId = excluded.userId, p256dh = excluded.p256dh, auth = excluded.auth`,
      params: [crypto.randomUUID(), userId, endpoint, p256dh, auth, now],
    },
    {
      sql: `INSERT OR IGNORE INTO notification_prefs (userId, hour, scope, updatedAt) VALUES (?, ?, ?, ?)`,
      params: [userId, DEFAULT_PREFS.hour, DEFAULT_PREFS.scope, now],
    },
  ]);
  return { ok: true };
}

export async function unsubscribe(db: D1Database, userId: string, body: unknown) {
  const endpoint = (body as { endpoint?: unknown })?.endpoint;
  if (typeof endpoint !== "string") throw new HttpError(400, "endpoint required");
  await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND userId = ?").bind(endpoint, userId).run();
  return { ok: true };
}

export async function getPrefs(db: D1Database, userId: string): Promise<NotifyPrefs & { devices: number }> {
  const [prefsR, subsR] = await runBatch(db, [
    { sql: "SELECT hour, scope FROM notification_prefs WHERE userId = ?", params: [userId] },
    { sql: "SELECT COUNT(*) AS n FROM push_subscriptions WHERE userId = ?", params: [userId] },
  ]);
  const row = (prefsR.results as { hour: number | null; scope: NotifyScope }[])[0];
  const devices = (subsR.results as { n: number }[])[0]?.n ?? 0;
  return { ...(row ?? DEFAULT_PREFS), devices };
}

export async function putPrefs(db: D1Database, userId: string, body: unknown) {
  const b = body as { hour?: unknown; scope?: unknown };
  const hour = b?.hour === null ? null : b?.hour;
  if (hour !== null && (typeof hour !== "number" || !Number.isInteger(hour) || hour < 0 || hour > 23)) {
    throw new HttpError(400, "invalid hour");
  }
  if (typeof b?.scope !== "string" || !SCOPES.has(b.scope as NotifyScope)) throw new HttpError(400, "invalid scope");
  await db
    .prepare(
      `INSERT INTO notification_prefs (userId, hour, scope, updatedAt) VALUES (?, ?, ?, ?)
       ON CONFLICT(userId) DO UPDATE SET hour = excluded.hour, scope = excluded.scope, updatedAt = excluded.updatedAt`,
    )
    .bind(userId, hour, b.scope, nowIso())
    .run();
  return { ok: true };
}

/** 設定画面の「テスト通知を送る」 */
export async function sendTest(env: Env, userId: string) {
  const keys = vapidKeys(env);
  const subs = await all<PushSubscriptionKeys & { id: string }>(
    env.DB,
    "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE userId = ?",
    [userId],
  );
  const results = await sendAll(env.DB, subs, () => ({
    title: "テスト通知",
    body: "この端末で期限のお知らせを受け取れます",
    url: "/",
    tag: "test",
  }), keys);
  return { sent: results.filter((r) => r === "ok").length, failed: results.filter((r) => r !== "ok").length };
}

async function sendAll<S extends PushSubscriptionKeys & { id: string }>(
  db: D1Database,
  subs: S[],
  payloadFor: (sub: S) => unknown,
  keys: VapidKeys,
): Promise<SendResult[]> {
  const results = await Promise.all(
    subs.map((s) => sendPush(s, payloadFor(s), keys).catch((e): SendResult => (console.warn("push error", e), "error"))),
  );
  const gone = subs.filter((_, i) => results[i] === "gone").map((s) => s.id);
  if (gone.length) {
    await db.prepare(`DELETE FROM push_subscriptions WHERE id IN (${placeholders(gone.length)})`).bind(...gone).run();
  }
  return results;
}

/* ------------------------------------------------------------------ */
/* お知らせの対象を選ぶ（テストしやすいように DB から切り離す）          */
/* ------------------------------------------------------------------ */

export interface ReminderTask {
  id: string;
  title: string;
  spaceId: string;
  nextDueOn: string | null;
  snoozedUntil: string | null;
  remindDaysBefore: number | null;
  assigneeUserId: string | null;
}

/** 「知らせる」の日数に入ったタスク（期限切れも含む）を、期限が早い順に返す */
export function pickDueTasks(
  tasks: ReminderTask[],
  today: string,
  opts: { userId: string; scope: NotifyScope; personalSpaceIds: Set<string> },
): (ReminderTask & { due: string; daysLeft: number })[] {
  const out: (ReminderTask & { due: string; daysLeft: number })[] = [];
  for (const t of tasks) {
    if (t.remindDaysBefore == null) continue;
    const due = maxYmd(t.nextDueOn, t.snoozedUntil);
    if (!due) continue;
    const daysLeft = diffDays(today, due);
    if (daysLeft > t.remindDaysBefore) continue;
    const personal = opts.personalSpaceIds.has(t.spaceId);
    if (opts.scope === "personal" && !personal) continue;
    if (opts.scope === "mine" && !personal && t.assigneeUserId !== opts.userId) continue;
    out.push({ ...t, due, daysLeft });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title, "ja"));
}

function whenLabel(daysLeft: number): string {
  if (daysLeft < 0) return `${-daysLeft}日過ぎ`;
  if (daysLeft === 0) return "今日";
  if (daysLeft === 1) return "明日";
  return `${daysLeft}日後`;
}

export function buildMessage(items: { title: string; daysLeft: number }[]) {
  const overdue = items.filter((i) => i.daysLeft < 0).length;
  const first = items[0];
  return {
    title: overdue > 0 ? `期限切れのタスクが${overdue}件あります` : `期限が近いタスクが${items.length}件あります`,
    body: `${first.title}（${whenLabel(first.daysLeft)}）${items.length > 1 ? `ほか${items.length - 1}件` : ""}`,
    url: "/",
    tag: "due-reminder",
  };
}

/* ------------------------------------------------------------------ */
/* Cron Trigger                                                        */
/* ------------------------------------------------------------------ */

const USERS_PER_CHUNK = 40;

export async function runReminders(env: Env, now = new Date()): Promise<{ users: number; sent: number }> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return { users: 0, sent: 0 };
  const keys = vapidKeys(env);
  const db = env.DB;
  const { ymd: today, hour } = jstNow(now);

  const targets = await all<{ userId: string; scope: NotifyScope }>(
    db,
    `SELECT p.userId, p.scope FROM notification_prefs p
     WHERE p.hour = ? AND (p.lastSentOn IS NULL OR p.lastSentOn < ?)
       AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.userId = p.userId)`,
    [hour, today],
  );

  let sent = 0;
  for (let i = 0; i < targets.length; i += USERS_PER_CHUNK) {
    const chunk = targets.slice(i, i + USERS_PER_CHUNK);
    const ids = chunk.map((t) => t.userId);
    const ph = placeholders(ids.length);
    const [memR, subR] = await runBatch(db, [
      {
        sql: `SELECT m.userId, m.spaceId, s.kind FROM space_members m JOIN spaces s ON s.id = m.spaceId
              WHERE m.userId IN (${ph}) AND m.deletedAt IS NULL AND s.deletedAt IS NULL`,
        params: ids,
      },
      { sql: `SELECT id, userId, endpoint, p256dh, auth FROM push_subscriptions WHERE userId IN (${ph})`, params: ids },
    ]);
    const memberships = memR.results as { userId: string; spaceId: string; kind: string }[];
    const subs = subR.results as (PushSubscriptionKeys & { id: string; userId: string })[];
    const spaceIds = [...new Set(memberships.map((m) => m.spaceId))];
    if (spaceIds.length === 0) continue;

    const tasks = await all<ReminderTask>(
      db,
      `SELECT id, title, spaceId, nextDueOn, snoozedUntil, remindDaysBefore, assigneeUserId FROM tasks
       WHERE spaceId IN (${placeholders(spaceIds.length)}) AND deletedAt IS NULL AND archivedAt IS NULL
         AND remindDaysBefore IS NOT NULL AND nextDueOn IS NOT NULL AND nextDueOn <= ?`,
      [...spaceIds, addDays(today, 366)],
    );

    const messages = new Map<string, ReturnType<typeof buildMessage>>();
    for (const t of chunk) {
      const mine = memberships.filter((m) => m.userId === t.userId);
      const spaceSet = new Set(mine.map((m) => m.spaceId));
      const personal = new Set(mine.filter((m) => m.kind === "personal").map((m) => m.spaceId));
      const due = pickDueTasks(
        tasks.filter((x) => spaceSet.has(x.spaceId)),
        today,
        { userId: t.userId, scope: t.scope, personalSpaceIds: personal },
      );
      if (due.length) messages.set(t.userId, buildMessage(due));
    }

    const toSend = subs.filter((s) => messages.has(s.userId));
    const results = await sendAll(db, toSend, (s) => messages.get(s.userId), keys);
    sent += results.filter((r) => r === "ok").length;

    // 対象が無かった人も「今日は確認済み」にして、同じ日に何度も調べない
    const done: Stmt[] = ids.map((id) => ({
      sql: "UPDATE notification_prefs SET lastSentOn = ? WHERE userId = ?",
      params: [today, id],
    }));
    await runBatch(db, done);
  }
  return { users: targets.length, sent };
}
