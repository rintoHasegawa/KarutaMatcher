import { MatchDraftNotice } from '@/features/match-decision/components/MatchDraftNotice';
import { MatchDraftProvider } from '@/features/match-decision/contexts/match-draft-context';

/** 対戦を決める画面に，かるた会で共有する下書きを供給する */
export default function MatchesLayout({ children }: { children: React.ReactNode }) {
  return (
    <MatchDraftProvider>
      <MatchDraftNotice />
      {children}
    </MatchDraftProvider>
  );
}
