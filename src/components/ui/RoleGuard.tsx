'use client';

import { useSession } from '@/contexts/auth-context';
import type { UserRole } from '@/lib/auth/session';

/** 指定したロール以上のユーザーにのみ children を表示する */
export function RoleGuard({
  roles,
  children,
}: {
  roles: UserRole[];
  children: React.ReactNode;
}) {
  const session = useSession();

  if (!roles.includes(session.role)) {
    return null;
  }

  return <>{children}</>;
}
