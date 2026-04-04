import Link from 'next/link';

export default function Home() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <main className="text-center">
        <h1 className="text-4xl font-bold tracking-tight">KarutaMatcher</h1>
        <p className="mt-4 text-lg text-zinc-600 dark:text-zinc-400">
          競技かるた練習会の対戦組み合わせ自動決定アプリ
        </p>
        <div className="mt-8 flex justify-center gap-4">
          <Link
            href="/login"
            className="rounded bg-blue-600 px-6 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            ログイン
          </Link>
          <Link
            href="/signup"
            className="rounded border border-gray-300 px-6 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            新規登録
          </Link>
        </div>
      </main>
    </div>
  );
}
