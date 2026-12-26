/** 直近の調子に出す試合数 */
export const RECENT_FORM_SIZE = 10;

/** 得意・苦手の相手に選ぶのに必要な，勝敗が記録された試合数（少ない試合数の偶然を「得意」と見せないため） */
export const MIN_MATCHES_FOR_AFFINITY = 5;

/** 接戦とみなす枚数差の上限（この枚数以下） */
export const CLOSE_GAME_MAX_DIFF = 5;

/** 年度の始まりの月 */
export const FISCAL_YEAR_START_MONTH = 4;

/** 履歴で一度に出す日数 */
export const HISTORY_DAYS_PER_PAGE = 20;

/** 月ごとの推移で一度に出す月数 */
export const TREND_MONTHS_PER_PAGE = 12;

/** 一覧で一度に出す相手の人数 */
export const OPPONENTS_PER_PAGE = 50;

/** 画面に戻ってきたとき，前の読み込みからこの時間が過ぎていれば読み直す */
export const REFRESH_AFTER_MS = 60 * 1000;

/** 読み直しをあきらめて，前の記録のまま知らせるまでの時間 */
export const REFRESH_TIMEOUT_MS = 15 * 1000;

/** 選手の行が読めなかったときの名前（かるた会アプリの統計と同じ表記） */
export const UNKNOWN_PLAYER_NAME = '不明';
