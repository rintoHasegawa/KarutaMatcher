'use client';

import { createContext, useContext, useEffect } from 'react';

import { setActiveOrgId } from '@/lib/api/client';

const OrgContext = createContext<string | null>(null);

/**
 * アクティブなかるた会 ID をクライアントへ供給する。
 * apiFetch が x-org-id ヘッダに付与できるよう、モジュール側のシングルトンも同期する。
 */
export function OrgProvider({
  orgId,
  children,
}: {
  orgId: string;
  children: React.ReactNode;
}) {
  // apiFetch はフックではない素の関数のため、アクティブ org をモジュール変数へ橋渡しする
  setActiveOrgId(orgId);
  useEffect(() => {
    setActiveOrgId(orgId);
    return () => setActiveOrgId(null);
  }, [orgId]);

  return <OrgContext.Provider value={orgId}>{children}</OrgContext.Provider>;
}

/** アクティブなかるた会 ID を取得する */
export function useOrgId(): string {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error('useOrgId は OrgProvider 内で使用してください');
  return ctx;
}
