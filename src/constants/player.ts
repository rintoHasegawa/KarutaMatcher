/** 選手名の最大文字数 */
export const PLAYER_NAME_MAX_LENGTH = 8;

/** 選手の読み（ひらがな）の最大文字数 */
export const PLAYER_NAME_KANA_MAX_LENGTH = 20;

/**
 * 選手を探す検索欄の placeholder（全画面で共通）
 * ローマ字でも探せることを伝える．幅の狭い欄（w-48）やモバイル幅でも切れないよう短くしている
 */
export const PLAYER_SEARCH_PLACEHOLDER = '名前・よみ・ローマ字';

/** 選手の候補をボタンで並べるときに出す最大の人数（超えた分は検索で絞り込んで探す） */
export const PLAYER_CANDIDATE_DISPLAY_LIMIT = 20;

/** 削除済みの選手の名前の横に付ける表記（括弧は半角に揃える） */
export const DELETED_PLAYER_LABEL = '(削除済み)';

/** 区分が付いていない選手の区分の表記 */
export const UNSET_GRADE_LABEL = '未設定';

/** ゲストでない選手の種別の表記 */
export const REGULAR_PLAYER_LABEL = '正規';

/** 所属かるた会名の無いゲストの種別の表記 */
export const GUEST_PLAYER_LABEL = 'ゲスト';

/** 所属かるた会名の最大文字数 */
export const GUEST_ORG_NAME_MAX_LENGTH = 6;

/**
 * まとめて登録・一括切り替えで，1 回に扱える選手の人数の上限．
 * - 一括切り替えは選手 ID を URL の条件に並べるため，200 人を超えると URL が長すぎて失敗する
 * - 変更履歴は 1 つの操作の変更を先頭 200 件まで返す．登録（人数分）に出欠の照合の変更が続いても，
 *   登録の人数が正しく表示されるよう 200 より少なくする
 */
export const PLAYER_BULK_MAX = 150;

/** アクティブな選手の状態の表記 */
export const ACTIVE_PLAYER_LABEL = 'アクティブ';

/** 非アクティブの選手の状態の表記 */
export const INACTIVE_PLAYER_LABEL = '非アクティブ';

/** アクティブ状態フィルタの選択肢 */
export const ACTIVE_FILTER_OPTIONS = [
  { value: 'active', label: ACTIVE_PLAYER_LABEL },
  { value: 'inactive', label: INACTIVE_PLAYER_LABEL },
  { value: 'all', label: 'すべて' },
] as const;

export type ActiveFilter = (typeof ACTIVE_FILTER_OPTIONS)[number]['value'];

/** 五十音の行（よみの順に並べた選手の見出しに使う．濁点・半濁点は外して照合する） */
export const KANA_ROWS = [
  { label: 'あ行', chars: 'ぁあぃいぅうぇえぉお' },
  { label: 'か行', chars: 'かきくけこゕゖ' },
  { label: 'さ行', chars: 'さしすせそ' },
  { label: 'た行', chars: 'たちっつてと' },
  { label: 'な行', chars: 'なにぬねの' },
  { label: 'は行', chars: 'はひふへほ' },
  { label: 'ま行', chars: 'まみむめも' },
  { label: 'や行', chars: 'ゃやゅゆょよ' },
  { label: 'ら行', chars: 'らりるれろ' },
  { label: 'わ行', chars: 'ゎわゐゑをん' },
] as const;
