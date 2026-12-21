"use client";

/**
 * 全画面共通の枠。
 * - 端末に前回のログイン情報があれば、サーバーを待たずにすぐ表示する
 * - 裏でログイン状態を確かめ、ログイン中なら同期を始める
 * - 完了時の「取り消す」トーストを出す
 */
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { checkSession } from "../client/auth";
import { getMeta, type LocalUser } from "../client/db";
import { refreshPushSubscription } from "../client/push";
import { startSync } from "../client/sync";

type AuthState = { phase: "loading" } | { phase: "ready"; user: LocalUser; verified: boolean } | { phase: "signed-out" };

interface ToastData {
  id: number;
  message: string;
  undo?: () => void | Promise<void>;
}

interface ShellCtx {
  auth: AuthState;
  showToast: (message: string, undo?: () => void | Promise<void>) => void;
}

const Ctx = createContext<ShellCtx | null>(null);

export function useShell(): ShellCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("AppShell missing");
  return c;
}

export function useUser(): LocalUser | null {
  const { auth } = useShell();
  return auth.phase === "ready" ? auth.user : null;
}

/** ログインなしで開けるページ */
const PUBLIC_PATHS = ["/login", "/invite"];

function isPublic(path: string) {
  return PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

export function AppShell({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState>({ phase: "loading" });
  const [toast, setToast] = useState<ToastData | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathname = usePathname() ?? "/";
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cached = await getMeta<LocalUser>("user").catch(() => undefined);
      if (cached && !cancelled) setAuth({ phase: "ready", user: cached, verified: false });
      const r = await checkSession();
      if (cancelled) return;
      if (r.status === "ok") {
        setAuth({ phase: "ready", user: r.user, verified: true });
        startSync();
        void refreshPushSubscription();
      } else if (r.status === "signed-out") {
        setAuth(cached ? { phase: "ready", user: cached, verified: false } : { phase: "signed-out" });
        if (cached) setSessionExpired(true);
      } else if (!cached) {
        setAuth({ phase: "signed-out" });
      }
    })();
    // 端末のデータを消されにくくする（ホーム画面に追加すると認められやすい）
    navigator.storage?.persist?.().catch(() => undefined);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (auth.phase === "signed-out" && !isPublic(pathname)) router.replace("/login/");
  }, [auth.phase, pathname, router]);

  const showToast = useCallback((message: string, undo?: () => void | Promise<void>) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, undo });
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, []);

  const hasNav = ["/", "/shopping", "/history", "/members", "/settings"].some(
    (p) => pathname === p || pathname === `${p}/`,
  );

  let body: ReactNode;
  if (isPublic(pathname)) body = children;
  else if (auth.phase === "ready") body = children;
  else body = <div className="screen"><div className="loading">読み込み中…</div></div>;

  return (
    <Ctx.Provider value={{ auth, showToast }}>
      {sessionExpired && auth.phase === "ready" && !isPublic(pathname) && (
        <div className="banner" style={{ maxWidth: 480, margin: "0 auto" }}>
          ログインの期限が切れたため同期を止めています。{" "}
          <a href="/login/">ログインし直す</a>
        </div>
      )}
      {body}
      {toast && (
        <div className={`toast${hasNav ? "" : " no-nav"}`} role="status" key={toast.id}>
          <span>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={async () => {
                const u = toast.undo;
                setToast(null);
                await u?.();
              }}
            >
              取り消す
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
  );
}
