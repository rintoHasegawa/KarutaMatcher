'use client';

import { RANK_LABELS } from '@/constants/rank';
import type { Rank } from '@/constants/rank';
import { CONSECUTIVE_MATCH_NOTE } from '@/constants/match';

import type { MatchProposal, MatchPlayer } from '../utils/types';

type MatchProposalViewProps = {
  proposal: MatchProposal;
  allParticipants: MatchPlayer[];
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => void;
};

/** 対戦案表示コンポーネント（級差表示、連続対戦違反の強調、手動入れ替え） */
export function MatchProposalView({
  proposal,
  allParticipants,
  onSwap,
}: MatchProposalViewProps) {
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium text-gray-700">対戦案</h3>

      <div className="space-y-2">
        {proposal.pairs.map((pair, i) => {
          const isViolation = pair.note === CONSECUTIVE_MATCH_NOTE;

          return (
            <div
              key={`${pair.player1.id}-${pair.player2.id}`}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
                isViolation
                  ? 'border-red-300 bg-red-50'
                  : 'border-gray-200 bg-white'
              }`}
            >
              <div className="flex flex-1 items-center gap-2">
                <PlayerSwapSelect
                  currentPlayer={pair.player1}
                  allParticipants={allParticipants}
                  onSelect={(id) => onSwap(i, 'player1', id)}
                />
                <span className="text-xs text-gray-400">vs</span>
                <PlayerSwapSelect
                  currentPlayer={pair.player2}
                  allParticipants={allParticipants}
                  onSelect={(id) => onSwap(i, 'player2', id)}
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

type PlayerSwapSelectProps = {
  currentPlayer: MatchPlayer;
  allParticipants: MatchPlayer[];
  onSelect: (playerId: string) => void;
};

/** ペア内の選手を入れ替えるセレクト */
function PlayerSwapSelect({
  currentPlayer,
  allParticipants,
  onSelect,
}: PlayerSwapSelectProps) {
  return (
    <select
      value={currentPlayer.id}
      onChange={(e) => onSelect(e.target.value)}
      className="rounded border border-gray-200 px-2 py-1 text-sm"
    >
      <option value={currentPlayer.id}>
        {currentPlayer.name}（{RANK_LABELS[currentPlayer.rank as Rank] ?? currentPlayer.rank}）
      </option>
      {allParticipants
        .filter((p) => p.id !== currentPlayer.id)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}（{RANK_LABELS[p.rank as Rank] ?? p.rank}）
          </option>
        ))}
    </select>
  );
}
