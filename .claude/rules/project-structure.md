---
paths: ["src/**", "supabase/**"]
---

# ディレクトリ構造規則 (Directory Structure)

## 基本構成 (Project Structure)

```text
project-root/
├── .devcontainer/          # Dev Container 設定
├── docs/                   # ドキュメント
├── public/                 # 静的ファイル（favicon，画像等）
├── src/
│   ├── app/                # Next.js App Router（ページ・レイアウト）
│   ├── components/         # 共通 UI コンポーネント
│   ├── features/           # 機能単位のモジュール
│   ├── constants/          # 定数定義
│   ├── contexts/           # アプリ全体の状態を管理するコンテキスト
│   ├── hooks/              # 共通カスタムフック
│   ├── lib/                # ライブラリの初期化・ユーティリティ
│   ├── types/              # 共通の型定義
│   └── utils/              # 汎用ユーティリティ関数
├── supabase/               # Supabase 設定・マイグレーション
│   ├── migrations/         # マイグレーションファイル
│   └── seed.sql            # シードデータ
├── .env.example            # 環境変数テンプレート
├── CLAUDE.md               # AI 向けプロジェクト規約
└── package.json
```

## 各ディレクトリの役割 (Directory Roles)

### src/app/

Next.js App Router のルーティング．ページとレイアウトのみを配置する．

```text
src/app/
├── layout.tsx              # ルートレイアウト
├── page.tsx                # トップページ
├── (auth)/                 # 認証関連ページ（グループ）
│   ├── login/
│   └── signup/
└── (dashboard)/            # 認証済みページ（グループ）
    ├── players/
    ├── matches/
    └── settings/
```

- `page.tsx` と `layout.tsx` はできるだけ薄くし，ロジックは `features/` に委ねる

### src/features/

機能単位でまとめるディレクトリ．各機能のコンポーネント・フック・ユーティリティを内包する．

```text
src/features/
├── player-management/
│   ├── components/         # この機能固有のコンポーネント
│   ├── hooks/              # この機能固有のフック
│   └── utils/              # この機能固有のユーティリティ
├── match-decision/
└── match-history/
```

- 他の機能から直接 import しない．共有が必要なものは `src/components/`，`src/hooks/`，`src/utils/` に昇格させる

### src/components/

複数の機能で共有される UI コンポーネント．

```text
src/components/
├── ui/                     # 基本 UI 部品（Button，Input，Card 等）
└── layout/                 # レイアウト部品（Header，Sidebar 等）
```

### src/lib/

外部ライブラリの初期化や設定を配置する．

```text
src/lib/
├── auth/
│   └── session.ts          # 認証セッション取得・ロールチェック
└── supabase/
    ├── client.ts           # ブラウザ用 Supabase クライアント
    ├── server.ts           # サーバー用 Supabase クライアント
    ├── api.ts              # API Route 用 Supabase クライアント（Cookie 対応）
    └── admin.ts            # サービスロール用クライアント（RLS バイパス）
```

### src/contexts/

認証やアプリ全体の状態を管理するコンテキスト．

```text
src/contexts/
├── auth-context.tsx        # 認証セッション（userId, orgId, role）
└── undo-context.tsx        # Undo 状態管理
```

### src/types/

複数の機能で共有される型定義．Supabase CLI で生成した型もここに配置する．

### src/utils/

特定の機能に属さない汎用ユーティリティ関数．

## 配置の判断基準 (Placement Rules)

| 状況 | 配置先 |
| --- | --- |
| 1 つの機能でしか使わない | `src/features/<機能名>/` 内 |
| 複数の機能で共有する | `src/components/`，`src/hooks/`，`src/utils/` |
| Next.js のルーティングに関わる | `src/app/` |
| 外部ライブラリの初期化 | `src/lib/` |
| DB スキーマ・マイグレーション | `supabase/` |

## マイグレーション (Migrations)

- `supabase/migrations/` のファイルは `supabase migration new <名前>` で作る．版（ファイル名の先頭の数字）は作った時刻（UTC の `YYYYMMDDHHMMSS`．秒まで）になる
- 版を手で付けない．特に切りのよい時刻（`20261217000000` 等）は別のブランチと重なりやすい（2026-12-17 に `main` のマイグレーションと版が重なり，CI の `supabase start` で初めて分かった．Issue #234）
- ブランチで足したマイグレーションの版は，`main` の最新の版より新しくする．`main` を取り込んで逆転したら，ブランチ側のファイルを新しい版に改名する（CI と pre-push フックが `scripts/check-migrations.mjs` で検出し，改名のコマンドを表示する）
- `main` に入ったマイグレーションは改名・編集しない（staging・本番に当たっている）．直すときは新しいマイグレーションを足す
- 改名・追加したマイグレーションを手元 DB に当て直すときは `npm run db:sync` を使う（[ENV_04](../../docs/02_ENV/ENV_04_開発コマンド.md)「ワークツリーでの開発」）

## モノレポ構成（一部移行済み）

個人アプリは `apps/personal/` にある．かるた会アプリは直下の `src/` のままで，後で以下の構成へ移行する（[PLAN_01_ビジネスモデル構想](../../docs/03_PLAN/PLAN_01_ビジネスモデル構想.md) で決定済み）．

```text
project-root/
├── apps/
│   ├── club/               # かるた会アプリ（現在の src/ を移行）
│   └── personal/           # 個人アプリ（新規）
├── packages/
│   └── shared/             # 共通コード（型定義，Supabase クライアント，UI 等）
├── supabase/               # DB スキーマ・マイグレーション（一元管理）
├── docs/                   # ドキュメント
└── package.json
```

※ 個人アプリは，移行までの間，かるた会アプリの `src/` を `@/`，自分の `apps/personal/src/` を `@personal/` で参照する（`packages/shared` はまだ無い．[SPEC_03](../../docs/04_SPEC/SPEC_03_個人アプリ.md)「コードの置き方」）．
