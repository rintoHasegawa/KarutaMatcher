'use client';

import { useEffect } from 'react';

import { useRouter } from 'next/navigation';

import { orgPath } from '@/constants/org';
import { useSession } from '@/contexts/auth-context';

/**
 * viewer ロールの場合に指定パスへリダイレクトする。リダイレクト中は true を返す。
 * redirectTo はかるた会スコープのサブパス（例: '/history'）を渡す。
 */
export function useViewerRedirect(redirectTo: string): boolean {
  const router = useRouter();
  const session = useSession();
  const isRedirecting = session.role === 'viewer';
  const target = orgPath(session.orgId, redirectTo);

  useEffect(() => {
    if (isRedirecting) {
      router.replace(target);
    }
  }, [isRedirecting, target, router]);

  return isRedirecting;
}
