# KarutaMatcher

競技かるたの練習会で対戦の組み合わせを自動決定する Web アプリケーション．
Next.js (App Router) + TypeScript + Supabase + Vercel で構成．

## 開発進捗

最新: 認証を Google OAuth のみに一本化（マジックリンク撤去）＋認証設定のコード管理（config.toml/config push）を整備．次はフェーズ 2（団体戦対応・出欠管理）．
※ 本欄は**最新ステップ 1 行のみ上書き更新**．詳細な進捗履歴（動機・設計判断・失敗パターン）は [docs/PROGRESS.md](docs/PROGRESS.md) に追記する．運用ルールは GUIDE_05「進捗記録の運用ルール（CLAUDE.md / PROGRESS.md）」を参照．

## 必須ルール（コード実装時）

### エージェントチーム（GUIDE_05 準拠）

- 実装は `/implement <タスク>` で開始する（コーディング → テスト → リファクタリング → ドキュメント更新）
- Phase 1 後に人間が動作確認，Phase 2 でテスト失敗時のみ方針判断
- Phase 2 成功後は Phase 3 → Phase 4 まで自動で進む（Phase 4 で更新がある場合のみ確認）
- テスト・リファクタリングをスキップしない

### 手動確認が必要な作業（自分で完了させないこと）

以下は実装完了後にユーザーへ報告し，確認・実施を依頼すること．

- 外部サービスの設定（コンソール操作，セキュリティルール変更等）
- 実機・ブラウザでの動作確認
- ストアへのアップロード・リリース作業

### Git 運用（GUIDE_04 準拠）

- ブランチ名・コミットメッセージの書式は GUIDE_04 に従う
- コミットは `/commit` を使用する（push・PR 作成は `/commit push`）
- **`/commit` はユーザーが明示的に指示した時のみ実行する．Claude が自発的に `/commit` や `git commit` を呼んではならない**（`/implement` 完了後も，案内するだけで自分ではコミットしない）
  - **例外**: `/auto-refactor`（無人運転のリファクタ／ドキュメント整理ループ）はユーザー承認済みの例外として `refactor/` 専用ブランチに自律コミットする．ただし push・PR・マージ・`main` への操作はしない（取り込みは人間が `/commit push` 等で行う）

### コーディング（GUIDE_06〜09 準拠）

- 命名規則: 変数・関数は camelCase，型・コンポーネントは PascalCase
- スタイリング: Tailwind CSS
- 定数: `src/constants/` にまとめる（マジックナンバー禁止）
- テスト: Vitest + Testing Library
- 機能実装後のチェック・ドキュメント更新は GUIDE_05 の Phase 4 に従う

## ドキュメント

設計・規約に関する情報は docs/ にある．
コードを書く前に関連するファイルを読むこと．

### 01_GUIDE（規約・ルール）

- プロジェクト立ち上げフロー: docs/01_GUIDE/GUIDE_01_プロジェクト立ち上げフロー.md
- ドキュメント作成規約: docs/01_GUIDE/GUIDE_02_ドキュメント作成ガイド.md
- ファイル命名規則: docs/01_GUIDE/GUIDE_03_ファイル命名規則.md
- Git 運用ルール: docs/01_GUIDE/GUIDE_04_Git運用ルール.md
- エージェント運用ルール: docs/01_GUIDE/GUIDE_05_エージェント運用ルール.md
- コーディング規約: docs/01_GUIDE/GUIDE_06_コーディング規約.md
- ディレクトリ構造規則: docs/01_GUIDE/GUIDE_07_ディレクトリ構造規則.md
- テスト方針: docs/01_GUIDE/GUIDE_08_テスト方針.md
- エラーハンドリング方針: docs/01_GUIDE/GUIDE_09_エラーハンドリング方針.md

### 02_ENV（環境）

- 技術スタック: docs/02_ENV/ENV_01_技術スタック.md
- 環境構築手順: docs/02_ENV/ENV_02_環境構築手順.md
- 管理者用環境構築手順: docs/02_ENV/ENV_03_管理者用環境構築手順.md

### 03_PLAN（計画）

- ビジネスモデル構想: docs/03_PLAN/PLAN_01_ビジネスモデル構想.md
- 要件定義書: docs/03_PLAN/PLAN_02_要件定義書.md
- 開発ステップ: docs/03_PLAN/PLAN_03_開発ステップ.md

### 04_SPEC（仕様・設計）

- アーキテクチャ設計: docs/04_SPEC/SPEC_01_アーキテクチャ設計.md
- セキュリティ・アクセス設計: docs/04_SPEC/SPEC_02_セキュリティ・アクセス設計.md

### 05_POLICY（方針・ポリシー）

- セキュリティ・品質方針: docs/05_POLICY/POLICY_01_セキュリティ・品質方針.md

### 05_TECH（技術設計）

<!-- 実装フェーズで必要になった時に追加する（立ち上げ時の対象外） -->

### 06_TEST（テスト）

<!-- 実装フェーズで必要になった時に追加する（立ち上げ時の対象外） -->
