'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { AUDIT_MESSAGES, AUDIT_TABLES } from '@/constants/audit';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';

import type { AuditLogPage, AuditNames, AuditOperation, ChangeHistoryFilter, RecordScope } from '../utils/types';

const EMPTY_NAMES: AuditNames = { players: {}, gradeOptions: {}, gradeTemplates: {}, users: {} };

export const EMPTY_FILTER: ChangeHistoryFilter = { dateFrom: '', dateTo: '', userId: '', table: '' };

function mergeNames(a: AuditNames, b: AuditNames): AuditNames {
  return {
    players: { ...a.players, ...b.players },
    gradeOptions: { ...a.gradeOptions, ...b.gradeOptions },
    gradeTemplates: { ...a.gradeTemplates, ...b.gradeTemplates },
    users: { ...a.users, ...b.users },
    attendanceSheetSources: { ...a.attendanceSheetSources, ...b.attendanceSheetSources },
  };
}

/** 読み込み済みの操作と見比べるためのキー（同じ操作に変更が加わると lastSeq が変わる） */
function operationKey(operation: AuditOperation): string {
  return `${operation.userId}:${operation.operationId}:${operation.lastSeq}`;
}

/** 絞り込み条件を API のクエリにする（日付は端末のタイムゾーンの 0 時として送る） */
function toQuery(filter: ChangeHistoryFilter, cursor: number | null, record: RecordScope | null): string {
  const params = new URLSearchParams();
  if (record) {
    params.set('table', record.table);
    params.set('record', record.recordId);
    return `?${params.toString()}`;
  }
  if (cursor !== null) params.set('before', String(cursor));
  if (filter.dateFrom) params.set('from', new Date(`${filter.dateFrom}T00:00:00`).toISOString());
  if (filter.dateTo) {
    const end = new Date(`${filter.dateTo}T00:00:00`);
    end.setDate(end.getDate() + 1);
    params.set('to', end.toISOString());
  }
  if (filter.userId) params.set('user', filter.userId);
  if (filter.table) params.set('table', filter.table);
  const query = params.toString();
  return query ? `?${query}` : '';
}

/**
 * 変更履歴の一覧（絞り込み・「もっと見る」のページング）を扱うフック
 * @param record - 指定すると，その選手・対戦だけの履歴を読む（絞り込みは使わない）
 */
export function useChangeHistory(record: RecordScope | null) {
  const [filter, setFilter] = useState<ChangeHistoryFilter>(EMPTY_FILTER);
  const [operations, setOperations] = useState<AuditOperation[]>([]);
  const [names, setNames] = useState<AuditNames>(EMPTY_NAMES);
  // 操作者の絞り込みの選択肢（これまでに表示した操作者を絞り込みを変えても残す）
  const [knownUsers, setKnownUsers] = useState<Record<string, string>>({});
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [restorableSince, setRestorableSince] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 「もっと見る」で 2 ページ目以降を読んだ後に他の人の変更が来たとき，先頭から読み直すと
  // 読んでいた位置が失われるため，自動では読み直さず「新しい変更があります」と知らせる
  const [hasNewChanges, setHasNewChanges] = useState(false);
  const loadedMoreRef = useRef(false);
  const loadedKeysRef = useRef(new Set<string>());
  // 先頭から読み直すたびに増やす番号．新しい変更があるかの確認中に読み直しが始まったら，確認の結果を捨てる
  const listVersionRef = useRef(0);
  // 絞り込みを変えた後に古い条件の応答が遅れて届くと，新しい一覧に追記・上書きしてしまうため，
  // 最後に始めた取得だけを反映する（取得ごとに番号を振り，応答時に最新か確かめる）
  const requestIdRef = useRef(0);
  // 取得中に「もっと見る」を受け付けると，同じ cursor を 2 回読んで行が重複する．
  // また先頭からの取り直し中は nextCursor が古い条件のもののため，その間も受け付けない
  const fetchingRef = useRef(false);

  const fetchPage = useCallback(
    async (cursor: number | null, options?: { silent?: boolean }) => {
      const requestId = ++requestIdRef.current;
      const isCurrent = () => requestIdRef.current === requestId;
      fetchingRef.current = true;
      if (!options?.silent) setLoading(true);
      setError(null);
      if (cursor === null) {
        loadedMoreRef.current = false;
        listVersionRef.current += 1;
        setHasNewChanges(false);
      } else {
        loadedMoreRef.current = true;
      }
      try {
        const res = await apiFetch(`/api/audit-logs${toQuery(filter, cursor, record)}`);
        if (!res.ok) {
          const message = await readApiErrorMessage(res, AUDIT_MESSAGES.fetchFailed);
          if (isCurrent()) setError(message);
          return;
        }
        const page: AuditLogPage = await res.json();
        if (!isCurrent()) return;
        if (cursor === null) loadedKeysRef.current = new Set();
        for (const operation of page.operations) loadedKeysRef.current.add(operationKey(operation));
        setOperations((prev) => (cursor === null ? page.operations : [...prev, ...page.operations]));
        setNames((prev) => (cursor === null ? page.names : mergeNames(prev, page.names)));
        setKnownUsers((prev) => ({ ...prev, ...page.names.users }));
        setNextCursor(page.nextCursor);
        setRestorableSince(page.restorableSince);
      } catch (err) {
        console.error('Failed to fetch audit logs:', err);
        if (isCurrent()) setError(AUDIT_MESSAGES.fetchFailed);
      } finally {
        if (isCurrent()) {
          fetchingRef.current = false;
          setLoading(false);
        }
      }
    },
    // record はオブジェクトのため，中身（table・recordId）で取り直しを判定する
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filter, record?.table, record?.recordId],
  );

  // 絞り込みが変わったら先頭から取り直す（effect 内で同期的に setState しないようマイクロタスクへ逃がす）
  useEffect(() => {
    void Promise.resolve().then(() => fetchPage(null));
  }, [fetchPage]);

  const loadMore = useCallback(() => {
    if (nextCursor !== null && !fetchingRef.current) void fetchPage(nextCursor);
  }, [fetchPage, nextCursor]);

  const reload = useCallback(() => fetchPage(null), [fetchPage]);

  /**
   * 今の条件の先頭ページを裏で取得し，読み込み済みの一覧に無い操作があるときだけ知らせる．
   * 通知は，再接続のとき（変更の有無が分からない）や，絞り込みに合わない変更でも来るため．
   * 確かめられなかったときは，変更を見落とさないよう知らせる
   */
  const checkNewChanges = useCallback(async () => {
    const listVersion = listVersionRef.current;
    let found = true;
    try {
      const res = await apiFetch(`/api/audit-logs${toQuery(filter, null, record)}`);
      if (res.ok) {
        const page: AuditLogPage = await res.json();
        found = page.operations.some((operation) => !loadedKeysRef.current.has(operationKey(operation)));
      }
    } catch (err) {
      console.error('Failed to check new audit logs:', err);
    }
    if (found && listVersionRef.current === listVersion) setHasNewChanges(true);
    // record はオブジェクトのため，中身（table・recordId）で判定する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, record?.table, record?.recordId]);

  useRealtimeRefresh(AUDIT_TABLES, () => {
    if (loadedMoreRef.current) {
      if (!hasNewChanges) void checkNewChanges();
    } else void fetchPage(null, { silent: true });
  });

  return {
    filter,
    setFilter,
    operations,
    names,
    knownUsers,
    hasMore: nextCursor !== null,
    hasNewChanges,
    restorableSince,
    loading,
    error,
    loadMore,
    reload,
  };
}
