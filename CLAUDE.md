# CLAUDE.md

住まいのメンテ管理アプリ。設計は `docs/design.md`、画面モックは `docs/mock/`（`1-home.html` など）。

## 構成

- `src/app/` … Next.js（App Router）の画面。すべてクライアントコンポーネントで、`next build` で `out/` に静的に書き出す
- `src/client/` … 端末側。`db.ts`（Dexie / IndexedDB）、`actions.ts`（書き込み）、`sync.ts`（裏の同期）、`auth.ts`
- `src/lib/` … 端末とサーバーで共通の関数（日付、次回予定の計算）
- `src/shared/` … 共通の型と、同期で受け取った値の検証
- `src/db/schema.ts` … D1 のテーブル定義（Drizzle）。`npm run db:generate` で `drizzle/` にマイグレーションを作る
- `worker/` … Cloudflare Worker。`/api/*` だけを受ける（同期・スペース・招待・通知・Better Auth）。画面は Static Assets が返す
  - `worker/webpush.ts` … Webプッシュの暗号化（RFC 8291）と VAPID 署名。Web Crypto だけで書く（Node 専用の web-push は使わない）
  - `worker/notify.ts` … 購読と通知設定のAPI、1時間ごとの Cron Trigger（`scheduled`）で送る処理
- `public/sw.js` … Service Worker。画面のオフライン表示と、通知の受信（push / notificationclick）
- `tests/` … Vitest。`tests/fake-d1.ts` は node:sqlite で D1 を真似たもの

## 守ること

- 画面から直接 `fetch` や Server Action を呼ばない。タスク・完了記録・買い物リストの書き込みは必ず `src/client/actions.ts` の関数を通す
  - 例外：スペースの作成・名前変更・削除、メンバーの削除、招待、通知の購読と設定は `onlineApi()` でサーバーを直接呼ぶ（サーバーでしかできないため。オンライン時のみ）
- actions の各関数は、データ本体と outbox を1つの Dexie トランザクションで書く。outbox の各行には一意な `mutationId` を付け、サーバーは受信済みのIDを無視する
- タスクの更新は「変えた項目だけ」を patch に入れる（項目ごとに後から届いたほうが勝つ）。削除は編集に勝つ。完了記録は追記のみで、取り消しは論理削除
- `nextDueOn` はサーバーが `src/lib/schedule.ts` の `computeNextDue` で計算して保存する。端末も同じ関数で計算するが、patch には入れない
- 通し番号 `seq` は、batch の中で `sync_counter` を進めて（`BUMP`）から `(SELECT v FROM sync_counter WHERE id = 1)` を入れる（`worker/util.ts`）
- D1 には途中で判断を挟むトランザクションが無い。読み込みを batch で1回、書き込みを batch で1回にまとめる
- Better Auth（と D1 を使うもの）はリクエストごとに作る。モジュールの外側で使い回さない。利用者のIPは `cf-connecting-ip`
- 権限の確認は「そのスペースのメンバーか」だけ（`assertMember` / `planPush` 内の `isMember`）
- 買い物リストの行は別のスペースへ移動させない（サーバーは spaceId の変更を無視する）。買った人（checkedBy）はサーバーが付ける
- 通知の時刻は日本時間（`jstNow`）。送る対象の選び方は `pickDueTasks`、文面は `buildMessage`（どちらもテストあり）
- 日付だけの値は `YYYY-MM-DD` 文字列。`Date` のローカル時刻で比べない（`src/lib/date.ts` を使う）
- 見た目は `docs/mock/` に合わせる。スタイルは `src/app/globals.css` にまとめてあり、余計なUIライブラリは足さない
- Cloudflare Workers の無料プラン（1回のCPU時間10ミリ秒、Workerのサイズ3MiB）で動くことを前提にする。画面のサーバー描画（SSR）はしない

## コマンド

```sh
npm test            # Vitest
npm run typecheck   # 画面と Worker の型チェック
npm run build       # out/ に画面を書き出す
npm run preview     # build してから wrangler dev（http://localhost:8787）
npm run db:generate # schema.ts を変えたらマイグレーションを作る
npm run vapid       # 通知用の鍵を作る
```
