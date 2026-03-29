# セキュリティ・アクセス設計 (Security & Access Design)

## 権限モデル (Role Model)

### 権限の段階

| 権限 | ロール値 | 説明 |
| --- | --- | --- |
| サービス管理者 | `admin` | システム全体の管理者 |
| かるた会マスター | `master` | 各かるた会に 1 名 |
| 編集メンバー | `editor` | マスターから権限を付与されたメンバー |
| 閲覧メンバー | `viewer` | 閲覧のみ |

### 権限ごとの操作範囲

| 操作 | admin | master | editor | viewer |
| --- | --- | --- | --- | --- |
| かるた会の新規作成 | o | - | - | - |
| マスターアカウントの発行 | o | - | - | - |
| データの完全復元 | o | - | - | - |
| メンバーの招待・権限管理 | o | o | - | - |
| かるた会の設定変更 | o | o | - | - |
| 変更ログの閲覧 | o | o | - | - |
| 選手の登録・編集・削除 | o | o | o | - |
| 対戦の決定・記録 | o | o | o | - |
| 直近の変更の取り消し（Undo） | o | o | o | - |
| 選手一覧・対戦履歴・統計の閲覧 | o | o | o | o |

### 運用ルール

- かるた会の新規作成・マスターアカウントの発行はサービス管理者への連絡が必要
- マスターが編集権限を持つメンバーを管理する

## テーブル設計 (Database Schema)

### users

| カラム | 型 | 説明 |
| --- | --- | --- |
| `id` | UUID (PK) | Supabase Auth のユーザー ID |
| `org_id` | UUID (FK) | 所属かるた会の ID |
| `role` | TEXT | 権限（`admin` / `master` / `editor` / `viewer`） |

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

## 変更ログ (Audit Log)

- すべてのデータ変更について「誰が」「いつ」「何を変更したか」を記録する
- 変更ログはかるた会マスターおよびサービス管理者が閲覧できる

## データ復元 (Data Recovery)

- **軽微な変更の取り消し**: 各かるた会の画面から直近の変更を元に戻せる（Undo）
- **重大な復元**: Undo では戻せない変更（大量削除等）はサービス管理者に連絡して復元する
- `audit_logs` の `old_data` を保持することで，サービス管理者による復元が可能
