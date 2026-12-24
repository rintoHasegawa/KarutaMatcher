/** 対戦決定の下書き（参加者の選択・決めかけのペア）の API のパス */
export const MATCH_DRAFT_API_PATH = '/api/match-draft';

/** 下書きの確定（対戦として保存する）の API のパス */
export const MATCH_DRAFT_COMMIT_API_PATH = '/api/match-draft/commit';

/** 下書きの形式の版（DraftState の形を変えて古い画面で読めなくなるときに上げる） */
export const MATCH_DRAFT_FORMAT_VERSION = 1;

/** 下書きに入れられる数・文字数の上限（DB の match_drafts の大きさの上限 200KB に収まる値にする） */
export const MATCH_DRAFT_MAX_PARTICIPANTS = 500;
export const MATCH_DRAFT_MAX_PAIRS = MATCH_DRAFT_MAX_PARTICIPANTS / 2;
export const MATCH_DRAFT_MAX_NOTE_LENGTH = 100;

/**
 * 日付が変わっても下書きを続きとして扱う時間（ミリ秒．最後の操作から）．
 * 前の日の下書きは空として扱うが，日付をまたいで練習しているときに決めかけの内容を消さない
 */
export const MATCH_DRAFT_CARRY_OVER_MS = 3 * 60 * 60 * 1000;

/** 他の人の操作と重なったときに，最新の状態へ適用し直して送る最大の回数 */
export const MATCH_DRAFT_MAX_CONFLICT_RETRIES = 5;

/** 重なったときに次に送るまでずらす時間の幅（ミリ秒．回数に比例して広げる） */
export const MATCH_DRAFT_CONFLICT_JITTER_MS = 100;

/** 通信に失敗したときに送り直すまでの時間（ミリ秒．失敗のたびに 2 倍にし，上限で止める） */
export const MATCH_DRAFT_RETRY_BASE_MS = 2_000;
export const MATCH_DRAFT_RETRY_MAX_MS = 30_000;

/** 応答が無い通信を失敗とみなすまでの時間（ミリ秒） */
export const MATCH_DRAFT_REQUEST_TIMEOUT_MS = 15_000;

/**
 * 「対戦を決める」の対戦履歴と，保存の確認の試合番号の取り直しを待つ最長の時間（ミリ秒）．
 * 過ぎても先へ進める（前回の履歴で決める・番号なしで保存できる）ため，押した人を待たせないよう，ほかの通信より短くする
 */
export const MATCH_DECISION_REFRESH_TIMEOUT_MS = 5_000;

/** 操作を送れないままこの時間が経ったら，画面に知らせる（ミリ秒） */
export const MATCH_DRAFT_DELAYED_NOTICE_MS = 3_000;

/** 下書きの共有の API・画面のメッセージ */
export const MATCH_DRAFT_MESSAGES = {
  invalidState: '下書きの内容が不正です',
  futureDate: '端末の日付が先の日付になっています。端末の日付と時刻を確かめてから、もう一度操作してください',
  noPairs: '対戦ペアがありません',
  unmatchedPlayers: '未対戦の選手がいるため保存できません。ペアか休みに入れてから、もう一度保存してください',
  /** 保存しようとした内容が，他の人の操作で変わっていた */
  changedByOthers: '他の端末で変更または保存されました。内容を確認してから、もう一度保存してください',
  /** 保存しようとした内容が，すでに保存されていた（他の人の保存・応答が届かなかった自分の保存） */
  alreadySaved: 'この対戦はすでに保存されています。対戦履歴で確認してください',
  saveFailed: '保存に失敗しました',
  /** 応答が届かず，下書きを取り直しても保存できたかを確かめられなかった（保存できていることがある） */
  saveConnectionFailed:
    'サーバーに接続できず、保存できたか確認できませんでした。ペアが残っている場合だけ、もう一度保存してください。消えている場合は対戦履歴で確認してください',
  /** 他の人の操作と重なり，自分の操作の相手（ペア・選手）が変わっていた */
  dropped: '他の人の操作と重なったため、直前の操作の一部を反映できませんでした。画面の内容を確認してください',
  rejected: '操作を保存できませんでした',
  loadFailed: '対戦決定の途中の状態を取得できませんでした（再試行中）。直らないときはページを再読み込みしてください',
  playersLoadFailed: '選手の一覧を取得できませんでした（再試行中）。直らないときはページを再読み込みしてください',
  delayed: '保存できていない操作があります（再試行中）',
  disconnected: '接続が切れています。他の人の変更は再接続後に反映されます',
  unsupported: 'アプリが新しくなりました。ページを再読み込みしてください',
} as const;
