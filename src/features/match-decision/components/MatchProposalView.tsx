'use client';

import type { ReactNode } from 'react';

import { CONSECUTIVE_MATCH_NOTE } from '@/constants/match';
import { RANK_COLORS, RANKS, RANK_LABELS } from '@/constants/rank';
import { CloseIcon } from '@/components/icons/CloseIcon';
import { LockIcon, UnlockIcon } from '@/components/icons/LockIcon';

import type { MatchPair, MatchPreference, PreferenceMap } from '../utils/types';
import type { PlayerSelection } from '../hooks/use-match-decision';
import { setPairDragData } from '../utils/pair-drag';
import { DraggablePlayerCard, PLAYER_CARD_WIDTH } from './DraggablePlayerCard';
import { PreferenceMenu } from './PreferenceSelector';

type MatchProposalViewProps = {
  pairs: MatchPair[];
  selection: PlayerSelection | null;
  onSelectPairPlayer: (pairIndex: number, position: 'player1' | 'player2', playerId: string) => void;
  onRemovePair?: (index: number) => void;
  onReplaceFromSidebar?: (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => void;
  onSwap: (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string, draggedPlayerId?: string) => void;
  onSwapWithRest?: (pairIndex: number, position: 'player1' | 'player2', pairPlayerId: string, draggedRestId: string) => void;
  lockedIndices?: Set<number>;
  preferences?: PreferenceMap;
  onSetPreference?: (playerId: string, preference: MatchPreference | null) => void;
  onToggleLock?: (index: number) => void;
  /**
   * 表示するペアの添字（pairs の添字．省略時は全ペア）．
   * 個人戦と団体戦ごとに分けて表示するために使う．操作には元の添字を渡す
   */
  indices?: number[];
  /** 級の色凡例を出すか（同じ画面に複数並べるときに 1 か所だけにする） */
  showLegend?: boolean;
  /** ペアのカードの末尾に足す操作（団体戦の「左右を入れ替え」「団体戦から外す」等） */
  renderPairActions?: (index: number) => ReactNode;
  /**
   * ペアごとドラッグし始めたとき（団体戦への出し入れ用）．
   * 渡すとペアのカードの先頭に取っ手を出す（選手のカードのドラッグとは別に，取っ手でペア全体を掴む）
   */
  onPairDragStart?: (index: number) => void;
  /** ペアのドラッグが終わったとき（落とした先が無かったときも呼ばれる） */
  onPairDragEnd?: () => void;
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
  indices,
  showLegend = true,
  renderPairActions,
  onPairDragStart,
  onPairDragEnd,
}: MatchProposalViewProps) {
  const isSelected = (pairIndex: number, position: 'player1' | 'player2') =>
    selection?.source === 'pair' &&
    selection.pairIndex === pairIndex &&
    selection.position === position;

  const hasSelection = selection !== null;

  const shownIndices = (indices ?? pairs.map((_, i) => i)).filter((i) => i >= 0 && i < pairs.length);

  if (shownIndices.length === 0) return null;

  return (
    <div className="space-y-2">
      {/* 級の色凡例 */}
      {showLegend && (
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
      )}

      <div className="flex flex-wrap gap-2">
      {shownIndices.map((i) => {
        const pair = pairs[i];
        const isViolation = pair.note === CONSECUTIVE_MATCH_NOTE;
        const isLocked = lockedIndices?.has(i) ?? false;

        return (
          <div
            key={`pair-${i}`}
            data-pair-card
            // スマホの幅では「連続対戦（止むを得ず）」・団体戦の操作等の付いた行が画面からはみ出すため，
            // 収まらない分は次の行に折り返す（デスクトップの幅では 1 行のまま）
            className={`flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg border px-2 py-1.5 ${
              isViolation
                ? 'border-red-300 bg-red-50'
                : isLocked
                  ? 'border-blue-200 bg-blue-50/50'
                  : 'border-gray-200 bg-white'
            }`}
          >
            {onPairDragStart && (
              <span
                draggable
                onDragStart={(e) => {
                  setPairDragData(e.dataTransfer, i);
                  // 取っ手だけでなくペアのカード全体を掴んでいるように見せる
                  const card = e.currentTarget.closest('[data-pair-card]');
                  if (card instanceof HTMLElement) e.dataTransfer.setDragImage(card, 0, 0);
                  onPairDragStart(i);
                }}
                onDragEnd={() => onPairDragEnd?.()}
                onClick={(e) => e.stopPropagation()}
                title="ドラッグしてペアを団体戦に入れる・外す"
                aria-label="ペアを移動する取っ手"
                className="shrink-0 cursor-grab rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing"
              >
                <GripIcon />
              </span>
            )}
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
                {isLocked ? <LockIcon /> : <UnlockIcon />}
              </button>
            )}
            <div className="flex items-center gap-2">
              <div className={`${PLAYER_CARD_WIDTH} text-right`}>
                {/* 他の人の操作でこの位置の選手が替わったら，開いているメニューを閉じる */}
                <PreferenceMenu
                  key={pair.player1.id}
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
                  key={pair.player2.id}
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
            {renderPairActions?.(i)}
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

/** ペアを掴む取っ手のアイコン（縦 2 列の点） */
function GripIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <circle cx="7" cy="5" r="1.5" />
      <circle cx="13" cy="5" r="1.5" />
      <circle cx="7" cy="10" r="1.5" />
      <circle cx="13" cy="10" r="1.5" />
      <circle cx="7" cy="15" r="1.5" />
      <circle cx="13" cy="15" r="1.5" />
    </svg>
  );
}
