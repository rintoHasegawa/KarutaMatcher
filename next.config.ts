import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // devcontainer/WSL2 環境で 127.0.0.1 / localhost どちらのホストからでも
  // 開発サーバの内部リソース(フォント/HMR等)にアクセスできるよう許可する。
  // 未設定だと Next dev のクロスオリジン保護が別ホストを 403 でブロックし、
  // クライアントの hydrate が失敗する（本番には影響しない開発時のみの設定）。
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
};

export default nextConfig;
