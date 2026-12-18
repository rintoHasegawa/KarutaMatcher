/**
 * 変更履歴（audit_logs）の操作者を service role の API ルートから DB に伝えるリクエストヘッダー．
 * DB の監査トリガーは auth.role() = 'service_role' のときだけこれを信用する
 * （利用者の JWT で送られた場合は無視される）．
 */
export const AUDIT_ACTOR_HEADER = 'x-audit-actor';

/**
 * 1 回の API リクエストで行う複数の書き込みを 1 つの操作として変更履歴にまとめるためのヘッダー．
 * 利用者も付けられる値のため表示上のまとまりのヒントにすぎず，認可には使わない．
 */
export const AUDIT_OPERATION_HEADER = 'x-audit-operation';

/** 変更履歴の保存期間（日）．DB の public.audit_log_retention() と揃える */
export const AUDIT_RETENTION_DAYS = 365;

/** 変更履歴の一覧で 1 回に取得する操作の数 */
export const AUDIT_PAGE_SIZE = 20;

/** 変更履歴に記録されるテーブル */
export const AUDIT_TABLES = [
  'players',
  'matches',
  'team_matches',
  'match_rests',
  'grade_templates',
  'grade_options',
  'memberships',
  'organizations',
  'attendance_sheets',
  'attendance_choices',
  'attendance_responses',
] as const;

export type AuditTable = (typeof AUDIT_TABLES)[number];

/**
 * 行全体を復元の対象にできるテーブル。memberships は記録・閲覧のみ。
 * organizations は使用する区分テンプレート（grade_template_id）だけを戻せる（ORG_RESTORABLE_FIELDS）。
 */
export const RESTORABLE_AUDIT_TABLES: readonly AuditTable[] = [
  'players',
  'matches',
  'team_matches',
  'match_rests',
  'grade_templates',
  'grade_options',
];

/** organizations で復元できる列（テンプレートの適用を戻したときに参照も戻すため．名前・ソート順は戻さない） */
export const ORG_RESTORABLE_FIELDS = ['grade_template_id'] as const;

/** 画面に出すテーブルの名前（絞り込みの選択肢にも使う） */
export const AUDIT_TABLE_LABELS: Record<AuditTable, string> = {
  players: '選手',
  matches: '対戦',
  team_matches: '団体戦',
  match_rests: '休み',
  grade_templates: '区分テンプレート',
  grade_options: '区分',
  memberships: 'メンバー',
  organizations: 'かるた会の設定',
  attendance_sheets: '出欠表',
  attendance_choices: '出欠表の候補',
  attendance_responses: '出欠の回答',
};

/** 変更履歴・復元の画面メッセージ */
export const AUDIT_MESSAGES = {
  fetchFailed: '変更履歴の取得に失敗しました',
  attentionFetchFailed: '確認が必要な変更の取得に失敗しました',
  previewFailed: '復元内容の確認に失敗しました',
  restoreFailed: '復元に失敗しました。時間をおいて再度お試しください',
  restoreStale: '確認画面を開いた後に変更がありました。もう一度内容を確認してください',
  restoreRowsFailed: '戻せない変更が含まれていたため、何も変更していません。確認画面で「戻せません」の行を確認してください',
  restoreTooOld: `${AUDIT_RETENTION_DAYS}日より前の日時は指定できません（それより古い変更履歴は削除されています）`,
  restoreTooLarge: '戻す変更が多すぎるため、一度に戻せません。日時を後ろにずらして分けて戻してください',
  invalidRequest: '復元の指定が不正です',
  restored: '元に戻しました',
  nothingToRestore: '戻す変更はありません',
} as const;

/** 「確認が必要な変更」を探す期間（日） */
export const AUDIT_ATTENTION_DAYS = 30;

/** 「確認が必要な変更」で返す操作の上限（画面では最初の数件だけ出し，残りは「もっと見る」） */
export const AUDIT_ATTENTION_MAX_OPERATIONS = 50;

/** 「確認が必要な変更」を最初に出す件数 */
export const AUDIT_ATTENTION_INITIAL_COUNT = 3;

/** 1 つの対戦・選手の履歴で読み込む変更の上限 */
export const AUDIT_RECORD_HISTORY_LIMIT = 200;

/** 最終変更をまとめて引くときの ID の上限（1 リクエスト） */
export const AUDIT_LATEST_MAX_IDS = 500;

/** 最終変更をまとめて引くとき，1 回の問い合わせに含める ID の数（応答の行数上限に収めるため） */
export const AUDIT_LATEST_CHUNK_SIZE = 25;

/** 最終変更を表示する画面のテーブル */
export const AUDIT_LATEST_TABLES = ['players', 'matches'] as const;
