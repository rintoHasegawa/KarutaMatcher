'use client';

import { useEffect } from 'react';

import { useRouter } from 'next/navigation';

import { useSession } from '@/contexts/auth-context';

/** viewer ロールの場合に指定パスへリダイレクトする。リダイレクト中は true を返す */
export function useViewerRedirect(redirectTo: string): boolean {
  const router = useRouter();
  const session = useSession();
  const isRedirecting = session.role === 'viewer';

  useEffect(() => {
    if (isRedirecting) {
      router.replace(redirectTo);
    }
  }, [isRedirecting, redirectTo, router]);

  return isRedirecting;
}
