'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';

import type { MatchPlayer, FixedPair } from '../utils/types';

type FixedPairEditorProps = {
  participants: MatchPlayer[];
  fixedPairs: FixedPair[];
  restPlayerId: string | null;
  onAdd: (player1Id: string, player2Id: string) => void;
  onRemove: (index: number) => void;
};

/** 固定ペアの事前指定UI */
export function FixedPairEditor({
  participants,
  fixedPairs,
  restPlayerId,
  onAdd,
  onRemove,
}: FixedPairEditorProps) {
  const [player1Id, setPlayer1Id] = useState('');
  const [player2Id, setPlayer2Id] = useState('');

  // 既に固定ペアまたは休み選手に指定されている選手を除外
  const usedIds = new Set([
    ...fixedPairs.flatMap((fp) => [fp.player1Id, fp.player2Id]),
    ...(restPlayerId ? [restPlayerId] : []),
  ]);

  const availablePlayers = participants.filter((p) => !usedIds.has(p.id));

  const handleAdd = () => {
    if (player1Id && player2Id && player1Id !== player2Id) {
      onAdd(player1Id, player2Id);
      setPlayer1Id('');
      setPlayer2Id('');
    }
  };

  const getPlayerName = (id: string) =>
    participants.find((p) => p.id === id)?.name ?? '不明';

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-gray-700">固定ペア</h3>

      {fixedPairs.length > 0 && (
        <ul className="space-y-1">
          {fixedPairs.map((fp, i) => (
            <li
              key={`${fp.player1Id}-${fp.player2Id}`}
              className="flex items-center gap-2 rounded bg-yellow-50 px-2 py-1 text-sm"
            >
              <span>
                {getPlayerName(fp.player1Id)} vs {getPlayerName(fp.player2Id)}
              </span>
              <button
                type="button"
                onClick={() => onRemove(i)}
                className="ml-auto text-xs text-red-500 hover:text-red-700"
              >
                削除
              </button>
            </li>
          ))}
        </ul>
      )}

      {availablePlayers.length >= 2 && (
        <div className="flex items-end gap-2">
          <select
            value={player1Id}
            onChange={(e) => setPlayer1Id(e.target.value)}
            className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
          >
            <option value="">選手1</option>
            {availablePlayers
              .filter((p) => p.id !== player2Id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
          <span className="text-sm text-gray-500">vs</span>
          <select
            value={player2Id}
            onChange={(e) => setPlayer2Id(e.target.value)}
            className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
          >
            <option value="">選手2</option>
            {availablePlayers
              .filter((p) => p.id !== player1Id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
          <Button
            variant="secondary"
            onClick={handleAdd}
            disabled={!player1Id || !player2Id}
            className="text-xs"
          >
            追加
          </Button>
        </div>
      )}
    </div>
  );
}
