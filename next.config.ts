import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/**
 * 画面は静的に書き出し（out/）、Cloudflare Workers の Static Assets で配信する。
 * サーバー描画を使わないので、無料プランの CPU 時間（1回10ミリ秒）を画面表示で使わない。
 * 開発中（next dev）だけ、/api/* を wrangler dev（:8787）へ中継する。
 */
const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  skipTrailingSlashRedirect: true,
  images: { unoptimized: true },
  ...(isDev
    ? {
        async rewrites() {
          return [{ source: "/api/:path*", destination: "http://localhost:8787/api/:path*" }];
        },
      }
    : {}),
};

export default config;
