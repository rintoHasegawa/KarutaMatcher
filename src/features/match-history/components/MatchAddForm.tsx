'use client';

import { useState, useMemo, useId } from 'react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import { CloseIcon } from '@/components/icons/CloseIcon';
import { createPlayerKeywordMatcher } from '@/utils/player-search';

import { CARD_TABLE_BODY_CLASS, CARD_TABLE_ROW_CLASS } from '../utils/card-table';
import type { EditPlayer } from '../utils/types';
import type { AddPairEntry } from '../hooks/use-match-add';

type MatchAddFormProps = {
  date: string;
  onDateChange: (date: string) => void;
  /** 試合番号。未取得（取得中・取得失敗）の間は null */
  matchNo: number | null;
  onMatchNoChange: (n: number) => void;
  /** 入力可能な上限。未取得の間は null */
  maxMatchNo: number | null;
  /** 試合番号の取得失敗メッセージ */
  matchNoError: string | null;
  pairs: AddPairEntry[];
  players: EditPlayer[];
  usedPlayerIds: Set<string>;
  saving: boolean;
  error: string | null;
  onAddPair: (player1Id: string, player2Id: string) => void;
  onRemovePair: (index: number) => void;
  onUpdatePair: (index: number, field: keyof AddPairEntry, value: string | null) => void;
  onSave: () => void;
};

