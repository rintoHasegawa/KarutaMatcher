'use client';

import { createContext, useContext } from 'react';

import { useOrgId } from '@/contexts/org-context';

import { useMatchDraftSync, type MatchDraft } from '../hooks/use-match-draft';

const MatchDraftContext = createContext<MatchDraft | null>(null);

/**
 * 対戦決定の下書き（かるた会ごとに 1 つ）を，参加者の選択と対戦を決める画面に供給する．
 * 2 つの画面で同じものを使うのは，画面を移るときに，まだ送れていない操作を失ったり
 * 送る前の古い下書きを読み直したりしないため（matches/layout.tsx に置く）
 */
export function MatchDraftProvider({ children }: { children: React.ReactNode }) {
  // かるた会が変わったら作り直す（前の会の下書きを新しい会に持ち込まない）
  const orgId = useOrgId();
  return <MatchDraftProviderForOrg key={orgId}>{children}</MatchDraftProviderForOrg>;
}

function MatchDraftProviderForOrg({ children }: { children: React.ReactNode }) {
  const draft = useMatchDraftSync();
  return <MatchDraftContext.Provider value={draft}>{children}</MatchDraftContext.Provider>;
}

/** 対戦決定の下書きを取得する */
export function useMatchDraft(): MatchDraft {
  const ctx = useContext(MatchDraftContext);
  if (!ctx) throw new Error('useMatchDraft は MatchDraftProvider 内で使用してください');
  return ctx;
}
