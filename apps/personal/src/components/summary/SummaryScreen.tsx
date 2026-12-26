'use client';

import { RANK_LABELS, type Rank } from '@/constants/rank';
import { Card } from '@personal/components/Card';
import { FilterBar } from '@personal/components/FilterBar';
import { NoMatches } from '@personal/components/NoMatches';
import { ScreenLink } from '@personal/components/ScreenLink';
import { StatGrid } from '@personal/components/StatGrid';
import { SummaryRows } from '@personal/components/SummaryRows';
import { CLOSE_GAME_MAX_DIFF } from '@personal/constants/records';
import { ROUTES } from '@personal/constants/routes';
import { useRecords } from '@personal/contexts/records-context';
import {
  summarizeByRankRelation,
  summarizeByTeamMatch,
  type RankRelation,
} from '@personal/utils/breakdown';
import { calculateCardDiffStats } from '@personal/utils/card-diff';
import { longestWinStreak } from '@personal/utils/form';
import { formatWinLoss, formatWinRate } from '@personal/utils/format';
import { groupByDay } from '@personal/utils/practice-days';
import { calculateOwnStatistics, summarize } from '@personal/utils/summary';

import { RecentFormCard } from './RecentFormCard';
import { ShareButton } from './ShareButton';

const RELATION_LABELS: Record<RankRelation, string> = {
  higher: '自分より上の級',
  same: '同じ級',
  lower: '自分より下の級',
};

/** 成績の画面（選んだかるた会・期間のまとめ） */
export function SummaryScreen() {
  const { matches, rests, scopeLabel, records } = useRecords();
  const summary = summarize(matches);
  const practiceDays = groupByDay(matches, rests).length;

  return (
    <>
      <h1 className="sr-only">成績</h1>
      <FilterBar />
      {matches.length === 0 && practiceDays === 0 ? (
        <NoMatches />
      ) : (
        <>
          <section
            aria-label="勝率と対戦数"
            className="rounded-xl border border-gray-200 bg-surface p-4"
          >
            <p className="text-sm text-gray-600">勝率</p>
            <p className="text-5xl font-bold tabular-nums">{formatWinRate(summary)}</p>
            <p className="mt-1 font-medium">{formatWinLoss(summary)}</p>
            {summary.unrecorded > 0 && (
              <p className="mt-1 text-xs leading-5 text-gray-500">
                勝敗が未記録の試合は、勝率の計算に入れていません。
              </p>
            )}
            <div className="mt-4 border-t border-gray-200 pt-4">
              <StatGrid
                items={[
                  { label: '対戦数', value: `${summary.matches}` },
                  { label: '練習日数', value: `${practiceDays}日` },
                  { label: '最長の連勝', value: `${longestWinStreak(matches)}` },
                ]}
              />
            </div>
            <ShareButton scopeLabel={scopeLabel} summary={summary} practiceDays={practiceDays} />
          </section>
          <RecentFormCard />
          <GradeCard />
          <CardDiffCard />
          <TeamMatchCard />
        </>
      )}
      {records.unlinkedClubNames.length > 0 && (
        <p className="text-xs leading-5 text-gray-500">
          まだ選手が設定されていない会があり、その会の成績は含まれていません。{' '}
          <ScreenLink
            href={ROUTES.settings}
            className="inline-flex min-h-11 items-center px-2 text-accent underline"
          >
            くわしく見る
          </ScreenLink>
        </p>
      )}
    </>
  );
}

/** 級別の成績（対戦した時点の級） */
function GradeCard() {
  const { matches } = useRecords();
  // 一覧の行は対戦数・勝敗・勝率の形にそろえる（級別の統計は記録済みの対戦だけを数えるので，未記録は常に 0）
  const gradeRows = (calculateOwnStatistics(matches)?.gradeStats ?? []).map((grade) => ({
    key: grade.rank,
    label: RANK_LABELS[grade.rank as Rank] ?? grade.rank,
    summary: {
      matches: grade.matches,
      wins: grade.wins,
      losses: grade.matches - grade.wins,
      unrecorded: 0,
      winRate: grade.winRate,
    },
  }));
  if (gradeRows.length === 0) return null;
  const relations = summarizeByRankRelation(matches.filter((m) => m.result !== 'unrecorded'));
  return (
    <Card title="相手の級別" note="対戦した時点の級で数えています。未記録の試合は入れていません。">
      <SummaryRows rows={gradeRows} />
      {relations.length > 0 && (
        <div className="mt-4 border-t border-gray-200 pt-4">
          <h3 className="mb-2 text-sm font-bold">自分の級と比べて</h3>
          <SummaryRows
            rows={relations.map(({ key, summary }) => ({
              key,
              label: RELATION_LABELS[key],
              summary,
            }))}
          />
        </div>
      )}
    </Card>
  );
}

/** 枚数差の成績 */
function CardDiffCard() {
  const { matches } = useRecords();
  const stats = calculateCardDiffStats(matches);
  if (stats.count === 0) return null;
  const formatCards = (value: number | null) => (value === null ? '-' : `${value}枚`);
  return (
    <Card
      title="枚数差"
      note={`勝敗と枚数差の両方が記録された${stats.count}試合から計算しています。`}
    >
      <StatGrid
        items={[
          { label: '勝ちの平均', value: formatCards(stats.averageWin) },
          { label: '負けの平均', value: formatCards(stats.averageLoss) },
          { label: '最大の勝ち', value: formatCards(stats.biggestWin) },
          {
            label: `接戦（${CLOSE_GAME_MAX_DIFF}枚差以内）`,
            value: formatWinRate(stats.close),
            note: stats.close.matches > 0 ? formatWinLoss(stats.close) : undefined,
          },
        ]}
      />
    </Card>
  );
}

/** 個人戦・団体戦の成績（団体戦に出ていなければ出さない） */
function TeamMatchCard() {
  const { matches } = useRecords();
  const groups = summarizeByTeamMatch(matches);
  if (!groups.some((group) => group.key)) return null;
  return (
    <Card title="個人戦と団体戦" note="ほかの数字には、個人戦と団体戦の両方が入っています。">
      <SummaryRows
        rows={groups.map(({ key, summary }) => ({
          key: String(key),
          label: key ? '団体戦' : '個人戦',
          summary,
        }))}
      />
    </Card>
  );
}
