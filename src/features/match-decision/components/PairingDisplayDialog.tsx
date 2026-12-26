'use client';

import { useId, useRef } from 'react';

import { Button } from '@/components/ui/Button';
import { PAIRING_DISPLAY_FALLBACK_HEADING } from '@/constants/pairing-display';
import { useDialogOpen } from '@/hooks/use-dialog-open';

import { useFullscreen } from '../hooks/use-fullscreen';
import { choosePairingDisplayLayout } from '../utils/pairing-display-layout';
import type { PairingBlock, PairingSheet } from '../utils/pairing-text';

type PairingDisplayDialogProps = {
  open: boolean;
  sheet: PairingSheet;
  onClose: () => void;
};

/** 決めた組み合わせを，会場の参加者に見せるために画面いっぱいに大きく出すダイアログ */
export function PairingDisplayDialog({ open, sheet, onClose }: PairingDisplayDialogProps) {
  const dialogProps = useDialogOpen(open, onClose);
  const titleId = useId();

  return (
    <dialog
      {...dialogProps}
      aria-labelledby={titleId}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none p-0"
    >
      {/* 閉じたら中身ごと外す（全画面表示の要素が外れると，ブラウザの全画面表示も終わる） */}
      {open && <PairingDisplay titleId={titleId} sheet={sheet} onClose={onClose} />}
    </dialog>
  );
}

function PairingDisplay({
  titleId,
  sheet,
  onClose,
}: {
  titleId: string;
  sheet: PairingSheet;
  onClose: () => void;
}) {
  // <dialog> 自体は仕様で全画面表示にできないため，中の要素を全画面にする
  const containerRef = useRef<HTMLDivElement>(null);
  const { supported, isFullscreen, toggle } = useFullscreen(containerRef);
  const layout = choosePairingDisplayLayout(sheet);

  return (
    <div ref={containerRef} className="flex h-full w-full flex-col bg-white text-gray-900">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-gray-300 px-[2vw] py-2">
        <h2 id={titleId} className="text-[length:clamp(1.25rem,min(4.5vh,3vw),4rem)] leading-tight font-bold">
          {sheet.heading || PAIRING_DISPLAY_FALLBACK_HEADING}
        </h2>
        <div className="ml-auto flex flex-wrap gap-2">
          {supported && (
            <Button type="button" variant="secondary" onClick={toggle}>
              {isFullscreen ? '全画面をやめる' : '全画面にする'}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onClose}>
            閉じる
          </Button>
        </div>
      </div>

      {/* gap は PAIRING_DISPLAY_BLOCK_GAP_ROWS と合わせる（1 行は約 1.5em） */}
      <div
        className={`flex min-h-0 flex-1 flex-col gap-[0.6em] overflow-y-auto px-[2vw] py-[1vh] text-[length:clamp(1.125rem,4.5vw,2.25rem)] leading-[1.3] [overflow-wrap:anywhere] ${layout.className}`}
      >
        {sheet.blocks.map((block) => (
          <PairingBlockSection key={block.key} block={block} />
        ))}
        {sheet.others.length > 0 && (
          <div className="font-medium">
            {sheet.others.map((line) => (
              <p key={line} className="py-[0.1em]">
                {line}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 団体戦 1 つ，または個人戦のペアの一覧 */
function PairingBlockSection({ block: { title, pairs } }: { block: PairingBlock }) {
  return (
    <section>
      {title !== null && <h3 className="py-[0.1em] font-bold">{title}</h3>}
      <ul className="grid grid-cols-[repeat(var(--pair-columns,1),minmax(0,1fr))] gap-x-[1em]">
        {pairs.map(({ key, name1, name2 }) => (
          <li
            key={key}
            className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-[0.4em] border-b border-gray-300 py-[0.1em] font-bold"
          >
            <span className="text-right">{name1}</span>
            <span className="text-gray-500">-</span>
            <span>{name2}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
