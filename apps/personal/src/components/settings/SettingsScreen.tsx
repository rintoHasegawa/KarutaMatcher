'use client';

import { Card } from '@personal/components/Card';
import { FilterStatus } from '@personal/components/FilterStatus';
import { LogoutButton } from '@personal/components/LogoutButton';
import { PrivacyLink } from '@personal/components/PrivacyLink';
import { CLOSE_GAME_MAX_DIFF, MIN_MATCHES_FOR_AFFINITY } from '@personal/constants/records';
import { useRecords } from '@personal/contexts/records-context';

import { CsvDownloadButton } from './CsvDownloadButton';

/** 数え方の説明 */
const COUNTING_RULES = [
  { term: '勝率', text: '勝った数 ÷ 勝敗が記録された試合の数です。未記録の試合は入れません。' },
  {
    term: '対戦数',
    text: '組まれた試合の数です。未記録の試合と団体戦も入ります。休みは入りません。先の日付で組まれた試合も入ります。',
  },
  {
    term: '練習日数',
    text: '対戦か休みの記録がある日の数です。同じ日に2つの会で練習しても1日と数えます。',
  },
  {
    term: '連勝・最近の調子',
    text: '日付と試合番号の順に並べ、未記録の試合を飛ばして数えます。同じ日に2つの会で対戦したときは、試合番号の小さいほうを先とみなします。',
  },
  { term: '級', text: '今の級ではなく、対戦した時点の級で数えます。' },
  {
    term: '接戦',
    text: `枚数差が${CLOSE_GAME_MAX_DIFF}枚以内の試合です。枚数差の数字は、勝敗と枚数差の両方が記録された試合だけで計算します。`,
  },
  {
    term: '得意・苦手な相手',
    text: `勝敗が${MIN_MATCHES_FOR_AFFINITY}試合以上記録された相手のうち、勝率がいちばん高い人（50%より上）と、いちばん低い人（50%より下）です。`,
  },
];

/** その他の画面（結びつき・数え方・保存・ログアウト） */
export function SettingsScreen() {
  const { records } = useRecords();
  return (
    <>
      <h1 className="sr-only">その他</h1>
      <FilterStatus note="この画面の内容は、絞り込みの影響を受けません。" />
      <Card
        title="自分の選手"
        note="かるた会のマスターが、KarutaMatcher の「メンバー」画面で設定します。"
      >
        <ul className="divide-y divide-gray-200 text-sm">
          {records.clubs.map((club) => (
            <li key={club.id} className="flex justify-between gap-3 py-2">
              <span className="min-w-0 wrap-anywhere text-gray-600">{club.name}</span>
              <span className="shrink-0 font-medium">{club.playerName}</span>
            </li>
          ))}
          {records.unlinkedClubNames.map((name, index) => (
            <li key={`unlinked-${index}`} className="flex justify-between gap-3 py-2">
              <span className="min-w-0 wrap-anywhere text-gray-600">{name}</span>
              <span className="shrink-0 text-gray-500">未設定</span>
            </li>
          ))}
        </ul>
        {records.unlinkedClubNames.length > 0 && (
          <p className="mt-2 text-xs leading-5 text-gray-500">
            「未設定」の会の成績を見るには、その会のマスターに選手の設定を頼んでください。
          </p>
        )}
      </Card>
      <Card title="記録の間違いを見つけたら">
        <p className="text-sm leading-6 text-gray-700">
          このアプリは見るだけで、記録は変えられません。かるた会の編集できる人に、KarutaMatcher
          での修正を頼んでください。直った内容は、このアプリにも反映されます。
        </p>
      </Card>
      <Card title="数え方">
        <dl className="space-y-3 text-sm leading-6">
          {COUNTING_RULES.map(({ term, text }) => (
            <div key={term}>
              <dt className="font-medium">{term}</dt>
              <dd className="text-gray-600">{text}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card
        title="記録を保存する"
        note="すべての会・全期間の自分の対戦と休みを、表計算ソフトで開ける形（CSV）で保存します。"
      >
        <CsvDownloadButton />
      </Card>
      <Card title="ホーム画面に追加する">
        <p className="text-sm leading-6 text-gray-700">
          iPhone は Safari の共有ボタンから「ホーム画面に追加」、Android は Chrome
          のメニューから「ホーム画面に追加」を選ぶと、アプリのように開けます。
        </p>
      </Card>
      <LogoutButton />
      <p className="text-center text-sm">
        <PrivacyLink />
      </p>
    </>
  );
}