export function MatchAddForm({
  date,
  onDateChange,
  matchNo,
  onMatchNoChange,
  maxMatchNo,
  matchNoError,
  pairs,
  players,
  usedPlayerIds,
  saving,
  error,
  onAddPair,
  onRemovePair,
  onUpdatePair,
  onSave,
}: MatchAddFormProps) {
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<string[]>([]);
  // ペアの入力欄と label を結ぶ id の接頭辞（同じ画面に複数置かれても衝突しないよう useId を使う）
  const idPrefix = useId();

  const availablePlayers = players.filter((p) => !usedPlayerIds.has(p.id));

  const searchResults = useMemo(() => {
    if (!search) return availablePlayers;
    return availablePlayers.filter(createPlayerKeywordMatcher(search));
  }, [availablePlayers, search]);

  const handleSelectPlayer = (playerId: string) => {
    if (selection.includes(playerId)) {
      setSelection(selection.filter((id) => id !== playerId));
      return;
    }
    if (selection.length >= 2) return;

    const next = [...selection, playerId];
    if (next.length === 2) {
      onAddPair(next[0], next[1]);
      setSelection([]);
      setSearch('');
    } else {
      setSelection(next);
    }
  };

  const playerName = (id: string) => players.find((p) => p.id === id)?.name ?? '不明';

  // 未取得の間は番号を入力させず保存もさせない（誤った番号での繰り下げ挿入を防ぐ）
  const matchNoReady = matchNo != null && maxMatchNo != null;
  const isInsert = matchNoReady && matchNo < maxMatchNo;

  return (
    <div className="space-y-6">
      {/* 日付・試合番号 */}
      <section className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="match-date" className="text-sm font-medium text-gray-700">
              日付
            </label>
            <input
              id="match-date"
              type="date"
              value={date}
              onChange={(e) => onDateChange(e.target.value)}
              className="rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="match-no" className="text-sm font-medium text-gray-700">
              試合番号
            </label>
            <input
              id="match-no"
              type="number"
              min={1}
              max={maxMatchNo ?? undefined}
              value={matchNo ?? ''}
              placeholder={matchNoError ? '-' : '取得中'}
              disabled={!matchNoReady}
              onChange={(e) => onMatchNoChange(Math.max(1, Number(e.target.value)))}
              className="w-20 rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
            />
          </div>
          {matchNoError && (
            <span role="alert" className="text-xs text-red-700">
              {matchNoError}
            </span>
          )}
          {isInsert && (
            <span className="text-xs text-amber-700">
              ※ 既存の第{matchNo}試合以降の番号が1つずつ繰り下がります
            </span>
          )}
        </div>
      </section>

      {/* ペア追加 */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-800">ペアを追加</h2>
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div className="mb-2 flex items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-48"
              placeholder={PLAYER_SEARCH_PLACEHOLDER}
            />
            <span className="text-sm font-medium text-gray-700">
              選手を2名選択{selection.length > 0 && `（${selection.length}/2）`}
            </span>
          </div>
          {searchResults.length === 0 ? (
            <p className="text-xs text-gray-500">
              {search ? '該当する選手がいません' : '追加可能な選手がいません'}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {searchResults.slice(0, 20).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPlayer(p.id)}
                  className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
                    selection.includes(p.id)
                      ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 追加済みペア一覧 */}
      {pairs.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-gray-800">
            対戦ペア（{pairs.length}組）
          </h2>
          {/*
            640px（sm）未満では同じ表をペアごとのカードとして表示する（Issue #154）．
            表とカードを別々に描画すると入力欄・id・label が二重になるため，要素は 1 組だけ置き，
            max-sm: の表示切り替え（table/tr/td を block・flex にする）で見た目だけを変える．
            sm 以上は従来の表のまま（max-sm: のクラスは効かない）
          */}
          <table className="w-full text-sm max-sm:block sm:table-fixed sm:rounded-lg sm:border sm:border-gray-200 sm:bg-white">
            <colgroup className="max-sm:hidden">
              <col className="w-[11rem]" />
              <col className="w-[5rem]" />
              <col className="w-[11rem]" />
              <col />
              <col className="w-10" />
            </colgroup>
            <thead className="max-sm:hidden">
              <tr className="border-b border-gray-200 bg-gray-50 text-gray-600">
                <th className="px-3 py-2 text-center">選手1</th>
                <th className="px-2 py-2 text-center">枚差</th>
                <th className="px-3 py-2 text-center">選手2</th>
                <th className="px-3 py-2 text-center">備考</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className={`${CARD_TABLE_BODY_CLASS} sm:divide-y sm:divide-gray-200`}>
              {pairs.map((pair, i) => {
                const cardDiffId = `${idPrefix}-card-diff-${i}`;
                const noteId = `${idPrefix}-note-${i}`;
                // カードでは「選手1→選手2→勝者→枚数差→備考→削除」の順に縦に並べる．
                // DOM は表の列順（選手1・枚差・選手2・備考・削除）のままなので order で並べ替える
                return (
                  <tr
                    key={i}
                    className={CARD_TABLE_ROW_CLASS}
                  >
                    <td className="overflow-hidden max-sm:order-1 max-sm:block sm:px-3 sm:py-2">
                      <span className="mb-1 block text-xs text-gray-500 sm:hidden">選手1</span>
                      <button
                        type="button"
                        onClick={() => onUpdatePair(i, 'winnerId', pair.winnerId === pair.player1Id ? null : pair.player1Id)}
                        className={`block w-full truncate rounded-md border px-3 py-1.5 text-center text-sm font-medium transition-colors ${
                          pair.winnerId === pair.player1Id
                            ? 'border-green-500 bg-green-100 text-green-700'
                            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        {playerName(pair.player1Id)}
                      </button>
                    </td>
                    <td className="max-sm:order-4 max-sm:block sm:px-2 sm:py-2 sm:text-center">
                      <label htmlFor={cardDiffId} className="mb-1 block text-xs text-gray-500 sm:sr-only">
                        枚数差
                      </label>
                      <input
                        id={cardDiffId}
                        type="text"
                        inputMode="numeric"
                        placeholder="-"
                        value={pair.cardDiff}
                        onChange={(e) => onUpdatePair(i, 'cardDiff', e.target.value.replace(/[^0-9]/g, ''))}
                        className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-center text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 max-sm:w-24"
                      />
                    </td>
                    <td className="overflow-hidden max-sm:order-2 max-sm:block sm:px-3 sm:py-2">
                      <span className="mb-1 block text-xs text-gray-500 sm:hidden">選手2</span>
                      <button
                        type="button"
                        onClick={() => onUpdatePair(i, 'winnerId', pair.winnerId === pair.player2Id ? null : pair.player2Id)}
                        className={`block w-full truncate rounded-md border px-3 py-1.5 text-center text-sm font-medium transition-colors ${
                          pair.winnerId === pair.player2Id
                            ? 'border-green-500 bg-green-100 text-green-700'
                            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        {playerName(pair.player2Id)}
                      </button>
                    </td>
                    {/* 表では勝者を選手ボタンの色だけで示すが，縦に並ぶカードでは分かりにくいので文字でも出す */}
                    <td className="text-xs text-gray-600 max-sm:order-3 max-sm:block sm:hidden">
                      勝者: {pair.winnerId ? playerName(pair.winnerId) : '未選択（勝った選手をタップ）'}
                    </td>
                    <td className="max-sm:order-5 max-sm:block sm:px-3 sm:py-2">
                      <label htmlFor={noteId} className="mb-1 block text-xs text-gray-500 sm:sr-only">
                        備考
                      </label>
                      <input
                        id={noteId}
                        type="text"
                        placeholder="備考"
                        value={pair.note}
                        onChange={(e) => onUpdatePair(i, 'note', e.target.value)}
                        className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </td>
                    <td className="max-sm:order-6 max-sm:flex max-sm:justify-end sm:px-2 sm:py-2 sm:text-center">
                      <button
                        type="button"
                        onClick={() => onRemovePair(i)}
                        className="inline-flex items-center gap-1 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-700"
                        aria-label="ペアを削除"
                      >
                        <CloseIcon />
                        <span className="text-xs sm:hidden">削除</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {/* エラー */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* 保存 */}
      <Button onClick={onSave} disabled={saving || pairs.length === 0 || !matchNoReady}>
        {saving ? '保存中...' : '保存'}
      </Button>
    </div>
  );
}
