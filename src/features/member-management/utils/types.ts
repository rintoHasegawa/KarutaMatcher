/** GET /api/members が返すメンバー */
export type Member = {
  id: string;
  email: string;
  role: string;
  createdAt: string;
  /** 結びついた選手（未設定なら null） */
  playerId: string | null;
  playerName: string | null;
};

/** 確認を待っている権限の変更（マスターへの昇格・マスターからの降格） */
export type PendingRoleChange = { member: Member; newRole: string };
