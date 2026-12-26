# セキュリティ・アクセス設計 (Security & Access Design)

## 権限モデル (Role Model)

### 権限の段階

| 権限 | ロール値 | 説明 |
| --- | --- | --- |
| サービス管理者 | `admin` | システム全体の管理者 |
| かるた会マスター | `master` | かるた会の管理者（最初の 1 人はかるた会を作るときに運営が登録する．複数人にできる） |
| 編集メンバー | `editor` | マスターから権限を付与されたメンバー |
| 閲覧メンバー | `viewer` | 閲覧のみ |

> ロールは**かるた会ごと**に `memberships` テーブルで保持する（[テーブル設計](#テーブル設計-database-schema) 参照）．同一ユーザーが会 A では master，会 B では viewer のように，所属するかるた会ごとに異なるロールを持てる．

### 権限ごとの操作範囲

| 操作 | admin | master | editor | viewer |
| --- | --- | --- | --- | --- |
| かるた会の新規作成・最初のマスターの登録（運営がスクリプトで行う．下記「かるた会の作成」） | - | - | - | - |
| データの完全復元 | o | - | - | - |
| メンバーの一覧（メールアドレス・権限）の閲覧，招待・権限管理・選手との結びつけ | o | o | - | - |
| かるた会の設定変更（ソート順・区分テンプレートの選択・変更・削除） | o | o | - | - |
| 区分の追加・編集・削除・並べ替え | o | o | o | - |
| 変更履歴の閲覧 | o | o | o | o |
| 変更履歴からの復元（操作を選んで戻す・日時を指定して戻す） | o | o | - | - |
| 選手の登録（まとめて登録を含む）・編集（状態の一括切り替えを含む）・削除 | o | o | o | - |
| 対戦の決定・記録（団体戦の作成・変更・解除を含む） | o | o | o | - |
| 選手一覧・対戦履歴・統計の閲覧 | o | o | o | o |
| 出欠表の閲覧 | o | o | o | o |
| 出欠表の取り込み直し（対戦決定の画面を開いたときの自動の取り込みを含む） | o | o | o | - |
| 出欠表の登録・削除（調整さんの出欠表の登録，アプリの出欠表の作成・編集） | o | o | - | - |
| アプリの出欠表の回答用 URL の表示・コピー | o | o | o | - |
| アプリの出欠表の回答用 URL の作り直し・回答の修正・削除 | o | o | - | - |
| アプリの出欠表への回答（回答用 URL を知っている人なら，ログインしていない人を含め誰でも．下記「出欠の回答用 URL（ログインしない回答）」） | o | o | o | o |

> API はハンドラー内で上表と同じ範囲にロールを絞り，範囲外のロールには 403 を返す（`src/lib/auth/roles.ts` の定数で指定する．メンバー管理は `MANAGE_ROLES`，かるた会の設定変更と変更履歴からの復元は `ORG_SETTINGS_ROLES`，選手・対戦・区分の変更は `WRITE_ROLES`）．かるた会の設定変更（`PATCH /api/sort-settings`・`POST /api/grade-templates/apply`・`DELETE /api/grade-templates`）は `organizations` の更新を伴い，その RLS（`org_update`）が admin / master に限られるため，API も master 以上に揃える（editor を通すと RLS で 0 行更新になり，反映されないまま成功を返していた．Issue #163）．`organizations` の更新が 0 行だった場合も成功を返さず 500 とする．
>
> 設定画面は同じ範囲で操作を出し分ける．editor には区分の追加・編集・削除・並べ替えのみを出し，テンプレートの選択・変更・削除とソート順の並べ替えは出さない．editor は自分では設定できないため，テンプレート未設定の会では「区分が設定されていません。」に続けて「区分のテンプレートはマスターが設定できます。」を，ソート順設定では「ソート順はマスターが変更できます。」を表示する（viewer には案内文を出さない）．

### 権限を守る仕組み

画面に出さない・API で止めるだけでは，利用者が自分のトークンで Supabase の REST API を直接呼ぶと迂回できる．そのため，上表の範囲を次の 3 層で守る．

| 層 | 守り方 |
| --- | --- |
| DB の権限（GRANT） | 既定は「権限なし」．アプリが利用者のトークンで使う操作だけを表ごとに authenticated へ付ける（`20261225154126_access_least_privilege.sql`）．anon にはテーブルの権限を付けない |
| DB の RLS・制約 | どの会の・どのロールの人が読み書きできるかをポリシーで絞る．行の会の付け替えはトリガー，ほかの会の選手の参照は複合外部キーで拒否する |
| API | `authenticate(<ロール>)` でロールを，`session.orgId` で対象の会を確かめる |

- 付けていない操作は，0 行ではなく権限エラー（`42501`）になる．例: editor・master による選手の物理削除（アプリは論理削除だけ），出欠の候補・回答の直接の追加・変更（service role の関数だけが行う），`users`・`mcp_*` の読み書き
- 今後足すテーブル・関数も，明示して GRANT するまで anon・authenticated から使えない（`ALTER DEFAULT PRIVILEGES`）
- 誰に何を許すかの一覧は `supabase/tests/access-matrix.ts`（DB）と `src/app/access-guard.test.ts`（API ルート）に書く．実際の DB・コードと 1 つでも違うと CI が失敗するため，権限を決めないまま機能を足せない．足すときの手順は `.claude/rules/access-control.md`
- 例外（受け入れているもの）: `players` 等の `updated_by` は利用者が別の人の ID を書ける．画面にも権限の判定にも使っておらず，操作者の記録は `audit_logs`（`auth.uid()` から決める）が正本である

### 運用ルール

- かるた会の新規作成と最初のマスターの登録は**運営だけ**が行う（下記「かるた会の作成」）．1 ユーザーが複数のかるた会に所属できる
- ログイン後はかるた会一覧（`/organizations`）から対象のかるた会を選んで入る．所属が 0 件なら，マスターへの招待の依頼と，運営への連絡（新しく会を始めたい場合）を案内する
- マスターが編集権限を持つメンバーを招待・管理する（下記「メンバーの招待」）
- master は 1 つのかるた会に複数人いてよい．master / admin は，アプリからほかのメンバーを master にすること・master を editor / viewer に戻すことができる（下記「マスターの昇格・降格」）．admin の行はアプリから変更・削除できず，admin への昇格もできない
- メンバーと選手の結びつけは master / admin が設定する．相手は editor / viewer と自分自身に限る（下記「ログインユーザーと選手の結びつけ」）
- メンバーをかるた会から外す操作は，そのかるた会の所属（`memberships` 行）のみを解除する．認証アカウント本体や他かるた会の所属には影響しない

### かるた会の作成

生徒・子供が誤ってかるた会をたくさん作るのを防ぐため，アプリの利用者はロールに関わらずかるた会を作れない．

- 運営が手元のスクリプト（`npm run org:create`．`scripts/create-org.mjs`．使い方は [ENV_04](../02_ENV/ENV_04_開発コマンド.md)「かるた会の作成」）で，会の名前とマスターのメールアドレスを指定して作る．マスターになる人は，先に一度アプリに Google ログインしておく
- アプリに会をまたぐ「運営」を表すロールは無い（`memberships.role` の `admin` もかるた会ごと）．運営かどうかは，service role のキーを持っているかで決まる
- 画面に作成の操作は無く，`POST /api/organizations` は未ログインなら 401，ログイン済みなら常に 403 を返して何も書き込まない
- Supabase の REST API から直接作ることもできない．`organizations`・`memberships` に INSERT の権限もポリシーも無いため，anon・authenticated からの INSERT は常に拒否される．この 2 つの表に行を足す `SECURITY DEFINER` 関数も無い（変更履歴の復元は，`organizations` の追加・削除と `memberships` を対象にしない）
- 変更履歴には，マスターの登録が操作者なし（「システム」）として残る（会の作成自体は記録の対象外）

### メンバーの招待

`POST /api/members`（master / admin のみ）で，メールアドレス・権限（editor / viewer）・選手を指定してメンバーを追加する．

- 未登録のメールアドレス: 認証ユーザーを作って招待メールを送り，所属させる
- 登録済み（メールアドレスを確認済み）の人: 招待メールは送らず，そのまま所属させる．画面には「メンバーに追加しました」と出す
- 招待済みでまだ一度もログインしていない人（別のかるた会の招待等）: 招待メールを送り直し，所属させる
- 既にそのかるた会のメンバーなら 409 で拒否し，権限・選手を上書きしない
- 登録済みかは，メールアドレスの大文字小文字を区別せずに全ユーザーから探す
- 所属の登録に失敗したとき，認証ユーザーを削除するのは**今回の招待で新しく作った場合だけ**とする．前からいる人のアカウントは他のかるた会でも使われるため，削除しない
  - 新しく作った場合でも，既にどこかのかるた会に所属している（ほぼ同時に別の招待を受けた等），または所属の有無を確かめられないときは削除しない
- 招待メールを送ったときの記録（`invitations`）は，招待した本人（admin / master）だけが追加できる．RLS の INSERT は `invited_by` が本人の ID のときだけ許し，UPDATE・DELETE を許可するポリシーは無い（authenticated からは常に拒否される）
  - 読めるのは，その会の admin / master だけである（招待先のメールアドレスを含むため．Issue #370）．招待トークン（`token` 列）は列の権限で塞ぎ，admin / master を含め Data API からは誰も読めない（`select=*` は権限エラーになるので，列を指定して読む）．anon には SELECT の権限自体を付けない．service_role は全列を読める
  - 記録の追加に失敗しても，招待と所属の登録は済んでいるため成功として返し，サーバーのログにエラーの code と message だけを残す（招待先のメールアドレスは書かない）
- 探した直後に別の操作で登録され，招待がエラーになったときは 409 を返し，もう一度「招待する」を押すよう案内する（次は登録済みの人として追加される）

### マスターの昇格・降格

マスターの役割を複数人で分担でき，間違えてマスターにした場合もアプリ内で戻せるようにする．master / admin が `PATCH /api/members/[id]` の `role`（master / editor / viewer）で行う．

- 昇格した人は，昇格させた人を含むほかの master の権限を変えられる（画面では確認に明記する）
- master が 0 人になる変更は 409 で拒否する．master が自分から降りられるのも，ほかに master がいるときだけである．admin は master の人数に数えない
- master は直接削除できない（`DELETE /api/members/[id]` は 403）．先に editor / viewer へ降格してから削除する．自分自身の削除は 400
- admin の権限は，本人を含め誰もアプリから変更・削除できない（403）．admin への変更は 400
- 招待で付けられる権限は editor / viewer だけである
- 画面は，見えていた変更前の権限を `currentRole` で添える（省略可．権限の値でなければ 400）．今の権限と違えば何も変えずに 409 とする．一覧が古いまま，master になった人を editor のつもりで確認なしに降格するのを防ぐためである．照合は API が DB 関数を呼ぶ直前に行い，その間の一瞬のすれ違いは許容する（0 人の防止には影響しない）．相手がメンバーでない・admin のときの応答（404・403）は変わらない
- 確認と更新は DB 関数 `change_member_role` の 1 回の呼び出し（1 トランザクション）で行う（`20261223020000_change_member_role.sql`）
  - 会の行（`organizations`）をロックして，同じ会の権限の変更を順番に処理する．2 人の master が同時に降格し合った・同時に降りた場合も，後の変更は先の変更の結果を見て拒否される．待つ間に操作した人が降格されていれば 403 とする
  - `SECURITY INVOKER`・`search_path` は空で，EXECUTE は service_role だけに付ける（操作者を引数で受け取るため，authenticated からは呼ばせない）．`memberships` に authenticated 向けの書き込みポリシーが無いことは変わらない
  - 0 人の防止はトリガーにしない．かるた会・ユーザーの削除に伴う所属の連鎖削除を妨げないためである（master のアカウント自体を削除した場合は 0 人になりうる）
- 変更は，操作した人の操作として変更履歴に残る

### マルチテナント（多対多）と「アクティブなかるた会」

- ユーザーとかるた会は `memberships` テーブルによる**多対多**．1 ユーザーが複数のかるた会に所属し，かるた会ごとに異なるロールを持つ
- 「今どのかるた会を操作しているか（アクティブ org）」は **URL パス**で表現する（`/o/[orgId]/...`）．DB やセッションに可変状態を持たせないため，別タブで別のかるた会を同時に開ける・ブックマークできる
- 画面（Server Component）は URL の `orgId` から，API（Route Handler）はクライアントが付与する `x-org-id` ヘッダから対象かるた会を解決し，いずれも `memberships` で所属を検証する
- ID 指定の取得・更新・削除（`/api/players/[id]` 等）も，クエリを対象かるた会で絞り込む（`org_id` を持つテーブルは `org_id`，持たない `grade_options` は対象かるた会のテンプレートの `template_id`）．RLS は所属するどのかるた会の行も通すため，RLS だけに頼ると別の会の ID を指定して読み書きできてしまう．別の会の行は存在を明かさないよう「見つからない」として 404 を返し，更新・削除で対象が 0 件のとき，パスの ID が UUID の形でないときも 404 とする．RLS を通らない admin client で `memberships` を操作するメンバーの権限変更・削除（`/api/members/[id]`）も同じく，対象かるた会の `org_id` で絞り込み，対象が 0 件・パスのユーザー ID が UUID の形でないときは 404 とする
- 行の `org_id` は後から変えられない（トリガー `reject_org_id_change`．service role にも効く）．対戦（`player1_id`・`player2_id`・`winner_id`）・休み・出欠の回答が指す選手は，DB でも `(選手の ID, org_id)` → `players (id, org_id)` の複合外部キーで同じ会に限る
- 入力で受け取る参照 ID（対戦・休みの選手 ID，選手の区分 ID）も，対象かるた会のものかを書き込みより前に検証し，違えば（参照 ID が UUID の形でない場合も含む）400（「選手の指定が不正です」「区分の指定が不正です」）を返して何も書き込まない．RLS は所属するどのかるた会の行も通すため，検証しないと別の会の選手・区分を参照する行が作られる．選手は対象かるた会の `org_id` で，区分は対象かるた会のテンプレートの `template_id` で確かめる．新しく作る対戦・休み（`POST /api/matches`・`PUT /api/match-rests`）は削除されていない選手に限る．既存の対戦の更新（`PUT /api/matches/pairings` の選手の変更，`PUT /api/matches/results` の勝者）は，後から削除された選手を含む対戦の入れ替え・結果の再保存があるため，削除済みの選手も許す．区分 ID が null・空のときは未設定として扱う
- 団体戦にまとめるペア（`POST /api/team-matches`・`PUT /api/team-matches/[id]` の `matchIds`）も，書き込みより前に対象かるた会の対戦であること・同じ日・同じ試合番号であること・他の団体戦に入っていないことを確かめ，違えば 400 を返す．DB 側でも `matches (team_match_id, org_id, date)` → `team_matches (id, org_id, date)` の複合外部キーで，他の会・別の日の団体戦を指せないようにしている（外部キーの検査は RLS を通らないため）
  - 対戦の結果・組み合わせの保存（`PUT /api/matches/results`・`PUT /api/matches/pairings`）と団体戦の変更は，見ていた内容との比較と書き込みを DB 関数 `save_match_results`・`save_match_pairings`・`update_team_match_if_unchanged` の 1 トランザクションで行う（Issue #258）．`SECURITY INVOKER`・`search_path` は空で RLS がそのまま効き，EXECUTE は authenticated だけに付ける．対象は引数のかるた会で絞り，AI クライアントのトークンでは書けない
  - 団体戦の作成（`POST /api/team-matches`）と変更（`PUT /api/team-matches/[id]`．チーム名とペアの置き換え）の書き込みは，DB 関数 `create_team_match`・`update_team_match` の 1 回の呼び出し（1 トランザクション）で行い，途中で失敗しても一部だけ変わった状態を残さない（Issue #227）．`SECURITY INVOKER`・`search_path` は空で，API は利用者の JWT（`createApiClient`）で呼ぶため `team_matches`・`matches` の RLS がそのまま効く．関数内の書き込みはすべて引数のかるた会（`org_id`）で絞る．API の検証の後にペアが他の操作で変わった（別の団体戦に入れられた・削除された）ときは，書き込んだ件数の食い違いで気付いて全体を取り消し 409 を返す．EXECUTE は authenticated・service_role だけ（`PUBLIC`・anon からは取り上げる）．1 回の呼び出しの変更は，リクエストの `x-audit-operation` で変更履歴の 1 操作にまとまる
- かるた会が使う区分テンプレート（`organizations.grade_template_id`）に設定できるのは，未設定（NULL）・共有のテンプレート（`org_id` が NULL）・自分の会のテンプレートだけである．PostgREST からの直接の書き込みや service_role にも効くよう，DB のトリガー `organizations_check_grade_template` で確かめる（`20261225075056_check_grade_template_owner.sql`．Issue #411）
  - 存在しない ID とほかの会の ID は同じエラー（外部キー違反のコード `23503`）で拒否し，存在を明かさない．値が変わらない更新は確かめない（名前・ソート順の変更を妨げない）
  - 設定した後で同じ状態を作れないよう，テンプレートの会（`grade_templates.org_id`）の付け替えはトリガー `grade_templates_reject_org_change` で常に拒否する
  - AI 連携の選手の登録・編集（`mcp_validate_player`・`mcp_player_json`）は，会の参照先や選手の区分がほかの会のものなら未設定と同じに扱い，区分名を返さない
- 選手の区分（`players.grade_option_id`）に設定できるのも，未設定（NULL）・共有のテンプレートの区分・自分の会のテンプレートの区分だけである．DB のトリガー `players_check_grade_option` で確かめる（`20261225131457_check_player_grade_option_owner.sql`．Issue #421）
  - 存在しない ID とほかの会の ID は同じエラー（`23503`）で拒否する．トリガーは RLS の検査より先に動くため，会のメンバーでない人には区分によらず同じエラーを返す．区分も会も変わらない更新は確かめない
  - 会が今使っているテンプレートの区分かどうかは，DB では確かめず API で確かめる（適用の途中や変更履歴の復元では，会の参照と選手の区分が別々に変わるため）
  - 設定した後で同じ状態を作れないよう，区分のテンプレート（`grade_options.template_id`）の付け替えはトリガー `grade_options_reject_template_change` で常に拒否する
- RLS は「そのユーザーが対象かるた会のメンバーか」で判定する．ヘルパー関数 `is_org_member(org_id)`（SELECT 用）／ `current_user_role_in(org_id)`（WRITE 用のロール判定）を用いる
  - 2 関数は `SECURITY DEFINER`（`memberships` の RLS を通らずに所属を引くため）で，`search_path` は空に固定し，本文の参照はすべてスキーマ修飾する．EXECUTE は authenticated と service_role だけに付け，`PUBLIC`・anon からは取り上げている（Issue #267）
  - 2 関数を使う RLS ポリシーは対象ロールを `authenticated` に限る（`TO authenticated`）．anon にはテーブルの権限も付けていないため，未ログインのリクエストは読み書きとも権限エラー（`42501`）になる．どの会にも属さない共通の区分テンプレート（`grade_templates`・`grade_options` の `org_id IS NULL` の行）も，読めるのはログイン済みのユーザーだけである．ポリシーを追加するときも `TO authenticated` を付ける（付けないと対象が `public` になる）．付け忘れは `supabase/tests/org_helper_functions.test.ts` が public スキーマの全ポリシーから検出する（出欠の 3 テーブル `attendance_sheets`・`attendance_choices`・`attendance_responses` は付け忘れていたため後から揃えた．Issue #285）

### 認証不要な公開エンドポイント

API ルートは原則としてハンドラー内で認証（`requireAuth`）と `x-org-id` による所属検証を行う．例外は次のとおりで，追加する場合は本節に記載する．

| エンドポイント | 用途 | 返す情報 |
| --- | --- | --- |
| `GET /api/health` | デプロイの反映確認（ブラウザ検証ランナーが staging の反映を待つ目印，リリースのワークフローが本番への反映を確かめる目印．ENV_04「ブラウザ検証」） | `commit`（`APP_COMMIT_SHA`．無ければ `null`）と `env`（`APP_ENV`．無ければ `local`）のみ．どちらも GitHub Actions がデプロイ時に Netlify CLI の `--env` で渡す（ホスティング固有の変数に依存しない）．秘密情報・設定値・DB の内容は返さない |
| `POST /api/mcp`（`GET`・`DELETE` を含む） | MCP サーバー（AI 連携．読み取り系のツールと，連携ごとに許可したときだけ書ける結果の記録・選手の登録と編集・組み合わせの下書きのツール）．**既定で無効**（環境変数 `MCP_ENABLED` が `true` のときだけ有効．無効なら 404） | Cookie ではなく `Authorization: Bearer`（Supabase Auth の OAuth 2.1 サーバーが発行したアクセストークン）で認証する．トークンが無い・不正なら 401 と `WWW-Authenticate`（`resource_metadata` に保護リソースのメタデータの URL）．連携が解除されていれば 401，利用者ごとの回数の上限（60 回/分・1,000 回/日）に達していれば 429．所属の検証は `x-org-id` ではなくツールの引数のかるた会 ID で行う（下記） |
| `GET /api/attendance-answer/[token]`・`POST /api/attendance-answer/[token]` | 出欠の回答用 URL（Issue #274）．アカウントを持たないメンバーが出欠を回答する．アプリで初めての**ログインしない書き込み**．トークンの扱い・入力の検証は下記「出欠の回答用 URL（ログインしない回答）」 | GET: かるた会名・出欠表の名前・候補・全員の回答（名前・○△×・コメント）・選手の名前（削除されていない選手．読み・区分・級は返さない）．POST: 1 人分の回答を保存して `{ success: true }`．トークンが形違い・未発行・作り直し前・アプリの出欠表でないときは 404．`Cache-Control: no-store` |
| `GET /api/organizations`・`POST /api/organizations` | 会を選ぶ前の画面で使うため，`x-org-id` による所属検証は無い．**ログインは必須**（未ログインは 401） | GET: 自分が所属するかるた会の ID・名前・自分のロール．POST: 常に 403（上記「かるた会の作成」） |
| `GET /auth/callback`・`GET /llms.txt`・`POST /oauth/consent/decision` | ログインの戻り先・AI 向けの使い方ガイド・同意の決定（`decision` は**ログインと同一オリジンが必須**）．詳細は下記の本文 | 利用者のデータは返さない |
| `GET /.well-known/oauth-protected-resource`（と `/.well-known/oauth-protected-resource/api/mcp`） | 保護リソースのメタデータ（RFC 9728）．AI クライアントが MCP サーバーの認可サーバーを知るために読む．**既定で無効**（`MCP_ENABLED` が `true` でなければ 404） | `resource`（MCP サーバーの URL）・`authorization_servers`（Supabase Auth の URL `<SUPABASE_URL>/auth/v1`）・`resource_name` のみ．CORS を許可する（`OPTIONS` にも応答する） |

Supabase の Data API（PostgREST）の RPC のうち，未ログイン（anon ロール．publishable key だけ）で呼べるのは次の 1 つと，自分のトークンの種類を返すだけの `is_oauth_client_request`（RLS のポリシーが使う）だけである．`public` に作った関数は，明示して EXECUTE を付けるまで anon・authenticated からは呼べない（`20261225154126_access_least_privilege.sql`．以前は既定で呼べた）．必要なロールにだけ付け，`supabase/tests/access-matrix.ts` に書く（「変更履歴の DB 関数の権限」「マルチテナント」の所属判定ヘルパーも参照）．

| RPC | 用途 | 返す情報 |
| --- | --- | --- |
| `POST /rest/v1/rpc/keepalive` | 無料プランの一時停止を防ぐ定期アクセス（GitHub Actions の `supabase-keepalive.yml` が 3 日ごとに呼ぶ．ENV_05「無料プランの一時停止」） | DB の現在時刻のみ．テーブルは読み書きしない．`SECURITY INVOKER`・`search_path` は空に固定．EXECUTE は anon だけに付ける（authenticated・service_role・`PUBLIC` からは取り上げる） |

ログイン後の戻り先（`redirectTo` クエリ．proxy がログイン画面へ送るときに元のパスを入れ，ログイン画面が `/auth/callback` へ引き継ぐ）は，アプリ内のパスに限る（Issue #265．オープンリダイレクト対策）．`/` で始まり `//` で始まらず，制御文字・バックスラッシュを含まず，解決した URL のオリジンが自分のオリジンと一致し，正規化したパスが `//` で始まらない（`/.//host` 等を拒否する）値だけを受け付け，それ以外は既定の戻り先（かるた会一覧 `/organizations`）に置き換える．判定は `src/lib/auth/safe-redirect.ts` の 1 か所で，`/auth/callback` とログイン画面の両方が使う．

画面（ページ）のうち未ログインで開けるのは `/`・`/login`・`/signup`・`/auth/*`・`/privacy`・`/a/<トークン>`（出欠の回答用ページ．トークンの形（base64url 43 文字）のパスだけ．`isAttendanceAnswerPath`）で，`src/proxy.ts` の `isPublicRoute` で判定する（`/privacy` は完全一致．`/privacy/xxx` 等はログイン画面へリダイレクトする）．`/privacy`（プライバシーポリシー）は Google の OAuth 同意画面から未ログインで参照されるため公開している．本文は `src/app/privacy/page.tsx` とリポジトリ直下の `PRIVACY.md` の 2 か所にあり，取得するデータ・外部サービス・Cookie の扱いを変えたときは両方を見直す．

使い方ガイドの `/help`（人向けの画面）と `/llms.txt`（AI 向けのテキスト，`text/plain; charset=utf-8`）も未ログインで開ける（Issue #189．AI クライアントは Cookie を持たずに取得するため）．ガイドは `/help`（目次）と節ごとのページ `/help/<slug>`（Issue #195）に分かれており，節の slug と見出しの対応は `src/constants/help.ts` の `HELP_SECTIONS` で 1 か所に定義する．`isPublicRoute` は `/help`・`/llms.txt` を完全一致で，節のページは `HELP_SECTIONS` にある節のパスとの完全一致（`isHelpSectionPath`）で判定し，任意の `/help/*` は公開しない（存在しない節のパスは，未ログインならログイン画面へリダイレクトし，ログイン済みなら 404 になる）．本文は `src/features/help/content/guide.md` の 1 か所で，`/help` の各ページはこの Markdown を H2 見出しで分割して，`/llms.txt` は分割せず全文を，いずれもビルド時に静的生成する（H2 見出しと `HELP_SECTIONS` が一致しないとビルド時にエラーになる）．内容はアプリの使い方だけで，ユーザーのデータ（かるた会・選手・対戦）は含めない．データを含める変更をするときは公開をやめ，認証を通す経路にする．

MCP サーバー（`/api/mcp`）は `src/proxy.ts` では他の API ルートと同じくログイン判定の対象外で，ハンドラーが自らトークンを検証する（`src/lib/mcp/verify-token.ts`）．署名は Supabase の JWKS（非対称鍵 ES256・RS256 のみ．HS256 は受け付けない）で確かめ，`iss`・`exp`・`aud = authenticated`・`role = authenticated` に加え，`client_id` クレームがあること（同意画面で許可した OAuth クライアントに発行されたトークンであること）を求める．通常のログインのトークンは 401 になる．検証の後，リクエストごとに DB 関数 `register_mcp_call` を利用者本人のトークンで呼び，連携が解除されていないか・回数の上限内かを確かめる（解除済みは 401，上限は 429，確かめられなければ 503．[TECH_01](../05_TECH/TECH_01_MCPサーバー設計.md)「呼び出しごとの確認」）．DB はトークンを `Authorization` ヘッダーに付けたユーザー本人のクライアントで読み書きし（service role キーは使わない．書き込みは専用の DB 関数だけ），各ツールは引数のかるた会 ID が UUID の形か・`memberships` で所属しているかを確かめ，所属していなければ存在を明かさず「見つからない」と返す（「マルチテナント」と同じ考え方）．保護リソースのメタデータ（`/.well-known/oauth-protected-resource` とその配下）も Cookie を持たない AI クライアントが読むためログイン判定の対象外にしている．OAuth の同意画面 `/oauth/consent` はログイン必須（未ログインは `authorization_id` を含むクエリごと `redirectTo` に入れてログインへ送る）で，許可・拒否の送信先 `POST /oauth/consent/decision` はハンドラー内でログインと同一オリジン（`Origin`．無ければ `Sec-Fetch-Site`）を確かめる．どちらも `MCP_ENABLED` が `true` でなければ 404 を返し，無効のときはログインへも送らない．AI 連携の管理画面 `/ai-connections`（許可した AI クライアントの一覧・書き込みの許可・解除）も同じ扱いで，ログイン必須・`MCP_ENABLED` が `true` でなければ 404（ログインへ送らない）とし，アカウントメニュー等の「AI 連携」の項目も出さない．一覧・解除はブラウザのログインのセッションで Supabase Auth の API（`listGrants`・`revokeGrant`）を直接呼ぶため，本人の連携だけが対象になる．解除でリフレッシュトークンは無効になり，`/api/mcp` もすぐに使えなくなる．発行済みのアクセストークンで Supabase の REST API を直接呼ばれる分は期限（既定 1 時間）まで防げず，画面にその旨を示す．staging の Basic 認証は，同意画面・許可と拒否の送信先・`/ai-connections` にはかかり，`/api/mcp` と保護リソースのメタデータには `MCP_ENABLED` が `true` のときかからない（下記「staging 環境のアクセス制限」）．

### セキュリティヘッダー

全ルートの応答に次のヘッダーを付ける（`next.config.ts` の `headers()`）．

| ヘッダー | 目的 |
| --- | --- |
| `X-Frame-Options: DENY`，`Content-Security-Policy` の `frame-ancestors 'none'` | 他のサイトの枠の中に表示させない（同意画面・権限の変更等のボタンを，気付かずに押させる攻撃を防ぐ） |
| `Content-Security-Policy` の `base-uri 'self'`・`object-src 'none'` | 差し込まれた HTML による相対 URL の付け替え・プラグインの実行を防ぐ |
| `X-Content-Type-Options: nosniff` | 応答の種類をブラウザに推測させない |
| `Referrer-Policy: strict-origin-when-cross-origin` | 外部のサイトにかるた会の ID を含むパスを渡さない．回答用ページ（`/a/…`）は URL 自体が回答の権限になるため `no-referrer` |
| `Permissions-Policy` | 使わないカメラ・マイク・位置情報を無効にする |
| `Strict-Transport-Security` | HTTPS だけで接続させる |

- `form-action` は入れない（同意画面のフォームの送信後に AI クライアントの URL へ転送するため，転送が拒否される）
- `script-src` は入れていない（Next.js のインラインスクリプトに nonce を付ける仕組みが要り，静的生成のページが使えなくなる）

### staging 環境のアクセス制限

staging（`https://staging--karuta-matcher.netlify.app`）は，アプリ側の Basic 認証で全ルート（`/api` と上記の公開ページ・公開エンドポイントを含む．`src/proxy.ts` の `matcher` が除外する静的アセットは対象外）を保護する．ホスティング（Netlify の無料プラン）に自動ツール向けの通り抜けが無く，パスワード保護が有料のため．実装は `src/lib/auth/staging-protection.ts`，Proxy のログイン判定より前に行う．

- 有効になる条件: 環境変数 `STAGING_BASIC_AUTH_PASSWORD`（ブラウザ用の Basic 認証のパスワード．ユーザー名は問わない）または `STAGING_BYPASS_SECRET`（自動検証ツール用の通り抜けシークレット）の少なくとも一方が空でないとき．本番には置かないため本番では動かない．片方だけが消えても保護は外れない
- 通れるリクエスト: ヘッダー `x-staging-bypass` が `STAGING_BYPASS_SECRET` と一致する，または `Authorization: Basic` のパスワードが `STAGING_BASIC_AUTH_PASSWORD` と一致するもの．比較は SHA-256 で長さを揃えてから全バイトを比べる（タイミング攻撃対策．Web Crypto のみを使い Node.js・Edge のどちらでも動く）
- 通れないとき: 401 と `WWW-Authenticate: Basic realm="KarutaMatcher staging"`（`Cache-Control: no-store`）を返す．Supabase には問い合わせない
- 例外（MCP の経路）: 環境変数 `MCP_ENABLED` が `true` のときに限り，`/api/mcp` と `/.well-known/oauth-protected-resource`（配下を含む）だけはこの保護をかけない．claude.ai 等の AI クライアントは自社のサーバーから接続し，Basic 認証の資格情報を送れないため（staging で実際の AI クライアントから確かめるため）．`/api/mcp` は OAuth のアクセストークン（Bearer）が無ければ 401 を返し，メタデータは公開前提の情報なので，staging のデータは出ない．同意画面（`/oauth/consent`・`/oauth/consent/decision`）・`/ai-connections`・その他の画面と API は人のブラウザで開くため，MCP が有効でも Basic 認証のまま．`MCP_ENABLED` を外せば 2 つの経路も保護の内側に戻る（`src/proxy.ts` の `isStagingExemptMcpRoute`）
- Google ログインの戻り（`/auth/callback`）は，ブラウザが入力済みの Basic 認証の資格情報を同じオリジンへ自動で付けるため通れる
- 保護が外れていないことは `deploy-staging.yml` がデプロイ後に確かめ（認証なしで上記の 401 が返らなければ失敗．MCP の経路以外で確かめる），本番で誤って有効になっていないことは `release.yml` が確かめる（本番の `/api/health` がタグのコミットを返さなければ失敗）

### 外部サービス（調整さん）からの取得

出欠表の取り込み（Issue #208）では，アプリのサーバー（API Routes）が外部の「調整さん」のページを取得する．利用者が入力した URL をそのまま取得すると，サーバーから任意のホスト（内部ネットワーク・メタデータ等）へ要求を出させられる（SSRF）ため，次のように限る．

- 取得先: `https://chouseisan.com/s?h=<16 進 32 桁>` だけ．登録時に入力の URL を検証し（`src/lib/chouseisan/url.ts` の `parseChouseisanUrl`: スキームは http / https，ホストは `chouseisan.com` の完全一致，ポート・ユーザー情報なし，パスは `/s`，`h` は 1 つで 16 進 32 桁），DB にはハッシュ（`attendance_sheets.source_hash`．CHECK 制約でも形を限る）だけを保存する．取得のたびに固定のホストとハッシュから URL を組み立て直す（`chouseisanSheetUrl`）．入力の URL そのものには取得しない
- リダイレクトは追わない（`redirect: 'manual'`．200 以外は失敗．他のホストへ誘導されない）
- タイムアウト 10 秒，本文は 2MB まで（`Content-Length` と読み込んだ量の両方で確かめ，超えたら読むのをやめる）．候補 200 件・回答者 300 人を超えるページは読み取りの失敗とする
- Cookie・認証情報は送らない．User-Agent にはアプリ名だけを入れる（利用者・かるた会を特定できる情報を外部に送らない）
- 失敗時の扱い:
  - つながらない・タイムアウト・想定外の応答: 「調整さんにつながりませんでした」（502）．保存済みの内容と取得日時（`fetched_at`）は変えず，画面は前回の内容を使う
  - 404: 「調整さんに出欠表が見つかりませんでした」（404）
  - ページの形が想定と違う（`window.Chouseisan` が無い・必要なキーが無い・値の型が違う）: 「調整さんの出欠表を読み取れませんでした」（502）．公開仕様ではないため推測で読み進めず，詳細はサーバーログ（`console.error`）に残して変更に気付けるようにする
  - 登録時に失敗したときは登録しない（読み取れない出欠表を作らない）
- 取り込み直しは対戦決定の画面（editor 以上）を開いたときにも行う．取得先は登録済みのハッシュだけで editor は変えられないため，`POST /api/attendance-sheets/[id]/refresh`・`POST /api/attendance-sheets/day` は editor 以上に許し，ロールとかるた会を API で確かめてから service role で書き込む（`createAdminClient(auth.audit)`．変更履歴の操作者は利用者になる）．選手の登録・名前や読みの変更・削除（editor 以上）の直後の照合し直しも同じく service role で書くが，書き換えるのは同じ名前の回答の `player_id` を今の選手との照合結果にすることだけで，利用者が当てる選手を選ぶことはできない．直前 1 分以内に取り込んだ出欠表は自動では取り直さない（開き直すたびに調整さんへ要求しない）．「最新を取り込む」でも直前 15 秒以内に取り込んだ出欠表は取り直さない（連打・同時操作で要求が増えないようにする）
- 取り込んだ回答者の名前・コメントは調整さんで公開されている情報だが，アプリでは他のデータと同じくかるた会のメンバーだけが読める（RLS）．プライバシーポリシー（`PRIVACY.md`・`/privacy`）に記載している

### 出欠の回答用 URL（ログインしない回答）

アプリで作った出欠表（Issue #274）は，出欠表ごとの回答用 URL（`/a/<トークン>`）を LINE 等で共有して回答を集める．回答する人はアカウントを持たないことが多いため，URL を知っている人はログインせずに回答・閲覧できる（調整さんと同じ考え方）．

- トークン: `crypto.randomBytes(32)` の base64url（43 文字．`src/lib/attendance/answer-token.ts`）．出欠表ごとに 1 つ（`attendance_answer_links`）．作成時に発行し，master が作り直すと前のトークンは使えなくなる（行を置き換える）．DB にはトークンと SHA-256（`token_hash`）を持ち，公開の経路は `token_hash` で引く（生のトークンを索引で引かないことで，比較時間の差からトークンを推測させない）
- トークンを見られる人: `attendance_answer_links` の SELECT は editor 以上（RLS）．`GET /api/attendance-sheets/[id]` もアプリの出欠表で editor 以上のときだけ `answerPath` を返す．viewer には見せない（知っていれば誰でも回答できるため）．`attendance_answer_links` は変更履歴の対象外（`audit_logs` は viewer も読めるため，記録するとトークンが見える．`invitations` と同じ）
- 経路: anon 向けの RLS ポリシーは足さない．API（`/api/attendance-answer/[token]`）と回答用ページ（Server Component）がトークンの形を確かめ（形が違えば DB に問い合わせずに 404），`token_hash` で出欠表を引き，アプリの出欠表であることを確かめてから service role で読み書きする．書き込みは DB 関数 `save_attendance_response` だけで行い，関数内でも出欠表のかるた会・取り込み元（`app`）・候補 ID が出欠表の候補であることを確かめる
- 返す情報: かるた会名・出欠表の名前・候補・全員の回答（名前・○△×・コメント）・名前の入力候補に出す選手の名前だけ．選手の読み・区分・級・対戦・他の出欠表は返さない．回答用ページは `robots: noindex, nofollow`・`referrer: no-referrer`（URL のトークンを Referer で外部に渡さない）
- 入力の検証（`parseAnswerInput`）: 名前は必須・100 文字以内，コメントは 1000 文字以内，回答は `{ <候補 ID（UUID）>: 0〜3 }` の形で 200 件まで．回答者は 1 つの出欠表に 300 人まで（DB 関数で確かめる）．回答の画面を開いた後に候補が変わり，今の候補にない ID が来たら 409（読み込み直してもらう）．直す回答の ID（`responseId`．任意）は UUID の形でなければ 400
- なりすまし: 同じ名前（正規化した `name_key`）の回答は上書きする（調整さんと同じく，URL を知っている人は誰の回答でも直せる）．他人の名前での回答は防げないことを受け入れ，代わりに回答を変更履歴に記録し（操作者は無し＝「システム」），master が出欠表の画面で回答を直す・消せるようにする（`PUT`・`DELETE /api/attendance-sheets/[id]/responses/[responseId]`）
- 回答の指定（`responseId`．Issue #415）: 表の名前を押して直すときは，回答の ID で書き換える回答を指定し，名前も変えられる．DB 関数がトークンの指す出欠表・かるた会の回答であることを確かめ，ほかの出欠表の回答は 404 になる．回答の ID は `GET` で既に返しているもので，誰の回答でも直せるという上の扱いは変わらない
- 回数の制限（レート制限）は持たない（ホスティングに仕組みが無いため．回答者の上限 300 人で行数の増加を抑える）
- CSRF: 公開の経路は Cookie を使わない（認証が無い）ため，他サイトからの送信で利用者の権限を使われることはない

## テーブル設計 (Database Schema)

### users

Supabase Auth とアプリを橋渡しするプロフィール行．所属・ロールは持たず，`memberships` で管理する．

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | Supabase Auth のユーザー ID |
| `created_at` | TIMESTAMPTZ | 作成日時 |

### memberships

ユーザーとかるた会の多対多を表す．かるた会ごとのロールをここで保持する．

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | メンバーシップ ID |
| `user_id` | UUID (FK) | ユーザー ID（`auth.users`） |
| `org_id` | UUID (FK) | かるた会 ID（`organizations`） |
| `role` | TEXT | そのかるた会での権限（`admin` / `master` / `editor` / `viewer`） |
| `player_id` | UUID (FK, NULL) | このかるた会でメンバー本人にあたる選手（`players`）．NULL は未設定．在席表示・変更履歴の名前に使う（Issue #253） |
| `created_at` | TIMESTAMPTZ | 作成日時 |

- `UNIQUE (user_id, org_id)`：同一ユーザーが同一かるた会に二重所属しない
- かるた会作成時，運営が指定した人を `role = 'master'` で 1 行追加する
- RLS: 閲覧は自分の行と，その会の admin / master だけ（ほかのメンバーの権限は editor・viewer には見せない）．メンバー全員に見せる名前は，DB 関数 `list_member_player_names`（利用者 ID と選手名だけを返す．会のメンバーでなければ 0 行）で引く
  - ※ 権限の変更は変更履歴に残り，変更履歴は全メンバーが読める（下記「変更履歴」）ため，変更の記録からは分かる
- RLS: 書き込み（INSERT・UPDATE・DELETE）の権限・ポリシーは無く，authenticated からは常に拒否される．書き込みは service role の API ルート（メンバーの招待・権限変更・選手の設定・削除）・運営用スクリプト（かるた会の作成）と，選手の削除・ゲスト化で未設定に戻すトリガー（下記）だけで行う

#### ログインユーザーと選手の結びつけ

アカウントがどの選手本人かを，かるた会ごとに `memberships.player_id` で持つ（Issue #253）．他のメンバーに見せる名前（在席表示・変更履歴の操作者）を選手名にするためで，権限の判定には使わない．

- 設定できるのは master / admin だけ（`POST /api/members`・`PATCH /api/members/[id]` の `playerId`．`MANAGE_ROLES`）．editor / viewer が自分の選手を選ぶことはできない（他の人へのなりすましを防ぐため）
  - 相手は editor / viewer のメンバーと自分自身に限り，ほかの master / admin の行は 403 とする（権限と違い，master の選手は本人だけが設定できる）．自分自身を認めるのは，認めないと master の選手を設定できる人がいないためである
  - `memberships` の UPDATE ポリシーは作らない（authenticated に UPDATE を許すと，同じ行の `role` も書き換えられるため）
- 招待では選手を必ず指定する（無ければ 400）．既存のメンバーと，かるた会の作成時に登録された master は，設定するまで未設定（NULL）とする
- 選べるのは同じかるた会の，ゲストでも削除済みでもない選手だけ（違えば 400）．他のメンバーに設定済みの選手は 409．非アクティブの選手は選べる
- API の検証に加えて DB でも守る（`20261222141330_member_player_link.sql`）
  - 1 人の選手にアカウントは 1 つだけ: `UNIQUE (player_id)`
  - 同じかるた会の選手だけ: `(player_id, org_id)` → `players (id, org_id)` の複合外部キー
  - ゲスト・削除済みの選手は不可: `memberships_check_player` トリガー（選手の行をロックし，同時に行われた削除とも食い違わない）
- 結びついた選手が削除（ソフトデリート）・ゲスト化されたら未設定に戻す（`players_unlink_member` トリガー．選手を編集する editor は `memberships` を書き換えられないため `SECURITY DEFINER`）．選手の行が物理削除されたとき（変更履歴の復元で追加を取り消した場合）も，所属は残して未設定に戻す（`ON DELETE SET NULL (player_id)`）
  - 選手の削除を変更履歴から元に戻しても，結びつきは戻らない（`memberships` は復元の対象外）．master が設定し直す
- 2 つのトリガー関数は `search_path` を空に固定し，EXECUTE を `PUBLIC`・anon・authenticated・service_role から取り上げている

### 出欠表（attendance_sheets・attendance_choices・attendance_responses）

列の定義は [SPEC_01](SPEC_01_アーキテクチャ設計.md)「attendance_sheets」以降を参照．

- RLS: 閲覧（SELECT）は `is_org_member(org_id)`．利用者のトークンでの書き込みは admin / master の，出欠表の INSERT・DELETE と回答の DELETE だけ．ほかの書き込みは service_role だけが実行できる DB 関数で行う
- 回答用 URL のトークン（`attendance_answer_links`．Issue #274）: SELECT は editor 以上，INSERT・UPDATE は admin / master（いずれも `TO authenticated`）．DELETE の権限は無い（出欠表の削除で消える）．AI クライアントのトークンでは読めない（読めると，ログインなしの回答で書き込めるため）．anon 向けのポリシーは無い（上記「出欠の回答用 URL」）
- 取り込み元（`attendance_sheets.source`）: `chouseisan`（`source_hash` が必須）と `app`（`source_hash` は NULL）．CHECK 制約で揃える．`apply_attendance_snapshot` はアプリの出欠表を拒み，アプリの出欠表の関数（下記）は調整さんの出欠表を拒む（アプリの出欠表を調整さんの取り込みで上書きしない）
- アプリの出欠表の名前・候補の保存は `save_app_attendance_choices`，回答の保存は `save_attendance_response`（いずれも `SECURITY INVOKER`・`search_path` 空・EXECUTE は service_role だけ）．API がロール（master 以上）またはトークンを確かめてから service role で呼ぶ
- 取り込み（候補・回答の置き換え）は DB 関数 `apply_attendance_snapshot` で行う．`SECURITY INVOKER`・`search_path` は空．EXECUTE は service_role だけに付け，`PUBLIC`・anon・authenticated から取り上げる（API がロールを確かめてから service role で呼ぶ）．関数内でも出欠表が引数のかるた会のものか（`id` と `org_id` の両方）を確かめ，選手 ID は対象かるた会の選手でなければ NULL にする
- 別のかるた会の出欠表を指させない: 候補・回答は `(sheet_id, org_id)` → `attendance_sheets (id, org_id)` の複合外部キー．ID 指定の API（`/api/attendance-sheets/[id]` 等）は `org_id` でも絞り込み，別の会の ID・UUID の形でない ID は 404

### 対戦決定の下書き（match_drafts）

- 閲覧はかるた会のメンバー全員（viewer を含む．`is_org_member`），追加・更新は editor 以上（`current_user_role_in`）．anon には権限を付けない．DELETE は誰にも許さない（かるた会の削除で消える）
- 他のテーブルと同じく，OAuth（AI クライアント）のトークンによる書き込みは RESTRICTIVE ポリシーで拒否する．書き込みを許可された AI は，専用の DB 関数 `mcp_save_match_draft` で下書きに組み合わせを入れることだけができる（本書「AI クライアント（MCP）からのアクセス」）
- 画面の書き込みは DB 関数 `save_match_draft`・`commit_match_draft` を利用者の JWT で呼ぶ．どちらも `SECURITY INVOKER`・`search_path` は空で，RLS がそのまま効く．関数の中でもロール（editor 以上）と OAuth でないことを確かめ，違えばエラーにする（API は 403）．EXECUTE は authenticated だけ（`PUBLIC`・anon・service_role からは取り上げる）
- 確定（`POST /api/match-draft/commit`）は，組み合わせをリクエストで受け取らず，サーバーの下書きから作る．下書きの選手がこのかるた会の削除されていない選手であることを確かめ，団体戦の ID はサーバーで付け直す

### audit_logs

列の定義は [SPEC_01](SPEC_01_アーキテクチャ設計.md)「audit_logs」を参照．権限・公開範囲は本書「変更履歴 (Audit Log)」を参照．

## 個人アプリの権限モデル (Personal App)

個人アプリは課金制で提供する構想だが，収益化は保留中である（当面は全ユーザーに同じ機能を無料で提供する想定）．画面と数え方は [SPEC_03](SPEC_03_個人アプリ.md)，構想は [PLAN_01_ビジネスモデル構想](../03_PLAN/PLAN_01_ビジネスモデル構想.md) を参照．

### ユーザー種別（保留中）

※ 収益化の再開時に適用する．保留中は区別しない．

| 種別 | 説明 |
| --- | --- |
| 無料ユーザー | 直近の対戦結果のみ閲覧可能（期間制限） |
| 有料ユーザー | 全期間の履歴・詳細統計・横断集計など |

### アクセス制御

- 見られるのは，`memberships.player_id` で自分に結びついた選手の対戦・休みと，その相手の名前だけ．閲覧専用で，書き込みの経路は無い
- **RLS だけでは自分の対戦に絞れない**．RLS は会のメンバーに会の全対戦の閲覧を許すため，絞り込みは `apps/personal/src/lib/load-records.ts` がサーバー側で行う．画面・API は会や選手の ID を受け取らず，他人同士の対戦をブラウザへ送らない
- 利用者自身のセッションで読み，service role キーは使わない
- 結びつけはマスターが設定する（上の「ログインユーザーと選手の結びつけ」）．本人による申請は実装していない
- 手動記録（`personal_matches` 等．未実装）は，本人だけが読み書きできるように RLS で分ける

※ 具体的な料金プラン・認証方式は今後検討する．

## 変更履歴 (Audit Log)

- 選手・対戦・休み・区分テンプレート・区分・メンバー（`memberships`）・かるた会の設定（`organizations` の更新）・出欠表（登録・作成・編集・削除・取り込みや「選手として登録」で変わった候補と回答・回答用 URL からの回答）の変更を，「誰が」「いつ」「何を（変更前後の行全体）」の形で `audit_logs` に記録する．記録は DB トリガーが行い，アプリの経路ごとの呼び忘れが起きない
- 閲覧はそのかるた会の**全メンバー**（viewer を含む）．`GET /api/audit-logs`・`GET /api/audit-logs/attention`・`POST /api/audit-logs/latest`（いずれも `authenticate` + `x-org-id`．利用者の JWT で `audit_logs` を読む）と RLS（`audit_logs_select`: `is_org_member(org_id)`）で同じ範囲に限る
  - ※ viewer も PostgREST を直接叩けば `audit_logs` の生の JSON（`old_data` / `new_data`）を読める．閲覧を全メンバーに認める決定のうえで許容している（画面で見られる内容と同じ）
  - ※ 画面の操作者名は，そのかるた会で結びついた選手の名前とする．未設定（かるた会から外れた人を含む）ならメールアドレスの `@` より前とし，メールアドレス全体・Google の氏名は出さない．今の結びつきから引くため，選手を変えると過去の履歴の操作者名も変わる
- 保存期間は 1 年．pg_cron で毎日それより古いログを削除する（掃除用の関数 `purge_expired_audit_logs` は anon / authenticated / service_role から実行できない）

### 書き込みの保護

- `audit_logs` への INSERT / UPDATE / DELETE / TRUNCATE は anon / authenticated から権限ごと取り上げている（TRUNCATE は RLS の対象外のため GRANT 側で塞ぐ）．書き込むのはトリガー関数（SECURITY DEFINER）だけである
- 経緯: 以前はクライアント向けの INSERT ポリシーがあり，偽のログを service role の Undo（`POST /api/audit-logs/undo`）に食わせて他のかるた会を改ざんできた（`20260805010000_drop_audit_logs_client_insert_policy.sql`）．Undo はログを消費（削除）する作りで履歴の改ざんにもなるため，変更履歴の導入とあわせて廃止した

### 操作者の決め方（service role ヘッダーの信用条件）

- 操作者は `auth.uid()`（利用者の JWT）とする
- service role（RLS バイパス）の API ルートは JWT に利用者が載らないため，**`auth.role() = 'service_role'` のときに限り**リクエストヘッダー `x-audit-actor` を操作者として信用する．service role の鍵はサーバー専用であり，利用者が自分の JWT で同じヘッダーを送っても無視される．service role で書き込むルートは `createAdminClient(auth.audit)` で付ける（`src/lib/supabase/admin.ts`）
- ヘッダーの無い経路（マイグレーション・seed・pg_cron・Supabase Auth）は操作者なし（「システム」）として記録する．ヘッダーが UUID の形でない・存在しないユーザーを指す場合も操作者なしとし，本体の書き込みは失敗させない
- 操作 ID（`x-audit-operation`）は利用者も付けられるため，表示上のまとまりのヒントにすぎない．操作のまとまりは `(org_id, user_id, operation_id)` で扱い，認可と復元対象の範囲は必ず行ごとの `org_id` で判定する

## データ復元 (Data Recovery)

- master / admin が変更履歴画面から復元できる（`ORG_SETTINGS_ROLES`．API は `POST /api/audit-logs/restore/preview`・`POST /api/audit-logs/restore`）．復元の単位は 2 つ:
  - **操作を選んで戻す**: その操作で変わった各行を操作の直前の状態に戻す．行の現在の値がその操作の直後の値と違う（後から別の変更があった）行は「競合」として既定でスキップし，確認画面で上書きを選んだときだけ戻す
  - **日時を指定して戻す**: 指定した日時以降に触られた各行を，その日時の時点の状態に戻す（指定日時以降で最初のログの変更前の値．作成された行は削除する）．保存期間（1 年）より前は指定できない
- どちらも実行前に確認画面（変わる行・競合・スキップ・戻せない行）を出す．確認画面と実行は同じ DB 関数（`restore_audit_changes` の `p_dry_run`）で判定する
- 復元は 1 トランザクションで行い，戻せない行（制約違反等）が 1 つでもあれば何も変更しない．確認画面の後に対象へ新しい変更があった場合も中止して確認し直してもらう（`pg_advisory_xact_lock` と対象行のロックの後に，確認時の最大 `seq` と比べる）
- 復元も 1 つの操作として記録する（`restore_of` 付き）．その操作を戻せば復元を取り消せる
- **メンバー（`memberships`）は記録・閲覧のみで復元しない**（一括復元で外したメンバーが戻る・復元した人自身の権限が変わる等の危険があるため）
- **出欠表（`attendance_*`）も記録・閲覧のみで復元しない**（調整さんの出欠表は正本が調整さんにあり，取り込み直せば戻るため．アプリの出欠表は master が出欠表の画面で直せるため．確認画面に「戻せない変更」と表示する）．回答用 URL からの回答（ログインしない書き込み）は操作者無し（「システム」）で記録する．回答用 URL のトークン（`attendance_answer_links`）は記録しない
- かるた会の設定（`organizations`）は**使用する区分テンプレート（`grade_template_id`）だけ**を戻す．区分テンプレートの適用は「旧テンプレートの削除・新テンプレートと区分の作成・参照の付け替え」で構成され，参照を戻さないと適用時に作られたテンプレートを削除できない（参照中のため外部キー違反になる）ためである．名前・ソート順は戻さない（確認画面に「戻せない変更」と表示する）．競合判定も `grade_template_id` だけで行う
- 適用順は「子テーブル（対戦・休み）の削除 → 作成・更新（テンプレート → かるた会のテンプレート参照 → 区分 → 選手・団体戦 → 対戦・休み）→ 親テーブルの削除（区分 → テンプレート）」とする（元のテンプレートを作り直してから参照を付け替え，付け替えた後で適用時のテンプレートを消す）
- 他のかるた会の行には触れない．現在の行と戻す先の値の両方で `org_id` が対象のかるた会であることを行ごとに確かめる

### 変更履歴の DB 関数の権限

- 変更履歴の関数はすべて `PUBLIC`・anon・authenticated・service_role から EXECUTE を取り上げ，画面から使う 2 つだけを authenticated に付ける
  - `list_audit_operations`（一覧）: 関数内で `is_org_member` を確かめる
  - `restore_audit_changes`（復元）: 関数内で `auth.uid()` と `current_user_role_in(org)` が admin / master であることを確かめる．API は利用者の JWT（`createApiClient`）で呼ぶ
- トリガー関数・内部用の関数（`audit_log_row_change`・`audit_restore_apply_row`・`purge_expired_audit_logs` 等）は外部から呼べない
- 出欠表の取り込み関数 `apply_attendance_snapshot`・アプリの出欠表の関数 `save_app_attendance_choices`・`save_attendance_response` は service_role だけが呼べる（上記「出欠表」）

## リアルタイム通信 (Realtime)

- チャンネルはかるた会ごとの private チャンネル `org:<かるた会 ID>` だけを使う．認可は `realtime.messages` の RLS で行う（`20261218000000_realtime_org_channel.sql`）
  - 受信（変更の通知・在席）: トピックのかるた会のメンバー（`is_org_member`）だけ
  - 送信（Presence）: 同じくそのかるた会のメンバーに許す
  - 送信（Broadcast）: そのかるた会の editor 以上だけに許す（ポリシー `org_channel_editor_broadcast`．編集フォームの入力途中の内容 `form_share` を送るため．Issue #258）．viewer・AI クライアントのトークンは送れない
    - ポリシーではイベント名を絞れないため，editor 以上は偽の `db_change`・`draft_change` も送れる．起きるのは画面の取り直しだけで，データは変わらない．`form_share` は受け取る側が形を検証する
  - トピックの形が `org:<UUID>` でなければ `realtime_topic_org_id` が NULL を返し，誰も通らない
- 編集フォームの入力途中の内容（選手名・備考等を含む）は，かるた会のメンバー全員が受信できる．どれもメンバー全員が読めるデータの編集中の値である．DB には残さない
- 変更の通知の内容はテーブル名だけで，行の中身・操作者は載せない．画面は既存の API（RLS・権限チェック付き）で取り直す
- 対戦決定の下書きの通知（`draft_change`）の内容は version（番号）だけで，下書きの中身は載せない
- 関数の権限: `realtime_topic_org_id` は authenticated だけが実行できる（RLS から使うため）．通知を送る `realtime_notify_audit_change`・`realtime_notify_match_draft_change` は anon・authenticated・service_role のどれからも実行できない
- staging・本番の Supabase では，Realtime の設定「Allow public access」をオフにする（公開チャンネルを使わないため．オフにすると全チャンネルが RLS を通る）
- 既知の制約:
  - Realtime は参加時に RLS を判定するため，チャンネルにいる間にかるた会から外されたメンバーは，トークンの更新（最大約 1 時間）か再接続まで受信を続ける．届くのはテーブル名と在席だけで，データは API で取り直すため外された時点で読めない
  - Presence の `userId`・画面のパスは利用者自身が送るため，API を直接使えば同じかるた会の別のメンバーが開いているように見せられる．名前は受け取った側がサーバーの対応（`GET /api/members/names`）から引くので，任意の名前・かるた会のメンバーでない人は名乗れない
  - 同じ理由で，在席中に viewer へ降格された人は，トークンの更新か再接続まで入力途中の内容を送れる．影響は，ほかの人の編集画面の未保存の表示だけで，保存は毎回 API と RLS が今の権限で判定する．ただし，表示された内容をほかの人が保存すれば保存される
  - `form_share` の `userId` も送る側が書くため，editor 以上は，別のメンバーが入力しているように見せられる
  - 在席表示により，同じかるた会のメンバー間で選手名（未設定ならメールアドレスの `@` より前）と開いている画面が見える

## 認証方式

### 現在の方式

- **Google OAuth のみ**（Supabase Auth）．パスワード認証は廃止した
- パスワードのログインはサーバー側（Supabase Auth）でも拒否する．画面に入口が無いだけでなく，`grant_type=password` によるトークンの発行を Custom Access Token Hook（`public.reject_password_login_access_token`．`20261218060334_reject_password_login_hook.sql`・`config.toml` の `[auth.hook.custom_access_token]`）が 403 で拒否する．フックを入れる前のパスワードのセッションもリフレッシュで拒否される．理由は AI クライアント（OAuth のトークン）がパスワードを設定して書き込み権限を得る抜け道を塞ぐため（本書「AI クライアント（MCP）からのアクセス」）．招待・マジックリンクのためメールのプロバイダ自体は有効のまま
- ログイン後はかるた会一覧（`/organizations`）に着地する．所属するかるた会を選んで入る．所属が 0 件なら，招待の依頼と運営への連絡を案内する（本書「かるた会の作成」）

### Google のみに絞った理由

- ログインするのは主に幹事・記録担当（master/editor）で Google アカウント保有率が高く，非 Google ユーザーが締め出される懸念が小さい
- 採用した当時は，メンバー招待を当面使わない想定で，メール配信（SMTP）が不要になり運用がシンプルになると判断した
  - ※ 現在はメンバー招待を実装済みで，未登録の人に招待メールを送る（本書「メンバーの招待」）．本番・staging の SMTP 設定の要否は未確認（[ENV_03](../02_ENV/ENV_03_管理者用環境構築手順.md)「メール送信について」）
- パスワードを個別管理するより，認証を Google に一括委譲する方が安全

### 今後の候補

| 方式 | メリット | デメリット |
| --- | --- | --- |
| マジックリンク（メールにログイン URL 送信） | Google を使えない層（学校アカウント等）も拾える | メール配信（SMTP）の運用が必要 |
| パスキー（指紋・顔認証） | 最も安全，UX も良い | 対応端末が必要，普及途上 |

- マジックリンクは一度実装済みで，必要になれば再導入できる（git 履歴に残る）

## AI クライアント（MCP）からのアクセス (AI Client Access via MCP)

Claude・ChatGPT などの AI クライアントから，ユーザー本人としてデータを読み書きできるようにするリモート MCP サーバー（`/api/mcp`．Issue #189）．認可は Supabase Auth の OAuth 2.1 サーバーで行い，ユーザーは同意画面（`/oauth/consent`）で AI クライアントを許可し，AI 連携の管理画面（`/ai-connections`）でいつでも解除できる．MCP サーバーは service role キーを使わず，ユーザー本人のトークンで RLS を通す．かるた会の境界の確かめ方は本書「マルチテナント」と同じにする．**OAuth で発行されたトークン（AI クライアント）によるテーブルへの直接の書き込みは，DB 側ですべて拒否する**（`20261218054913_oauth_client_read_only.sql`）．書き込みは，ユーザーが連携ごとに許可したときだけ，専用の DB 関数を通して行える（`20261224052204_mcp_write_tools.sql`）．

- 判定: JWT に `client_id` クレームがあれば OAuth のトークン（`public.is_oauth_client_request()`．通常のログイン・anon・service role のトークンには無い）
- public の全テーブルに INSERT・UPDATE・DELETE の RESTRICTIVE ポリシーを足し，OAuth のトークンなら拒否する（SELECT は RLS の範囲で読める．ただし回答用 URL のトークン `attendance_answer_links` と招待 `invitations` は読ませない）．テーブルを足すときは同じポリシーを足す（足し忘れは `supabase/tests/oauth_client_read_only.test.ts` が検出する）
- RLS を通らない書き込みの関数（`restore_audit_changes`）は先頭で拒否する．anon・authenticated が実行できる書き込みうる SECURITY DEFINER 関数を足すときも同じ判定を入れる（同じテストが検出する）
- 書き込みを許すのは `mcp_record_match_results`（結果の記録）・`mcp_create_player`（選手の登録）・`mcp_update_player`（選手の編集）・`mcp_save_match_draft`（対戦の組み合わせの下書き）だけ．関数の中で，連携が解除されていないこと・この連携の書き込みが許可されていること・そのかるた会の admin・master・editor であることと，入力の内容を確かめる（REST API から直接呼ばれても同じ）
- 書き込みの許可は連携ごとで，最初は OFF．本人が通常のログインで ON・OFF する（AI クライアントのトークンでは変えられない）．解除してつなぎ直すと OFF に戻る
- `mcp_save_match_draft` は下書きの中身（`state`）をそのまま受け取らず，選手 ID 等を確かめて関数の中で組み立てる（形の崩れた下書きで全員の画面を壊さないため）．決めかけのペアか休みがある下書きは，ユーザーに見せた version が今も同じときだけ置き換える
- 対戦の確定・保存，削除，メンバーの管理，設定の変更は AI に提供しない
- Realtime の Presence の送信も拒否する（受信は今までどおり）
- アプリの画面・API は，Cookie のトークンに `client_id` があればログインしていないものとして扱う（`src/lib/auth/login-user.ts`）．service role で書く API は RLS を通らないため，ここで止めないと上の制限を迂回できる
- パスワードを経由した抜け道は塞いだ: OAuth のトークンでも Supabase Auth の API（`PUT /auth/v1/user`）でパスワードを設定できるが，パスワードのログインは Custom Access Token Hook が拒否するため，書き込みできる通常のトークンは得られない（本書「認証方式」，TECH_01「パスワードのログインの拒否」）

詳細は [TECH_01_MCPサーバー設計](../05_TECH/TECH_01_MCPサーバー設計.md) を参照．`/api/mcp` 等の公開の扱いは本書「認証不要な公開エンドポイント」に記載した（既定で無効．環境変数 `MCP_ENABLED` で有効にする）．
