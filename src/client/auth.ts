import { createAuthClient } from "better-auth/react";
import { clearAllData, db, getMeta, setMeta, type LocalUser } from "./db";
import { stopSync } from "./sync";

export const authClient = createAuthClient();

export async function signInWithGoogle(callbackPath = "/") {
  await authClient.signIn.social({ provider: "google", callbackURL: callbackPath });
}

/**
 * サーバーにログイン状態を確かめる。
 * - "ok": ログイン中（ユーザー情報を端末に保存）
 * - "signed-out": ログインしていない
 * - "unknown": オフラインなどで確かめられない（端末のデータでそのまま使う）
 */
export async function checkSession(): Promise<{ status: "ok"; user: LocalUser } | { status: "signed-out" | "unknown" }> {
  try {
    const res = await fetch("/api/auth/get-session", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return { status: "unknown" };
    const data = (await res.json()) as { user?: { id: string; name: string; email: string; image?: string | null } } | null;
    if (!data?.user) return { status: "signed-out" };
    const user: LocalUser = { id: data.user.id, name: data.user.name, email: data.user.email, image: data.user.image ?? null };
    const prev = await getMeta<string>("userId");
    if (prev && prev !== user.id) {
      // 別のアカウントでログインした：前の人のデータを残さない
      await clearAllData();
    }
    await setMeta("userId", user.id);
    await setMeta("user", user);
    return { status: "ok", user };
  } catch {
    return { status: "unknown" };
  }
}

export async function signOut() {
  stopSync();
  try {
    await authClient.signOut();
  } catch {
    /* オフラインでも端末のデータは消す */
  }
  await clearAllData();
  await db.delete();
  location.href = "/login/";
}
