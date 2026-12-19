import { defineConfig } from "drizzle-kit";

// マイグレーションSQLを drizzle/ に作るだけに使う（適用は wrangler d1 migrations apply）
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
