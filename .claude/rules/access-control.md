---
paths: ["supabase/migrations/**", "supabase/tests/**", "src/app/**/route.ts", "src/lib/auth/**", "src/lib/supabase/**", "src/proxy.ts"]
---

# アクセス制御の規約 (Access Control)

画面に出さないだけ・API で止めるだけでは守ったことにならない．publishable key と自分のログインのトークンがあれば，誰でも Supabase（REST・RPC・Realtime）を直接呼べる．**DB だけを見ても仕様どおりの範囲しか読み書きできない**状態を保つ．誰に何を許すかの正本は `docs/04_SPEC/SPEC_02_セキュリティ・アクセス設計.md`「権限ごとの操作範囲」．

## 共通の原則 (Principles)

- 既定は「権限なし」．テーブル・関数を作っただけでは anon・authenticated から使えない．アプリが使う操作だけを明示して許す
- GRANT（どの操作ができるか）と RLS（どの行に対してか）の両方で絞る．アプリの利用者のトークンで使わない操作は GRANT しない
- anon にはテーブルの権限を付けない．ログインしない機能は，API でトークン等を確かめてから service role で読み書きする
- `GRANT ALL`・`GRANT … ON ALL TABLES`・`TO PUBLIC`・`ALTER DEFAULT PRIVILEGES … GRANT` を anon・authenticated に対して書かない
- 許す範囲を決めかねるときは狭い側にする

## テーブルを足すとき (Adding a Table)

1. `ENABLE ROW LEVEL SECURITY`
2. アプリが使う操作だけを `GRANT … TO authenticated`（読ませない列があれば列ごとに付ける）
3. GRANT した操作ごとにポリシーを作る．`TO authenticated` を付け，読み取りは `is_org_member(org_id)`，書き込みは `current_user_role_in(org_id) IN (…)` で仕様のロールに絞る
4. OAuth（AI クライアント）を拒否する RESTRICTIVE ポリシー `oauth_client_no_insert`・`oauth_client_no_update`・`oauth_client_no_delete`．トークン・メールアドレス等の AI に読ませない値があれば `oauth_client_no_select` も
5. `org_id` を持つなら `reject_org_id_change` トリガー．ほかの表を指すときは `(xxx_id, org_id)` の複合外部キーにする（外部キーの検査は RLS を通らず，会を含めないとほかの会の行を指せる）
6. 変更履歴の対象にするか決める（`audit_logs` は viewer も読めるため，秘密の値を持つ表は対象にしない）
7. `supabase/tests/access-matrix.ts` に権限を書き，`access_matrix.test.ts` の `FIXTURES` に総当たり用のテストデータを足す

## 列を足すとき (Adding a Column)

- その表を読める全員に見せてよい値かを確かめる．見せる範囲が違う値は別の表に分ける（RLS は行しか絞れない）

## 関数を足すとき (Adding a Function)

- `SET search_path = ''` を付け，参照はスキーマで修飾する．できるだけ `SECURITY INVOKER` にする
- `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated, service_role` の後，使うロールにだけ GRANT する
- `SECURITY DEFINER` は RLS を通らない．関数の中で所属・ロールを確かめ，書き込むなら最初に `is_oauth_client_request()` を拒否する
- 操作者を引数で受け取る関数は service_role だけに許す
- `supabase/tests/access-matrix.ts` に実行できるロールを書く
- ビューは `security_invoker = true` を付ける

## API ルートを足すとき (Adding a Route)

- 最初に `authenticate(<ロール>)` を呼ぶ．ログインの確認に `supabase.auth.getUser()` を直接使わない（AI クライアントのトークンを見分けられない．`src/lib/auth/` の共通関数を使う）
- クエリは RLS に頼らず `session.orgId` でも絞る（RLS は所属するどの会の行も通す）
- 利用者のトークンのクライアント（`auth.supabase`）を使う．`createAdminClient` は RLS を通らないため，利用者の権限では書けない理由があるときだけ使い，ロールと会を先に確かめる
- `src/app/access-guard.test.ts` の一覧に，メソッドごとのロール（または公開の理由）を書く

## 漏れの検出 (Detection)

次のテストは，実際の DB・コードと一覧が 1 つでも違うと失敗する．**失敗したら一覧を実装に合わせる前に，仕様どおりの権限かを確かめる**．

| テスト | 見るもの |
| --- | --- |
| `supabase/tests/access_matrix.test.ts` | 全テーブル・関数の権限，RLS，ポリシー，既定の権限，立場ごとの読み書きの総当たり |
| `supabase/tests/access_hardening.test.ts` | 実際に通ってしまった操作の再発防止 |
| `supabase/tests/oauth_client_read_only.test.ts` | AI クライアントの書き込みの拒否 |
| `src/app/access-guard.test.ts` | 全 API ルートのロール，service role の使用箇所，ログインの確認方法 |
