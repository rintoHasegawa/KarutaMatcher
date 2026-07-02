/** アクティブなかるた会 ID を API に伝えるリクエストヘッダ名 */
export const ORG_ID_HEADER = 'x-org-id';

/** かるた会一覧（ハブ）ページのパス */
export const ORGANIZATIONS_PATH = '/organizations';

/**
 * かるた会スコープのパスを生成する（例: orgPath(id, '/matches') → /o/<id>/matches）
 * @param orgId - アクティブなかるた会 ID
 * @param subPath - '/' 始まりのサブパス（省略時はかるた会トップ）
 */
export function orgPath(orgId: string, subPath = ''): string {
  return `/o/${orgId}${subPath}`;
}
