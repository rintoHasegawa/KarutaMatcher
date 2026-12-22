import { MatchDraftNotice } from '@/features/match-decision/components/MatchDraftNotice';
import { MatchDraftProvider } from '@/features/match-decision/contexts/match-draft-context';

/** 対戦決定の 2 画面（参加者の選択・対戦を決める）で，かるた会の下書きを共有する */
export default function MatchesLayout({ children }: { children: React.ReactNode }) {
  return (
    <MatchDraftProvider>
      <MatchDraftNotice />
      {children}
    </MatchDraftProvider>
  );
}
