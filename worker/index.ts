/**
 * Cloudflare Worker の入口。
 * 画面（Next.js を静的に書き出したもの）は Static Assets がそのまま返し、
 * /api/* だけがここに来る（wrangler.jsonc の run_worker_first）。
 */
import { createAuth, getUserId } from "./auth";
import type { Env } from "./env";
import {
  acceptInvite,
  createInvite,
  createSpace,
  deleteSpace,
  inviteInfo,
  listInvites,
  removeMember,
  renameSpace,
  revokeInvite,
} from "./spaces";
import { getPrefs, pushConfig, putPrefs, runReminders, sendTest, subscribe, unsubscribe } from "./notify";
import { handlePull, handlePush } from "./sync";
import { HttpError, json } from "./util";

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "invalid json");
  }
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const auth = createAuth(env);
  const path = url.pathname;
  const method = request.method;

  if (path.startsWith("/api/auth/")) {
    return auth.handler(request);
  }

  // 状態を変えるリクエストは同じオリジンからだけ受け付ける（CSRF対策）
  if (method !== "GET" && method !== "HEAD") {
    const origin = request.headers.get("origin");
    const allowed = new Set([url.origin, new URL(env.BETTER_AUTH_URL).origin]);
    for (const o of (env.TRUSTED_ORIGINS ?? "").split(",")) if (o.trim()) allowed.add(o.trim());
    if (!origin || !allowed.has(origin)) throw new HttpError(403, "bad origin");
  }

  // ログイン前でも見られる：招待リンクの中身
  if (path === "/api/invite-info" && method === "GET") {
    const userId = await getUserId(auth, request);
    return json(await inviteInfo(env.DB, url.searchParams.get("t"), userId));
  }

  if (path === "/api/push/config" && method === "GET") return json(pushConfig(env));

  const userId = await getUserId(auth, request);
  if (!userId) throw new HttpError(401, "unauthorized");
  const db = env.DB;

  if (path === "/api/sync/push" && method === "POST") return json(await handlePush(db, userId, await readJson(request)));
  if (path === "/api/sync/pull" && method === "GET") return json(await handlePull(db, userId, url));

  if (path === "/api/push/subscribe" && method === "POST") return json(await subscribe(db, userId, await readJson(request)));
  if (path === "/api/push/unsubscribe" && method === "POST") return json(await unsubscribe(db, userId, await readJson(request)));
  if (path === "/api/push/prefs" && method === "GET") return json(await getPrefs(db, userId));
  if (path === "/api/push/prefs" && method === "PUT") return json(await putPrefs(db, userId, await readJson(request)));
  if (path === "/api/push/test" && method === "POST") return json(await sendTest(env, userId));

  if (path === "/api/invite-accept" && method === "POST") return json(await acceptInvite(db, userId, await readJson(request)));

  if (path === "/api/spaces" && method === "POST") return json(await createSpace(db, userId, await readJson(request)));

  let m = path.match(/^\/api\/spaces\/([^/]+)$/);
  if (m) {
    if (method === "PATCH") return json(await renameSpace(db, userId, m[1], await readJson(request)));
    if (method === "DELETE") return json(await deleteSpace(db, userId, m[1]));
  }
  m = path.match(/^\/api\/spaces\/([^/]+)\/members\/([^/]+)$/);
  if (m && method === "DELETE") return json(await removeMember(db, userId, m[1], decodeURIComponent(m[2])));

  m = path.match(/^\/api\/spaces\/([^/]+)\/invites$/);
  if (m) {
    if (method === "GET") return json(await listInvites(db, userId, m[1]));
    if (method === "POST") return json(await createInvite(db, userId, m[1], new URL(env.BETTER_AUTH_URL).origin));
  }
  m = path.match(/^\/api\/invites\/([^/]+)$/);
  if (m && method === "DELETE") return json(await revokeInvite(db, userId, m[1]));

  throw new HttpError(404, "not found");
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    try {
      return await handleApi(request, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, { status: e.status });
      console.error(e);
      return json({ error: "internal error" }, { status: 500 });
    }
  },

  /** 1時間ごとの Cron Trigger。設定した時刻（日本時間）になった人に期限のお知らせを送る */
  async scheduled(controller, env, ctx): Promise<void> {
    ctx.waitUntil(
      runReminders(env, new Date(controller.scheduledTime)).then(
        (r) => console.log("reminders", r),
        (e) => console.error("reminders failed", e),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
