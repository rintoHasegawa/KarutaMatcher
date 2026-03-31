export const RANKS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export type Rank = (typeof RANKS)[number];

export const RANK_LABELS: Record<Rank, string> = {
  A: 'A級',
  B: 'B級',
  C: 'C級',
  D: 'D級',
  E: 'E級',
  F: 'F級',
};

/** 級ごとの配色（bg / text）— Tailwind クラス */
export const RANK_COLORS: Record<Rank, { bg: string; text: string }> = {
  A: { bg: 'bg-red-100', text: 'text-red-700' },
  B: { bg: 'bg-orange-100', text: 'text-orange-700' },
  C: { bg: 'bg-yellow-100', text: 'text-yellow-700' },
  D: { bg: 'bg-green-100', text: 'text-green-700' },
  E: { bg: 'bg-cyan-100', text: 'text-cyan-700' },
  F: { bg: 'bg-blue-100', text: 'text-blue-700' },
};

/** 級ごとのボーダー色 — Tailwind クラス */
export const RANK_BORDER_COLORS: Record<Rank, string> = {
  A: 'border-red-300',
  B: 'border-orange-300',
  C: 'border-yellow-300',
  D: 'border-green-300',
  E: 'border-cyan-300',
  F: 'border-blue-300',
};

/** 級の背景色・ボーダー色を取得する */
export function getRankStyles(rank: string): { bg: string; border: string } {
  const colors = RANK_COLORS[rank as Rank];
  if (!colors) return { bg: 'bg-gray-100', border: 'border-gray-300' };
  return { bg: colors.bg, border: RANK_BORDER_COLORS[rank as Rank] ?? 'border-gray-300' };
}
