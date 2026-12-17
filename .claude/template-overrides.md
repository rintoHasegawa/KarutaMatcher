# テンプレート改変台帳 (Template Overrides)

本ファイルは，テンプレート（programming-template）由来のファイルのうち，**このプロジェクトの都合で意図的に変更したもの**を記録する台帳である．`/sync-template` は本台帳を読み，登録されたファイルをテンプレート版で盲目的に上書きせず，方針に従って処理する．
記録の運用ルールは `.claude/rules/template-customization.md` を参照（対象ファイル編集時に自動ロードされる）．

## 記録ルール (How to Record)

- 1 行 = 1 ファイル．パスはリポジトリルートからの相対パスをバッククォートで囲む．末尾を `/` にするとそのディレクトリ配下すべてが対象になる（例: `` `.claude/skills/implement/` ``）
- 方針は次の 3 つから選ぶ
  - `keep`: テンプレート側の変更を取り込まない．テンプレート側に変更があれば通知のみ行う
  - `merge`: テンプレート側の差分（前回同期版 → 最新）だけを 3-way マージで取り込み，プロジェクトの改変は保持する（既定の推奨）
  - `ask`: 同期のたびに差分を見せて，上書き／マージ／スキップを選ぶ
- 理由には「なぜテンプレートと変えたか」を書く（次回同期時に判断の根拠になる）
- テンプレートに追従する（改変をやめる）ときは行を削除する．次回 `/sync-template` でテンプレート版に上書きされる
- 表のパス列・方針列の書式は崩さない（`/sync-template` が機械的に読む）．「台帳」節以外の表や，コードブロック内の行は読まれない

## 台帳 (Overrides)

| ファイル | 方針 | 理由 | 記録日 |
| --- | --- | --- | --- |
| `.claude/rules/git-conventions.md` | merge | trunk-based 運用のため `main` を「staging 環境へ自動デプロイされる唯一の長期ブランチ」と定義し，本番リリースをタグ（`vX.Y.Z`）で行う旨（タグの作成はプロジェクト独自の `/deploy-prod` で行う）と「リリースタグ」節を追記している．また「ワークツリー」の「作り方」に，開発サーバーの起動はプロジェクトの `ENV_04`「ワークツリーでの開発サーバー」（ポート範囲・共有のローカル Supabase）に従う旨の案内を追加している（#240） | 2026-12-17 |
| `.claude/skills/commit/reference.md` | merge | 本番リリースはプロジェクト独自の `/deploy-prod`（`gh release create vX.Y.Z` → `release.yml` が本番マイグレーション＋Netlify 本番デプロイ）で行うことを案内する「リリース（タグ → 本番）」節を追加している | 2026-12-17 |
| `.claude/skills/verify/SKILL.md` | merge | 検証の層（L1 ローカル / L3 staging）を定義し，引数 `staging` / `staging full` と staging 検証（対象コミットの決め方・差分からの絞り込みルール・委譲・結果の中継）の節を追加している | 2026-09-18 |
| `.claude/skills/implement/SKILL.md` | merge | Phase 1b の委譲文に「報告の末尾に『staging で再確認すべき項目』を列挙すること」を追加している（L3 検証の入力にする） | 2026-09-18 |
| `.claude/skills/commit/SKILL.md` | merge | `merge` 完了時の報告に「staging 検証（`/verify staging`）を今走らせますか？」の 1 行を追加している（自動では走らせない） | 2026-09-18 |
| `.claude/skills/commit/push-merge.md` | merge | `main` のルールセットで CI を必須にしたため，マージの前に `gh pr checks --watch` で CI の完了を待つ手順を追加している | 2026-12-16 |

## 記入例 (Example)

```markdown
| ファイル | 方針 | 理由 | 記録日 |
| --- | --- | --- | --- |
| `.claude/skills/implement/SKILL.md` | merge | Phase 2 で E2E テストの実行も必須にしている | 2026-08-21 |
| `.claude/rules/markdown-style.md` | keep | 社内規約に合わせて句読点を「、。」に変更した | 2026-08-21 |
| `.claude/agents/` | ask | モデル指定を全エージェントで変更している．テンプレ側の変更は都度判断する | 2026-08-21 |
```
