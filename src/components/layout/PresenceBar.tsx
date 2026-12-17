'use client';

import { usePathname } from 'next/navigation';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { usePagePresence } from '@/hooks/use-page-presence';

/**
 * 今の画面を同じかるた会の他のメンバーが開いていれば「○○さん，△△さんも開いています」と出す．
 * 自分しかいないときは何も出さない（画面を狭めない）
 */
export function PresenceBar() {
  const pathname = usePathname();
  const others = usePagePresence(pathname);
  if (others.length === 0) return null;

  const names = others.map((m) => `${m.name}さん`).join('，');
  return (
    <div className="border-b border-blue-100 bg-blue-50">
      <p
        role="status"
        aria-live="polite"
        className={`${PAGE_CONTAINER_CLASS} truncate py-1 text-xs text-blue-800`}
        title={names}
      >
        {names}もこの画面を開いています
      </p>
    </div>
  );
}
