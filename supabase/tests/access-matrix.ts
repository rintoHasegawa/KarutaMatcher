/**
 * DB の権限の一覧（誰が，どの表・関数を使えるか）．期待する権限の唯一の正本．
 *
 * access_matrix.test.ts が，実際の DB とこの一覧が完全に一致すること（多くても少なくても失敗）と，
 * 立場ごとに API から叩いた結果が一覧どおりになることを確かめる．
 *
 * テーブル・ビュー・関数を足したら，ここに足して権限を決める（手順は .claude/rules/access-control.md）．
 * 失敗したときに，一覧を実際の DB に合わせて直すだけにしない．先に，仕様
 * （docs/04_SPEC/SPEC_02「権限ごとの操作範囲」）どおりの権限かを確かめる．決めかねるときは狭い側にする．
 */

export const ROLES = ['admin', 'master', 'editor', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const OPERATIONS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const;
export type Operation = (typeof OPERATIONS)[number];

const MEMBERS: readonly Role[] = ['admin', 'master', 'editor', 'viewer'];
const WRITERS: readonly Role[] = ['admin', 'master', 'editor'];
const MANAGERS: readonly Role[] = ['admin', 'master'];

interface OperationRule {
  /** その会の行に対してこの操作ができるロール．ここに無いロール・会の外の人・anon はできない */
  roles: readonly Role[];
  /** 何のために許すか */
  use: string;
}

interface SelectRule extends OperationRule {
  /** AI クライアント（OAuth のトークン）にも，本人のロールの範囲で読ませるか．書き込みは常に拒否する */
  oauth: boolean;
}

/** 行の会（org_id）の付け替えを防ぐ方法 */
type OrgIdGuard = { trigger: string } | { notNeeded: string };

export interface TableRule {
  /**
   * ログインした利用者（authenticated）に許す操作．書いていない操作は権限ごと付けない．
   * anon にはどの表の権限も付けないため，書く欄は無い
   */
  authenticated: {
    SELECT?: SelectRule;
    INSERT?: OperationRule;
    UPDATE?: OperationRule;
    DELETE?: OperationRule;
  };
  /** SELECT を許す表のうち，誰にも読ませない列と理由 */
  hiddenColumns?: Record<string, string>;
  /** org_id 列を持つ表では必須 */
  orgIdGuard?: OrgIdGuard;
}

/** 付け替えを拒否する共通のトリガー（20261225154126_access_least_privilege.sql） */
const REJECT_ORG_ID_CHANGE: OrgIdGuard = { trigger: 'reject_org_id_change' };

/** public の全テーブル（ビュー・マテリアライズドビュー・外部テーブルを足したらそれも） */
export const TABLES: Record<string, TableRule> = {
  attendance_answer_links: {
    authenticated: {
      // トークンを知っていればログインせずに回答を書き込めるため，AI には読ませない（読み取り専用の抜け道になる）
      SELECT: { roles: WRITERS, oauth: false, use: '回答用 URL の表示・コピー' },
      INSERT: { roles: MANAGERS, use: 'アプリの出欠表の作成' },
      UPDATE: { roles: MANAGERS, use: '回答用 URL の作り直し' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  attendance_choices: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '出欠表の閲覧' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  attendance_responses: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '出欠表の閲覧' },
      DELETE: { roles: MANAGERS, use: 'アプリの出欠表の回答の削除' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  attendance_sheets: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '出欠表の閲覧' },
      INSERT: { roles: MANAGERS, use: '出欠表の登録・作成' },
      DELETE: { roles: MANAGERS, use: '出欠表の削除' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  audit_logs: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '変更履歴の閲覧' },
    },
    orgIdGuard: { notNeeded: '書き込むのはトリガー関数だけで，利用者には UPDATE の権限が無い' },
  },
  grade_options: {
    authenticated: {
      SELECT: {
        roles: MEMBERS,
        oauth: true,
        use: '区分の表示（共有のテンプレートの区分も読める）',
      },
      INSERT: { roles: WRITERS, use: '区分の追加' },
      UPDATE: { roles: WRITERS, use: '区分の編集・並べ替え' },
      DELETE: { roles: WRITERS, use: '区分の削除' },
    },
    orgIdGuard: {
      notNeeded:
        'org_id は grade_options_set_org_id トリガーが常にテンプレートから決め，テンプレートの付け替えは grade_options_reject_template_change が拒否する',
    },
  },
  grade_templates: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '区分テンプレートの表示（共有のものも読める）' },
      INSERT: {
        roles: MANAGERS,
        use: '区分テンプレートの選択・変更（会のテンプレートとして写す）',
      },
      DELETE: { roles: MANAGERS, use: '区分テンプレートの変更・削除' },
    },
    orgIdGuard: { trigger: 'grade_templates_reject_org_change' },
  },
  invitations: {
    authenticated: {
      // 招待先のメールアドレスは AI に読ませない
      SELECT: { roles: MANAGERS, oauth: false, use: '招待の記録の閲覧' },
      INSERT: { roles: MANAGERS, use: '招待メールを送った記録（invited_by が本人のときだけ）' },
    },
    hiddenColumns: { token: '招待トークンは誰にも読ませない（Issue #370）' },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  match_drafts: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '対戦決定の下書きの表示' },
      INSERT: { roles: WRITERS, use: '下書きの保存（save_match_draft）' },
      UPDATE: { roles: WRITERS, use: '下書きの保存・確定（save_match_draft・commit_match_draft）' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  match_rests: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '対戦履歴の閲覧' },
      INSERT: { roles: WRITERS, use: '対戦の記録（休み）' },
      UPDATE: { roles: WRITERS, use: '対戦の記録（休み）の編集' },
      DELETE: { roles: WRITERS, use: '対戦の記録（休み）の削除' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  matches: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '対戦履歴・統計の閲覧' },
      INSERT: { roles: WRITERS, use: '対戦の記録' },
      UPDATE: { roles: WRITERS, use: '対戦の結果の記録・編集' },
      DELETE: { roles: WRITERS, use: '対戦の削除' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  // 呼び出し回数・書き込みの許可は，本人にも直接は触らせない（SECURITY DEFINER 関数だけが読み書きする）
  mcp_call_counts: { authenticated: {} },
  mcp_write_permissions: { authenticated: {} },
  memberships: {
    authenticated: {
      // ほかに，誰でも自分の行は読める（access_hardening.test.ts）．editor・viewer にほかの人の権限は見せない
      SELECT: { roles: MANAGERS, oauth: true, use: 'メンバーの一覧，自分の所属・権限の確認' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  organizations: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: 'かるた会の一覧・設定の表示' },
      UPDATE: { roles: MANAGERS, use: 'かるた会の設定変更（ソート順・区分テンプレート）' },
    },
  },
  players: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '選手一覧の閲覧' },
      INSERT: { roles: WRITERS, use: '選手の登録' },
      // 物理削除（DELETE）は許さない
      UPDATE: { roles: WRITERS, use: '選手の編集・削除（deleted_at を入れる論理削除）' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  team_matches: {
    authenticated: {
      SELECT: { roles: MEMBERS, oauth: true, use: '団体戦の閲覧' },
      INSERT: { roles: WRITERS, use: '団体戦の作成' },
      UPDATE: { roles: WRITERS, use: '団体戦の変更' },
      DELETE: { roles: WRITERS, use: '団体戦の解除' },
    },
    orgIdGuard: REJECT_ORG_ID_CHANGE,
  },
  // 利用者のトークンでは読み書きしない（サーバーだけが使う）
  users: { authenticated: {} },
};

