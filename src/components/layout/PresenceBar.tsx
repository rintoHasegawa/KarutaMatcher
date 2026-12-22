'use client';

import { usePathname } from 'next/navigation';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useMemberNames } from '@/hooks/use-member-names';
import { usePagePresence } from '@/hooks/use-page-presence';

/**
 * 今の画面を同じかるた会の他のメンバーが開いていれば「○○さん，△△さんも開いています」と出す．
 * 自分しかいないときは何も出さない（画面を狭めない）．
 * 名前の分からない ID（読み込み前・かるた会のメンバーでない ID）も出さない
 */
export function PresenceBar() {
  const pathname = usePathname();
  const others = usePagePresence(pathname);
  const memberNames = useMemberNames(others.length > 0);

  const names = others
    .flatMap((m) => memberNames.get(m.userId) ?? [])
    .map((name) => `${name}さん`)
    .join('，');
  if (!names) return null;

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
