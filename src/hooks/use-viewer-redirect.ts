'use client';

import { useRouter } from 'next/navigation';

import { useSession } from '@/contexts/auth-context';

/** viewer ロールの場合に指定パスへリダイレクトする。リダイレクト中は true を返す */
export function useViewerRedirect(redirectTo: string): boolean {
  const router = useRouter();
  const session = useSession();

  if (session.role === 'viewer') {
    router.replace(redirectTo);
    return true;
  }

  return false;
}
