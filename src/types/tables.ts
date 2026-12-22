import type { Database } from '@/types/database';

// Why: 同じ行の型を features・utils・テスト用データでそれぞれ書いていた（Issue #273）．
// 生成型（database.ts）の深いパスを 1 か所にまとめ，各所はここから import する

/** 対戦（matches テーブル）の 1 行 */
export type Match = Database['public']['Tables']['matches']['Row'];

/** 選手（players テーブル）の 1 行 */
export type Player = Database['public']['Tables']['players']['Row'];
