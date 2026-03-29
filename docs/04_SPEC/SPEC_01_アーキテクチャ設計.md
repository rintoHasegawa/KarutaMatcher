# アーキテクチャ設計 (Architecture Design)

## システム構成 (System Architecture)

```text
ユーザー（ブラウザ / PWA）
    │
    ▼
Vercel（Next.js）
    ├── フロントエンド（React）
    └── API Routes（サーバーレス関数）
            │
            ▼
    Supabase
        ├── PostgreSQL（RLS でテナント分離）
        └── Auth（認証）
```

## マルチテナント設計 (Multi-Tenant Design)

### 方式

- **行レベル分離**: 全テーブルに `organization_id` を持たせてフィルタする
- **RLS (Row Level Security)**: Supabase の RLS で DB レベルでデータを分離
  - ユーザーは自分が所属するかるた会のデータのみ参照・操作可能

## テーブル設計 (Database Schema)

### テーブル一覧

| テーブル | 説明 |
| --- | --- |
| `organizations` | かるた会 |
| `grade_templates` | 区分テンプレート定義 |
| `grade_options` | テンプレートごとの区分選択肢 |
| `users` | ユーザー（認証・権限管理） |
| `players` | 選手 |
| `matches` | 対戦履歴 |
| `audit_logs` | 変更ログ |

### organizations

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | かるた会 ID |
| `name` | TEXT | かるた会名 |
| `grade_template_id` | UUID (FK) | 使用する区分テンプレートの ID |

### grade_templates

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | テンプレート ID |
| `name` | TEXT | テンプレート名（かるた会用，学生用，大学生用，カスタム） |
| `org_id` | UUID (FK, NULL) | カスタムの場合はかるた会 ID，プリセットは NULL |

### grade_options

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | 選択肢 ID |
| `template_id` | UUID (FK) | 所属するテンプレートの ID |
| `label` | TEXT | 表示名（例: 高3，社会人） |
| `sort_order` | INTEGER | 表示順 |

### users

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | Supabase Auth のユーザー ID |
| `org_id` | UUID (FK) | 所属かるた会の ID |
| `role` | TEXT | 権限（`admin` / `master` / `editor` / `viewer`） |

### players

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | 選手 ID |
| `org_id` | UUID (FK) | 所属かるた会の ID |
| `name` | TEXT | 選手名 |
| `grade_option_id` | UUID (FK) | 区分（`grade_options` の ID） |
| `rank` | TEXT | 級（A〜F，A が最上位） |

### matches

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | 対戦 ID |
| `org_id` | UUID (FK) | 所属かるた会の ID |
| `date` | DATE | 対戦日 |
| `match_no` | INTEGER | 試合番号（その日の何試合目か） |
| `player1_id` | UUID (FK) | 選手 1 の ID |
| `player2_id` | UUID (FK) | 選手 2 の ID |
| `winner_id` | UUID (FK, NULL) | 勝者の選手 ID（NULL は未記録） |
| `card_diff` | INTEGER (NULL) | 枚数差（NULL は未記録） |
| `note` | TEXT | 注釈（自動付与，通常は空文字） |

※ 1 つの `match_no` に複数のレコードが存在する（同時刻に複数ペアが試合をする）．
※ 対戦結果（勝敗）を `winner_id` と `card_diff` で記録する．

### audit_logs

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | ログ ID |
| `org_id` | UUID (FK) | かるた会 ID |
| `user_id` | UUID (FK) | 操作したユーザーの ID |
| `action` | TEXT | 操作種別（`create` / `update` / `delete`） |
| `table_name` | TEXT | 対象テーブル名 |
| `record_id` | UUID | 対象レコードの ID |
| `old_data` | JSONB (NULL) | 変更前のデータ（create 時は NULL） |
| `new_data` | JSONB (NULL) | 変更後のデータ（delete 時は NULL） |
| `created_at` | TIMESTAMPTZ | 操作日時 |

※ 変更ログはかるた会マスターおよびサービス管理者が閲覧できる．
※ `old_data` を保持することで，サービス管理者による復元が可能．

## 機能仕様 (Feature Specification)

### 選手管理

- **登録**: name，grade，rank を入力して選手を新規登録する．id はシステムが自動生成する
- **編集**: 既存選手の name，grade，rank を変更する．id は変更しない
- **削除**: 選手を削除する．過去の対戦データは id で参照するため，削除後も履歴は残す

### 対戦決定

1. 参加者を選択する（登録済み選手の一覧からチェックボックスで選ぶ）
2. 参照期間を設定する（全期間 / 直近 N 日 / 直近 N 試合）
3. 奇数人数の場合は休みにする選手を 1 名手動で選ぶ
4. 「対戦を決める」ボタンを押す
5. 探索後，対戦案が画面に表示される
6. 必要に応じて手動で変更を行う（ペアの選手を入れ替え可能）
7. 「確定」ボタンを押して対戦データを保存する

### 手動変更

- 各ペアの選手を参加者の中から別の選手と入れ替えられる
- 変更後は注釈を再計算して表示を更新する

### 対戦履歴閲覧

- 過去の対戦一覧を日付・試合番号順で表示する
- 絞り込み条件: 日付範囲，選手名
- 削除済み選手は「（削除済み）」等のラベルで表示する

## アルゴリズム仕様 (Algorithm Specification)

### 評価スコア

スコアが小さいほど良い組み合わせとする:

```text
スコア = 連続対戦違反ペア数 × 1000 + 全ペアの級差合計
```

- **連続対戦違反**: 各選手の直前 2 試合（参照期間内）の対戦相手と同じ相手になった場合
  - 違反ペアには `note` に「連続対戦（止むを得ず）」を自動付与する
- **級差**: `|rank_a - rank_b|`（A=0，B=1，C=2，D=3，E=4，F=5）

### 探索方式

- 全ペアリングの組み合わせを探索し，評価スコアが最小の解を採用する
- 探索時間の上限を設ける
- 制限時間経過時点でのスコア最良の解を採用する

## 画面構成 (Screen Layout)

### 選手管理画面

- 選手一覧テーブル（name，grade，rank を列に表示）
- 追加・編集・削除の操作

### 対戦決定画面（メイン）

- 参加者選択エリア: チェックボックス付き選手一覧
- 参照期間設定エリア
- 休みの選手選択（参加者が奇数のとき表示）
- 対戦結果表示エリア:
  - 各ペアを「選手 A vs 選手 B（級差: N）」形式で表示
  - 連続対戦違反のペアは強調表示する
  - 各ペアに選手入れ替え用の操作を設ける

### 対戦履歴画面

- 対戦一覧テーブル（date，match_no，選手名 2 名，note を列に表示）
- 絞り込み（日付範囲，選手名）

## 未決定事項 (Open Issues)

- 対戦履歴の個別レコードの削除・編集機能を設けるか
- 削除済み選手の対戦履歴の表示方法の詳細
- 探索時間の上限値（旧システムでは 10 秒）