/** 関数を実行できる DB ロール（所有者は書かない）．PUBLIC は全員（anon を含む）で，許す関数は無い */
export type Executor = 'PUBLIC' | 'anon' | 'authenticated' | 'service_role' | 'supabase_auth_admin';

export interface FunctionRule {
  execute: readonly Executor[];
  /** なぜその範囲か */
  reason: string;
}

const internal = (reason: string): FunctionRule => ({ execute: [], reason: `内部用: ${reason}` });

/**
 * public の全関数（トリガー関数を除く）．キーは引数の型まで書く
 * （同じ名前で引数の違う関数を足したときも見つけるため）．
 * トリガー関数は RPC で呼べないため書かない（anon・authenticated に EXECUTE が付いていないことだけを検査する）
 */
export const FUNCTIONS: Record<string, FunctionRule> = {
  // --- RLS の評価で使う ---
  'is_org_member(uuid)': {
    execute: ['authenticated', 'service_role'],
    reason: 'RLS の判定．自分がその会のメンバーかだけを返す',
  },
  'current_user_role_in(uuid)': {
    execute: ['authenticated', 'service_role'],
    reason: 'RLS の判定．その会での自分のロールだけを返す',
  },
  'is_oauth_client_request()': {
    execute: ['anon', 'authenticated', 'service_role'],
    reason: 'TO public の RESTRICTIVE ポリシーの判定．自分のトークンの種類だけを返す',
  },
  'realtime_topic_org_id(text)': {
    execute: ['authenticated'],
    reason: 'realtime.messages の RLS の判定．渡した文字列から会の ID を取り出すだけ',
  },

  // --- 画面・API が利用者のトークンで呼ぶ（SECURITY INVOKER．RLS が効く） ---
  'save_match_draft(uuid,bigint,date,jsonb)': {
    execute: ['authenticated'],
    reason: '対戦決定の下書きの保存',
  },
  'commit_match_draft(uuid,bigint,date,jsonb,jsonb,uuid,jsonb)': {
    execute: ['authenticated'],
    reason: '対戦決定の確定',
  },
  'save_match_pairings(uuid,date,integer,jsonb,jsonb)': {
    execute: ['authenticated'],
    reason: '対戦の組み合わせの編集',
  },
  'save_match_results(uuid,jsonb)': {
    execute: ['authenticated'],
    reason: '対戦の結果の記録',
  },
  'create_team_match(uuid,date,text,text,uuid[])': {
    execute: ['authenticated', 'service_role'],
    reason: '団体戦の作成',
  },
  'update_team_match(uuid,uuid,text,text,uuid[])': {
    execute: ['authenticated', 'service_role'],
    reason: '団体戦の変更',
  },
  'update_team_match_if_unchanged(uuid,uuid,text,text,uuid[],text,text,uuid[])': {
    execute: ['authenticated'],
    reason: '団体戦の変更（ほかの人の変更を上書きしない）',
  },

  // --- 画面・API が利用者のトークンで呼ぶ（SECURITY DEFINER．関数の中で所属・ロールを確かめる） ---
  'list_audit_operations(uuid,integer,bigint,timestamp with time zone,timestamp with time zone,uuid,text,integer)':
    { execute: ['authenticated'], reason: '変更履歴の閲覧．会のメンバーだけ' },
  'restore_audit_changes(uuid,text,uuid,uuid,timestamp with time zone,boolean,bigint,boolean)': {
    execute: ['authenticated'],
    reason: '変更履歴からの復元．admin / master だけ',
  },
  'list_member_player_names(uuid)': {
    execute: ['authenticated'],
    reason: 'メンバーの選手名の表示．会のメンバーだけ．権限（role）は返さない',
  },
  'list_mcp_write_permissions()': {
    execute: ['authenticated'],
    reason: '「AI 連携」画面．自分の許可だけ',
  },
  'set_mcp_write_permission(uuid,boolean)': {
    execute: ['authenticated'],
    reason: '「AI 連携」画面．自分の許可だけ．AI クライアントのトークンは拒否する',
  },

  // --- AI クライアント（OAuth のトークン）が呼ぶ．OAuth のトークンも DB ロールは authenticated ---
  'register_mcp_call()': {
    execute: ['authenticated'],
    reason: 'MCP の呼び出しの確認と，自分の回数の記録',
  },
  'mcp_check_write(uuid)': {
    execute: ['authenticated'],
    reason: '自分がその会に書き込んでよいかの確認',
  },
  'mcp_record_match_results(uuid,jsonb)': {
    execute: ['authenticated'],
    reason: '対戦結果の記録．書き込みの許可・ロールを関数の中で確かめる',
  },
  'mcp_create_player(uuid,jsonb,boolean)': {
    execute: ['authenticated'],
    reason: '選手の登録．書き込みの許可・ロールを関数の中で確かめる',
  },
  'mcp_update_player(uuid,uuid,jsonb)': {
    execute: ['authenticated'],
    reason: '選手の編集．書き込みの許可・ロールを関数の中で確かめる',
  },
  'mcp_save_match_draft(uuid,bigint,uuid[],jsonb,uuid,boolean,jsonb,bigint)': {
    execute: ['authenticated'],
    reason: '組み合わせの下書き．書き込みの許可・ロールを関数の中で確かめる',
  },

  // --- サーバーだけが呼ぶ（利用者が呼べると，操作者や権限の確認を迂回できる） ---
  'change_member_role(uuid,uuid,uuid,text,boolean,uuid)': {
    execute: ['service_role'],
    reason: '権限の変更．操作者を引数で受け取る',
  },
  'apply_attendance_snapshot(uuid,uuid,text,timestamp with time zone,jsonb,jsonb)': {
    execute: ['service_role'],
    reason: '調整さんの取り込み．API がロールを確かめてから呼ぶ',
  },
  'save_app_attendance_choices(uuid,uuid,text,jsonb)': {
    execute: ['service_role'],
    reason: 'アプリの出欠表の候補の保存．API がロールを確かめてから呼ぶ',
  },
  'save_attendance_response(uuid,uuid,uuid,text,text,text,jsonb,uuid,integer)': {
    execute: ['service_role'],
    reason: 'ログインしない回答の保存．API が回答用 URL のトークンを確かめてから呼ぶ',
  },

  // --- そのほか ---
  'keepalive()': {
    execute: ['anon'],
    reason: '無料プランの一時停止を防ぐ定期アクセス．現在時刻を返すだけ（Issue #211）',
  },
  'reject_password_login_access_token(jsonb)': {
    execute: ['supabase_auth_admin'],
    reason: 'Supabase Auth のフック．パスワードのログインを拒否する',
  },

  // --- ほかの関数・pg_cron からだけ使う ---
  'audit_log_retention()': internal('変更履歴の保存期間'),
  'audit_project(jsonb,text[])': internal('復元の比較'),
  'audit_request_header(text)': internal('操作者・操作 ID の読み取り'),
  'audit_restore_apply_row(text,uuid,uuid,jsonb,text[])': internal('復元の書き込み'),
  'audit_table_columns(text)': internal('復元の対象の列'),
  'audit_try_uuid(text)': internal('UUID への変換'),
  'purge_expired_audit_logs()': internal('古い変更履歴の掃除（pg_cron）'),
  'mcp_authorize_write(uuid)': internal('AI の書き込みの認可'),
  'mcp_call_limits()': internal('MCP の呼び出し回数の上限'),
  'mcp_match_draft_in_progress(uuid,jsonb)': internal('下書きの状態の判定'),
  'mcp_match_draft_reference_period(jsonb)': internal('下書きの参照期間'),
  'mcp_match_json(matches)': internal('AI への応答の形'),
  'mcp_normalize_name(text)': internal('名前の比較'),
  'mcp_player_json(players)': internal('AI への応答の形'),
  'mcp_rematch_attendance(uuid,text[],uuid)': internal('出欠の回答と選手の結びつけ直し'),
  'mcp_text_length(text)': internal('入力の検査'),
  'mcp_to_hiragana(text)': internal('入力の整形'),
  'mcp_trim(text)': internal('入力の整形'),
  'mcp_validate_player(uuid,jsonb,boolean)': internal('入力の検査'),
  'mcp_write_permission_active(uuid,uuid)': internal('書き込みの許可の判定'),
};

