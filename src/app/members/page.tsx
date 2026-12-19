"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useAppData, type AppData } from "../../client/hooks";
import { onlineApi, syncNow } from "../../client/sync";
import { useShell, useUser } from "../../components/AppShell";
import { Avatar, BottomNav } from "../../components/ui";
import { formatShortMD, todayYmd } from "../../lib/date";
import type { Space } from "../../shared/types";

export default function MembersPage() {
  return (
    <Suspense>
      <MembersInner />
    </Suspense>
  );
}

function MembersInner() {
  const data = useAppData();
  const spaceParam = useSearchParams().get("space");
  if (!data) return <div className="screen" />;
  const space =
    data.spaces.find((s) => s.id === spaceParam) ?? data.spaces.find((s) => s.kind === "shared") ?? data.spaces[0];
  return (
    <div className="screen">
      <div className="topbar topbar-left">
        <h1 style={{ paddingLeft: 12 }}>メンバー</h1>
      </div>
      {space ? <SpaceDetail key={space.id} data={data} space={space} /> : <div className="loading">同期を待っています…</div>}
      <BottomNav />
    </div>
  );
}

interface InviteRow {
  id: string;
  expiresAt: string;
}

function SpaceDetail({ data, space }: { data: AppData; space: Space }) {
  const user = useUser();
  const router = useRouter();
  const { showToast } = useShell();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ id: string; url: string; expiresAt: string } | null>(null);
  const [invites, setInvites] = useState<InviteRow[]>([]);

  const members = data.members
    .filter((m) => m.spaceId === space.id)
    .sort((a, b) => (a.role === b.role ? a.joinedAt.localeCompare(b.joinedAt) : a.role === "owner" ? -1 : 1));
  const me = members.find((m) => m.userId === user?.id);
  const isOwner = me?.role === "owner";
  const taskCount = data.tasks.filter((t) => t.spaceId === space.id).length;
  const others = data.spaces.filter((s) => s.id !== space.id);
  const shared = space.kind === "shared";

  const loadInvites = useCallback(async () => {
    if (!shared || !isOwner || !navigator.onLine) return;
    try {
      const r = await onlineApi<{ invites: InviteRow[] }>(`/api/spaces/${space.id}/invites`);
      setInvites(r.invites);
    } catch {
      /* オフラインなど。表示しないだけ */
    }
  }, [shared, isOwner, space.id]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  async function run(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const rename = () =>
    run(async () => {
      const name = prompt("スペースの名前", space.name)?.trim();
      if (!name || name === space.name) return;
      await onlineApi(`/api/spaces/${space.id}`, { method: "PATCH", body: JSON.stringify({ name }) });
      await syncNow();
    });

  const createInvite = () =>
    run(async () => {
      const r = await onlineApi<{ id: string; url: string; expiresAt: string }>(`/api/spaces/${space.id}/invites`, {
        method: "POST",
      });
      setCreated(r);
      await loadInvites();
    });

  const revoke = (id: string) =>
    run(async () => {
      await onlineApi(`/api/invites/${id}`, { method: "DELETE" });
      if (created?.id === id) setCreated(null);
      await loadInvites();
    });

  const remove = (userId: string, name: string) =>
    run(async () => {
      if (!confirm(`${name} さんを「${space.name}」から外しますか？`)) return;
      await onlineApi(`/api/spaces/${space.id}/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
      await syncNow();
    });

  const leave = () =>
    run(async () => {
      if (!confirm(`「${space.name}」から抜けますか？このスペースのタスクは見えなくなります。`)) return;
      await onlineApi(`/api/spaces/${space.id}/members/${encodeURIComponent(user!.id)}`, { method: "DELETE" });
      await syncNow();
      router.replace("/members/");
    });

  const removeSpace = () =>
    run(async () => {
      if (!confirm(`「${space.name}」を削除しますか？中のタスクと記録は全員から見えなくなります。`)) return;
      await onlineApi(`/api/spaces/${space.id}`, { method: "DELETE" });
      await syncNow();
      router.replace("/members/");
    });

  const createSpace = () =>
    run(async () => {
      const name = prompt("共有スペースの名前（例: 家族、実家）", "家族")?.trim();
      if (!name) return;
      const r = await onlineApi<{ id: string }>("/api/spaces", { method: "POST", body: JSON.stringify({ name }) });
      await syncNow();
      showToast(`「${name}」を作りました。招待リンクで家族を招待しましょう`);
      router.replace(`/members/?space=${r.id}`);
    });

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      showToast("コピーしました");
    } catch {
      prompt("このURLをコピーしてください", url);
    }
  }

  async function share(url: string) {
    if (navigator.share) {
      try {
        await navigator.share({ title: `「${space.name}」への招待`, text: `住まいのメンテの「${space.name}」に招待します`, url });
        return;
      } catch {
        /* キャンセル */
      }
    }
    await copy(url);
  }

  const until = (iso: string) => formatShortMD(todayYmd(new Date(iso)));

  return (
    <div className="page">
      <div>
        <div className="inline" style={{ alignItems: "baseline", justifyContent: "space-between" }}>
          <h2>{shared ? space.name : "個人"}</h2>
          {shared && isOwner && (
            <button type="button" className="hist-edit" style={{ padding: "8px 0" }} onClick={rename} disabled={busy}>
              名前を変える
            </button>
          )}
        </div>
        <p className="help" style={{ marginTop: 2, fontSize: 13 }}>
          {shared
            ? `共有スペース・タスク ${taskCount}件。ここに入れたタスクはメンバー全員が見られて、誰でも完了にできます。`
            : `あなただけのスペース・タスク ${taskCount}件。ほかの人には見えません。`}
        </p>
      </div>

      <div>
        {members.map((m, i) => (
          <div className="row" key={m.id}>
            <Avatar name={m.name ?? "?"} image={m.image} alt={i % 2 === 1} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 15 }}>
                {m.name ?? "メンバー"}
                {m.userId === user?.id && "（あなた）"}
              </div>
              <div style={{ fontSize: 12, color: "var(--muted-2)" }}>
                {m.role === "owner" ? "オーナー" : `メンバー・${formatShortMD(todayYmd(new Date(m.joinedAt)))} に参加`}
              </div>
            </div>
            {shared && isOwner && m.userId !== user?.id && (
              <button type="button" className="small-btn" disabled={busy} onClick={() => remove(m.userId, m.name ?? "メンバー")}>
                外す
              </button>
            )}
          </div>
        ))}
      </div>

      {shared && isOwner && (
        <div className="stack">
          <h3>人を招待する</h3>
          <button type="button" className="outline-btn" onClick={createInvite} disabled={busy}>
            招待リンクを作る
          </button>
          {created && (
            <div className="invite-box">
              <div className="inline">
                <code>{created.url}</code>
                <button type="button" className="small-btn blue" onClick={() => share(created.url)}>
                  {typeof navigator !== "undefined" && "share" in navigator ? "送る" : "コピー"}
                </button>
              </div>
              <p className="help">{until(created.expiresAt)}まで有効・1人だけ参加できます。LINEなどで送ってください。</p>
              <button type="button" className="hist-edit" style={{ alignSelf: "flex-start", padding: "4px 0" }} onClick={() => revoke(created.id)}>
                このリンクを無効にする
              </button>
            </div>
          )}
          {invites.filter((i) => i.id !== created?.id).length > 0 && (
            <div className="invite-box">
              <p className="help">まだ使われていない招待リンク</p>
              {invites
                .filter((i) => i.id !== created?.id)
                .map((i) => (
                  <div className="inline" key={i.id} style={{ justifyContent: "space-between" }}>
                    <span style={{ fontSize: 13 }}>{until(i.expiresAt)}まで有効</span>
                    <button type="button" className="hist-edit" onClick={() => revoke(i.id)}>
                      無効にする
                    </button>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {error && <p className="error-text">{error}</p>}

      <div className="stack-sm">
        <h3>ほかのスペース</h3>
        {others.map((s) => (
          <Link key={s.id} href={`/members/?space=${s.id}`} className="kv-row">
            <span>{s.kind === "personal" ? "個人" : s.name}</span>
            <span className="v">
              {s.kind === "personal" ? "あなただけ" : `${data.members.filter((m) => m.spaceId === s.id).length}人`}・タスク{" "}
              {data.tasks.filter((t) => t.spaceId === s.id).length}件
            </span>
          </Link>
        ))}
        <button type="button" className="link-row" onClick={createSpace} disabled={busy}>
          ＋ 共有スペースを作る
        </button>
      </div>

      {shared && (
        <div className="stack-sm">
          {!isOwner && (
            <button type="button" className="link-row danger-link" onClick={leave} disabled={busy}>
              このスペースから抜ける
            </button>
          )}
          {isOwner && (
            <button type="button" className="link-row danger-link" onClick={removeSpace} disabled={busy}>
              このスペースを削除する
            </button>
          )}
        </div>
      )}
    </div>
  );
}
