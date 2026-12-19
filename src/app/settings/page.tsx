"use client";

import { useEffect, useState } from "react";
import { signOut } from "../../client/auth";
import { useSyncState } from "../../client/hooks";
import { syncNow } from "../../client/sync";
import { useUser } from "../../components/AppShell";
import { BottomNav } from "../../components/ui";

const STATUS_LABEL = {
  idle: "同期済み",
  syncing: "同期しています…",
  offline: "オフライン（つながったら送ります）",
  error: "同期に失敗しました（あとで自動でやり直します）",
  unauthorized: "ログインし直してください",
} as const;

export default function SettingsPage() {
  const user = useUser();
  const sync = useSyncState();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [standalone, setStandalone] = useState(false);

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
    setStandalone(
      window.matchMedia("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true,
    );
  }, []);

  const last = sync.lastSyncedAt
    ? new Date(sync.lastSyncedAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="screen">
      <div className="topbar topbar-left">
        <h1 style={{ paddingLeft: 12 }}>設定</h1>
      </div>

      <div className="page">
        <div className="stack" style={{ gap: 12 }}>
          <h2>期限のお知らせ</h2>
          <div className="settings-box">
            <div className="inline" style={{ justifyContent: "space-between" }}>
              <div>
                <div className="label">この端末</div>
                <div style={{ fontSize: 14, color: "var(--muted)" }}>次の版で対応予定です</div>
              </div>
              <button type="button" className="add-btn" style={{ border: "none", fontFamily: "inherit" }} disabled>
                通知を受け取る
              </button>
            </div>
            <p className="help">
              毎朝、期限が近いタスクをWebプッシュでお知らせする機能を準備中です。各タスクの「知らせる」の設定は今のうちに保存しておけます。
            </p>
          </div>
        </div>

        <div className="stack-sm">
          <h2>ホーム画面に追加</h2>
          {standalone ? (
            <p className="help" style={{ fontSize: 13 }}>ホーム画面のアプリとして開いています。</p>
          ) : (
            <div className="callout">
              <b>iPhoneの方へ</b>
              <br />
              Safariの共有ボタンから「ホーム画面に追加」をして、追加したアイコンから開いてください。端末のデータが消されにくくなり、今後の通知も受け取れるようになります（iOS 16.4以降）。
              <br />
              <b>Androidの方へ</b>
              <br />
              Chromeのメニューから「ホーム画面に追加」または「アプリをインストール」を選んでください。
            </div>
          )}
        </div>

        <div className="stack-sm">
          <h2>同期</h2>
          <div className="kv-row">
            <span>状態</span>
            <span className="v">
              {STATUS_LABEL[sync.status]}
              {last && sync.status === "idle" && `（${last}）`}
            </span>
          </div>
          <div className="kv-row">
            <span>まだ送っていない変更</span>
            <span className="v">{sync.pending}件</span>
          </div>
          <div className="kv-row">
            <span>端末のデータの保護</span>
            <span className="v">{persisted == null ? "不明" : persisted ? "消されにくい設定です" : "空き容量が少ないと消えることがあります（サーバーから取り直せます）"}</span>
          </div>
          <button type="button" className="link-row" onClick={() => syncNow()} disabled={sync.status === "syncing"}>
            今すぐ同期する
          </button>
        </div>

        <div className="stack-sm">
          <h2>アカウント</h2>
          <div className="kv-row">
            <span>Googleでログイン中</span>
            <span className="v">{user?.email}</span>
          </div>
          <button
            type="button"
            className="link-row"
            onClick={async () => {
              const msg =
                sync.pending > 0
                  ? `まだ送っていない変更が${sync.pending}件あります。ログアウトすると失われます。ログアウトしますか？`
                  : "ログアウトしますか？この端末に保存したデータは消えます（サーバーには残ります）。";
              if (confirm(msg)) await signOut();
            }}
          >
            ログアウト
          </button>
        </div>
      </div>
      <BottomNav />
    </div>
  );
}
