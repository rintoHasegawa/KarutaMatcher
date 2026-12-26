import type { ReactNode } from 'react';

import { APP_NAME } from '@personal/constants/app';

/** 画面の上の帯（右端に操作を置ける） */
export function PageHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="bg-header pt-[env(safe-area-inset-top)] text-white">
      <div className="mx-auto flex min-h-12 w-full max-w-3xl items-center justify-between px-4">
        <p className="font-bold">{APP_NAME}</p>
        {children}
      </div>
    </header>
  );
}
