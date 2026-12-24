import type { AuditTable } from './audit';

/**
 * かるた会ごとの Realtime チャンネルのトピック（例: org:<かるた会 ID>）．
 * DB の RLS（realtime.messages の org_channel_* ポリシー）と送信側（realtime_notify_audit_change）が
 * この形を前提にしているため，変えるときはマイグレーションも合わせて変える
 */
export function orgChannelTopic(orgId: string): string {
  return `org:${orgId}`;
}

/** DB の変更を知らせる Broadcast のイベント名（realtime_notify_audit_change が送る） */
export const DB_CHANGE_EVENT = 'db_change';

/** 対戦決定の下書きが変わったことを知らせる Broadcast のイベント名（realtime_notify_match_draft_change が version だけを送る） */
export const DRAFT_CHANGE_EVENT = 'draft_change';

/**
 * 編集フォームの入力途中の内容を画面どうしで送り合う Broadcast のイベント名（Issue #258）．
 * 上の 2 つと違い，DB ではなくほかの利用者の画面が直接送るため，受け取った内容は信用せず形を検証する
 */
export const FORM_SHARE_EVENT = 'form_share';

/** 入力途中の内容をまとめて送る間隔（ミリ秒．1 文字ごとに送ると Realtime の 1 秒あたりの件数の上限に近づくため） */
export const FORM_SHARE_SEND_INTERVAL_MS = 200;

/** 最後の入力から「○○さんが入力中」を出し続ける時間（ミリ秒） */
export const FORM_SHARE_TYPING_MS = 5000;

/**
 * 自分の入力がほかの画面に届いたとみなすまでの時間（ミリ秒）．これより前の入力を，相手が見ないまま上書きしていたら，
 * 接続が切れていて届かなかったとみなして知らせる（ほぼ同時の入力では知らせない）
 */
export const FORM_SHARE_DELIVERY_MS = 1000;

/**
 * だれかが画面を離れてから，残った人が今の内容を送り直すまでの時間（ミリ秒）．
 * 離れたことの知らせは画面ごとに少しずれて届くため，全員に届いてから送るように遅らせる
 */
export const FORM_SHARE_RESEND_DELAY_MS = 700;

/** だれかが画面を離れてから，残った人が送り直した内容を待つ時間（ミリ秒．上の値より十分長くする） */
export const FORM_SHARE_CONFIRM_MS = 2500;

/**
 * 入力の新旧を決める番号を，今の時刻（ミリ秒）よりどれだけ先まで受け取るか．番号は時刻を基に付けるため，ふつうは
 * ほとんど先に進まない．時刻の見積もりの誤差（数秒）より十分大きくしたうえで，極端に大きい番号を 1 つ送られただけで
 * 共有が止まり続けるのを防ぐ
 */
export const FORM_SHARE_MAX_AHEAD_MS = 5 * 60_000;

/** 上の限度のそばの番号は，相手の時刻の見積もりが遅れていると受け取られない．限度からの余裕と，送り直すまでの時間（ミリ秒） */
export const FORM_SHARE_AHEAD_MARGIN_MS = 10_000;

/** 受け取る文字列の長さの上限（これを超える入力は共有しない） */
export const FORM_SHARE_TEXT_MAX_LENGTH = 2000;

/** 1 通で受け取る入力欄の数の上限 */
export const FORM_SHARE_MAX_FIELDS = 500;

/**
 * 変更の通知を受けてから取り直すまでの待ち時間（ミリ秒）．
 * 1 回の保存で複数のテーブルの通知が続けて届くため，まとめて 1 回だけ取り直す
 */
export const REALTIME_REFRESH_DEBOUNCE_MS = 300;

/** 変更の通知に載るテーブル（変更履歴に記録されるテーブルと同じ） */
export type RealtimeTable = AuditTable;

/**
 * 在席（Presence）を送る回数の上限．Supabase は 1 つの接続につき 30 秒に 5 回までで，超えるとチャンネルを閉じる．
 * 届くまでの時間のばらつきで超えないよう，1 回少なくする
 */
export const PRESENCE_SEND_LIMIT = { max: 4, windowMs: 30_000 } as const;

/** サーバーにチャンネルを閉じられてから参加し直すまでの待ち時間（ミリ秒）．続けて閉じられるたびに次の値へ進み，最後の値を繰り返す */
export const REALTIME_REJOIN_DELAYS_MS = [1_000, 5_000, 15_000, 30_000] as const;

/** 参加がこの時間（ミリ秒）続いた後に閉じられたら，待ち時間を最初の値に戻す */
export const REALTIME_STABLE_MS = 60_000;
