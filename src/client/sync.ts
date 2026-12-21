/**
 * 裏で動く同期処理。
 * - 送信: outbox を古い順に最大100件ずつ POST /api/sync/push
 * - 受信: GET /api/sync/pull?since=<最後に受け取ったseq>
 * きっかけ: 書き込みの約1秒後・オンライン復帰・アプリが前面に戻ったとき・開いている間60秒ごと
 */
import { MAX_MUTATIONS_PER_PUSH, type PullResponse, type PushResponse } from "../shared/types";
import { db, getMeta, setMeta } from "./db";

export type SyncStatus = "idle" | "syncing" | "offline" | "error" | "unauthorized";

interface SyncState {
  status: SyncStatus;
  pending: number;
  lastSyncedAt: string | null;
  error: string | null;
}

let state: SyncState = { status: "idle", pending: 0, lastSyncedAt: null, error: null };
const listeners = new Set<() => void>();

function setState(p: Partial<SyncState>) {
  state = { ...state, ...p };
  for (const l of listeners) l();
}

export function subscribeSync(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getSyncState() {
  return state;
}

class UnauthorizedError extends Error {}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...init?.headers },
  });
  if (res.status === 401) throw new UnauthorizedError("unauthorized");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let again = false;
let enabled = false;

/** 少し待ってから同期する（連続した書き込みをまとめて送るため） */
export function requestSync(delayMs = 1000) {
  void refreshPending();
  if (!enabled) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void syncNow();
  }, delayMs);
}

async function refreshPending() {
  try {
    setState({ pending: await db.outbox.count() });
  } catch {
    /* SSR中など */
  }
}

export async function syncNow(): Promise<void> {
  if (!enabled) return;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

async function syncOnce() {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setState({ status: "offline" });
    return;
  }
  setState({ status: "syncing", error: null });
  try {
    const rejected = await pushAll();
    if (rejected) await setMeta("lastPulledSeq", 0);
    await pullAll(rejected);
    setState({ status: "idle", lastSyncedAt: new Date().toISOString() });
  } catch (e) {
    if (e instanceof UnauthorizedError) setState({ status: "unauthorized" });
    else if (typeof navigator !== "undefined" && !navigator.onLine) setState({ status: "offline" });
    else setState({ status: "error", error: e instanceof Error ? e.message : String(e) });
  } finally {
    await refreshPending();
  }
}

/** 戻り値: 拒否された変更があったか（あれば全件を取り直して端末を正しい状態に戻す） */
async function pushAll(): Promise<boolean> {
  let rejected = false;
  for (;;) {
    const batch = await db.outbox.orderBy("localId").limit(MAX_MUTATIONS_PER_PUSH).toArray();
    if (batch.length === 0) return rejected;
    const res = await api<PushResponse>("/api/sync/push", {
      method: "POST",
      body: JSON.stringify({
        mutations: batch.map(({ mutationId, table, rowId, op, patch }) => ({ mutationId, table, rowId, op, patch })),
      }),
    });
    const done = new Set(res.results.map((r) => r.mutationId));
    if (res.results.some((r) => r.status === "rejected")) {
      rejected = true;
      console.warn("rejected mutations", res.results.filter((r) => r.status === "rejected"));
    }
    const ids = batch.filter((b) => done.has(b.mutationId)).map((b) => b.localId!);
    await db.outbox.bulkDelete(ids);
    if (ids.length === 0) throw new Error("push made no progress");
  }
}

