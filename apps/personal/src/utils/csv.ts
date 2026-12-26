import { mapById } from '@/utils/collection';
import { buildCsv } from '@/utils/csv';
import { UNKNOWN_PLAYER_NAME } from '@personal/constants/records';
import type { PersonalRecords } from '@personal/types/records';
import { RESULT_LABELS } from '@personal/utils/format';

const HEADER = [
  '日付',
  'かるた会',
  '試合',
  '結果',
  '枚数差',
  '相手',
  '相手の級',
  '自分の級',
  '団体戦',
  '備考',
];

/** 自分の対戦と休みをすべて CSV にする（新しい順） */
export function buildRecordsCsv({ clubs, opponents, matches, rests }: PersonalRecords): string {
  const clubMap = mapById(clubs);
  const opponentMap = mapById(opponents);
  const rows = [
    ...matches.map((m) => ({
      date: m.date,
      matchNo: m.matchNo,
      cells: [
        m.date,
        clubMap.get(m.clubId)?.name ?? '',
        m.matchNo,
        RESULT_LABELS[m.result],
        m.cardDiff,
        opponentMap.get(m.opponentId)?.name ?? UNKNOWN_PLAYER_NAME,
        m.opponentRank,
        m.myRank,
        m.teamMatchLabel ?? '',
        m.note,
      ],
    })),
    ...rests.map((r) => ({
      date: r.date,
      matchNo: r.matchNo,
      cells: [r.date, clubMap.get(r.clubId)?.name ?? '', r.matchNo, '休み', '', '', '', '', '', ''],
    })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.matchNo - a.matchNo);

  return buildCsv(
    HEADER,
    rows.map((row) => row.cells),
  );
}
