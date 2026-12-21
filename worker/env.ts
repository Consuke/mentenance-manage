export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** 公開URL（例: https://sumai-mente.example.workers.dev） */
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** Webプッシュの鍵（npm run vapid で作る）。未設定なら通知の機能は使えない */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** 通知の送り主の連絡先（mailto: か https:）。省略時は BETTER_AUTH_URL */
  VAPID_SUBJECT?: string;
  /** カンマ区切りで追加の許可オリジン（開発用） */
  TRUSTED_ORIGINS?: string;
}
