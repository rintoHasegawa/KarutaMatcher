'use client';

import { use, useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

type Params = {
  date: string;
  matchNo: string;
};

type Player = {
  id: string;
  name: string;
  deleted_at: string | null;
};

type MatchRaw = {
  id: string;
  match_no: number;
  player1_id: string;
  player2_id: string;
  winner_id: string | null;
  card_diff: number | null;
  note: string;
};

type MatchData = MatchRaw & {
  player1: Player | null;
  player2: Player | null;
};

type EditState = {
  winnerId: string | null;
  cardDiff: string;
  note: string;
};

export default function MatchEditPage({ params }: { params: Promise<Params> }) {
  const { date, matchNo } = use(params);
  const router = useRouter();
  const [matches, setMatches] = useState<MatchData[]>([]);
  const [edits, setEdits] = useState<Map<string, EditState>>(new Map());
  const [initialEdits, setInitialEdits] = useState<Map<string, EditState>>(new Map());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchMatches = useCallback(async () => {
    setLoading(true);
    try {
      const [matchesRes, playersRes] = await Promise.all([
        fetch(`/api/matches?date_from=${date}&date_to=${date}`),
        fetch('/api/players?sort_field=name&sort_order=asc&active=all'),
      ]);
      if (!matchesRes.ok) throw new Error('対戦データの取得に失敗しました');
      if (!playersRes.ok) throw new Error('選手データの取得に失敗しました');

      const matchesRaw: MatchRaw[] = await matchesRes.json();
      const playersData: Player[] = await playersRes.json();
      const playerMap = new Map(playersData.map((p) => [p.id, p]));

      const filtered: MatchData[] = matchesRaw
        .filter((m) => m.match_no === Number(matchNo))
        .map((m) => ({
          ...m,
          player1: playerMap.get(m.player1_id) ?? null,
          player2: playerMap.get(m.player2_id) ?? null,
        }));
      setMatches(filtered);

      const initial = new Map<string, EditState>();
      for (const m of filtered) {
        initial.set(m.id, {
          winnerId: m.winner_id,
          cardDiff: m.card_diff !== null ? String(m.card_diff) : '',
          note: m.note ?? '',
        });
      }
      setEdits(initial);
      setInitialEdits(new Map(initial));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'エラーが発生しました');
    } finally {
      setLoading(false);
    }
  }, [date, matchNo]);

  useEffect(() => {
    fetchMatches();
  }, [fetchMatches]);

  const hasChanges = () => {
    for (const [id, edit] of edits) {
      const initial = initialEdits.get(id);
      if (!initial) return true;
      if (edit.winnerId !== initial.winnerId || edit.cardDiff !== initial.cardDiff || edit.note !== initial.note) return true;
    }
    return false;
  };

  const updateEdit = (id: string, field: keyof EditState, value: string | null) => {
    setEdits((prev) => {
      const next = new Map(prev);
      const current = next.get(id);
      if (!current) return prev;
      next.set(id, { ...current, [field]: value });
      return next;
    });
    setSaved(false);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const [id, edit] of edits) {
        const diff = edit.cardDiff ? parseInt(edit.cardDiff, 10) : null;
        if (edit.cardDiff && (isNaN(diff!) || diff! < 0 || diff! > 50)) {
          setError('枚数差は0〜50の整数で入力してください');
          setSaving(false);
          return;
        }

        const res = await fetch(`/api/matches/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ winner_id: edit.winnerId, card_diff: diff, note: edit.note }),
        });
        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error || '保存に失敗しました');
        }
      }
      setSaved(true);
      setInitialEdits(new Map(edits));
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  const [showConfirm, setShowConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);

  const handleBack = () => {
    if (hasChanges()) {
      setShowLeaveConfirm(true);
    } else {
      router.push('/history');
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6">
        <button type="button" onClick={handleBack} className="text-sm text-blue-600 hover:underline">
          ← 対戦履歴に戻る
        </button>
        {showLeaveConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
            <div className="w-80 rounded-lg bg-white p-6 shadow-lg">
              <h2 className="mb-2 text-lg font-bold">確認</h2>
              <p className="mb-6 text-sm text-gray-600">変更が保存されていません。</p>
              <div className="flex flex-col gap-2">
                <Button onClick={async () => { setShowLeaveConfirm(false); await handleSave(); router.push('/history'); }}>
                  保存して戻る
                </Button>
                <Button variant="danger" onClick={() => router.push('/history')}>
                  破棄して戻る
                </Button>
                <Button variant="secondary" onClick={() => setShowLeaveConfirm(false)}>
                  編集を続ける
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <h1 className="mb-4 text-xl font-bold text-gray-900">
        {date} 第{matchNo}試合の編集
      </h1>

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {saved && (
        <div className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          保存しました
        </div>
      )}

      {matches.length === 0 ? (
        <p className="text-sm text-gray-500">対戦データが見つかりません</p>
      ) : (
        <>
          <table className="w-full table-fixed rounded-lg border border-gray-200 bg-white text-sm">
            <colgroup>
              <col className="w-[11rem]" />
              <col className="w-[5rem]" />
              <col className="w-[11rem]" />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b bg-gray-50 text-gray-600">
                <th className="px-3 py-2 text-center">選手1</th>
                <th className="px-2 py-2 text-center">枚差</th>
                <th className="px-3 py-2 text-center">選手2</th>
                <th className="px-3 py-2 text-center">備考</th>
              </tr>
            </thead>
            <tbody className="divide-y">
            {matches.map((match) => {
              const edit = edits.get(match.id);
              if (!edit) return null;
              const player1Name = match.player1?.name ?? '不明';
              const player2Name = match.player2?.name ?? '不明';

              return (
                <tr key={match.id}>
                  <td className="overflow-hidden px-3 py-2 text-right">
                    <button
                      type="button"
                      className={`block w-full truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
                        edit.winnerId === match.player1_id
                          ? 'border-green-500 bg-green-100 font-bold text-green-700'
                          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                      onClick={() => updateEdit(match.id, 'winnerId', edit.winnerId === match.player1_id ? null : match.player1_id)}
                    >
                      {player1Name}
                      {match.player1?.deleted_at && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
                    </button>
                  </td>
                  <td className="px-2 py-2 text-center">
                    <input
                      id={`diff-${match.id}`}
                      type="text"
                      inputMode="numeric"
                      value={edit.cardDiff}
                      onChange={(e) => updateEdit(match.id, 'cardDiff', e.target.value.replace(/[^0-9]/g, ''))}
                      className="w-16 rounded-md border border-gray-300 px-2 py-1.5 text-center text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="-"
                    />
                  </td>
                  <td className="overflow-hidden px-3 py-2">
                    <button
                      type="button"
                      className={`block w-full truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
                        edit.winnerId === match.player2_id
                          ? 'border-green-500 bg-green-100 font-bold text-green-700'
                          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                      onClick={() => updateEdit(match.id, 'winnerId', edit.winnerId === match.player2_id ? null : match.player2_id)}
                    >
                      {player2Name}
                      {match.player2?.deleted_at && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      value={edit.note}
                      onChange={(e) => updateEdit(match.id, 'note', e.target.value)}
                      className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="備考"
                    />
                  </td>
                </tr>
              );
            })}
            </tbody>
          </table>

          <div className="mt-6 flex gap-2">
            <Button onClick={() => setShowConfirm(true)} disabled={saving}>
              {saving ? '保存中...' : '保存'}
            </Button>
            <ConfirmDialog
              open={showConfirm}
              title="確認"
              message="変更を保存しますか？"
              confirmLabel="保存"
              confirmVariant="primary"
              cancelLabel="キャンセル"
              onConfirm={() => { setShowConfirm(false); handleSave(); }}
              onCancel={() => setShowConfirm(false)}
            />
          </div>
        </>
      )}
    </div>
  );
}
