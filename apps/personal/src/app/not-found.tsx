import type { Metadata } from 'next';
import Link from 'next/link';

import { ROUTES } from '@personal/constants/routes';

export const metadata: Metadata = { title: 'ページが見つかりません' };

/** 存在しない URL を開いたときの画面 */
export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-4 py-12 text-center">
      <h1 className="text-xl font-bold">ページが見つかりません</h1>
      <p className="text-sm text-gray-600">
        URL が間違っているか、ページがなくなった可能性があります。
      </p>
      <Link
        href={ROUTES.home}
        className="flex min-h-12 items-center justify-center rounded-lg bg-accent-solid px-4 font-medium text-white"
      >
        成績の画面へ
      </Link>
    </main>
  );
}
