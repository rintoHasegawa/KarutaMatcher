import { DeletedBadge } from '@/components/ui/DeletedBadge';

import type { PairingSelection } from '../utils/types';

type PlayerPosition = NonNullable<PairingSelection>['position'];

type PairingDragData = { matchId: string; position: PlayerPosition };

type ButtonState = {
  isPickingPosition: boolean;
  isReplacingTarget: boolean;
  isSelected: boolean;
  isSwapTarget: boolean;
  isNewPair: boolean;
};

type PairingPlayerButtonProps = {
  /** ペアの ID（保存前に追加したペアは new-N） */
  matchId: string;
  position: PlayerPosition;
  name: string;
  /** 名前の横に削除済みの表記を付けるか */
  showDeletedBadge?: boolean;
  /** 保存前に追加したペアか（枠を緑にする） */
  isNewPair?: boolean;
  pairingSelection: PairingSelection;
  /** 選手変更の対象（position が無い間は，ペアのどちらを変えるかの選択待ち） */
  replacingPlayer: { matchId: string; position?: PlayerPosition } | null;
  onSelectPlayer: (matchId: string, position: PlayerPosition) => void;
  onDragSwap: (srcMatchId: string, srcPos: PlayerPosition, dstMatchId: string, dstPos: PlayerPosition) => void;
  onSelectReplacePosition: (matchId: string, position: PlayerPosition) => void;
};

function playerButtonClass({ isPickingPosition, isReplacingTarget, isSelected, isSwapTarget, isNewPair }: ButtonState) {
  if (isPickingPosition) {
    return 'block w-full truncate rounded-md border border-amber-400 bg-amber-50 px-3 py-1.5 text-center text-sm font-bold text-amber-700 transition-colors hover:bg-amber-100 cursor-pointer';
  }
  if (isReplacingTarget) {
    return 'block w-full truncate rounded-md border border-amber-500 bg-amber-100 px-3 py-1.5 text-center text-sm font-bold text-amber-700';
  }
  const base = 'block w-full cursor-grab truncate rounded-md border px-3 py-1.5 text-center text-sm transition-colors';
  if (isSelected) return `${base} border-blue-500 bg-blue-100 font-bold text-blue-700`;
  if (isSwapTarget) return `${base} border-blue-300 bg-white text-gray-700 hover:bg-blue-50`;
  return `${base} ${isNewPair ? 'border-green-300' : 'border-gray-300'} bg-white text-gray-700 hover:bg-gray-50`;
}

/** 組み合わせの編集の選手 1 人分のボタン（クリック・ドラッグでの入れ替えと，選手変更の対象の選択を受け付ける） */
export function PairingPlayerButton({
  matchId,
  position,
  name,
  showDeletedBadge = false,
  isNewPair = false,
  pairingSelection,
  replacingPlayer,
  onSelectPlayer,
  onDragSwap,
  onSelectReplacePosition,
}: PairingPlayerButtonProps) {
  const isReplacingPair = replacingPlayer?.matchId === matchId;
  const isPickingPosition = isReplacingPair && !replacingPlayer.position;

  const className = playerButtonClass({
    isPickingPosition,
    isReplacingTarget: isReplacingPair && replacingPlayer.position === position,
    isSelected: pairingSelection?.matchId === matchId && pairingSelection.position === position,
    // 同じペアの相手は入れ替え先として示さない
    isSwapTarget: pairingSelection !== null && pairingSelection.matchId !== matchId,
    isNewPair,
  });

  const handleDragStart = (e: React.DragEvent) => {
    const data: PairingDragData = { matchId, position };
    e.dataTransfer.setData('text/plain', JSON.stringify(data));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    try {
      const raw: PairingDragData = JSON.parse(e.dataTransfer.getData('text/plain'));
      if (!raw.matchId || !raw.position) return;
      if (raw.matchId === matchId && raw.position === position) return;
      onDragSwap(raw.matchId, raw.position, matchId, position);
    } catch {
      // invalid drag data
    }
  };

  return (
    <button
      type="button"
      draggable={!isPickingPosition}
      onDragStart={isPickingPosition ? undefined : handleDragStart}
      onDragOver={isPickingPosition ? undefined : handleDragOver}
      onDrop={isPickingPosition ? undefined : handleDrop}
      className={className}
      onClick={() => (isPickingPosition ? onSelectReplacePosition : onSelectPlayer)(matchId, position)}
    >
      {name}
      {showDeletedBadge && <DeletedBadge />}
    </button>
  );
}
