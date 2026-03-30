'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import type { MatchWithPlayers } from '../utils/types';

type MatchResultFormProps = {
  match: MatchWithPlayers;
  onSave: (id: string, winnerId: string | null, cardDiff: number | null) => Promise<void>;
  onCancel: () => void;
};

/** 対戦結果入力フォーム（勝者選択・枚数差） */
export function MatchResultForm({ match, onSave, onCancel }: MatchResultFormProps) {
  const [winnerId, setWinnerId] = useState<string | null>(match.winner_id);
  const [cardDiff, setCardDiff] = useState<string>(
    match.card_diff !== null ? String(match.card_diff) : '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const player1Name = match.player1?.name ?? '不明';
  const player2Name = match.player2?.name ?? '不明';
  const isPlayer1Deleted = match.player1?.deleted_at !== null && match.player1?.deleted_at !== undefined;
  const isPlayer2Deleted = match.player2?.deleted_at !== null && match.player2?.deleted_at !== undefined;

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const diff = cardDiff ? parseInt(cardDiff, 10) : null;
      if (cardDiff && (isNaN(diff!) || diff! < 0 || diff! > 50)) {
        setError('枚数差は0〜50の整数で入力してください');
        setSaving(false);
        return;
      }
      await onSave(match.id, winnerId, diff);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
      <div className="mb-3 text-sm font-medium text-gray-700">
        {match.date} 第{match.match_no}試合
      </div>

      <div className="mb-3">
        <label className="mb-1 block text-sm font-medium text-gray-700">勝者</label>
        <div className="flex gap-2">
          <button
            type="button"
            className={`rounded-md border px-3 py-2 text-sm transition-colors ${
              winnerId === match.player1_id
                ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
                : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
            }`}
            onClick={() => setWinnerId(match.player1_id)}
          >
            {player1Name}
            {isPlayer1Deleted && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
          </button>
          <button
            type="button"
            className={`rounded-md border px-3 py-2 text-sm transition-colors ${
              winnerId === match.player2_id
                ? 'border-blue-500 bg-blue-100 font-bold text-blue-700'
                : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
            }`}
            onClick={() => setWinnerId(match.player2_id)}
          >
            {player2Name}
            {isPlayer2Deleted && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
          </button>
          {winnerId && (
            <button
              type="button"
              className="text-sm text-gray-500 hover:text-gray-700"
              onClick={() => setWinnerId(null)}
            >
              クリア
            </button>
          )}
        </div>
      </div>

      <div className="mb-3">
        <label htmlFor="card-diff" className="mb-1 block text-sm font-medium text-gray-700">
          枚数差
        </label>
        <input
          id="card-diff"
          type="number"
          min="0"
          max="50"
          value={cardDiff}
          onChange={(e) => setCardDiff(e.target.value)}
          className="w-24 rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="例: 5"
        />
      </div>

      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
        <Button onClick={handleSave} disabled={saving}>
          {saving ? '保存中...' : '保存'}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          キャンセル
        </Button>
      </div>
    </div>
  );
}
