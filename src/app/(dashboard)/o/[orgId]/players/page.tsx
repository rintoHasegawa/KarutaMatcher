'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { AUTH_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { orgPath } from '@/constants/org';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { useOrgId } from '@/contexts/org-context';
import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { RoleGuard } from '@/components/ui/RoleGuard';
import { PlayerBulkActions } from '@/features/player-management/components/PlayerBulkActions';
import { PlayerSearchBar } from '@/features/player-management/components/PlayerSearchBar';
import { PlayerTable } from '@/features/player-management/components/PlayerTable';
import { useBulkActive } from '@/features/player-management/hooks/use-bulk-active';
import { usePlayerSelection } from '@/features/player-management/hooks/use-player-selection';
import type { PlayerWithGrade } from '@/features/player-management/hooks/use-players';
import { usePlayers } from '@/features/player-management/hooks/use-players';
import { usePlayerTableView } from '@/features/player-management/hooks/use-player-table-view';
import { buildPlayerListCsv, PLAYER_LIST_CSV_FILE_NAME } from '@/features/player-management/utils/player-list-csv';
import { getVisiblePlayers } from '@/features/player-management/utils/player-table-view';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';
import { downloadCsv } from '@/utils/download-csv';

export default function PlayersPage() {
  const router = useRouter();
  const orgId = useOrgId();
  const { players, loading, error, search, setSearch, activeFilter, setActiveFilter, refetch } = usePlayers();
  const { sortOrder } = useSortSettings();
  const view = usePlayerTableView(sortOrder);
  const visiblePlayers = getVisiblePlayers(players, view);
  const selection = usePlayerSelection(visiblePlayers.map((player) => player.id));
  const bulk = useBulkActive(refetch);
  const [deleteTarget, setDeleteTarget] = useState<PlayerWithGrade | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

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

  async function handleBulkActive(isActive: boolean) {
    if (await bulk.setActive(selection.selectedIds, isActive)) selection.clear();
  }

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">選手一覧</h1>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={loading || error !== null || visiblePlayers.length === 0}
            onClick={() => downloadCsv(PLAYER_LIST_CSV_FILE_NAME, buildPlayerListCsv(visiblePlayers))}
          >
            CSV 出力
          </Button>
          <RoleGuard roles={['admin', 'master', 'editor']}>
            <Button variant="secondary" onClick={() => router.push(orgPath(orgId, '/players/import'))}>
              まとめて登録
            </Button>
            <Button onClick={() => router.push(orgPath(orgId, '/players/new'))}>選手を登録</Button>
          </RoleGuard>
        </div>
      </div>

      <div className="mb-4">
        <PlayerSearchBar
          search={search}
          activeFilter={activeFilter}
          onSearchChange={setSearch}
          onActiveFilterChange={setActiveFilter}
        />
      </div>

      {error && <p className="mb-4 text-red-700">{error}</p>}
      {deleteError && (
        <p role="alert" className="mb-4 text-red-700">
          {deleteError}
        </p>
      )}

      {loading ? (
        <p className="py-8 text-center text-gray-500">読み込み中...</p>
      ) : (
        <PlayerTable
          players={players}
          view={view}
          activeFilter={activeFilter}
          // 既定（キーワードなし・アクティブのみ）以外は絞り込み中とみなす．
          // 既定の表示で 0 件なら，会に選手がいない（新しい会）とみなして従来の文言を出す
          isFiltered={search.trim() !== '' || activeFilter !== 'active'}
          selection={selection}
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

      <RoleGuard roles={['admin', 'master', 'editor']}>
        <PlayerBulkActions
          // 読み込み中は表を出していないため，操作も出さない
          count={loading ? 0 : selection.selectedIds.length}
          submitting={bulk.submitting}
          error={bulk.error}
          onSetActive={handleBulkActive}
          onClear={selection.clear}
        />
      </RoleGuard>
    </div>
  );
}
