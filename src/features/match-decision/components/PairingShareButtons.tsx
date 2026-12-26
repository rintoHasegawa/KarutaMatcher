'use client';

import { buildPairingSheet, buildPairingText, type PairingInput } from '../utils/pairing-text';
import { CopyPairingButton } from './CopyPairingButton';
import { PairingDisplayButton } from './PairingDisplayButton';

/** 決めた組み合わせを参加者に伝えるボタン（画面に大きく表示する・文章をコピーする） */
export function PairingShareButtons({ pairing }: { pairing: PairingInput }) {
  return (
    <>
      <PairingDisplayButton sheet={buildPairingSheet(pairing)} />
      {/* コピーの結果の文字が出入りしても「大きく表示」の位置が動かないよう，後に置く */}
      <CopyPairingButton text={buildPairingText(pairing)} />
    </>
  );
}
