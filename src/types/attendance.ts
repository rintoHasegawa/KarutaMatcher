import type { AttendanceAnswer, AttendanceSource } from '@/constants/attendance';

/**
 * 回答者と選手の対応の状態（画面の表示用）．
 * - matched: 名前・読みが一致した選手に当たっている
 * - unmatched: 一致する選手がいない（「選手として登録」で登録できる）
 * - ambiguous: 同じ名前の選手が複数いて当てられない（調整さん・選手の名前を区別できるように直す）
 */
export type AttendanceResponseStatus = 'matched' | 'unmatched' | 'ambiguous';

/** 出欠表の一覧の 1 件（GET /api/attendance-sheets） */
export type AttendanceSheetSummary = {
  id: string;
  title: string;
  /** 取り込み元（調整さん / アプリ）．API は常に返す（省略時は調整さんとして扱う） */
  source?: AttendanceSource;
  /** 調整さんの出欠表の URL（アプリの出欠表は null） */
  sourceUrl: string | null;
  /** 最後に取り込んだ日時（ISO 8601．アプリの出欠表は作成日時） */
  fetchedAt: string;
  /** 候補の最初・最後の日付（YYYY-MM-DD．日付のある候補が無ければ null） */
  firstDate: string | null;
  lastDate: string | null;
  choiceCount: number;
  respondentCount: number;
  /** 選手に当たっていない回答者の数（一致する選手がいない・同じ名前の選手が複数いる） */
  unmatchedCount: number;
};

/** 出欠表の候補 */
export type AttendanceChoice = {
  id: string;
  position: number;
  label: string;
  /** 日付（YYYY-MM-DD）．読み取れなかった候補は null（日付不明） */
  date: string | null;
  timeLabel: string | null;
};

/** 出欠表の回答者 1 人分 */
export type AttendanceResponse = {
  id: string;
  /** 調整さんに入力された名前 */
  name: string;
  comment: string | null;
  /** 候補の並び順（position）ごとの回答 */
  answers: AttendanceAnswer[];
  playerId: string | null;
  status: AttendanceResponseStatus;
};

/** 出欠表の詳細（GET /api/attendance-sheets/[id]） */
export type AttendanceSheetDetail = {
  id: string;
  title: string;
  /** 取り込み元．API は常に返す（省略時は調整さんとして扱う） */
  source?: AttendanceSource;
  /** 調整さんの出欠表の URL（アプリの出欠表は null） */
  sourceUrl: string | null;
  fetchedAt: string;
  /**
   * 回答用ページのパス（/a/<トークン>）．アプリの出欠表だけが持つ．発行済みでも editor 未満には null
   * （知っていれば誰でも回答できるため viewer には見せない）．調整さんの出欠表には付かない
   */
  answerPath?: string | null;
  choices: AttendanceChoice[];
  responses: AttendanceResponse[];
};

/** 対戦の日の候補（時間帯）1 つ分（POST /api/attendance-sheets/day） */
export type AttendanceDaySlot = {
  choiceId: string;
  sheetId: string;
  sheetTitle: string;
  label: string;
  timeLabel: string | null;
  /** 選手 ID → 回答（選手に当たった回答者だけ） */
  answers: Record<string, AttendanceAnswer>;
};

/** 対戦の日の候補を含む出欠表 */
export type AttendanceDaySheet = {
  id: string;
  title: string;
  /** 取り込み元（アプリの出欠表は取り込み直さないため，取り込み日時を出さない）．API は常に返す（省略時は調整さん） */
  source?: AttendanceSource;
  fetchedAt: string;
  /** 今回の取り込みに失敗したときのメッセージ（前回の取り込み内容を使っている） */
  refreshError: string | null;
  /** 一致する選手がいない回答者の名前（「選手として登録」で登録できる） */
  unmatchedNames: string[];
  /** 同じ名前の選手が複数いて当てられない回答者の名前 */
  ambiguousNames: string[];
};

/** 対戦の日の出欠（POST /api/attendance-sheets/day） */
export type AttendanceDay = {
  date: string;
  slots: AttendanceDaySlot[];
  sheets: AttendanceDaySheet[];
};

/** 回答用ページ（/a/<トークン>．ログイン不要）に出す出欠表．かるた会のほかのデータは含めない */
export type PublicAttendanceSheet = {
  orgName: string;
  title: string;
  /** 候補（表示の順） */
  choices: Pick<AttendanceChoice, 'id' | 'position' | 'label'>[];
  /** 全員の回答（調整さんと同じく，URL を知っている人には全員の回答を見せる） */
  responses: Pick<AttendanceResponse, 'id' | 'name' | 'comment' | 'answers'>[];
  /** 名前を選ぶための選手の名前（削除されていない選手．読み順） */
  playerNames: string[];
};
