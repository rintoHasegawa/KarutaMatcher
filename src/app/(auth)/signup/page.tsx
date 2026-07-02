import { redirect } from 'next/navigation';

import { ORGANIZATIONS_PATH } from '@/constants/org';

/**
 * 旧オンボーディング入口。かるた会の作成はハブ（/organizations）へ集約したため、
 * ここへのアクセスはハブへ寄せる。
 */
export default function SignupPage() {
  redirect(ORGANIZATIONS_PATH);
}
