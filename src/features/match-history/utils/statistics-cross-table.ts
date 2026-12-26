import type { PlayerStatistics } from '@/types/statistics';

/** 行の選手から見た，列の選手との対戦成績 */
export type CrossTableRecord = { wins: number; losses: number; unrecorded: number };

/** 対戦表のマス（self: 自分自身，null: 一度も当たっていない） */
export type CrossTableCell = CrossTableRecord | 'self' | null;

/** 対戦表の 1 行（cells の順は行の順と同じ） */
export type CrossTableRow = { player: PlayerStatistics; cells: CrossTableCell[] };

/** 対戦表 */
export type CrossTable = {
  rows: CrossTableRow[];
  /** 表に出ている選手と，表に出ていない選手との対戦の数（未記録を含む） */
  hiddenMatches: number;
};

/** 相手の ID → 対戦成績（未記録だけの相手も含む） */
function recordsByOpponent(player: PlayerStatistics): Map<string, CrossTableRecord> {
  const records = new Map<string, CrossTableRecord>(
    player.headToHead.map(({ opponentId, wins, losses }) => [opponentId, { wins, losses, unrecorded: 0 }]),
  );
  for (const { opponentId, matches } of player.unrecordedOpponents ?? []) {
    const recorded = records.get(opponentId) ?? { wins: 0, losses: 0 };
    records.set(opponentId, { ...recorded, unrecorded: matches });
  }
  return records;
}

/** 対戦数（未記録を含む） */
function countMatches({ wins, losses, unrecorded }: CrossTableRecord): number {
  return wins + losses + unrecorded;
}

/** 対戦表を組み立てる（行・列とも受け取った順に並べる） */
export function buildCrossTable(statistics: readonly PlayerStatistics[]): CrossTable {
  const shownIds = new Set(statistics.map((s) => s.playerId));
  let hiddenMatches = 0;

  const rows = statistics.map((player) => {
    const records = recordsByOpponent(player);
    for (const [opponentId, record] of records) {
      if (!shownIds.has(opponentId)) hiddenMatches += countMatches(record);
    }
    const cells = statistics.map<CrossTableCell>((opponent) =>
      opponent.playerId === player.playerId ? 'self' : (records.get(opponent.playerId) ?? null),
    );
    return { player, cells };
  });

  return { rows, hiddenMatches };
}

/** マスの説明（例: 山田 対 佐藤: 3 回（2 勝 1 敗）） */
export function describeCrossTableCell(
  playerName: string,
  opponentName: string,
  record: CrossTableRecord | null,
): string {
  const pair = `${playerName} 対 ${opponentName}`;
  if (record === null) return `${pair}: 対戦なし`;
  const unrecorded = record.unrecorded > 0 ? `・未記録 ${record.unrecorded}` : '';
  return `${pair}: ${countMatches(record)} 回（${record.wins} 勝 ${record.losses} 敗${unrecorded}）`;
}
