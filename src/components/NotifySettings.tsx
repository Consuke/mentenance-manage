"use client";

import { useEffect, useState } from "react";
import { currentSubscription, disablePush, enablePush, isPushSupported, loadPrefs, savePrefs, sendTestPush } from "../client/push";
import type { NotifyPrefs, NotifyScope } from "../shared/types";

const HOURS: { value: string; label: string }[] = [
  { value: "6", label: "毎朝 6:00" },
  { value: "7", label: "毎朝 7:00" },
  { value: "8", label: "毎朝 8:00" },
  { value: "12", label: "毎日 12:00" },
  { value: "18", label: "毎晩 18:00" },
  { value: "20", label: "毎晩 20:00" },
  { value: "21", label: "毎晩 21:00" },
  { value: "off", label: "お知らせしない" },
];

const SCOPES: { value: NotifyScope; label: string }[] = [
  { value: "all", label: "個人と共有の全部" },
  { value: "mine", label: "自分が担当のもの（＋個人）だけ" },
  { value: "personal", label: "個人だけ" },
];

type DeviceState = "loading" | "unsupported" | "denied" | "off" | "on";

export function NotifySettings() {
  const [device, setDevice] = useState<DeviceState>("loading");
  const [prefs, setPrefs] = useState<NotifyPrefs | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function refreshDevice() {
    if (!isPushSupported()) return setDevice("unsupported");
    if (Notification.permission === "denied") return setDevice("denied");
    setDevice((await currentSubscription()) && Notification.permission === "granted" ? "on" : "off");
  }

  useEffect(() => {
    void refreshDevice();
    loadPrefs()
      .then((p) => setPrefs({ hour: p.hour, scope: p.scope }))
      .catch(() => setPrefs(null));
  }, []);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ text });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(false);
      await refreshDevice();
    }
  }

  async function change(next: NotifyPrefs) {
    const prev = prefs;
    setPrefs(next);
    await run(async () => {
      try {
        await savePrefs(next);
      } catch (e) {
        setPrefs(prev);
        throw e;
      }
    });
  }

  const statusText = {
    loading: "確認しています…",
    unsupported: "この端末のブラウザは通知に対応していません",
    denied: "通知がブロックされています",
    off: "まだ受け取っていません",
    on: "受け取っています",
  }[device];

  return (
    <div className="stack" style={{ gap: 12 }}>
      <h2>期限のお知らせ</h2>

      <div className="settings-box">
        <div className="inline" style={{ justifyContent: "space-between" }}>
          <div>
            <div className="label">この端末</div>
            <div style={{ fontSize: 14, color: "var(--muted)" }}>{statusText}</div>
          </div>
          {device === "on" ? (
            <button type="button" className="small-btn" disabled={busy} onClick={() => run(async () => (await disablePush(), "この端末への通知を止めました"))}>
              止める
            </button>
          ) : (
            <button
              type="button"
              className="add-btn"
              style={{ border: "none", fontFamily: "inherit" }}
              disabled={busy || device === "unsupported" || device === "loading"}
              onClick={() =>
                run(async () => {
                  await enablePush();
                  if (!prefs) setPrefs({ hour: 7, scope: "all" });
                  return "この端末で通知を受け取れるようになりました";
                })
              }
            >
              通知を受け取る
            </button>
          )}
        </div>
        {device === "denied" && (
          <p className="help">
            Androidは、ホーム画面のアプリのアイコンを長押し →「アプリ情報」→「通知」で許可してから、もう一度開いてください。
          </p>
        )}

        <div className="field">
          <label htmlFor="time" className="label">
            お知らせする時刻
          </label>
          <select
            id="time"
            className="select"
            disabled={!prefs || busy}
            value={prefs ? (prefs.hour == null ? "off" : String(prefs.hour)) : "7"}
            onChange={(e) => prefs && change({ ...prefs, hour: e.target.value === "off" ? null : Number(e.target.value) })}
          >
            {HOURS.map((h) => (
              <option key={h.value} value={h.value}>
                {h.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="which" className="label">
            対象のタスク
          </label>
          <select
            id="which"
            className="select"
            disabled={!prefs || busy}
            value={prefs?.scope ?? "all"}
            onChange={(e) => prefs && change({ ...prefs, scope: e.target.value as NotifyScope })}
          >
            {SCOPES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <p className="help">
          いつから知らせるかは、各タスクの「知らせる」（当日・3日前・7日前）で決まります。期限を過ぎたものは、完了にするまで毎日お知らせします。
          {!prefs && " 時刻と対象は、インターネットにつながっているときに変えられます。"}
        </p>

        {device === "on" && (
          <button
            type="button"
            className="link-row"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await sendTestPush();
                return r.sent > 0 ? "テスト通知を送りました。数秒で届きます" : "送れませんでした。通知を止めてから、もう一度受け取る設定をしてください";
              })
            }
          >
            テスト通知を送る
          </button>
        )}
        {message && <p className={message.error ? "error-text" : "help"}>{message.text}</p>}
      </div>

      <div className="stack-sm" style={{ gap: 6 }}>
        <div style={{ fontSize: 12, color: "var(--muted-2)" }}>届く通知の例</div>
        <div style={{ border: "1px solid #d6d6d6", borderRadius: 10, padding: "10px 12px", display: "flex", gap: 10, alignItems: "flex-start" }}>
          <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: 6, background: "var(--blue)", flex: "none" }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700 }}>期限が近いタスクが3件あります</div>
            <div style={{ fontSize: 13, color: "var(--text-3)" }}>エアコンのフィルター掃除（今日）ほか2件</div>
          </div>
        </div>
      </div>
    </div>
  );
}
