'use client';

import { createContext, useContext } from 'react';

import type { UserRole } from '@/lib/auth/session';

export type AuthSession = {
  userId: string;
  orgId: string;
  role: UserRole;
  email: string;
};

const AuthContext = createContext<AuthSession | null>(null);

export function AuthProvider({
  session,
  children,
}: {
  session: AuthSession;
  children: React.ReactNode;
}) {
  return <AuthContext.Provider value={session}>{children}</AuthContext.Provider>;
}

export function useSession(): AuthSession {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useSession は AuthProvider 内で使用してください');
  return ctx;
}
