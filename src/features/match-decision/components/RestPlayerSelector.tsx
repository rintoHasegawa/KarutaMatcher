'use client';

import type { MatchPlayer } from '../utils/types';

type RestPlayerSelectorProps = {
  participants: MatchPlayer[];
  restPlayer: MatchPlayer | null;
  fixedPlayerIds: Set<string>;
  onChange: (player: MatchPlayer | null) => void;
};

/** 奇数人数時の休み選手選択コンポーネント */
export function RestPlayerSelector({
  participants,
  restPlayer,
  fixedPlayerIds,
  onChange,
}: RestPlayerSelectorProps) {
  // 固定ペアに含まれている選手は休み候補から除外
  const candidates = participants.filter((p) => !fixedPlayerIds.has(p.id));

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-amber-700">
        参加者が奇数です。休み選手を選択してください
      </h3>
      <select
        value={restPlayer?.id ?? ''}
        onChange={(e) => {
          const player = participants.find((p) => p.id === e.target.value) ?? null;
          onChange(player);
        }}
        className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm"
      >
        <option value="">休み選手を選択...</option>
        {candidates.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
