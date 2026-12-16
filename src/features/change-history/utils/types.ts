// 型だけを参照する（import type はビルド時に消えるため，サーバー専用モジュールがクライアントに混入しない）
import type {
  AuditChange,
  AuditNames,
  AuditOperation,
  RestoreItem,
  RestoreTarget,
} from '@/lib/supabase/audit-log';

export type { AuditChange, AuditNames, AuditOperation, RestoreItem, RestoreTarget };

/** GET /api/audit-logs の応答 */
export type AuditLogPage = {
  operations: AuditOperation[];
  names: AuditNames;
  nextCursor: number | null;
  restorableSince: string;
};

/** GET /api/audit-logs/attention の応答（確認が必要な変更を含む操作） */
export type AttentionPage = {
  operations: AuditOperation[];
  names: AuditNames;
};

/** 1 つの行だけの履歴を表示するときの対象（変更履歴画面の ?table=&record=） */
export type RecordScope = { table: string; recordId: string };

/** 変更履歴の絞り込み条件（日付は YYYY-MM-DD．空文字は指定なし） */
export type ChangeHistoryFilter = {
  dateFrom: string;
  dateTo: string;
  userId: string;
  table: string;
};

/** POST /api/audit-logs/restore/preview の応答 */
export type RestorePreview = {
  maxSeq: number;
  items: RestoreItem[];
  names: AuditNames;
};
