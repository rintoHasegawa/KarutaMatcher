'use client';

import { Card } from '@personal/components/Card';
import { ResultMark } from '@personal/components/ResultMark';
import { WinStreak } from '@personal/components/WinStreak';
import { useRecords } from '@personal/contexts/records-context';
import { currentWinStreak, recentForm } from '@personal/utils/form';
import { formatWinLoss, formatWinRate } from '@personal/utils/format';
import { summarize } from '@personal/utils/summary';

/** 直近の調子と今の連勝（「今」の話なので，期間の絞り込みには従わない） */
export function RecentFormCard() {
  const { clubMatches } = useRecords();
  const recent = recentForm(clubMatches);
  if (recent.length === 0) return null;
  const summary = summarize(recent);
  return (
    <Card
      title="最近の調子"
      note={`期間の選択に関係なく、勝敗が記録された最近の${recent.length}試合です。右が新しい試合です。`}
    >
      <ol className="grid max-w-sm grid-cols-10 gap-1">
        {recent.map((record) => (
          <li key={record.id}>
            <ResultMark result={record.result} size="fill" />
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm">
        {formatWinLoss(summary)}（勝率 {formatWinRate(summary)}）
        <WinStreak count={currentWinStreak(clubMatches)} />
      </p>
    </Card>
  );
}
