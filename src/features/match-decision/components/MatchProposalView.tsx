'use client';

import { CONSECUTIVE_MATCH_NOTE } from '@/constants/match';
import { RANK_COLORS, RANKS, RANK_LABELS } from '@/constants/rank';
import { CloseIcon } from '@/components/icons/CloseIcon';

import type { MatchPair, MatchPreference, PreferenceMap } from '../utils/types';
import type { PlayerSelection } from '../hooks/use-match-decision';
import { DraggablePlayerCard, PLAYER_CARD_WIDTH } from './DraggablePlayerCard';
import { PreferenceMenu } from './PreferenceSelector';

type MatchProposalViewProps = {
  pairs: MatchPair[];
  selection: PlayerSelection | null;
  onSelectPairPlayer: (pairIndex: number, position: 'player1' | 'player2', playerId: string) => void;
  onRemovePair?: (index: number) => void;
  onReplaceFromSidebar?: (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => void;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => void;
  onSwapWithRest?: (pairIndex: number, position: 'player1' | 'player2') => void;
  lockedIndices?: Set<number>;
  preferences?: PreferenceMap;
  onSetPreference?: (playerId: string, preference: MatchPreference | null) => void;
  onToggleLock?: (index: number) => void;
};

/** 対戦ペア一覧表示コンポーネント */
export function MatchProposalView({
  pairs,
  selection,
  onSelectPairPlayer,
  onRemovePair,
  onReplaceFromSidebar,
  onSwap,
  onSwapWithRest,
  lockedIndices,
  preferences,
  onSetPreference,
  onToggleLock,
}: MatchProposalViewProps) {
  const isSelected = (pairIndex: number, position: 'player1' | 'player2') =>
    selection?.source === 'pair' &&
    selection.pairIndex === pairIndex &&
    selection.position === position;

  const hasSelection = selection !== null;

  if (pairs.length === 0) return null;

  return (
    <div className="space-y-2">
      {/* 級の色凡例 */}
      <div className="flex flex-wrap gap-1.5">
        {RANKS.map((rank) => {
          const colors = RANK_COLORS[rank];
          return (
            <span
              key={rank}
              className={`rounded px-1.5 py-0.5 text-xs font-medium ${colors.bg} ${colors.text}`}
            >
              {RANK_LABELS[rank]}
            </span>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-2">
      {pairs.map((pair, i) => {
        const isViolation = pair.note === CONSECUTIVE_MATCH_NOTE;
        const isLocked = lockedIndices?.has(i) ?? false;

        return (
          <div
            key={`pair-${i}`}
            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 ${
              isViolation
                ? 'border-red-300 bg-red-50'
                : isLocked
                  ? 'border-blue-200 bg-blue-50/50'
                  : 'border-gray-200 bg-white'
            }`}
          >
            {onToggleLock && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onToggleLock(i); }}
                className={`shrink-0 rounded p-1 transition-colors ${
                  isLocked
                    ? 'text-blue-600 hover:text-blue-800'
                    : 'text-gray-300 hover:text-gray-500'
                }`}
                aria-label={isLocked ? '固定を解除' : '固定する'}
              >
                {isLocked ? (
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M10 2a5 5 0 00-5 5v2a2 2 0 00-2 2v5a2 2 0 002 2h10a2 2 0 002-2v-5a2 2 0 00-2-2H7V7a3 3 0 015.905-.75 1 1 0 001.937-.5A5.002 5.002 0 0010 2z" />
                  </svg>
                )}
              </button>
            )}
            <div className="flex items-center gap-2">
              <div className={`${PLAYER_CARD_WIDTH} text-right`}>
                <PreferenceMenu
                  playerId={pair.player1.id}
                  currentPreference={preferences?.get(pair.player1.id)}
                  onSetPreference={onSetPreference ?? (() => {})}
                >
                  <DraggablePlayerCard
                    player={pair.player1}
                    pairIndex={i}
                    position="player1"
                    isSelected={isSelected(i, 'player1')}
                    isSwapTarget={hasSelection && !isSelected(i, 'player1')}
                    disabled={isLocked}
                    preference={preferences?.get(pair.player1.id)}
                    onClick={() => onSelectPairPlayer(i, 'player1', pair.player1.id)}
                    onSwap={onSwap}
                    onReplaceFromSidebar={onReplaceFromSidebar}
                    onSwapWithRest={onSwapWithRest}
                  />
                </PreferenceMenu>
              </div>
              <span className="shrink-0 text-xs text-gray-400">vs</span>
              <div className={PLAYER_CARD_WIDTH}>
                <PreferenceMenu
                  playerId={pair.player2.id}
                  currentPreference={preferences?.get(pair.player2.id)}
                  onSetPreference={onSetPreference ?? (() => {})}
                >
                  <DraggablePlayerCard
                    player={pair.player2}
                    pairIndex={i}
                    position="player2"
                    isSelected={isSelected(i, 'player2')}
                    isSwapTarget={hasSelection && !isSelected(i, 'player2')}
                    disabled={isLocked}
                    preference={preferences?.get(pair.player2.id)}
                    onClick={() => onSelectPairPlayer(i, 'player2', pair.player2.id)}
                    onSwap={onSwap}
                    onReplaceFromSidebar={onReplaceFromSidebar}
                    onSwapWithRest={onSwapWithRest}
                  />
                </PreferenceMenu>
              </div>
            </div>
            <span className="shrink-0 text-xs text-gray-500">
              級差{pair.rankDiff}
            </span>
            {isViolation && (
              <span className="shrink-0 text-xs font-medium text-red-600">
                {pair.note}
              </span>
            )}
            {onRemovePair && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onRemovePair(i); }}
                className={`shrink-0 rounded p-1 ${
                  isLocked
                    ? 'invisible'
                    : 'text-gray-400 hover:bg-gray-100 hover:text-red-500'
                }`}
                disabled={isLocked}
                aria-label="ペアを解除"
              >
                <CloseIcon />
              </button>
            )}
          </div>
        );
      })}
      </div>
    </div>
  );
}
