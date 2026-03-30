'use client';

import { useState } from 'react';

import { RANK_LABELS } from '@/constants/rank';
import type { Rank } from '@/constants/rank';
import { CONSECUTIVE_MATCH_NOTE } from '@/constants/match';

import type { MatchProposal, MatchPlayer } from '../utils/types';

/** 選手の位置を特定するためのキー */
type PlayerPosition = {
  pairIndex: number;
  position: 'player1' | 'player2';
  player: MatchPlayer;
};

type MatchProposalViewProps = {
  proposal: MatchProposal;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => void;
};

/** 対戦案表示コンポーネント（級差表示、連続対戦違反の強調、カード交換で手動入れ替え） */
export function MatchProposalView({
  proposal,
  onSwap,
}: MatchProposalViewProps) {
  const [selected, setSelected] = useState<PlayerPosition | null>(null);

  const handlePlayerClick = (pos: PlayerPosition) => {
    if (!selected) {
      // 1 人目を選択
      setSelected(pos);
      return;
    }

    if (selected.pairIndex === pos.pairIndex && selected.position === pos.position) {
      // 同じ選手を再クリック → 選択解除
      setSelected(null);
      return;
    }

    // 2 人目をクリック → 交換実行
    onSwap(selected.pairIndex, selected.position, pos.player.id);
    setSelected(null);
  };

  const isSelected = (pairIndex: number, position: 'player1' | 'player2') =>
    selected?.pairIndex === pairIndex && selected?.position === position;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium text-gray-700">対戦案</h3>
        {selected && (
          <span className="text-xs text-blue-600">
            交換先の選手をクリックしてください
          </span>
        )}
      </div>

      <div className="space-y-2">
        {proposal.pairs.map((pair, i) => {
          const isViolation = pair.note === CONSECUTIVE_MATCH_NOTE;

          return (
            <div
              key={`pair-${i}`}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
                isViolation
                  ? 'border-red-300 bg-red-50'
                  : 'border-gray-200 bg-white'
              }`}
            >
              <div className="flex flex-1 items-center gap-2">
                <SwapPlayerCard
                  player={pair.player1}
                  isSelected={isSelected(i, 'player1')}
                  isSwapTarget={selected !== null && !isSelected(i, 'player1')}
                  onClick={() =>
                    handlePlayerClick({ pairIndex: i, position: 'player1', player: pair.player1 })
                  }
                />
                <span className="text-xs text-gray-400">vs</span>
                <SwapPlayerCard
                  player={pair.player2}
                  isSelected={isSelected(i, 'player2')}
                  isSwapTarget={selected !== null && !isSelected(i, 'player2')}
                  onClick={() =>
                    handlePlayerClick({ pairIndex: i, position: 'player2', player: pair.player2 })
                  }
                />
              </div>
              <span className="text-xs text-gray-500">
                級差: {pair.rankDiff}
              </span>
              {isViolation && (
                <span className="text-xs font-medium text-red-600">
                  {pair.note}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {proposal.restPlayer && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
          休み: {proposal.restPlayer.name}（
          {RANK_LABELS[proposal.restPlayer.rank as Rank] ?? proposal.restPlayer.rank}）
        </div>
      )}
    </div>
  );
}

type SwapPlayerCardProps = {
  player: MatchPlayer;
  isSelected: boolean;
  isSwapTarget: boolean;
  onClick: () => void;
};

/** クリックで交換対象を選ぶ選手カード */
function SwapPlayerCard({ player, isSelected, isSwapTarget, onClick }: SwapPlayerCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
        isSelected
          ? 'border-blue-500 bg-blue-100 text-blue-800 ring-2 ring-blue-300'
          : isSwapTarget
            ? 'border-blue-200 bg-blue-50 text-blue-700 hover:border-blue-400'
            : 'border-gray-200 bg-gray-50 text-gray-800 hover:border-gray-300'
      }`}
    >
      {player.name}
      <span className="ml-1 text-xs text-gray-500">
        {RANK_LABELS[player.rank as Rank] ?? player.rank}
      </span>
    </button>
  );
}
