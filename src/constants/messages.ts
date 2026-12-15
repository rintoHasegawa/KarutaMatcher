/** 区分選択肢（grade-options）操作の失敗メッセージ */
export const GRADE_OPTION_MESSAGES = {
  fetchFailed: '区分の取得に失敗しました',
  addFailed: '区分の追加に失敗しました',
  updateFailed: '区分の更新に失敗しました',
  deleteFailed: '区分の削除に失敗しました',
  reorderFailed: '並べ替えに失敗しました',
} as const;

/** 区分テンプレート（grade-template）操作の失敗メッセージ */
export const GRADE_TEMPLATE_MESSAGES = {
  fetchFailed: 'テンプレート情報の取得に失敗しました',
  applyFailed: 'テンプレートの適用に失敗しました',
  deleteFailed: 'テンプレートの削除に失敗しました',
} as const;

/** ソート設定（sort-settings）操作の失敗メッセージ */
export const SORT_SETTINGS_MESSAGES = {
  fetchFailed: 'ソート設定の取得に失敗しました',
  updateFailed: 'ソート設定の更新に失敗しました',
} as const;

/** 認証・オンボーディング操作の失敗メッセージ */
export const AUTH_MESSAGES = {
  networkError: '通信に失敗しました。ネットワークを確認して再度お試しください',
} as const;

/** 対戦履歴の手入力追加における試合番号（自動採番）の失敗メッセージ */
export const MATCH_NO_MESSAGES = {
  fetchFailed: '試合番号の取得に失敗しました。ページを再読み込みしてください',
  notReady: '試合番号が決まっていないため保存できません',
} as const;

/** 選手（players）の登録・編集の失敗メッセージ */
export const PLAYER_MESSAGES = {
  createFailed: '選手の登録に失敗しました。時間をおいて再度お試しください',
  updateFailed: '選手の更新に失敗しました。時間をおいて再度お試しください',
  deleteFailed: '選手の削除に失敗しました。時間をおいて再度お試しください',
} as const;

/** API 共通の失敗メッセージ（500 応答の本文。DB のエラー文はクライアントに返さない） */
export const API_MESSAGES = {
  unexpectedError: '予期しないエラーが発生しました',
} as const;

/** メンバー管理（権限変更・削除）の失敗メッセージ */
export const MEMBER_MESSAGES = {
  roleChangeFailed: '権限の変更に失敗しました。時間をおいて再度お試しください',
  deleteFailed: 'メンバーの削除に失敗しました。時間をおいて再度お試しください',
} as const;