/** search_path を空に固定していなくてよい関数と理由 */
export const SEARCH_PATH_EXCEPTIONS: Record<string, string> = {
  'dev_autojoin_test_org()':
    'ローカルだけの seed（supabase/seeds/dev_autojoin.sql）のトリガー関数．本番には無い',
};

/** 対象ロールを authenticated に限らなくてよいポリシーと理由．拒否するだけの RESTRICTIVE に限る */
export const TO_PUBLIC_POLICIES: Record<string, string> = {
  oauth_client_no_select: 'どのロールで来ても AI クライアントを拒否する',
  oauth_client_no_insert: 'どのロールで来ても AI クライアントを拒否する',
  oauth_client_no_update: 'どのロールで来ても AI クライアントを拒否する',
  oauth_client_no_delete: 'どのロールで来ても AI クライアントを拒否する',
};

/**
 * org_id を持つ表を，org_id 抜きで指してよい外部キーと，ほかの会の行を指せない理由．
 * 外部キーの検査は RLS を通らないため，ふつうは (xxx_id, org_id) の複合外部キーにする
 */
export const FOREIGN_KEYS_WITHOUT_ORG: Record<string, string> = {
  grade_options_template_id_fkey:
    '共有のテンプレート（org_id が NULL）も指すため．RLS がテンプレートの会のロールを見て，org_id もそこから決まる',
  players_grade_option_id_fkey:
    '共有の区分（org_id が NULL）も指すため．players_check_grade_option トリガーが会を確かめる',
  organizations_grade_template_id_fkey:
    '共有のテンプレートも指すため．organizations_check_grade_template トリガーが会を確かめる',
};
