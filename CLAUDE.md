# KarutaMatcher

競技かるたの練習会で対戦の組み合わせを自動決定する Web アプリケーション．
Next.js (App Router) + TypeScript + Supabase + Vercel で構成．

## 開発進捗

現在の進捗: ステップ 5（対戦履歴・統計）完了．ステップ 6 に進む．
※ ステップ完了時にここを更新すること．

### 完了済み

- ステップ 1: プロジェクト初期化（Next.js + Tailwind CSS + Dev Container + Docker-in-Docker）
- ステップ 2: ローカル DB 構築（マイグレーション，シードデータ，型定義，`supabase start` 動作確認済み）
- ステップ 3: 選手管理機能（選手の一覧・登録・編集・削除画面，Vitest + Testing Library テスト）
- ステップ 4: 対戦決定機能（参加者選択，固定ペア，参照期間設定，休み選手，アルゴリズム（W1〜W4），対戦案表示・手動変更，確定保存，Vitest テスト）
- ステップ 5: 対戦履歴・統計（履歴閲覧・フィルター，結果記録・編集・削除，統計表示（勝率・直接対決・級別），Vitest テスト）

### 次にやること

- ステップ 6 以降（docs/03_PLAN/PLAN_02_開発ステップ.md を参照）

## 実装の進め方

- 実装は CLI 版 Claude Code で自動実行する．コマンドの実行・コード生成・テストを止めずに進める
- 以下の場合のみ人間の確認を求めて停止する:
  - 外部サービスの設定（コンソール操作，認証設定等）
  - 実機・ブラウザでの動作確認
  - 仕様の判断が必要な場面（設計の選択肢がある場合等）
  - ストアへのアップロード・リリース作業

## 必須ルール（コード実装時）

### Git 運用（GUIDE_04 準拠）

- ブランチ名: `feature/`/`fix/`/`docs/`/`chore/` + 英単語 2〜4 語（kebab-case）
- コミットメッセージ: `[add]`/`[update]`/`[fix]`/`[remove]`/`[clean]` + 日本語
- コミット・push 後は `gh pr create` で PR を作成する

### コーディング（GUIDE_05〜10 準拠）

- 命名規則: 変数・関数は camelCase，型・コンポーネントは PascalCase
- スタイリング: Tailwind CSS
- 定数: `src/constants/` にまとめる（マジックナンバー禁止）
- テスト: Vitest + Testing Library
- 機能実装後は GUIDE_10 のチェックリストを実施する

## ドキュメント

設計・規約に関する情報は docs/ にある．
コードを書く前に関連するファイルを読むこと．

### 01_GUIDE（規約・ルール）

- プロジェクト立ち上げフロー: docs/01_GUIDE/GUIDE_01_プロジェクト立ち上げフロー.md
- ドキュメント作成規約: docs/01_GUIDE/GUIDE_02_ドキュメント作成ガイド.md
- ファイル命名規則: docs/01_GUIDE/GUIDE_03_ファイル命名規則.md
- Git 運用ルール: docs/01_GUIDE/GUIDE_04_Git運用ルール.md
- コーディング規約: docs/01_GUIDE/GUIDE_05_コーディング規約.md
- ディレクトリ構造規則: docs/01_GUIDE/GUIDE_06_ディレクトリ構造規則.md
- テスト方針: docs/01_GUIDE/GUIDE_07_テスト方針.md
- エラーハンドリング方針: docs/01_GUIDE/GUIDE_08_エラーハンドリング方針.md
- リファクタリング方針: docs/01_GUIDE/GUIDE_09_リファクタリング方針.md
- 機能実装完了フロー: docs/01_GUIDE/GUIDE_10_機能実装完了フロー.md

### 02_ENV（環境）

- 技術スタック: docs/02_ENV/ENV_01_技術スタック.md
- 環境構築手順: docs/02_ENV/ENV_02_環境構築手順.md
- 管理者用環境構築手順: docs/02_ENV/ENV_03_管理者用環境構築手順.md

### 03_PLAN（計画）

- 要件定義書: docs/03_PLAN/PLAN_01_要件定義書.md
- 開発ステップ: docs/03_PLAN/PLAN_02_開発ステップ.md

### 04_SPEC（仕様・設計）

- アーキテクチャ設計: docs/04_SPEC/SPEC_01_アーキテクチャ設計.md
- セキュリティ・アクセス設計: docs/04_SPEC/SPEC_02_セキュリティ・アクセス設計.md
