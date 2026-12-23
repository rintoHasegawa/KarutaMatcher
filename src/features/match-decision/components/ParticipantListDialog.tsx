'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { ActiveFilterSelect } from '@/components/ui/ActiveFilterSelect';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { RankBadge } from '@/components/ui/RankBadge';
import { SortFieldSelect } from '@/components/ui/SortFieldSelect';
import { ATTENDANCE_ANSWER, type AttendanceAnswer } from '@/constants/attendance';
import { PLAYER_MESSAGES } from '@/constants/messages';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import type { ActiveFilter } from '@/constants/player';
import type { SortField } from '@/constants/sort';
import { createPlayerKeywordMatcher } from '@/utils/player-search';

import { groupPlayers } from '../utils/player-order';
import type { MatchPlayer } from '../utils/types';

type ParticipantListProps = {
  players: MatchPlayer[];
  selectedIds: Set<string>;
  sortOrder?: SortField[];
  onSetParticipant: (playerId: string, on: boolean) => void;
  onAddParticipants: (playerIds: string[]) => void;
  onClearParticipants: () => void;
  /** 選んだ出欠の時間帯での回答（選手 ID → 回答）．○・△ の印を付ける */
  attendanceMarks?: Map<string, AttendanceAnswer>;
};

type ParticipantListDialogProps = ParticipantListProps & {
  open: boolean;
  onClose: () => void;
};

/**
 * 参加者を会員の一覧から選ぶ大きなパネル．
 * 押した時点で参加者（共有の下書き）に反映するため，保存ボタンは無い
 */
export function ParticipantListDialog({ open, onClose, ...listProps }: ParticipantListDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) dialog.showModal();
    else dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="fixed top-1/2 left-1/2 h-[94dvh] max-h-none w-[96vw] max-w-none -translate-x-1/2 -translate-y-1/2 rounded-lg p-0 backdrop:bg-black/50"
    >
      {/* 開くたびに検索・絞り込みを最初の状態に戻す（閉じている間は一覧を描画しない） */}
      {open && (
        <div className="flex h-full flex-col">
          <h2 id={titleId} className="px-4 pt-4 text-lg font-bold">
            参加者を一覧から選ぶ
          </h2>
          <ParticipantList {...listProps} />
          <div className="flex justify-end border-t border-gray-200 px-4 py-3">
            <Button type="button" variant="secondary" onClick={onClose}>
              閉じる
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** パネルの中身（検索・並べ替え・絞り込みと，見出しごとの選手の一覧） */
function ParticipantList({
  players,
  selectedIds,
  sortOrder,
  onSetParticipant,
  onAddParticipants,
  onClearParticipants,
  attendanceMarks,
}: ParticipantListProps) {
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>(sortOrder?.[0] ?? 'name');
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('active');
  // 参加中のために出ていた非アクティブの人は，外した途端に消えると押し間違いを戻せないため，押した人は出したままにする
  const [toggledIds, setToggledIds] = useState<ReadonlySet<string>>(new Set());

  const shownPlayers = useMemo(() => {
    const matchesKeyword = createPlayerKeywordMatcher(search.trim());
    return players.filter((p) => {
      const passesFilter = activeFilter === 'all' || p.is_active === (activeFilter === 'active');
      return (passesFilter || selectedIds.has(p.id) || toggledIds.has(p.id)) && matchesKeyword(p);
    });
  }, [players, selectedIds, toggledIds, search, activeFilter]);
  const groups = useMemo(() => groupPlayers(shownPlayers, sortField), [shownPlayers, sortField]);
  const addableIds = shownPlayers.filter((p) => !selectedIds.has(p.id)).map((p) => p.id);

  const toggle = (playerId: string) => {
    setToggledIds((prev) => new Set(prev).add(playerId));
    onSetParticipant(playerId, !selectedIds.has(playerId));
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-3">
        <Input
          id="participant-list-search"
          aria-label="一覧を検索"
          placeholder={PLAYER_SEARCH_PLACEHOLDER}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-64"
        />
        <label htmlFor="sort-field" className="sr-only">
          並べ替え
        </label>
        <SortFieldSelect value={sortField} onChange={setSortField} order={sortOrder} />
        <label htmlFor="active-filter" className="sr-only">
          状態での絞り込み
        </label>
        <ActiveFilterSelect value={activeFilter} onChange={setActiveFilter} />
        <Button
          type="button"
          variant="ghost"
          onClick={() => onAddParticipants(addableIds)}
          disabled={addableIds.length === 0}
          title="いま表示している選手を全員参加にします"
        >
          全選択
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={onClearParticipants}
          disabled={selectedIds.size === 0}
          title="参加者を全員外します"
        >
          全解除
        </Button>
        <span className="ml-auto text-sm text-gray-600">
          {selectedIds.size} / {players.length} 人選択中
        </span>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
        {groups.length === 0 && (
          <p className="py-8 text-center text-sm text-gray-500">{PLAYER_MESSAGES.noMatch}</p>
        )}
        {groups.map(({ label, players: members }) => (
          <section key={label} aria-label={label}>
            <h3 className="mb-1.5 text-sm font-semibold text-gray-800">
              {label}
              <span className="ml-2 text-xs font-normal text-gray-500">
                参加 {members.filter((p) => selectedIds.has(p.id)).length} / {members.length} 人
              </span>
            </h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-1.5">
              {members.map((player) => (
                <ParticipantToggle
                  key={player.id}
                  player={player}
                  selected={selectedIds.has(player.id)}
                  answer={attendanceMarks?.get(player.id)}
                  onToggle={() => toggle(player.id)}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

type ParticipantToggleProps = {
  player: MatchPlayer;
  selected: boolean;
  answer: AttendanceAnswer | undefined;
  onToggle: () => void;
};

/** 押すたびに参加・不参加が切り替わる選手のボタン（参加中は色に加えてチェックと aria-pressed で示す） */
function ParticipantToggle({ player, selected, answer, onToggle }: ParticipantToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      title={[player.name, player.name_kana, player.gradeLabel].filter(Boolean).join(' / ')}
      className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-sm transition-colors ${
        selected
          ? 'border-blue-500 bg-blue-100 text-blue-900 hover:bg-blue-200'
          : 'border-gray-200 bg-white text-gray-700 hover:border-blue-300 hover:bg-blue-50'
      }`}
    >
      <span
        aria-hidden="true"
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-xs font-bold leading-none ${
          selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-400 bg-white'
        }`}
      >
        {selected && '✓'}
      </span>
      {/* 横に並べると名前が切れるため，非アクティブの印は名前の下に出す */}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{player.name}</span>
        {!player.is_active && <span className="block text-[10px] leading-tight text-gray-500">非アクティブ</span>}
      </span>
      <AttendanceMark answer={answer} />
      <RankBadge rank={player.rank} className="shrink-0" />
    </button>
  );
}

/** 出欠の回答の印（○・△ だけ出す．× と未回答は出さない） */
function AttendanceMark({ answer }: { answer: AttendanceAnswer | undefined }) {
  if (answer === ATTENDANCE_ANSWER.YES) {
    return <span className="shrink-0 text-xs font-bold text-green-700" title="出欠: ○">○</span>;
  }
  if (answer === ATTENDANCE_ANSWER.MAYBE) {
    return <span className="shrink-0 text-xs font-bold text-amber-600" title="出欠: △">△</span>;
  }
  return null;
}
