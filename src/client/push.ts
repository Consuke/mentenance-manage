/**
 * Webプッシュの購読（この端末で通知を受け取る設定）。
 * 許可を聞けるのはボタンを押したときだけなので、enablePush は必ずクリックから呼ぶ。
 */
import type { NotifyPrefs } from "../shared/types";
import { onlineApi } from "./sync";

export function isPushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  return navigator.serviceWorker.register("/sw.js");
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function sameKey(sub: PushSubscription, publicKey: string): boolean {
  const k = sub.options.applicationServerKey;
  if (!k) return false;
  const a = new Uint8Array(k);
  const b = b64urlToBytes(publicKey);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

async function sendToServer(sub: PushSubscription) {
  const json = sub.toJSON();
  await onlineApi("/api/push/subscribe", {
    method: "POST",
    body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
  });
}

export async function enablePush(): Promise<void> {
  if (!isPushSupported()) throw new Error("この端末のブラウザは通知に対応していません");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("通知が許可されませんでした。ブラウザやアプリの設定で通知を許可してください");
  const { publicKey } = await onlineApi<{ publicKey: string | null }>("/api/push/config");
  if (!publicKey) throw new Error("サーバーで通知の準備ができていません（VAPIDの鍵が未登録です）");
  const reg = await registration();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, publicKey)) {
    // サーバーの鍵が変わった：作り直す
    await sub.unsubscribe();
    sub = null;
  }
  try {
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey) });
  } catch (e) {
    throw new Error(
      `通知の登録に失敗しました（${e instanceof Error ? e.message : String(e)}）。ホーム画面に追加したアプリから開いているか、通常のタブ（シークレットではない）か確かめてください`,
    );
  }
  await sendToServer(sub);
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  await onlineApi("/api/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint }) }).catch(() => undefined);
}

/**
 * アプリを開くたびに購読情報を送り直す。
 * 購読が更新されても知らせる仕組みが無いブラウザがあるため（iPhoneなど）。
 */
export async function refreshPushSubscription(): Promise<void> {
  if (!isPushSupported() || Notification.permission !== "granted" || !navigator.onLine) return;
  const sub = await currentSubscription();
  if (sub) await sendToServer(sub).catch(() => undefined);
}

export async function loadPrefs(): Promise<NotifyPrefs & { devices: number }> {
  return onlineApi("/api/push/prefs");
}

export async function savePrefs(prefs: NotifyPrefs): Promise<void> {
  await onlineApi("/api/push/prefs", { method: "PUT", body: JSON.stringify(prefs) });
}

export async function sendTestPush(): Promise<{ sent: number; failed: number }> {
  return onlineApi("/api/push/test", { method: "POST" });
}
