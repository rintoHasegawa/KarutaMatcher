/** 自分から見た対戦の結果 */
export type MatchResult = 'win' | 'loss' | 'unrecorded';

/** 自分の対戦 1 件（他人同士の対戦は入れない） */
export type MatchRecord = {
  id: string;
  clubId: string;
  /** YYYY-MM-DD */
  date: string;
  matchNo: number;
  result: MatchResult;
  /** 枚数差（null は未記録） */
  cardDiff: number | null;
  /** 対戦した時点の自分の級 */
  myRank: string;
  opponentId: string;
  /** 対戦した時点の相手の級 */
  opponentRank: string;
  /** 団体戦の対戦名（「A vs B」）．個人戦は null */
  teamMatchLabel: string | null;
  note: string;
};

/** 自分が休みだった試合 1 件 */
export type RestRecord = { id: string; clubId: string; date: string; matchNo: number };

/** 自分と対戦したことのある相手（今の級は，自分の対戦からは分からない情報なので持たない） */
export type Opponent = {
  id: string;
  clubId: string;
  name: string;
  kana: string;
  deleted: boolean;
};

/** 自分が選手と結びついているかるた会 */
export type LinkedClub = { id: string; name: string; playerName: string };

/** 個人アプリの画面に渡す，ログインした本人の記録のすべて */
export type PersonalRecords = {
  /** ログインした本人の ID（保存した絞り込みが，別の人のものでないかを確かめる） */
  userId: string;
  /** 読み込んだ時点の今日（日本時間．YYYY-MM-DD） */
  today: string;
  clubs: LinkedClub[];
  /** 所属しているが，まだ選手と結びついていないかるた会の名前 */
  unlinkedClubNames: string[];
  opponents: Opponent[];
  /** 新しい順 */
  matches: MatchRecord[];
  /** 新しい順 */
  rests: RestRecord[];
};

/** 記録の読み込みの結果 */
export type LoadRecordsResult =
  | { status: 'ok'; records: PersonalRecords }
  | { status: 'not-linked'; clubNames: string[] }
  | { status: 'signed-out' }
  | { status: 'error' };
