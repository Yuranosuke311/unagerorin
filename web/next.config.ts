import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const securityHeaders = [
  // iframe への埋め込みを禁止（クリックジャッキング対策）
  { key: "X-Frame-Options", value: "DENY" },
  // ブラウザによる Content-Type の自動判定を禁止
  { key: "X-Content-Type-Options", value: "nosniff" },
  // 外部リンク遷移時に URL 全体を referrer として送らない
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // カメラ・マイク・位置情報などの不要な API を無効化
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // HTTPS 以外での接続を 2 年間禁止（サブドメイン含む）
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // Content Security Policy
  // - default: 自サイトのみ
  // - script: Next.js の inline script 許可 + unsafe-eval（開発時）
  // - style/font: next/font がビルド時にフォントを自サイトへ取り込むので外部は不要
  // - img: YouTube サムネイル許可
  // - connect: 検索は /api/search 経由なので自サイトのみ（Supabase へは直接つながない）
  // - object/base/form: プラグイン埋め込み・<base> 差し替え・外部への form 送信を禁止
  // - frame-ancestors: iframe 埋め込みを全面禁止（X-Frame-Options の補完）
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // 開発時のみ unsafe-eval を許可（React DevTools が eval() を使用するため）
      // 本番（Vercel）では React は eval() を使わないため除外
      `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "img-src 'self' data: https://i.ytimg.com",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  // レスポンスヘッダーから "X-Powered-By: Next.js" を外す
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
