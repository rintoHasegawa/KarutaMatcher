'use client';

import { use } from 'react';
import Link from 'next/link';

type Params = {
  date: string;
  matchNo: string;
};

export default function MatchEditPage({ params }: { params: Promise<Params> }) {
  const { date, matchNo } = use(params);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6">
        <Link href="/history" className="text-sm text-blue-600 hover:underline">
          ← 対戦履歴に戻る
        </Link>
      </div>

      <h1 className="mb-4 text-xl font-bold text-gray-900">
        {date} 第{matchNo}試合の編集
      </h1>

      <p className="text-sm text-gray-500">編集機能は準備中です</p>
    </div>
  );
}
