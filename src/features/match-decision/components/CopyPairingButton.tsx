'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { PAIRING_COPY_MESSAGES } from '@/constants/messages';
import { copyText } from '@/utils/clipboard';

/** 組み合わせの文章をコピーするボタンと，その結果の表示 */
export function CopyPairingButton({ text }: { text: string }) {
  /** 最後にコピーを試みた文章と結果 */
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  // コピーした後に組み合わせが変わったら（他の人の操作を含む），今の内容をコピー済みと誤解させないよう結果を消す
  const shown = result?.text === text ? result : null;

  const copy = async () => {
    // 続けて押したときも結果が読み上げられるよう，いったん消す
    setResult(null);
    const ok = await copyText(text);
    setResult({ text, ok });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="secondary" onClick={copy}>
        組み合わせをコピー
      </Button>
      {/* 読み上げに伝わるよう，枠は結果が出る前から置いておく */}
      <span aria-live="polite" className={`text-sm ${shown?.ok === false ? 'text-red-700' : 'text-green-700'}`}>
        {shown && (shown.ok ? PAIRING_COPY_MESSAGES.copied : PAIRING_COPY_MESSAGES.failed)}
      </span>
    </div>
  );
}
