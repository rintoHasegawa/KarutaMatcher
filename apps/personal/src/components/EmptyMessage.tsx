import type { ReactNode } from 'react';

/** 出すものが無いときのメッセージ */
export function EmptyMessage({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-gray-200 bg-surface px-4 py-10 text-center text-sm leading-6 text-gray-500">
      {children}
    </p>
  );
}
