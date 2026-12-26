# KarutaMatcher

競技かるたの練習会で，対戦の組み合わせを自動で決定する Web アプリケーション．
過去の対戦履歴と選手の級をもとに組み合わせを決め，対戦結果の記録や成績の集計までをブラウザだけで行える．

## 主な機能 (Features)

- **選手管理**: 選手の登録・編集・削除
- **対戦決定**: 参加者を選ぶと対戦を自動で決定し，手動で調整してから確定・保存できる
- **対戦結果記録**: 対戦の勝敗を記録する
- **統計・分析**: 指定期間内の選手ごとの勝率・出席率・対戦数・特定の相手との対戦成績・級ごとの勝率を表示する
- **対戦履歴閲覧**: 過去の対戦の一覧表示・絞り込み
- **マルチテナント**: 複数のかるた会が 1 つのシステムを共有し，データはかるた会ごとに分離される
- **権限管理**: かるた会マスター・編集メンバー・閲覧メンバーの権限を分ける
- **変更ログ・取り消し**: データ変更を記録し，直近の変更を元に戻せる

今後は団体戦への対応・出欠管理・PWA 対応（PC・スマホへのインストール）を予定している．選手個人が自分の対戦履歴・成績を見る個人アプリ（`apps/personal`）は，最初の版ができていて公開の準備中である（[開発ステップ](docs/03_PLAN/PLAN_03_開発ステップ.md)）．

## 技術スタック (Tech Stack)

| 分類 | 技術 |
| --- | --- |
| フロントエンド + API | Next.js (App Router)，TypeScript，Tailwind CSS |
| データベース・認証 | Supabase（PostgreSQL，Supabase Auth，Row Level Security） |
| ホスティング | Netlify |
| テスト | Vitest，Stryker（ミューテーションテスト），Playwright（ブラウザ検証） |
| 開発環境 | Dev Containers |

詳細は [技術スタック](docs/02_ENV/ENV_01_技術スタック.md) を参照．

## はじめかた (Getting Started)

開発は Dev Container 上で行う．Docker と VSCode（Dev Containers 拡張）を用意し，リポジトリをクローンしてコンテナで開くと，Node.js や Supabase CLI などの必要なツールが自動で導入される．

```bash
cp .env.example .env.local   # 環境変数を設定する（値は環境構築手順を参照）
supabase start               # ローカルの Supabase を起動する
npm run dev                  # 開発サーバーを起動する（http://localhost:3000）
```

手順の詳細は [環境構築手順](docs/02_ENV/ENV_02_環境構築手順.md)，コマンドの一覧は [開発コマンド](docs/02_ENV/ENV_04_開発コマンド.md) を参照．

## ドキュメント (Documentation)

| ドキュメント | 内容 |
| --- | --- |
| [要件定義書](docs/03_PLAN/PLAN_02_要件定義書.md) | 機能・権限・スコープ |
| [開発ステップ](docs/03_PLAN/PLAN_03_開発ステップ.md) | 開発の段階と今後の予定 |
| [アーキテクチャ設計](docs/04_SPEC/SPEC_01_アーキテクチャ設計.md) | 全体構成・DB 設計 |
| [セキュリティ・アクセス設計](docs/04_SPEC/SPEC_02_セキュリティ・アクセス設計.md) | 認証・権限・データ分離 |
| [環境とリリース運用](docs/02_ENV/ENV_05_環境とリリース運用.md) | staging・本番の環境とリリース手順 |

## プライバシーポリシー (Privacy Policy)

[PRIVACY.md](PRIVACY.md)

## ライセンス (License)

[MIT License](LICENSE)
