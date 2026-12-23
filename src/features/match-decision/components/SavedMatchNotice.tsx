import type { CommittedMatch } from '../hooks/match-draft-sync';

/** 対戦を保存した直後の表示．読み上げに伝わるよう，枠（role="status"）は保存の前から置いておく */
export function SavedMatchNotice({ match }: { match: CommittedMatch | null }) {
  return (
    <div role="status">
      {match && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          対戦データを保存しました
          {match.matchNo !== null && `（${match.date} 第${match.matchNo}試合）`}
        </p>
      )}
    </div>
  );
}
