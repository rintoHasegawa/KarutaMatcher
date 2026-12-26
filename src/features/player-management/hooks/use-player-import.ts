'use client';

import { useMemo, useState } from 'react';

import { playersApiPath } from '@/constants/api';
import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { PLAYER_BULK_MAX } from '@/constants/player';
import type { RealtimeTable } from '@/constants/realtime';
import { useAsyncResource } from '@/hooks/use-async-resource';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { useSubmitGuard } from '@/hooks/use-submit-guard';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';

import { parsePlayerImport, playerNameKey, type PlayerImportRow } from '../utils/player-import';

type ImportSource = {
  /** 会の選手（非アクティブを含み，削除済みは除く） */
  players: { name: string; is_active: boolean }[];
  gradeOptions: { id: string; label: string }[];
};

const EMPTY_SOURCE: ImportSource = { players: [], gradeOptions: [] };

/** 照合の相手（選手・区分）に関わるテーブル（テンプレートの切り替えは organizations の変更で届く） */
const SOURCE_TABLES: readonly RealtimeTable[] = ['players', 'grade_options', 'grade_templates', 'organizations'];

async function fetchJson<T>(path: string): Promise<T> {
  const res = await apiFetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function fetchImportSource(): Promise<ImportSource> {
  try {
    const [players, gradeOptions] = await Promise.all([
      fetchJson<ImportSource['players']>(playersApiPath('all')),
      fetchJson<ImportSource['gradeOptions']>('/api/grade-options'),
    ]);
    return { players, gradeOptions };
  } catch (error) {
    console.error('Failed to fetch players and grade options for import:', error);
    throw error;
  }
}

/** 登録前の確認の表の 1 行 */
export type PlayerImportPreviewRow = PlayerImportRow & {
  /** 登録するか（エラーの行は常に false） */
  included: boolean;
  /** 名前が同じ選手についての注意 */
  warnings: string[];
};

function groupByNameKey<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}

/** 名前が同じ選手の注意を付け，登録するかを決める（既存の選手と同じ名前の行は，選ばれない限り登録しない） */
function buildPreview(
  rows: PlayerImportRow[],
  players: ImportSource['players'],
  choices: ReadonlyMap<number, boolean>,
): PlayerImportPreviewRow[] {
  const existing = groupByNameKey(players, (p) => playerNameKey(p.name));
  const pasted = groupByNameKey(rows, (r) => r.nameKey);
  return rows.map((row) => {
    if (row.nameKey === '') return { ...row, included: false, warnings: [] };
    const sameNamePlayers = existing.get(row.nameKey) ?? [];
    const sameNameLines = (pasted.get(row.nameKey) ?? []).filter((r) => r !== row).map((r) => r.line);
    const warnings: string[] = [];
    if (sameNamePlayers.length > 0) {
      const inactive = sameNamePlayers.every((p) => !p.is_active) ? '（非アクティブ）' : '';
      warnings.push(`同じ名前の選手${inactive}が登録されています`);
    }
    if (sameNameLines.length > 0) warnings.push(`${sameNameLines.join('・')}行目と同じ名前です`);
    const included = row.errors.length === 0 && (choices.get(row.line) ?? sameNamePlayers.length === 0);
    return { ...row, included, warnings };
  });
}

/**
 * まとめて登録の入力・確認・送信を管理するフック
 * @param onSuccess - 登録できたときに呼ぶ（画面を移る．送信中の状態は解除しない）
 */
export function usePlayerImport(onSuccess: () => void) {
  const { data: source, loading, error: loadError, refresh } = useAsyncResource(
    fetchImportSource,
    EMPTY_SOURCE,
    PLAYER_MESSAGES.importLoadFailed,
  );
  useRealtimeRefresh(SOURCE_TABLES, refresh);

  const [text, setTextState] = useState('');
  /** 利用者が選んだ「登録する・しない」（行番号ごと） */
  const [choices, setChoices] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [submitError, setSubmitError] = useState<string | null>(null);
  const { submitting, beginSubmit, endSubmit } = useSubmitGuard();

  const parsed = useMemo(() => parsePlayerImport(text, source.gradeOptions), [text, source.gradeOptions]);
  const tooMany = parsed.length > PLAYER_BULK_MAX;
  const rows = useMemo(
    () => (tooMany ? [] : buildPreview(parsed, source.players, choices)),
    [tooMany, parsed, source.players, choices],
  );
  const errorCount = rows.filter((row) => row.errors.length > 0).length;
  const included = rows.filter((row) => row.included);
  const canSubmit = !loading && !loadError && !submitting && !tooMany && errorCount === 0 && included.length > 0;

  function setText(value: string) {
    setTextState(value);
    // 行がずれると，選んだ行と別の人を登録してしまう
    setChoices(new Map());
    setSubmitError(null);
  }

  function setIncluded(line: number, value: boolean) {
    setChoices((prev) => new Map(prev).set(line, value));
  }

  async function submit() {
    if (!canSubmit || !beginSubmit()) return;
    setSubmitError(null);
    try {
      const res = await apiFetch('/api/players/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          players: included.map(({ name, nameKana, rank, gradeOptionId, guestOrgName }) => ({
            name,
            nameKana,
            rank,
            gradeOptionId,
            guestOrgName,
          })),
        }),
      });
      if (res.ok) {
        // 成功時は endSubmit しない（遷移が完了するまでボタンを無効のままにする）
        onSuccess();
        return;
      }
      setSubmitError(await readApiErrorMessage(res, PLAYER_MESSAGES.createFailed));
    } catch (error) {
      console.error('Failed to import players:', error);
      setSubmitError(AUTH_MESSAGES.networkError);
    }
    // 応答だけが届かず登録は済んでいることがある．登録済みの選手を取り直してから再送信できるようにし，二重の登録を防ぐ
    await refresh();
    endSubmit();
  }

  return {
    text,
    setText,
    loading,
    loadError,
    rows,
    pastedCount: parsed.length,
    tooMany,
    errorCount,
    includedCount: included.length,
    setIncluded,
    canSubmit,
    submitting,
    submitError,
    submit,
  };
}
