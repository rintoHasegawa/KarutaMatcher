'use client';

import { useRouter } from 'next/navigation';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { orgPath } from '@/constants/org';
import { useOrgId } from '@/contexts/org-context';
import { PlayerImportForm } from '@/features/player-management/components/PlayerImportForm';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

export default function ImportPlayersPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/players');

  if (isRedirecting) return null;

  const backToList = () => router.push(orgPath(orgId, '/players'));

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      {/* 確認の表が収まるよう，選手登録の画面より広くとる */}
      <div className="mx-auto max-w-4xl">
        <h1 className="mb-6 text-2xl font-bold">選手をまとめて登録</h1>
        <PlayerImportForm onSuccess={backToList} onCancel={backToList} />
      </div>
    </div>
  );
}
