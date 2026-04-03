'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { CloseIcon } from '@/components/icons/CloseIcon';

import type { EditPlayer } from '../utils/types';
import type { AddPairEntry } from '../hooks/use-match-add';

type MatchAddFormProps = {
  date: string;
  onDateChange: (date: string) => void;
  matchNo: number;
  onMatchNoChange: (n: number) => void;
  maxMatchNo: number;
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
  const [sel1, setSel1] = useState('');
  const [sel2, setSel2] = useState('');

  const availablePlayers = players.filter((p) => !usedPlayerIds.has(p.id));

  const handleAddPair = () => {
    if (sel1 && sel2 && sel1 !== sel2) {
      onAddPair(sel1, sel2);
      setSel1('');
      setSel2('');
    }
  };

  const playerName = (id: string) => players.find((p) => p.id === id)?.name ?? '不明';

  const isInsert = matchNo < maxMatchNo;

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
              max={maxMatchNo}
              value={matchNo}
              onChange={(e) => onMatchNoChange(Math.max(1, Number(e.target.value)))}
              className="w-20 rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          {isInsert && (
            <span className="text-xs text-amber-600">
              ※ 既存の第{matchNo}試合以降の番号が1つずつ繰り下がります
            </span>
          )}
        </div>
      </section>

      {/* ペア追加 */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-800">ペアを追加</h2>
        <div className="flex flex-wrap items-end gap-2">
          <select
            value={sel1}
            onChange={(e) => setSel1(e.target.value)}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">選手1を選択</option>
            {availablePlayers
              .filter((p) => p.id !== sel2)
              .map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
          </select>
          <span className="text-sm text-gray-400">vs</span>
          <select
            value={sel2}
            onChange={(e) => setSel2(e.target.value)}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">選手2を選択</option>
            {availablePlayers
              .filter((p) => p.id !== sel1)
              .map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
          </select>
          <Button onClick={handleAddPair} disabled={!sel1 || !sel2 || sel1 === sel2}>
            追加
          </Button>
        </div>
      </section>

      {/* 追加済みペア一覧 */}
      {pairs.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-gray-800">
            対戦ペア（{pairs.length}組）
          </h2>
          <div className="space-y-2">
            {pairs.map((pair, i) => (
              <div
                key={i}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2"
              >
                {/* 選手名・勝敗トグル */}
                <button
                  type="button"
                  onClick={() => onUpdatePair(i, 'winnerId', pair.winnerId === pair.player1Id ? null : pair.player1Id)}
                  className={`rounded-md border px-3 py-1 text-sm font-medium transition-colors ${
                    pair.winnerId === pair.player1Id
                      ? 'border-blue-500 bg-blue-100 text-blue-700'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {playerName(pair.player1Id)}
                </button>
                <span className="text-xs text-gray-400">vs</span>
                <button
                  type="button"
                  onClick={() => onUpdatePair(i, 'winnerId', pair.winnerId === pair.player2Id ? null : pair.player2Id)}
                  className={`rounded-md border px-3 py-1 text-sm font-medium transition-colors ${
                    pair.winnerId === pair.player2Id
                      ? 'border-blue-500 bg-blue-100 text-blue-700'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {playerName(pair.player2Id)}
                </button>

                {/* 枚差 */}
                <input
                  type="number"
                  min={0}
                  max={50}
                  placeholder="枚差"
                  value={pair.cardDiff}
                  onChange={(e) => onUpdatePair(i, 'cardDiff', e.target.value)}
                  className="w-16 rounded-md border border-gray-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />

                {/* 備考 */}
                <input
                  type="text"
                  placeholder="備考"
                  value={pair.note}
                  onChange={(e) => onUpdatePair(i, 'note', e.target.value)}
                  className="w-24 rounded-md border border-gray-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />

                {/* 削除 */}
                <button
                  type="button"
                  onClick={() => onRemovePair(i)}
                  className="shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500"
                  aria-label="ペアを削除"
                >
                  <CloseIcon />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* エラー */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* 保存 */}
      <Button onClick={onSave} disabled={saving || pairs.length === 0}>
        {saving ? '保存中...' : '保存'}
      </Button>
    </div>
  );
}
