# 住まいのメンテ

フィルター掃除や交換など、家のメンテナンスの「あれいつやったっけ」を家族で管理するWebアプリ（PWA）です。
設計は [docs/design.md](docs/design.md)、画面モックは [docs/mock/](docs/mock/) にあります。

- 画面は端末内のデータ（IndexedDB）だけで動き、サーバーへの送信は裏で行う「ローカルファースト」
- Googleログイン（Better Auth）、個人スペースと共有スペース、招待リンク
- オフラインでも記録でき、つながったときに同期
- Cloudflare Workers（無料プランで動く構成）＋ D1

## 設計書からの変更点（無料プラン向け）

| 設計書 | この実装 | 理由 |
| --- | --- | --- |
| OpenNext で Next.js を Workers 上で動かす | Next.js を静的に書き出し（`output: "export"`）、Workers の Static Assets で配信。`/api/*` だけを小さな Worker（`worker/`）が受ける | 無料プランは1回のCPU時間が10ミリ秒、Workerのサイズが3MiBまで。画面のサーバー描画をしないので、どちらにも余裕を持って収まる（Workerは gzip で約340KiB）。画面は元々ほぼ端末で描く設計なので、機能は変わらない |
| `/invite/<token>` | `/invite/?t=<token>` | 静的書き出しでは動的なパスが使えないため |
| 通知（Webプッシュ） | 未実装（設定画面に「次の版で対応予定」と表示）。各タスクの「知らせる」設定とテーブル `push_subscriptions` は用意済み | 設計書の MVP の範囲どおり、通知は次の段階 |

有料プラン（月5ドル）に切り替えても、この構成のまま動きます。

---

## コミット後にやること（初回の公開手順）

作業はすべて自分のPCで行います。Node.js 20 以上が必要です。

### 1. リポジトリを手元に用意する

```sh
git clone <このリポジトリのURL>
cd mentenance-manage
git checkout claude/quirky-gauss-eey259   # main にマージ済みなら不要
npm install
```

### 2. Cloudflare にログインして D1 を作る

```sh
npx wrangler login                                   # ブラウザが開くので Cloudflare アカウントで許可
npx wrangler d1 create sumai-mente --location apac   # DB をアジアに作る
```

表示された `database_id` を、`wrangler.jsonc` の `"database_id": "00000000-..."` と置き換えます。
続けて、テーブルを作ります。

```sh
npm run db:migrate:remote
```

### 3. いったん公開して URL を確かめる

```sh
npm run deploy
```

初回は workers.dev のサブドメインを決めるよう聞かれることがあります。
最後に `https://sumai-mente.<あなたのサブドメイン>.workers.dev` のような URL が表示されます。

`wrangler.jsonc` の `vars.BETTER_AUTH_URL` をこの URL（末尾の `/` なし）に書き換えます。

### 4. Google ログインの設定（Google Cloud コンソール）

1. https://console.cloud.google.com/ で新しいプロジェクトを作る（名前は例えば「sumai-mente」）
2. 「APIとサービス」→「OAuth 同意画面」（Google Auth Platform）
   - ユーザーの種類：**外部**
   - アプリ名・サポートメール・デベロッパーの連絡先を入れる
   - スコープは追加しない（既定の email / profile / openid だけ使う）
3. 「認証情報」→「認証情報を作成」→「OAuth クライアント ID」
   - 種類：**ウェブ アプリケーション**
   - 承認済みの JavaScript 生成元：`https://sumai-mente.<サブドメイン>.workers.dev`
   - 承認済みのリダイレクト URI：`https://sumai-mente.<サブドメイン>.workers.dev/api/auth/callback/google`
   - 手元で試すなら、`http://localhost:3000` と `http://localhost:3000/api/auth/callback/google` も足す
4. 表示された **クライアント ID** と **クライアント シークレット** を控える
5. 家族など自分以外もログインできるように、OAuth 同意画面の「対象」で **アプリを公開（本番環境に push）** する
   （名前・メール・プロフィール画像だけを使う範囲なら、通常は審査なしで公開できます。公開しない場合は「テストユーザー」に家族のGmailを追加）

### 5. シークレットを登録してもう一度公開する

```sh
# 32文字以上のランダムな文字列を作る（例）
openssl rand -base64 32

npx wrangler secret put BETTER_AUTH_SECRET    # 上で作った文字列を貼る
npx wrangler secret put GOOGLE_CLIENT_ID      # 4. のクライアント ID
npx wrangler secret put GOOGLE_CLIENT_SECRET  # 4. のクライアント シークレット

npm run deploy
```

### 6. 動作確認

1. スマホで公開URLを開き、Googleでログインする
2. 「メンバー」→「＋ 共有スペースを作る」で「家族」を作る
3. 「招待リンクを作る」→ LINE などで家族に送る → 家族がリンクを開いてGoogleで参加
4. iPhone は Safari の共有ボタン →「ホーム画面に追加」、Android は Chrome のメニュー →「ホーム画面に追加」

うまくいかないときは `npx wrangler tail` でサーバーのログを見られます。

### 7.（任意）GitHub に push したら自動で公開する

Cloudflare ダッシュボード →「Workers & Pages」→ `sumai-mente` →「設定」→「ビルド」で GitHub リポジトリを接続し、

- ビルドコマンド：`npm run build`
- デプロイコマンド：`npx wrangler deploy`

を設定すると、push のたびに公開されます（無料プランでも使えます）。
`database_id` と `BETTER_AUTH_URL` を書き換えた `wrangler.jsonc` はコミットしておいてください（どちらも秘密の値ではありません）。

### 8.（任意）独自ドメイン

ダッシュボードの Worker の「設定」→「ドメインとルート」で追加できます。追加したら `BETTER_AUTH_URL` と Google 側の生成元・リダイレクト URI もそのドメインに変えます。

---

## 無料プランの枠と目安（2026年12月時点）

| 項目 | 無料プランの枠 | このアプリでの使い方 |
| --- | --- | --- |
| Worker へのリクエスト | 1日10万回 | 開いている間は60秒ごと＋操作の約1秒後に同期（1回あたり1〜2リクエスト）。画面のファイルは Static Assets から配信され、この回数に数えられない |
| 1回のCPU時間 | 10ミリ秒 | 画面のサーバー描画をしないので、同期とログインの処理だけ |
| D1 | 1日に読み取り500万行・書き込み10万行、容量5GB | 差分取得は `seq` の索引で引き、触る行を少なく保っている |

家族数人で使う範囲なら無料枠に十分収まる見込みです。利用者が増えたり、毎朝の通知（Cron Trigger）を入れたりしたら、有料プラン（月5ドル）を検討してください。

---

## 開発

```sh
cp .dev.vars.example .dev.vars        # 値を入れる（Google の localhost 用の設定が必要）
npx wrangler d1 migrations apply DB --local

# A) 画面を直しながら（2つのターミナルで。初回は npm run build で out/ を作っておく）
npm run dev:api    # Worker（http://localhost:8787）
npm run dev        # Next.js（http://localhost:3000）。/api/* は 8787 へ中継される

# B) 本番に近い形で
npm run preview    # build してから wrangler dev（http://localhost:8787）
```

A) のときは `.dev.vars` の `BETTER_AUTH_URL=http://localhost:3000` にします。

```sh
npm test           # 次回予定の計算、同期（競合・権限・再送・共有）のテスト
npm run typecheck
```

テーブルを変えたら `src/db/schema.ts` を直して `npm run db:generate`、`npm run db:migrate:local` / `db:migrate:remote` で反映します。
