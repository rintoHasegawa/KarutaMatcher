/** 権限の表示名（知らない値が来たときに呼び出し元で値をそのまま出せるよう，キーは string で受ける） */
export const ROLE_LABELS: Record<string, string> = {
  admin: '管理者',
  master: 'マスター',
  editor: '編集メンバー',
  viewer: '閲覧メンバー',
};
