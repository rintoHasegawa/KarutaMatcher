'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';

import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import { useMatchAdd } from '@/features/match-history/hooks/use-match-add';
import { MatchAddForm } from '@/features/match-history/components/MatchAddForm';
import { useViewerRedirect } from '@/hooks/use-viewer-redirect';

export default function MatchAddPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const isRedirecting = useViewerRedirect('/history');
  const {
    date,
    setDate,
    matchNo,
    setMatchNo,
    maxMatchNo,
    matchNoError,
    retryMatchNo,
    matchNoRetrying,
    pairs,
    players,
    loading,
    saving,
    error,
    addPair,
    removePair,
    updatePair,
    save,
    usedPlayerIds,
  } = useMatchAdd();

  const handleSave = async () => {
    const success = await save();
    if (success) {
      router.push(orgPath(orgId, '/history'));
    }
  };

  if (isRedirecting) return null;

  if (loading) {
    return (
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <div className="mb-6">
        <Link href={orgPath(orgId, '/history')} className="text-sm text-blue-600 hover:underline">
          &larr; 対戦履歴に戻る
        </Link>
      </div>

      <h1 className="mb-6 text-xl font-bold text-gray-900">対戦履歴を追加</h1>

      <MatchAddForm
        date={date}
        onDateChange={setDate}
        matchNo={matchNo}
        onMatchNoChange={setMatchNo}
        maxMatchNo={maxMatchNo}
        matchNoError={matchNoError}
        matchNoRetrying={matchNoRetrying}
        onRetryMatchNo={retryMatchNo}
        pairs={pairs}
        players={players}
        usedPlayerIds={usedPlayerIds}
        saving={saving}
        error={error}
        onAddPair={addPair}
        onRemovePair={removePair}
        onUpdatePair={updatePair}
        onSave={handleSave}
      />
    </div>
  );
}
