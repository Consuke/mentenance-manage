export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** 公開URL（例: https://sumai-mente.example.workers.dev） */
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** カンマ区切りで追加の許可オリジン（開発用） */
  TRUSTED_ORIGINS?: string;
}
