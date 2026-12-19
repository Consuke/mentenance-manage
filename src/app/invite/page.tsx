"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { checkSession, signInWithGoogle } from "../../client/auth";
import { onlineApi, startSync, syncNow } from "../../client/sync";
import { useShell } from "../../components/AppShell";
import { formatShortMD, todayYmd } from "../../lib/date";

interface InviteInfo {
  status: "ok" | "invalid" | "used" | "expired";
  spaceId?: string;
  spaceName?: string;
  inviterName?: string;
  taskCount?: number;
  expiresAt?: string;
  alreadyMember?: boolean;
}

export default function InvitePage() {
  return (
    <Suspense>
      <InviteInner />
    </Suspense>
  );
}

function localYmd(iso: string) {
  return todayYmd(new Date(iso));
}

function InviteInner() {
  const params = useSearchParams();
  const token = params.get("t") ?? "";
  const autoJoin = params.get("join") === "1";
  const router = useRouter();
  const { auth, showToast } = useShell();
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const tried = useRef(false);

  const loggedIn = auth.phase === "ready" && auth.verified;

  useEffect(() => {
    if (!token) {
      setInfo({ status: "invalid" });
      return;
    }
    fetch(`/api/invite-info?t=${encodeURIComponent(token)}`, { credentials: "same-origin" })
      .then((r) => r.json() as Promise<InviteInfo>)
      .then(setInfo)
      .catch(() => setError("招待を読み込めませんでした。インターネットにつながっているか確かめてください。"));
  }, [token, loggedIn]);

  async function join() {
    setBusy(true);
    setError("");
    try {
      const r = await onlineApi<{ spaceId: string }>("/api/invite-accept", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
      await checkSession();
      startSync();
      await syncNow();
      showToast(`「${info?.spaceName ?? "共有スペース"}」に参加しました`);
      router.replace(`/members/?space=${r.spaceId}`);
    } catch (e) {
      setError(`参加できませんでした（${e instanceof Error ? e.message : String(e)}）`);
      setBusy(false);
    }
  }

  useEffect(() => {
    if (autoJoin && loggedIn && info?.status === "ok" && !info.alreadyMember && !tried.current) {
      tried.current = true;
      void join();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoJoin, loggedIn, info]);

  if (!info && !error) {
    return (
      <div className="screen">
        <div className="loading">読み込み中…</div>
      </div>
    );
  }

  if (info && info.status !== "ok" && !info.alreadyMember) {
    const msg =
      info.status === "used"
        ? "この招待リンクはすでに使われています。"
        : info.status === "expired"
          ? "この招待リンクは有効期限が切れています。"
          : "この招待リンクは使えません。";
    return (
      <div className="screen">
        <div className="center-page">
          <h1>{msg}</h1>
          <p className="lead">招待した人に、新しいリンクを作ってもらってください。</p>
          <Link href="/" className="google-btn">
            ホームへ
          </Link>
        </div>
      </div>
    );
  }

  const until = info?.expiresAt ? formatShortMD(localYmd(info.expiresAt)) : "";

  return (
    <div className="screen">
      <div className="center-page">
        <div>
          {info?.inviterName && <p className="lead">{info.inviterName} さんから招待が届いています</p>}
          <h1>共有スペース「{info?.spaceName}」に参加しますか？</h1>
        </div>

        <ul className="bullets">
          <li>
            「{info?.spaceName}」に入っているタスク（いま{info?.taskCount ?? 0}件）を見て、完了にできます
          </li>
          <li>あなたの個人タスクは、ほかの人には見えません</li>
          <li>あとから自分で抜けられます</li>
        </ul>

        <div className="stack">
          {info?.alreadyMember ? (
            <Link href={`/members/?space=${info.spaceId}`} className="google-btn">
              すでに参加しています。メンバーを見る
            </Link>
          ) : loggedIn ? (
            <button type="button" className="primary-btn" disabled={busy} onClick={join}>
              {busy ? "参加しています…" : "参加する"}
            </button>
          ) : (
            <button
              type="button"
              className="google-btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await signInWithGoogle(`/invite/?t=${encodeURIComponent(token)}&join=1`);
                } catch {
                  setError("ログインを始められませんでした。");
                  setBusy(false);
                }
              }}
            >
              <span aria-hidden="true" className="g-mark">
                G
              </span>
              Googleアカウントで参加する
            </button>
          )}
          <Link href="/" className="text-btn muted" style={{ textAlign: "center", padding: 10 }}>
            参加しない
          </Link>
          {error && <p className="error-text">{error}</p>}
        </div>

        <p className="fine">
          このリンクは{until}まで有効で、1人だけ使えます。心当たりがない招待なら、参加せずに閉じてください。
        </p>
      </div>
    </div>
  );
}