async function pullAll(reset: boolean) {
  if (reset) {
    // サーバーを正本として取り直す（未送信の変更は上に重ねて残る）
    await db.transaction("rw", [db.spaces, db.members, db.tasks, db.completions, db.shopping, db.meta], async () => {
      await Promise.all([db.spaces.clear(), db.members.clear(), db.tasks.clear(), db.completions.clear(), db.shopping.clear()]);
      await setMeta("knownSpaceIds", []);
      await setMeta("lastPulledSeq", 0);
    });
  }
  const startSince = (await getMeta<number>("lastPulledSeq")) ?? 0;
  let since = startSince;
  let spaceIds: string[] = [];
  for (;;) {
    const r = await api<PullResponse>(`/api/sync/pull?since=${since}`);
    await applyPull(r);
    spaceIds = r.spaceIds;
    since = r.cursor;
    await setMeta("lastPulledSeq", since);
    if (!r.more) break;
  }

  // 新しく参加したスペースは、参加前の行が差分では来ないので最初から全部取る
  const known = new Set((await getMeta<string[]>("knownSpaceIds")) ?? []);
  const firstTime = startSince === 0;
  const newIds = spaceIds.filter((id) => !known.has(id));
  if (newIds.length && !firstTime) {
    let fullSince = 0;
    for (;;) {
      const r = await api<PullResponse>(`/api/sync/pull?since=${fullSince}&full=${newIds.join(",")}`);
      await applyPull(r);
      fullSince = r.cursor;
      if (!r.more) break;
    }
  }
  await setMeta("knownSpaceIds", spaceIds);
}

async function applyPull(r: PullResponse) {
  await db.transaction("rw", [db.spaces, db.members, db.tasks, db.completions, db.shopping, db.outbox, db.meta], async () => {
    // 未送信の変更があれば、サーバーの行の上に重ねる
    const pending = await db.outbox.toArray();
    const byRow = new Map<string, typeof pending>();
    for (const p of pending) {
      const list = byRow.get(p.rowId) ?? [];
      list.push(p);
      byRow.set(p.rowId, list);
    }
    const overlay = <T extends { id: string; deletedAt: string | null }>(row: T): T | null => {
      const list = byRow.get(row.id);
      if (!list) return row;
      let out = { ...row };
      for (const p of list) {
        if (p.op === "delete") return null;
        out = { ...out, ...(p.patch as Partial<T>) };
      }
      return out;
    };

    // 移動して見えなくなった行（同じ応答に新しい行があればそちらが後で入る）
    for (const t of r.tombstones) {
      if (t.table === "tasks") await db.tasks.delete(t.rowId);
      else await db.completions.delete(t.rowId);
    }

    for (const s of r.spaces) {
      if (s.deletedAt) await db.spaces.delete(s.id);
      else await db.spaces.put(s);
    }
    for (const m of r.members) {
      if (m.deletedAt) await db.members.delete(m.id);
      else await db.members.put(m);
    }
    const deletedTaskIds: string[] = [];
    for (const t of r.tasks) {
      const row = t.deletedAt ? null : overlay(t);
      if (!row) {
        await db.tasks.delete(t.id);
        deletedTaskIds.push(t.id);
      } else await db.tasks.put(row);
    }
    if (deletedTaskIds.length) await db.completions.where("taskId").anyOf(deletedTaskIds).delete();
    for (const c of r.completions) {
      const row = c.deletedAt ? null : overlay(c);
      if (!row) await db.completions.delete(c.id);
      else await db.completions.put(row);
    }

    for (const it of r.shoppingItems ?? []) {
      const row = it.deletedAt ? null : overlay(it);
      if (!row) await db.shopping.delete(it.id);
      else await db.shopping.put(row);
    }

    // メンバーから外れたスペースのデータは消す
    const allowed = new Set(r.spaceIds);
    const stale = (await db.spaces.toArray()).filter((s) => !allowed.has(s.id)).map((s) => s.id);
    if (stale.length) {
      await db.spaces.bulkDelete(stale);
      await db.members.where("spaceId").anyOf(stale).delete();
      await db.tasks.where("spaceId").anyOf(stale).delete();
      await db.completions.where("spaceId").anyOf(stale).delete();
      await db.shopping.where("spaceId").anyOf(stale).delete();
    }
  });
}

let started = false;

/** ログイン済みと分かったら呼ぶ。以後、きっかけごとに同期する */
export function startSync() {
  enabled = true;
  if (started) {
    void syncNow();
    return;
  }
  started = true;
  window.addEventListener("online", () => void syncNow());
  window.addEventListener("offline", () => setState({ status: "offline" }));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") void syncNow();
  }, 60_000);
  void syncNow();
}

export function stopSync() {
  enabled = false;
}

/** オンライン専用のAPI（スペース・招待）。呼んだあとに同期する */
export async function onlineApi<T>(path: string, init?: RequestInit): Promise<T> {
  if (!navigator.onLine) throw new Error("オフラインです。インターネットにつないでからもう一度お試しください");
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}
