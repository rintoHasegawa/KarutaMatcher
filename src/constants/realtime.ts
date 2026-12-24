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
