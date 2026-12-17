'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { RoleGuard } from '@/components/ui/RoleGuard';
import { PlayerSearchBar } from '@/features/player-management/components/PlayerSearchBar';
import { PlayerTable } from '@/features/player-management/components/PlayerTable';
import type { PlayerWithGrade } from '@/features/player-management/hooks/use-players';
import { usePlayers } from '@/features/player-management/hooks/use-players';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

export default function PlayersPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const { players, loading, error, search, setSearch, sortField, setSortField, activeFilter, setActiveFilter, refetch } = usePlayers();
  const { sortOrder } = useSortSettings();
  const [deleteTarget, setDeleteTarget] = useState<PlayerWithGrade | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setSortField(sortOrder[0]);
  }, [sortOrder, setSortField]);

  async function handleDelete() {
    if (!deleteTarget) return;

    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await apiFetch(`/api/players/${deleteTarget.id}`, { method: 'DELETE' });
      // 404 は別の端末で既に削除済み等で一覧が古いだけなので，取り直して表示を合わせる
      if (res.ok || res.status === 404) {
        refetch();
      } else {
        setDeleteError(await readApiErrorMessage(res, PLAYER_MESSAGES.deleteFailed));
      }
    } catch (err) {
      console.error('Failed to delete player:', err);
      setDeleteError(AUTH_MESSAGES.networkError);
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold">選手一覧</h1>
        <RoleGuard roles={['admin', 'master', 'editor']}>
          <Button onClick={() => router.push(orgPath(orgId, '/players/new'))}>選手を登録</Button>
        </RoleGuard>
      </div>

      <div className="mb-4">
        <PlayerSearchBar
          search={search}
          sortField={sortField}
          sortOrder={sortOrder}
          activeFilter={activeFilter}
          onSearchChange={setSearch}
          onSortFieldChange={setSortField}
          onActiveFilterChange={setActiveFilter}
        />
      </div>

      {error && <p className="mb-4 text-red-600">{error}</p>}
      {deleteError && (
        <p role="alert" className="mb-4 text-red-600">
          {deleteError}
        </p>
      )}

      {loading ? (
        <p className="py-8 text-center text-gray-500">読み込み中...</p>
      ) : (
        <PlayerTable
          players={players}
          activeFilter={activeFilter}
          // 既定（キーワードなし・アクティブのみ）以外は絞り込み中とみなす．
          // 既定の表示で 0 件なら，会に選手がいない（新しい会）とみなして従来の文言を出す
          isFiltered={search.trim() !== '' || activeFilter !== 'active'}
          onEdit={(id) => router.push(orgPath(orgId, `/players/${id}/edit`))}
          onDelete={setDeleteTarget}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="選手の削除"
        message={`${deleteTarget?.name ?? ''} を削除しますか？この操作は取り消せますが、一覧には表示されなくなります。`}
        confirmLabel={deleting ? '削除中...' : '削除'}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
