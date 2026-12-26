/** 調整さんのホスト（取得はこのホストにだけ行う） */
export const CHOUSEISAN_HOST = 'chouseisan.com';

/** 調整さんの出欠表のパス */
export const CHOUSEISAN_SHEET_PATH = '/s';

/** 調整さんの出欠表のハッシュ（URL の h パラメータ） */
export const CHOUSEISAN_HASH_PATTERN = /^[0-9a-f]{32}$/i;

/** 調整さんの出欠表を取得するときのタイムアウト（ミリ秒） */
export const CHOUSEISAN_FETCH_TIMEOUT_MS = 10_000;

/** 調整さんの出欠表のレスポンスの上限（バイト）．実ページは 38 候補・26 人で約 110KB */
export const CHOUSEISAN_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** 取得時の User-Agent（利用者やかるた会を特定できる情報は入れない） */
export const CHOUSEISAN_USER_AGENT = 'KarutaMatcher (attendance import)';

/**
 * 対戦決定画面を開いたときの自動取り込みを省く間隔（ミリ秒）．
 * 直前に取り込んだばかりなら調整さんへ取りに行かない（開き直すたびに取得しないため）．
 * 「最新を取り込む」ボタンはこの間隔によらず取得する（ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS だけ空ける）
 */
export const ATTENDANCE_AUTO_REFRESH_INTERVAL_MS = 60_000;

/**
 * 「最新を取り込む」（強制の取り込み）でも空ける最短の間隔（ミリ秒）．
 * 連打や複数の利用者の同時操作で調整さんへの取得が増えないよう，前回の取り込みからこの間隔が
 * 経っていない出欠表は取りに行かず，保存済みの内容をそのまま返す（エラーにはしない）
 */
export const ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS = 15_000;

/** 1 つのかるた会に登録できる出欠表の上限 */
export const ATTENDANCE_SHEETS_MAX = 50;

/** 出欠表のタイトル・候補・名前・コメントの最大文字数（DB の CHECK 制約と揃える） */
export const ATTENDANCE_TITLE_MAX_LENGTH = 200;
export const ATTENDANCE_CHOICE_LABEL_MAX_LENGTH = 200;
export const ATTENDANCE_TIME_LABEL_MAX_LENGTH = 100;
export const ATTENDANCE_NAME_MAX_LENGTH = 100;
export const ATTENDANCE_COMMENT_MAX_LENGTH = 1000;

/** 1 つの出欠表で受け付ける候補・回答者の上限（想定外に大きいページを保存しない） */
export const ATTENDANCE_MAX_CHOICES = 200;
export const ATTENDANCE_MAX_RESPONDENTS = 300;

/** 回答の値（調整さんの値と同じ） */
export const ATTENDANCE_ANSWER = {
  NONE: 0,
  YES: 1,
  MAYBE: 2,
  NO: 3,
} as const;

export type AttendanceAnswer = (typeof ATTENDANCE_ANSWER)[keyof typeof ATTENDANCE_ANSWER];

/** 回答の表示記号 */
export const ATTENDANCE_ANSWER_MARKS: Record<AttendanceAnswer, string> = {
  0: '－',
  1: '○',
  2: '△',
  3: '×',
};

/** 出欠表の API・画面のメッセージ */
export const ATTENDANCE_MESSAGES = {
  invalidUrl: '調整さんの出欠表の URL（https://chouseisan.com/s?h=… の形）を入力してください',
  duplicate: 'この出欠表は登録済みです',
  tooMany: `出欠表は ${ATTENDANCE_SHEETS_MAX} 件まで登録できます。使わなくなった出欠表を削除してください`,
  notFound: '出欠表が見つかりません',
  fetchFailed: '調整さんにつながりませんでした。時間をおいて再度お試しください',
  parseFailed: '調整さんの出欠表を読み取れませんでした（調整さんのページの形が変わった可能性があります）',
  sourceNotFound: '調整さんに出欠表が見つかりませんでした。URL が正しいか、調整さんで削除されていないかを確かめてください',
  listFailed: '出欠表の取得に失敗しました',
  saveFailed: '出欠表の保存に失敗しました',
  deleteFailed: '出欠表の削除に失敗しました',
  detailFailed: '出欠表の取得に失敗しました',
  connectionFailed: 'サーバーに接続できませんでした。通信状況を確認して再度お試しください',
  // アプリ内の出欠表（Issue #274）
  titleRequired: '出欠表の名前を入力してください',
  titleTooLong: `出欠表の名前は ${ATTENDANCE_TITLE_MAX_LENGTH} 文字以内で入力してください`,
  choicesRequired: '候補（日付）を 1 つ以上追加してください',
  tooManyChoices: `候補は ${ATTENDANCE_MAX_CHOICES} 件までです`,
  invalidChoice: '候補の日付・時間帯が正しくありません',
  duplicateChoice: '同じ日付・時間帯の候補が重なっています',
  notAppSheet: 'この出欠表はアプリでは編集できません（調整さんで編集してください）',
  notChouseisanSheet: 'この出欠表は調整さんの出欠表ではありません',
  /** API の応答（画面は今の内容を読み直し，何が変わったかを出す） */
  sheetChanged: 'ほかの人が先に変更していたため、保存しませんでした',
  sheetChangedReloadFailed:
    'ほかの人が先に変更していたため、保存しませんでした。今の内容を読み込めなかったので、時間をおいてもう一度保存を押してください（入力は残っています）',
  choiceNotFound: '候補が見つかりません。画面を読み込み直してください',
  linkFailed: '回答用 URL の発行に失敗しました',
  answerLinkNotFound: '回答用 URL が正しくないか、作り直されて使えなくなっています。共有した人に新しい URL を確かめてください',
  nameRequired: '名前を入力してください',
  nameTooLong: `名前は ${ATTENDANCE_NAME_MAX_LENGTH} 文字以内で入力してください`,
  commentTooLong: `コメントは ${ATTENDANCE_COMMENT_MAX_LENGTH} 文字以内で入力してください`,
  invalidAnswers: '回答の内容が正しくありません',
  choicesChanged: '候補が変わりました。画面を読み込み直してから回答してください',
  tooManyResponses: `この出欠表に回答できるのは ${ATTENDANCE_MAX_RESPONDENTS} 人までです`,
  nameTaken: '同じ名前の回答がすでにあります',
  responseNotFound: '回答が見つかりません',
  /** 回答用ページで，直した名前の回答がほかにあるとき */
  answerNameTaken: (name: string) =>
    `「${name}」さんの回答がすでにあるため、保存しませんでした。その回答を直すときは、下の表の名前を押してください`,
  /** 回答用ページで，直している間にその回答が消されたとき */
  answerGone:
    '直していた回答は、ほかの人が削除したため、保存しませんでした。入力は残っています。もう一度「回答する」を押すと、新しい回答として保存します',
  /** 同じとき，全員の回答を読み直せなかった場合（新しい回答に切り替えない） */
  answerGoneReloadFailed:
    '直していた回答は、ほかの人が削除したため、保存しませんでした。今の回答を読み込めなかったので、時間をおいてもう一度送ってください（入力は残っています）',
  responseSaveFailed: '回答の保存に失敗しました',
  responseDeleteFailed: '回答の削除に失敗しました',
  playerNamesFailed: '選手の一覧を取得できなかったため、名前の候補は出ません。回答はこのまま直せます',
} as const;

