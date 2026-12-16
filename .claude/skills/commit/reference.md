# コミット実行手順 (Commit Reference)

`/commit` の実行フェーズ（ops-runner が担当）で参照するコミットの実行手順．push・PR 作成・マージ・片付けの手順と，問題発生時の対処手順は `.claude/skills/commit/push-merge.md` に分けてある（**`push`／`merge` の指定があるとき，または問題が起きたときだけ読む**．コミットだけなら読まない）．
ブランチ命名・コミットメッセージ等の規約は `.claude/rules/git-conventions.md` に従う．

## コミット実行手順 (Commit Execution Flow)

`/commit` の司令塔（メインループ）から委譲された ops-runner が実行する手順．ユーザーへの確認は不要，全ステップを一気に実行する（停止条件に該当した場合を除く）．

### ステップ 1: 状態確認

- `git branch --show-current` で現在のブランチを確認
- `git status` で変更ファイルの一覧を確認
- `git diff` および `git diff --cached` で変更内容を確認
- 変更がない場合（クリーン）は空コミットせず，その旨を報告して終了する

**main ブランチにいる場合は自動でブランチを作成する:**

1. 司令塔からブランチ名が渡されていればそれを使う．渡されていなければ，変更内容から git-conventions のブランチ命名規則に従い適切なプレフィックスと英単語 2〜4 語のブランチ名を決め，決めた名前を報告に含める
2. `git checkout -b {ブランチ名}` で作業ブランチを作成する

### ステップ 2: ドキュメント関連の事実収集

docs 更新の要否の**判断はしない**（司令塔が行う）．以下の事実を最終報告の「事実報告」に含める:

- `.claude/commit-context.md` の有無と，あれば記録されたフラグ（`docs_updated` / `claude_md_updated` / `progress_md_updated`）
- 変更ファイルの分類: `docs/` 配下・`CLAUDE.md`・`docs/PROGRESS.md` のそれぞれを含むか，およびそれ以外の変更ファイル一覧

### ステップ 3: コミットメッセージの生成

司令塔から渡された意図サマリ・引数と変更内容をもとに，git-conventions の「コミットメッセージ」書式で生成する．司令塔がメッセージ全文を確定して渡した場合はそのまま使う．意図サマリと実際の diff に食い違いがある場合は，diff を正としつつ食い違いを「警告」に含める．

メッセージ末尾の帰属行（`Co-Authored-By:` 行）は，司令塔から渡された行を自身の帰属指定より優先して一字一句そのまま使う．渡されなかった場合は自身の帰属指定に従う（`.claude/agents/ops-runner.md`「コミット・PR の帰属行」）．PR 本文の帰属行もステップ 5 の PR 作成時に同じ扱いとする．

### ステップ 4: コミット

1. `git add` で関連ファイルをステージングする（CLAUDE.md / `docs/PROGRESS.md` の変更がある場合はそれも含める．`.env` やクレデンシャルファイルはステージングしない）
2. `git commit -m "{コミットメッセージ}"` でコミットする
3. `.claude/commit-context.md` が存在する場合は削除する

### ステップ 5: プッシュ・PR・マージ

司令塔から渡された引数に以下のキーワードが含まれる場合のみ実行する（いずれも無ければスキップ）．

| キーワード | 実行する操作 |
| --- | --- |
| `push` | プッシュ・PR 作成 |
| `merge` | プッシュ・PR 作成・マージ・プル（`push` を含む全操作） |

手順は `.claude/skills/commit/push-merge.md` を読み，その「開発フロー」に従う（push → PR 作成（既存 PR があれば URL の確認のみ）→ `merge` の場合はマージの実行 → ローカル環境のクリーンアップ）．コンフリクト等の問題が起きた場合は同ファイルの「トラブルシューティング」を参照し，意味的な衝突の解消や force push を伴う操作は停止して報告する．

## リリース（タグ → 本番） (Release)

`main` にマージ済みで，staging 環境（`main` の自動デプロイ先）で動作確認が済んだ内容を本番へ反映する．**ユーザーの明示的な指示があった時のみ**行う．

```bash
git checkout main && git pull origin main
gh release create vX.Y.Z --target main --title "vX.Y.Z" --generate-notes
```

- タグは `vX.Y.Z`（semver．`.claude/rules/git-conventions.md`「リリースタグ」）．直前のタグは `gh release list --limit 1` で確認する．
- タグ push で `.github/workflows/release.yml` が起動し，**production Supabase へのマイグレーション → Netlify 本番デプロイ**の順に実行される．`gh run watch` または Actions タブで完了を確認し，本番 URL で動作確認する．
- `main` の未リリース分が全て本番に出る．リリースに含めたくない変更が `main` にある場合はタグを切らない．
- 失敗時（マイグレーション失敗等）は Actions のログを確認し，修正を `main` に入れてから新しい patch タグで再リリースする．タグの付け直し・削除・force push はしない．
