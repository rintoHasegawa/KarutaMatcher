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

/** 対戦を保存する日付（今日．ブラウザのローカル時刻）が使えないときのメッセージ */
export const MATCH_DATE_MESSAGES = {
  /** 画面を開いた直後など，今日の日付がまだ決まっていない */
  notReady: '日付が決まっていないため保存できません。少し待ってからもう一度保存してください',
  /** 表示している日付のまま日をまたいだ（表示は新しい日付に更新済み） */
  changed: '日付が変わったため保存を中止しました。表示の日付と試合番号を確認して、もう一度保存してください',
} as const;

/** 対戦履歴の手入力追加における試合番号（自動採番）の失敗メッセージ */
export const MATCH_NO_MESSAGES = {
  fetchFailed: '試合番号の取得に失敗しました。ページを再読み込みしてください',
  notReady: '試合番号が決まっていないため保存できません',
  /** 対戦を決める画面用．保存の時点で番号を取り直して割り当てるため，再読み込みではなく保存できることを伝える */
  fetchFailedAssignOnSave: '試合番号を取得できませんでした（保存時に次の番号を割り当てます）',
} as const;

/** 組み合わせの計算に使う対戦履歴（対戦・休み）の取得の失敗メッセージ */
export const MATCH_HISTORY_LOAD_MESSAGES = {
  /** 1 度も取得できていない（対戦を決められない） */
  loadFailed: '対戦履歴を取得できなかったため、「対戦を決める」を使えません。参加者の選択と手動でのペア作りはできます',
  /** 取り直しに失敗し，前回の履歴を使っている */
  refreshFailed: '対戦履歴の更新に失敗しました。最新の対戦が組み合わせに反映されない可能性があります',
  /** 保存の後の取り直しに失敗した（保存した試合が手元の履歴に無いため，対戦を決められない） */
  reloadAfterSaveFailed:
    '保存後の対戦履歴を取得できなかったため、「対戦を決める」を使えません。参加者の選択と手動でのペア作りはできます',
} as const;

/** 選手（players）の登録・編集の失敗メッセージ */
export const PLAYER_MESSAGES = {
  createFailed: '選手の登録に失敗しました。時間をおいて再度お試しください',
  updateFailed: '選手の更新に失敗しました。時間をおいて再度お試しください',
  deleteFailed: '選手の削除に失敗しました。時間をおいて再度お試しください',
  /** 会に選手が 1 人もいないとき（既定の表示で 0 件） */
  empty: '選手が登録されていません',
  /** 検索・絞り込みの結果が 0 件のとき（選手が消えたと誤解させないよう，上と分ける） */
  noMatch: '条件に一致する選手がいません',
} as const;

/** API 共通の失敗メッセージ（500 応答の本文。DB のエラー文はクライアントに返さない） */
export const API_MESSAGES = {
  unexpectedError: '予期しないエラーが発生しました',
} as const;

/** かるた会の一覧・作成（作成は運営だけが行う）のメッセージ */
export const ORGANIZATION_MESSAGES = {
  fetchFailed: 'かるた会の一覧を取得できませんでした。ページを再読み込みしてください',
  createForbidden: '新しいかるた会は運営が作成します。始めたい方は運営へご連絡ください',
} as const;

/** メンバー管理（招待・権限変更・選手の結びつけ・削除）のメッセージ */
export const MEMBER_MESSAGES = {
  /** 招待メールを送ったとき */
  invited: '招待メールを送信しました',
  /** 登録済みの人をそのまま所属させたとき（招待メールは送られない） */
  added: 'メンバーに追加しました',
  alreadyMember: 'この人は既にこのかるた会のメンバーです。権限や選手は下の一覧で変更してください',
  justRegistered: 'このメールアドレスはたった今登録されました。もう一度「招待する」を押してください',
  inviteFailed: 'メンバーの招待に失敗しました。時間をおいて再度お試しください',
  roleChangeFailed: '権限の変更に失敗しました。時間をおいて再度お試しください',
  deleteFailed: 'メンバーの削除に失敗しました。時間をおいて再度お試しください',
  playerChangeFailed: '選手の設定に失敗しました。時間をおいて再度お試しください',
  fetchFailed: 'メンバーの一覧を取得できませんでした。ページを再読み込みしてください',
  playersFetchFailed: '選手の一覧を取得できませんでした。ページを再読み込みしてください',
  invalidPlayer: '選手の指定が不正です。ゲスト・削除済みの選手は選べません',
  playerTaken: 'この選手は既に別のメンバーに設定されています',
  notFound: 'メンバーが見つかりません',
  /** 待っている間に自分が降格された場合にも出る */
  manageForbidden: '権限がありません',
  adminProtected: '管理者の権限は変更・削除できません',
  masterDeleteForbidden:
    'マスターは削除できません。先に権限を編集メンバーか閲覧メンバーに変更してください',
  masterPlayerForbidden: 'ほかのマスター・管理者の選手は変更できません。本人が設定します',
  /** 画面が見ていた権限が，今の権限と違うとき（画面は一覧を取り直す） */
  roleChangedByOther:
    'ほかの人がこのメンバーの権限を変更していたため、変更しませんでした。一覧で今の権限を確かめてください',
  lastMaster: 'マスターがいなくなるため変更できません。先にほかの人をマスターにしてください',
} as const;
