'use client';

import { useSession } from '@/contexts/auth-context';
import type { UserRole } from '@/lib/auth/roles';

/** 指定したロールのユーザーにのみ children を表示する（それ以外には fallback を表示する．既定は何も出さない） */
export function RoleGuard({
  roles,
  children,
  fallback = null,
}: {
  roles: UserRole[];
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const session = useSession();

  if (!roles.includes(session.role)) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}
