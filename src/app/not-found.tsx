import type { Metadata } from 'next';
import Link from 'next/link';

import { ORGANIZATIONS_PATH } from '@/constants/org';

export const metadata: Metadata = {
  title: 'ページが見つかりません | KarutaMatcher',
};

/**
 * 存在しない URL と，画面側で notFound() を呼んだときに出す画面．
 * 未ログインで存在しない URL を開くとログイン画面へ送られ（src/proxy.ts），ここに来るのはほぼログイン中の人なので，
 * かるた会一覧を主な戻り先にする
 */
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="text-center">
        <h1 className="text-2xl font-bold text-gray-900">ページが見つかりません</h1>
        <p className="mt-4 text-sm text-gray-600">
          URL が間違っているか、ページが削除された可能性があります。
        </p>
        <div className="mt-8 flex flex-col items-center gap-4">
          <Link
            href={ORGANIZATIONS_PATH}
            className="rounded bg-blue-600 px-6 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            かるた会一覧へ
          </Link>
          <Link href="/" className="text-sm text-blue-600 underline">
            トップページへ
          </Link>
        </div>
      </div>
    </main>
  );
}
