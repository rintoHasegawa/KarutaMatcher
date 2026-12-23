'use client';

import {
  PairDropZone as SharedPairDropZone,
  type PairDropZoneProps as SharedPairDropZoneProps,
} from '@/components/team-match/PairDropZone';

import { parsePairIndex } from '../utils/pair-drag';

type PairDropZoneProps = Omit<SharedPairDropZoneProps, 'onDropPair'> & {
  onDropPair: (pairIndex: number) => void;
};

/** 対戦決定画面でペアのカードを落とせる場所（保存前のペアには ID が無いため，添字で受け取る） */
export function PairDropZone({ onDropPair, ...props }: PairDropZoneProps) {
  return (
    <SharedPairDropZone
      {...props}
      onDropPair={(pairKey) => {
        const index = parsePairIndex(pairKey);
        if (index !== null) onDropPair(index);
      }}
    />
  );
}
