/** チーム名の最大文字数（DB の team_matches の CHECK 制約と揃える） */
export const TEAM_NAME_MAX_LENGTH = 50;

/** 団体戦を作るときに最初から入っているチーム名 */
export const DEFAULT_TEAM_NAMES = {
  team1: 'チームA',
  team2: 'チームB',
} as const;

/** 団体戦（team_matches）の API・画面のメッセージ */
export const TEAM_MATCH_MESSAGES = {
  invalidTeamName: `チーム名は1〜${TEAM_NAME_MAX_LENGTH}文字で入力してください`,
  noPairs: '団体戦に入れるペアを1組以上選んでください',
  invalidPairs: '団体戦に入れるペアの指定が不正です',
  pairsNotInSameMatch: '同じ日・同じ試合番号のペアだけを団体戦にまとめられます',
  pairsInOtherTeam: '別の団体戦に入っているペアは選べません',
  pairsChanged: 'ペアが他の操作で変わりました．画面を読み込み直してから，もう一度操作してください',
  changedByOthers:
    'ほかの人がこの団体戦を先に変更していたため，保存しませんでした．今の内容を確かめて，もう一度操作してください',
  /** 変更のフォームを開いている間に，ほかの人が変更していた（今の内容はフォームの上の一覧に出ている） */
  formChangedByOthers: (team1Name: string, team2Name: string) =>
    `ほかの人がこの団体戦（今は「${team1Name} vs ${team2Name}」）を先に変更していたため，保存しませんでした．上の一覧で今の内容を確かめてください．もう一度押すと，今の入力で保存します`,
  notFound: '団体戦が見つかりません',
  /** 変更・ペアの追加をしている間に，ほかの人が団体戦を解除していた */
  dissolvedByOthers:
    '操作していた団体戦は，ほかの人が解除しました．変更は保存していません．必要なら「団体戦を作る」から作り直せます',
  createFailed: '団体戦の作成に失敗しました',
  updateFailed: '団体戦の更新に失敗しました',
  deleteFailed: '団体戦の解除に失敗しました',
  swapFailed: '左右の入れ替えに失敗しました',
  fetchFailed: '団体戦の取得に失敗しました',
  noIndividualPairs: '個人戦のペアはありません（すべて団体戦に入っています）',
  /** 編集している間に，ほかの人が試合のペアを全部削除した */
  allPairsDeleted: 'この試合のペアはすべて削除されています。「ペアを追加」から入力し直せます',
  unsavedChanges: '団体戦を変更する前に，ペアの変更を保存するか破棄してください',
} as const;


/**
 * 対戦決定画面・試合の編集画面でペアごとドラッグするときの dataTransfer の型．
 * 選手のドラッグ（text/plain の JSON）と区別し，選手の入れ替え先がペアのドラッグを受け取らないようにする
 */
export const PAIR_DRAG_TYPE = 'application/x-karuta-matcher-pair';
