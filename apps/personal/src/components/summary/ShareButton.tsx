'use client';

import { useState } from 'react';

import { ActionButton } from '@personal/components/ActionButton';
import { buildShareText } from '@personal/utils/share-text';
import type { Summary } from '@personal/utils/summary';

/** 成績の文章を，端末の共有メニュー（無ければクリップボード）に渡すボタン */
export function ShareButton(props: { scopeLabel: string; summary: Summary; practiceDays: number }) {
  const text = buildShareText(props);
  // どの文章についての知らせかを持ち，期間などを変えて文章が変わったら消す
  const [notice, setNotice] = useState({ text: '', message: '' });
  const setMessage = (message: string) => setNotice({ text, message });

  async function handleShare() {
    setMessage('');
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setMessage('成績の文章をコピーしました');
    } catch (error) {
      // 共有メニューを閉じただけのときは何も出さない
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Failed to share:', error);
      setMessage('共有できませんでした');
    }
  }

  return (
    <div className="mt-4">
      <ActionButton variant="secondary" className="w-full" onClick={handleShare}>
        この成績を共有する
      </ActionButton>
      <p role="status" className="mt-1 text-center text-xs text-gray-600">
        {notice.text === text ? notice.message : ''}
      </p>
    </div>
  );
}