/** 出欠表の取り込み元（attendance_sheets.source） */
export const ATTENDANCE_SOURCE = {
  /** 調整さんから取り込んだ出欠表（回答は調整さんで行う） */
  CHOUSEISAN: 'chouseisan',
  /** アプリで作った出欠表（回答用 URL で回答を集める） */
  APP: 'app',
} as const;

export type AttendanceSource = (typeof ATTENDANCE_SOURCE)[keyof typeof ATTENDANCE_SOURCE];

/**
 * アプリの出欠表の回答者 ID（attendance_responses.source_member_id）の接頭辞．
 * DB 関数 save_attendance_response が 'app:' + 乱数で付ける（調整さんの回答者 ID と区別する）
 */
export const APP_RESPONSE_ID_PREFIX = 'app:';

/** 回答用ページのパス（/a/<トークン>．ログイン不要） */
export const ATTENDANCE_ANSWER_PAGE_PREFIX = '/a/';

/** 回答用 URL のトークンのバイト数（暗号論的乱数．base64url で 43 文字になる） */
export const ATTENDANCE_ANSWER_TOKEN_BYTES = 32;

/** 回答用 URL のトークンの形（base64url 43 文字．DB の CHECK 制約と揃える） */
export const ATTENDANCE_ANSWER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * パスが回答用ページ（/a/<トークンの形>）かを判定する（proxy でログイン不要にするページ）．
 * トークンの形でない /a/* は公開しない（未ログインならログインへ送る）
 */
export function isAttendanceAnswerPath(pathname: string): boolean {
  if (!pathname.startsWith(ATTENDANCE_ANSWER_PAGE_PREFIX)) return false;
  return ATTENDANCE_ANSWER_TOKEN_PATTERN.test(pathname.slice(ATTENDANCE_ANSWER_PAGE_PREFIX.length));
}

/** 回答用ページのパスを作る */
export function attendanceAnswerPath(token: string): string {
  return `${ATTENDANCE_ANSWER_PAGE_PREFIX}${token}`;
}

/**
 * 選手登録画面（/players/new）に渡すクエリ．
 * - FROM_ATTENDANCE_PARAM: 出欠の名前から来た印（値は FROM_ATTENDANCE_VALUE）．名前そのものは URL に入れず，sessionStorage で渡す
 * - RETURN_TO_PARAM: 登録・キャンセルの後に戻る画面（かるた会の中のパスだけ受け付ける）
 */
export const FROM_ATTENDANCE_PARAM = 'fromAttendance';
export const FROM_ATTENDANCE_VALUE = '1';
export const RETURN_TO_PARAM = 'returnTo';

/**
 * 選手登録画面に渡す，一致する選手がいなかった調整さんの名前を保存する sessionStorage のキー
 * （名前の欄に最初から入れ，登録の直後にこの名前の回答を照合し直す）
 */
export const ATTENDANCE_REGISTER_NAME_STORAGE_KEY = 'attendanceRegisterName';

/**
 * 対戦を決める画面から選手登録へ移るときに，選んでいた時間帯で回答が選手に当たっていた選手 ID を保存する sessionStorage のキー．
 * 戻ったときに，ここに無い（登録で新しく当たった）○ の選手だけを参加者に加える（手で変えた選択は保つ）
 */
export const ATTENDANCE_REGISTER_PENDING_STORAGE_KEY = 'attendanceRegisterKnownPlayerIds';
