'use client';

import { useEffect } from 'react';

import { ActionButton } from '@personal/components/ActionButton';

/** 予期しないエラーの画面 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-4 py-12 text-center">
      <h1 className="text-xl font-bold">予期しないエラーが発生しました</h1>
      <p className="text-sm text-gray-600">時間をおいて、もう一度お試しください。</p>
      <ActionButton onClick={() => retry()}>もう一度試す</ActionButton>
    </main>
  );
}
