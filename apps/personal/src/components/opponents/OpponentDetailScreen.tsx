'use client';

import { Card } from '@personal/components/Card';
import { EmptyMessage } from '@personal/components/EmptyMessage';
import { FilterBar } from '@personal/components/FilterBar';
import { MatchList } from '@personal/components/MatchList';
import { PlayerName } from '@personal/components/PlayerName';
import { StatGrid } from '@personal/components/StatGrid';
import { WinStreak } from '@personal/components/WinStreak';
import { ROUTES } from '@personal/constants/routes';
import { useNavigation } from '@personal/contexts/navigation-context';
import { useRecords } from '@personal/contexts/records-context';
import type { MatchRecord } from '@personal/types/records';
import { calculateCardDiffStats } from '@personal/utils/card-diff';
import { currentWinStreak, longestWinStreak } from '@personal/utils/form';
import { formatWinLoss, formatWinRate } from '@personal/utils/format';
import { summarize } from '@personal/utils/summary';

/** 相手 1 人との通算の成績と，過去の対戦 */
export function OpponentDetailScreen({ opponentId }: { opponentId: string }) {
  const { records, matches, clubMatches } = useRecords();
  const opponent = records.opponents.find((o) => o.id === opponentId);
  const against = matches.filter((match) => match.opponentId === opponentId);

  return (
    <>
      <BackLink />
      {!opponent ? (
        <EmptyMessage>この相手との対戦の記録はありません。</EmptyMessage>
      ) : (
        <>
          <h1 className="text-2xl font-bold wrap-anywhere">
            <PlayerName opponent={opponent} />{' '}
            <span className="ml-1 text-base font-normal text-gray-600">との対戦</span>
          </h1>
          <FilterBar />
          {against.length === 0 ? (
            <EmptyMessage>この条件の対戦はありません。</EmptyMessage>
          ) : (
            <OpponentStats
              matches={against}
              // 「今」の連勝なので，期間の絞り込みには従わない
              winStreak={currentWinStreak(clubMatches.filter((m) => m.opponentId === opponentId))}
            />
          )}
        </>
      )}
    </>
  );
}

/** 戻る先の画面の呼び名（どこから来たか分からないときは相手の一覧へ戻す） */
const BACK_LABELS: Record<string, string> = {
  [ROUTES.home]: '成績',
  [ROUTES.trend]: '推移',
  [ROUTES.history]: '対戦履歴',
  [ROUTES.opponents]: '相手の一覧',
};

/** 来た画面へ戻るボタン．端末の「戻る」と同じ動きにして，検索や見ていた位置を保つ */
function BackLink() {
  const { from, navigate } = useNavigation();
  const label = from ? BACK_LABELS[from] : undefined;
  return (
    <button
      type="button"
      onClick={() => (label ? window.history.back() : navigate(ROUTES.opponents))}
      className="-my-2 inline-flex min-h-11 items-center pr-3 text-sm text-accent"
    >
      ‹ {label ?? BACK_LABELS[ROUTES.opponents]}
    </button>
  );
}

function OpponentStats({ matches, winStreak }: { matches: MatchRecord[]; winStreak: number }) {
  const summary = summarize(matches);
  const cardDiff = calculateCardDiffStats(matches);
  const formatCards = (value: number | null) => (value === null ? '-' : `${value}枚`);
  return (
    <>
      <section
        aria-label="この相手との成績"
        className="rounded-xl border border-gray-200 bg-surface p-4"
      >
        <p className="text-sm text-gray-600">勝率</p>
        <p className="text-4xl font-bold tabular-nums">{formatWinRate(summary)}</p>
        <p className="mt-1 font-medium">
          {formatWinLoss(summary)}
          <WinStreak count={winStreak} />
        </p>
        <div className="mt-4 border-t border-gray-200 pt-4">
          <StatGrid
            items={[
              { label: '対戦数', value: `${summary.matches}` },
              { label: '最長の連勝', value: `${longestWinStreak(matches)}` },
              { label: '勝ちの平均枚数差', value: formatCards(cardDiff.averageWin) },
              { label: '負けの平均枚数差', value: formatCards(cardDiff.averageLoss) },
            ]}
          />
        </div>
      </section>
      <Card title="これまでの対戦">
        <MatchList matches={matches} showDateOnly />
      </Card>
    </>
  );
}
