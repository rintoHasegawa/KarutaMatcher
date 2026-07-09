import { OrganizationsHub } from './OrganizationsHub';

/**
 * かるた会一覧ハブ画面。ログイン後の既定遷移先。
 * 認証チェックは (dashboard)/layout.tsx が担うため、ここは UI の入口のみ。
 */
export default function OrganizationsPage() {
  return <OrganizationsHub />;
}
