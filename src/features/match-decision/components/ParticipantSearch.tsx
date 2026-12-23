'use client';

import { useId, useMemo, useRef, useState } from 'react';

import { Input } from '@/components/ui/Input';
import { RankBadge } from '@/components/ui/RankBadge';
import { PLAYER_MESSAGES } from '@/constants/messages';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import { createPlayerKeywordMatcher } from '@/utils/player-search';

import { sortPlayers } from '../utils/player-order';
import type { MatchPlayer } from '../utils/types';

/** 「すでに参加しています」の案内に名前を並べる人数 */
const MAX_JOINED_NAMES = 3;

/** 日本語変換の確定の Enter 等，変換中のキー入力の keyCode（Safari は確定の Enter で isComposing が false になる） */
const IME_KEY_CODE = 229;

type ParticipantSearchProps = {
  players: MatchPlayer[];
  selectedIds: Set<string>;
  onAdd: (playerId: string) => void;
};

/** すでに参加している人の名前の案内文 */
function joinedMessage(joined: MatchPlayer[]): string {
  const names = joined.slice(0, MAX_JOINED_NAMES).map((p) => p.name).join('、');
  const rest = joined.length - MAX_JOINED_NAMES;
  return `${names}${rest > 0 ? ` ほか ${rest} 人` : ''} はすでに参加しています`;
}

/** 検索に当たる選手を，追加できる候補（アクティブが先）と参加中の人に分ける */
function searchPlayers(players: MatchPlayer[], selectedIds: Set<string>, keyword: string) {
  if (keyword === '') return { candidates: [], joined: [] };
  const matched = sortPlayers(players.filter(createPlayerKeywordMatcher(keyword)), 'name');
  const addable = matched.filter((p) => !selectedIds.has(p.id));
  return {
    candidates: [...addable.filter((p) => p.is_active), ...addable.filter((p) => !p.is_active)],
    joined: matched.filter((p) => selectedIds.has(p.id)),
  };
}

/** 参加者を検索して 1 人ずつ追加する欄（候補は打っている間だけ出し，追加したら続けて次の人を打てる） */
export function ParticipantSearch({ players, selectedIds, onAdd }: ParticipantSearchProps) {
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  // 他の人の操作で候補が増減しても別の人を追加しないよう，選んでいる候補（打った時点では先頭）は番号ではなく選手 ID で持つ．
  // その人が候補から消えたら選んでいる人はいない扱いにし，Enter では誰も追加しない
  const [activeId, setActiveId] = useState<string | null>(null);

  const keyword = query.trim();
  const { candidates, joined } = useMemo(
    () => searchPlayers(players, selectedIds, keyword),
    [players, selectedIds, keyword],
  );

  const activeIndex = candidates.findIndex((p) => p.id === activeId);
  const isOpen = focused && keyword !== '';
  const hasList = isOpen && candidates.length > 0;
  const optionId = (playerId: string) => `${listId}-${playerId}`;

  const changeQuery = (value: string) => {
    setQuery(value);
    setActiveId(searchPlayers(players, selectedIds, value.trim()).candidates[0]?.id ?? null);
  };

  const addPlayer = (playerId: string) => {
    onAdd(playerId);
    changeQuery('');
  };

  const moveActive = (step: 1 | -1) => {
    const from = activeIndex === -1 && step === -1 ? 0 : activeIndex;
    const next = (from + step + candidates.length) % candidates.length;
    setActiveId(candidates[next].id);
    // jsdom には scrollIntoView が無い
    listRef.current?.children[next]?.scrollIntoView?.({ block: 'nearest' });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === IME_KEY_CODE) return;
    if (e.key === 'Escape') {
      changeQuery('');
      return;
    }
    if (!hasList) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex !== -1) addPlayer(candidates[activeIndex].id);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveActive(e.key === 'ArrowDown' ? 1 : -1);
    }
  };

  return (
    <div className="relative">
      <Input
        id={`${listId}-input`}
        role="combobox"
        aria-label="参加者を検索して追加"
        aria-autocomplete="list"
        aria-expanded={hasList}
        aria-controls={hasList ? listId : undefined}
        aria-activedescendant={hasList && activeIndex !== -1 ? optionId(candidates[activeIndex].id) : undefined}
        autoComplete="off"
        placeholder={PLAYER_SEARCH_PLACEHOLDER}
        value={query}
        onChange={(e) => changeQuery(e.target.value)}
        onKeyDown={handleKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      {hasList && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="追加できる選手"
          // 候補を押しても検索欄のフォーカスを保つ（続けて次の人を打てるようにする）
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-md border border-gray-200 bg-white py-1 shadow-lg"
        >
          {candidates.map((player, i) => (
            <li
              key={player.id}
              id={optionId(player.id)}
              role="option"
              aria-selected={i === activeIndex}
              onClick={() => addPlayer(player.id)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm ${
                i === activeIndex ? 'bg-blue-100 text-blue-900' : 'text-gray-700 hover:bg-blue-50'
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{player.name}</span>
                <span className="block truncate text-xs text-gray-500">
                  {[player.name_kana, player.gradeLabel].filter(Boolean).join(' / ')}
                </span>
              </span>
              {!player.is_active && <span className="shrink-0 text-xs text-gray-500">非アクティブ</span>}
              <RankBadge rank={player.rank} className="shrink-0" />
            </li>
          ))}
        </ul>
      )}
      {isOpen && !hasList && (
        <p
          role="status"
          className="absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-gray-200 bg-white px-3 py-2 text-xs text-gray-600 shadow-lg"
        >
          {joined.length > 0 ? joinedMessage(joined) : PLAYER_MESSAGES.noMatch}
        </p>
      )}
    </div>
  );
}
