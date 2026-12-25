'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';

import type { PairingSheet } from '../utils/pairing-text';
import { PairingDisplayDialog } from './PairingDisplayDialog';

/** 組み合わせを画面いっぱいに大きく表示するボタン（ペアが無くなってボタンごと消えると，表示も閉じる） */
export function PairingDisplayButton({ sheet }: { sheet: PairingSheet }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        大きく表示
      </Button>
      <PairingDisplayDialog open={open} sheet={sheet} onClose={() => setOpen(false)} />
    </>
  );
}
