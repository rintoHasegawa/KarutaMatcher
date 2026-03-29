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
