import { betterAuth } from "better-auth";
import type { Env } from "./env";

/**
 * Better Auth は「リクエストごとに」作る。
 * D1 のクライアントをリクエストをまたいで使い回すと、Workers では I/O エラーになるため。
 */
export function createAuth(env: Env) {
  const extra = (env.TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return betterAuth({
    database: env.DB,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.BETTER_AUTH_URL, ...extra],
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
      },
    },
    session: {
      // ホーム画面のアプリとして長く使うので、ログイン状態は90日保つ
      expiresIn: 60 * 60 * 24 * 90,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export async function getUserId(auth: Auth, request: Request): Promise<string | null> {
  const s = await auth.api.getSession({ headers: request.headers });
  return s?.user?.id ?? null;
}
