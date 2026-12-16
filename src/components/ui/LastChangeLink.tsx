'use client';

import Link from 'next/link';

import { orgPath } from '@/constants/org';
import { useOrgId } from '@/contexts/org-context';
import { useLastChange } from '@/hooks/use-last-change';
import { formatJstDateTime, formatJstShortDate } from '@/utils/jst-time';

type LastChangeLinkProps = {
  table: 'players' | 'matches';
  recordId: string;
};

/**
 * 「最終変更: 山田さん 12/16」の小さな表示（押すとその選手・対戦だけの変更履歴へ）．
 * 表のセルの下に別の行として出す．長い名前（メールアドレス等）でも列の幅を広げず省略表示する
 * （w-0 で自動レイアウトの表の列幅の計算に寄与させず，min-w-full でセルの幅いっぱいに広げる）．
 */
export function LastChangeLink({ table, recordId }: LastChangeLinkProps) {
  const orgId = useOrgId();
  const last = useLastChange(table, recordId);
  if (!last) return null;

  return (
    <div className="w-0 min-w-full">
      <Link
        href={orgPath(orgId, `/change-history?table=${table}&record=${recordId}`)}
        title={`最終変更: ${last.userName}（${formatJstDateTime(last.createdAt)}）・変更履歴を見る`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        className="block truncate text-xs text-gray-400 hover:text-blue-600 hover:underline"
      >
        最終変更: {last.userName} {formatJstShortDate(last.createdAt)}
      </Link>
    </div>
  );
}
