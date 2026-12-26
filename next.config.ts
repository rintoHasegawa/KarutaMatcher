import type { NextConfig } from "next";

import { ATTENDANCE_ANSWER_PAGE_PREFIX } from "./src/constants/attendance";

/** 全ルート共通のセキュリティヘッダー */
const SECURITY_HEADERS = [
  // 他のサイトの枠の中に表示させない（クリックジャッキング対策．同意画面・権限の変更を誤って押させない）
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Content-Security-Policy',
    // form-action は入れない: 同意画面のフォームの送信後に AI クライアントの URL へ転送するため，転送先が拒否される．
    // script-src は入れない: Next.js が埋め込むインラインスクリプトに nonce を付ける仕組みが要る
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
];

const nextConfig: NextConfig = {
  // devcontainer/WSL2 環境で 127.0.0.1 / localhost どちらのホストからでも
  // 開発サーバの内部リソース(フォント/HMR等)にアクセスできるよう許可する。
  // 未設定だと Next dev のクロスオリジン保護が別ホストを 403 でブロックし、
  // クライアントの hydrate が失敗する（本番には影響しない開発時のみの設定）。
  allowedDevOrigins: ['127.0.0.1', 'localhost'],

  headers() {
    return [
      { source: '/:path*', headers: SECURITY_HEADERS },
      // 回答用ページは URL 自体が回答の権限になるため，どこにも Referer を送らない（ページの meta と同じ値）．
      // 同じヘッダーは後に書いたものが優先されるので，共通の設定より後に置く
      {
        source: `${ATTENDANCE_ANSWER_PAGE_PREFIX}:path*`,
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },
};

export default nextConfig;
