import { redirect } from 'next/navigation';

import { ORGANIZATIONS_PATH } from '@/constants/org';

/**
 * 旧オンボーディング入口。画面は廃止したため、古いリンクからのアクセスは
 * かるた会一覧（/organizations）へ寄せる。
 */
export default function SignupPage() {
  redirect(ORGANIZATIONS_PATH);
}
