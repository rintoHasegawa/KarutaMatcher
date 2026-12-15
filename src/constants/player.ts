/** 選手名の最大文字数 */
export const PLAYER_NAME_MAX_LENGTH = 8;

/** 選手名（カナ）の最大文字数 */
export const PLAYER_NAME_KANA_MAX_LENGTH = 20;

/** 削除済みの選手の名前の横に付ける表記（括弧は半角に揃える） */
export const DELETED_PLAYER_LABEL = '(削除済み)';

/** 所属かるた会名の最大文字数 */
export const GUEST_ORG_NAME_MAX_LENGTH = 6;

/** アクティブ状態フィルタの選択肢 */
export const ACTIVE_FILTER_OPTIONS = [
  { value: 'active', label: 'アクティブ' },
  { value: 'inactive', label: '非アクティブ' },
  { value: 'all', label: 'すべて' },
] as const;

export type ActiveFilter = (typeof ACTIVE_FILTER_OPTIONS)[number]['value'];
