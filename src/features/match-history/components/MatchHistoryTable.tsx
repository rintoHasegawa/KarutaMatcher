'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';

import { orgPath } from '@/constants/org';
import { DELETED_PLAYER_LABEL } from '@/constants/player';
import { LockIcon, UnlockIcon } from '@/components/icons/LockIcon';
import { LastChangeLink } from '@/components/ui/LastChangeLink';
import { RoleGuard } from '@/components/ui/RoleGuard';
import { useOrgId } from '@/contexts/org-context';

import { CARD_TABLE_BODY_CLASS, CARD_TABLE_ROW_CLASS } from '../utils/card-table';
import type { MatchWithPlayers, TeamMatch, TeamMatchMap } from '../utils/types';
import type { RestPlayerMap } from '../hooks/use-match-history-page';
import { TeamMatchHeading } from './TeamMatchHeading';

type GroupMode = 'match' | 'date';

type MatchHistoryTableProps = {
  matches: MatchWithPlayers[];
  /** 絞り込む前の全対戦（見出しの人数・試合数・団体戦の勝敗を数える．省略時は matches と同じ） */
  allMatches?: MatchWithPlayers[];
  restPlayerMap?: RestPlayerMap;
  /** 団体戦 ID → 団体戦（ペアの team_match_id から引く） */
  teamMatchMap?: TeamMatchMap;
  isFiltered: boolean;
  /** 結果が未記録の対戦だけに絞り込んだ一覧か（試合の一部の対戦だけが matches に入る） */
  unrecordedOnly?: boolean;
  onToggleLock?: (date: string, matchNo: number, isLocked: boolean) => Promise<void>;
};

/** 試合グループ（日付 + 試合番号でまとめた単位） */
type MatchGroup = {
  key: string;
  date: string;
  matchNo: number;
  participantCount: number;
  /** 表示する対戦 */
  matches: MatchWithPlayers[];
  /** 絞り込みで隠れている対戦も含めた，この試合の全対戦（見出しの集計に使う） */
  allMatches: MatchWithPlayers[];
};

/** 日ごとグループ */
type DateGroup = {
  date: string;
  matchCount: number;
  participantCount: number;
  matchGroups: MatchGroup[];
};

/** 選手名を表示する（削除済みの場合はグレーアウト、勝者の場合はハイライト） */
function PlayerName({
  name,
  deletedAt,
  isWinner,
}: {
  name: string;
  deletedAt: string | null | undefined;
  isWinner?: boolean;
}) {
  if (deletedAt) {
    return <span className={`text-gray-400 ${isWinner ? 'rounded bg-green-100 px-1' : ''}`}>{name}{DELETED_PLAYER_LABEL}</span>;
  }
  if (isWinner) {
    return <span className="rounded bg-green-100 px-1 font-medium text-green-700">{name}</span>;
  }
  return <span>{name}</span>;
}

/** カードでだけ出す項目名（表では列見出しがあるので出さない） */
function CardLabel({ children }: { children: React.ReactNode }) {
  return <span className="w-12 shrink-0 text-xs text-gray-500 sm:hidden">{children}</span>;
}

/** カードで勝者の名前の横に付ける印（表では名前の色だけで示す） */
function CardWinnerMark() {
  return <span className="shrink-0 rounded bg-green-600 px-1.5 py-0.5 text-xs text-white sm:hidden">勝ち</span>;
}

/** カードの 1 項目（項目名と値を横に並べる） */
const CARD_ITEM_CLASS = 'max-sm:flex max-sm:items-baseline max-sm:gap-2 max-sm:text-left';
/** 値の側．長い選手名・備考も折り返してカードの幅に収める */
const CARD_VALUE_CLASS = 'min-w-0 max-sm:wrap-anywhere';

/**
 * ペア行（表示のみ）．
 * 640px（sm）未満ではカードにし，「（日付→試合）→選手1→選手2→勝敗（未記録時のみ）→枚数差→備考」の順に縦に並べる．
 * DOM は表の列順（（日付・試合）・選手1・枚差・選手2・備考）のままなので order で並べ替える．
 * showMatchInfo は選手名フィルター時のフラット表で使い，日付・試合の列を足して選手名を左寄せにする（従来の表の見た目）
 */
function MatchRow({
  match,
  showMatchInfo = false,
  teamMatch,
}: {
  match: MatchWithPlayers;
  showMatchInfo?: boolean;
  /** フラット表で，団体戦のペアに団体戦名を添えるときに渡す */
  teamMatch?: TeamMatch;
}) {
  const isPlayer1Winner = match.winner_id === match.player1_id;
  const isPlayer2Winner = match.winner_id === match.player2_id;
  const playerAlignClass = showMatchInfo ? '' : 'sm:text-center';
  return (
    <tr className={`${CARD_TABLE_ROW_CLASS} sm:border-b sm:border-gray-200 sm:hover:bg-gray-50`}>
      {showMatchInfo && (
        <>
          <td className={`${CARD_ITEM_CLASS} whitespace-nowrap sm:px-3 sm:py-2`}>
            <CardLabel>日付</CardLabel>
            <span>{match.date}</span>
          </td>
          <td className={`${CARD_ITEM_CLASS} sm:px-3 sm:py-2`}>
            <CardLabel>試合</CardLabel>
            <span>
              <span className="sm:hidden">第</span>
              {match.match_no}
              <span className="sm:hidden">試合</span>
            </span>
            {teamMatch && (
              <span className="ml-1 rounded bg-indigo-100 px-1 py-0.5 text-xs whitespace-nowrap text-indigo-700">
                団体戦: {teamMatch.team1_name} vs {teamMatch.team2_name}
              </span>
            )}
          </td>
        </>
      )}
      <td className={`${CARD_ITEM_CLASS} max-sm:order-1 sm:px-3 sm:py-2 ${playerAlignClass}`}>
        <CardLabel>選手1</CardLabel>
        <span className={CARD_VALUE_CLASS}>
          <PlayerName name={match.player1?.name ?? '不明'} deletedAt={match.player1?.deleted_at} isWinner={isPlayer1Winner} />
        </span>
        {isPlayer1Winner && <CardWinnerMark />}
      </td>
      <td className={`${CARD_ITEM_CLASS} max-sm:order-4 sm:px-3 sm:py-2 sm:text-center`}>
        <CardLabel>枚数差</CardLabel>
        {match.card_diff !== null ? (
          <span>
            {match.card_diff}
            <span className="sm:hidden">枚</span>
          </span>
        ) : (
          <>
            <span className="sm:hidden">未記録</span>
            <span className="max-sm:hidden">-</span>
          </>
        )}
      </td>
      <td className={`${CARD_ITEM_CLASS} max-sm:order-2 sm:px-3 sm:py-2 ${playerAlignClass}`}>
        <CardLabel>選手2</CardLabel>
        <span className={CARD_VALUE_CLASS}>
          <PlayerName name={match.player2?.name ?? '不明'} deletedAt={match.player2?.deleted_at} isWinner={isPlayer2Winner} />
        </span>
        {isPlayer2Winner && <CardWinnerMark />}
      </td>
      {/* 勝者は選手名の横の印で示すため，カードで別の行に出すのは未記録のときだけ */}
      {match.winner_id === null && (
        <td className={`${CARD_ITEM_CLASS} max-sm:order-3 sm:hidden`}>
          <CardLabel>勝敗</CardLabel>
          <span>未記録</span>
        </td>
      )}
      {/* 表では列幅に収めるため省略表示にするが，カードでは全文を折り返して出す */}
      <td className={`${CARD_ITEM_CLASS} text-gray-500 max-sm:order-5 sm:max-w-[120px] sm:truncate sm:px-3 sm:py-2`}>
        <CardLabel>備考</CardLabel>
        {/* カードでは最終変更の省略表示が備考の幅に縮まないよう，値の側を残りの幅いっぱいに広げる */}
        <div className={`${CARD_VALUE_CLASS} max-sm:flex-1`}>
          <span className="max-sm:whitespace-pre-wrap">{match.note || '-'}</span>
          {/* だれがいつ変えたかを辿れるよう，その対戦だけの変更履歴への入口を小さく添える */}
          <LastChangeLink table="matches" recordId={match.id} />
        </div>
      </td>
    </tr>
  );
}

/** ペア詳細テーブルのヘッダー（カード表示では各項目に項目名を出すので隠す） */
function PairTableHead() {
  return (
    <thead className="max-sm:hidden">
      <tr className="border-b border-gray-200 bg-gray-50 text-left text-gray-600">
        <th className="w-[11rem] px-3 py-2 text-center">選手1</th>
        <th className="w-16 px-3 py-2 text-center">枚差</th>
        <th className="w-[11rem] px-3 py-2 text-center">選手2</th>
        <th className="px-3 py-2">備考</th>
      </tr>
    </thead>
  );
}

/** 試合の中の団体戦（団体戦と，そこに入っているペア） */
type TeamSection = { team: TeamMatch; matches: MatchWithPlayers[] };

/**
 * 試合のペアを団体戦ごとと個人戦に分ける（団体戦は作成順）。
 * 団体戦が引けないペア（団体戦の取得前など）は個人戦として扱う
 */
function splitByTeam(
  matches: MatchWithPlayers[],
  teamMatchMap?: TeamMatchMap,
): { teams: TeamSection[]; individuals: MatchWithPlayers[] } {
  const sections = new Map<string, TeamSection>();
  const individuals: MatchWithPlayers[] = [];
  for (const m of matches) {
    const team = m.team_match_id ? teamMatchMap?.get(m.team_match_id) : undefined;
    if (!team) {
      individuals.push(m);
      continue;
    }
    const section = sections.get(team.id);
    if (section) section.matches.push(m);
    else sections.set(team.id, { team, matches: [m] });
  }
  const teams = [...sections.values()].sort(
    (a, b) => a.team.created_at.localeCompare(b.team.created_at) || a.team.id.localeCompare(b.team.id),
  );
  return { teams, individuals };
}

/** ペアの一覧の表（試合の展開・団体戦の中で共通） */
function PairTable({ matches }: { matches: MatchWithPlayers[] }) {
  return (
    <table className="w-full table-fixed border-collapse text-sm max-sm:block">
      <PairTableHead />
      <tbody className={CARD_TABLE_BODY_CLASS}>
        {matches.map((match) => (
          <MatchRow key={match.id} match={match} />
        ))}
      </tbody>
    </table>
  );
}

/** 休み情報を引くキー（use-match-history-page の RestPlayerMap と同じ形式） */
function restKey(date: string, matchNo: number): string {
  return `${date}:${matchNo}`;
}

/**
 * 試合グループの配列から重複しない参加選手数を数える．
 * ペアの選手に加えて，その試合で休みになった選手も参加者として数える
 */
function countDistinctPlayers(matchGroups: MatchGroup[], restPlayerMap?: RestPlayerMap): number {
  const playerIds = new Set<string>();
  for (const g of matchGroups) {
    for (const m of g.allMatches) {
      playerIds.add(m.player1_id);
      playerIds.add(m.player2_id);
    }
    const rest = restPlayerMap?.get(restKey(g.date, g.matchNo));
    if (rest) playerIds.add(rest.playerId);
  }
  return playerIds.size;
}

/** 対戦データを日付+試合番号でグループ化する（表示する対戦が無い試合は作らない） */
function groupMatches(
  matches: MatchWithPlayers[],
  allMatches: MatchWithPlayers[],
  restPlayerMap?: RestPlayerMap,
): MatchGroup[] {
  const map = new Map<string, MatchGroup>();

  for (const m of matches) {
    const key = `${m.date}_${m.match_no}`;
    const existing = map.get(key);
    if (existing) {
      existing.matches.push(m);
    } else {
      map.set(key, {
        key,
        date: m.date,
        matchNo: m.match_no,
        participantCount: 0,
        matches: [m],
        allMatches: [],
      });
    }
  }

  for (const m of allMatches) {
    map.get(`${m.date}_${m.match_no}`)?.allMatches.push(m);
  }

  for (const g of map.values()) {
    g.participantCount = countDistinctPlayers([g], restPlayerMap);
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.matchNo - a.matchNo;
  });
}

/**
 * 試合グループを日ごとにまとめる（参加人数は試合単位と同じく休みの選手を含める）．
 * 試合数・参加人数は，絞り込みで隠れている試合も含めたその日の全試合（allGroups）から数える
 */
function groupByDate(
  matchGroups: MatchGroup[],
  allGroups: MatchGroup[],
  restPlayerMap?: RestPlayerMap,
): DateGroup[] {
  const map = new Map<string, DateGroup>();
  const allGroupsByDate = new Map<string, MatchGroup[]>();
  for (const g of allGroups) {
    const sameDate = allGroupsByDate.get(g.date);
    if (sameDate) sameDate.push(g);
    else allGroupsByDate.set(g.date, [g]);
  }

  for (const g of matchGroups) {
    const existing = map.get(g.date);
    if (existing) {
      existing.matchGroups.push(g);
    } else {
      map.set(g.date, {
        date: g.date,
        matchCount: 0,
        participantCount: 0,
        matchGroups: [g],
      });
    }
  }

  for (const dg of map.values()) {
    const dayGroups = allGroupsByDate.get(dg.date) ?? [];
    dg.matchCount = dayGroups.length;
    dg.participantCount = countDistinctPlayers(dayGroups, restPlayerMap);
  }

  return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
}

/** 試合グループの行（試合単位・日ごと共通） */
function MatchGroupRow({
  group,
  isExpanded,
  onToggle,
  onToggleLock,
  indent,
  restInfo,
  teamMatchMap,
}: {
  group: MatchGroup;
  isExpanded: boolean;
  onToggle: () => void;
  onToggleLock?: (date: string, matchNo: number, isLocked: boolean) => Promise<void>;
  indent?: boolean;
  restInfo?: { name: string; deleted: boolean };
  teamMatchMap?: TeamMatchMap;
}) {
  const orgId = useOrgId();
  // 団体戦の人数・勝敗は，絞り込みで隠れているペアも含めた全ペアから集計する
  const { teams } = splitByTeam(group.allMatches, teamMatchMap);
  const { teams: shownTeams, individuals } = splitByTeam(group.matches, teamMatchMap);
  const allPairsByTeam = new Map(teams.map(({ team, matches }) => [team.id, matches]));
  const hasUnrecorded = group.matches.some((m) => m.winner_id === null || m.card_diff === null);
  const isLocked = group.allMatches.some((m) => m.is_locked);

  return (
    <div className={`${indent ? 'ml-4' : ''}`}>
      <div className={`rounded-lg border bg-white ${hasUnrecorded ? 'border-amber-300' : 'border-gray-200'}`}>
        <div
          role="button"
          tabIndex={0}
          className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-sm hover:bg-gray-50"
          onClick={onToggle}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
        >
          {/* 狭い画面では右側の操作に幅を残すため，項目単位で折り返す（項目の途中では折り返さない） */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap sm:gap-x-4">
            {!indent && <span className="font-medium">{group.date}</span>}
            <span className="text-gray-600">第{group.matchNo}試合</span>
            <span className="inline-block w-[5.5rem] rounded-full bg-gray-100 px-2 py-0.5 text-center text-xs text-gray-600">
              {group.participantCount}人参加
            </span>
            {teams.length > 0 && (
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs text-indigo-700">
                団体戦{teams.length}
              </span>
            )}
            {hasUnrecorded && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                未記録あり
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <RoleGuard roles={['admin', 'master', 'editor']}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLock?.(group.date, group.matchNo, !isLocked);
                }}
                // 見出し行の onKeyDown が preventDefault すると Enter / Space でボタンが押されないため，伝播を止める
                onKeyDown={(e) => e.stopPropagation()}
                className={`shrink-0 rounded p-1 transition-colors ${isLocked ? 'text-blue-600 hover:text-blue-800' : 'text-gray-300 hover:text-gray-500'}`}
                aria-label={isLocked ? '保護を解除' : '保護する'}
              >
                {isLocked ? <LockIcon /> : <UnlockIcon />}
              </button>
              {/*
                保護中は押しても何も起きない（遷移も開閉もしない）．pointer-events-none で無効化すると
                クリックが下の見出し行に届いて開閉してしまうため，クリック自体は受けて既定動作と伝播を止める（Issue #165）．
                キーボード（Enter）でも見出し行の onKeyDown に伝わって開閉しないよう，keydown の伝播も止める
              */}
              <Link
                href={orgPath(orgId, `/history/${group.date}/${group.matchNo}/edit`)}
                aria-disabled={isLocked || undefined}
                onClick={(e) => { e.stopPropagation(); if (isLocked) e.preventDefault(); }}
                onKeyDown={(e) => e.stopPropagation()}
                className={`rounded px-2 py-1 text-xs ${isLocked ? 'cursor-not-allowed text-gray-300' : 'text-blue-600 hover:bg-blue-50'}`}
              >
                編集
              </Link>
            </RoleGuard>
            <span className="text-gray-400">{isExpanded ? '▲' : '▼'}</span>
          </div>
        </div>

        {isExpanded && (
          // 640px（sm）未満ではペアごとのカードにする（Issue #165．追加画面・結果編集と同じ方針．
          // 固定幅の列が狭い画面からはみ出すため）
          <div className="border-t border-gray-200 px-2 pb-2 max-sm:pt-2">
            {teams.length === 0 ? (
              <PairTable matches={group.matches} />
            ) : (
              // 団体戦があるときは団体戦ごとに見出し（全体の勝敗）を付け，残りを「個人戦」にまとめる
              <div className="space-y-3 pt-2">
                {shownTeams.map(({ team, matches }) => (
                  <div key={team.id} className="rounded border border-indigo-100">
                    <div className="bg-indigo-50/60 px-3 py-2">
                      <TeamMatchHeading
                        team1Name={team.team1_name}
                        team2Name={team.team2_name}
                        pairs={allPairsByTeam.get(team.id) ?? matches}
                      />
                    </div>
                    <PairTable matches={matches} />
                  </div>
                ))}
                {individuals.length > 0 && (
                  <div>
                    <div className="px-3 py-1 text-xs font-medium text-gray-600">個人戦</div>
                    <PairTable matches={individuals} />
                  </div>
                )}
              </div>
            )}
            {restInfo && (
              <div className="mt-1 px-3 pb-1 text-xs text-gray-500">
                休み: <span className={restInfo.deleted ? 'text-gray-400' : ''}>{restInfo.name}{restInfo.deleted && DELETED_PLAYER_LABEL}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** 対戦履歴テーブル */
export function MatchHistoryTable({
  matches,
  allMatches = matches,
  restPlayerMap,
  teamMatchMap,
  isFiltered,
  unrecordedOnly = false,
  onToggleLock,
}: MatchHistoryTableProps) {
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [groupMode, setGroupMode] = useState<GroupMode>('match');

  const groups = useMemo(
    () => groupMatches(matches, allMatches, restPlayerMap),
    [matches, allMatches, restPlayerMap],
  );
  const dateGroups = useMemo(
    () => groupByDate(groups, groupMatches(allMatches, allMatches, restPlayerMap), restPlayerMap),
    [groups, allMatches, restPlayerMap],
  );

  const toggleKey = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) { next.delete(key); } else { next.add(key); }
      return next;
    });
  };

  if (matches.length === 0) {
    return (
      <p className="py-8 text-center text-gray-500">
        {unrecordedOnly ? 'この条件で結果が未記録の対戦はありません' : '対戦履歴がありません'}
      </p>
    );
  }

  // 選手名フィルター時: フラット表示
  if (isFiltered) {
    return (
      // 640px（sm）未満では展開したペアと同じくカードにする（Issue #165．横スクロールで備考が隠れ，
      // 選手名や列見出しが途中で折り返して読みにくいため）．sm 以上は従来の表
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm max-sm:block sm:bg-white">
          <thead className="max-sm:hidden">
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-gray-600">
              <th className="px-3 py-2">日付</th>
              <th className="px-3 py-2">試合</th>
              <th className="px-3 py-2">選手1</th>
              <th className="px-3 py-2 text-center">枚差</th>
              <th className="px-3 py-2">選手2</th>
              <th className="px-3 py-2">備考</th>
            </tr>
          </thead>
          <tbody className={CARD_TABLE_BODY_CLASS}>
            {matches.map((match) => (
              <MatchRow
                key={match.id}
                match={match}
                showMatchInfo
                teamMatch={match.team_match_id ? teamMatchMap?.get(match.team_match_id) : undefined}
              />
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // 通常時: グループ表示
  return (
    <div className="space-y-3">
      {/* 表示切替 */}
      <div className="flex gap-1">
        <button
          type="button"
          onClick={() => setGroupMode('match')}
          className={`rounded px-3 py-1 text-xs font-medium transition-colors ${groupMode === 'match' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
        >
          試合ごと
        </button>
        <button
          type="button"
          onClick={() => setGroupMode('date')}
          className={`rounded px-3 py-1 text-xs font-medium transition-colors ${groupMode === 'date' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
        >
          日ごと
        </button>
      </div>

      {unrecordedOnly && (
        <p className="text-xs text-gray-500">
          見出しの試合数・参加人数・団体戦の数と勝敗は，記録済みの対戦も含めた全体の数です
        </p>
      )}

      {groupMode === 'match' ? (
        <div className="space-y-2">
          {groups.map((group) => (
            <MatchGroupRow
              key={group.key}
              group={group}
              isExpanded={expandedKeys.has(group.key)}
              onToggle={() => toggleKey(group.key)}
              onToggleLock={onToggleLock}
              restInfo={restPlayerMap?.get(restKey(group.date, group.matchNo))}
              teamMatchMap={teamMatchMap}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {dateGroups.map((dg) => {
            const dateKey = `date_${dg.date}`;
            const isDateExpanded = expandedKeys.has(dateKey);
            const hasUnrecorded = dg.matchGroups.some((mg) =>
              mg.matches.some((m) => m.winner_id === null || m.card_diff === null),
            );
            return (
              <div key={dg.date} className={`rounded-lg border bg-white ${hasUnrecorded ? 'border-amber-300' : 'border-gray-200'}`}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm hover:bg-gray-50"
                  onClick={() => toggleKey(dateKey)}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap sm:gap-x-4">
                    <span className="font-medium">{dg.date}</span>
                    <span className="inline-block w-[4rem] rounded-full bg-blue-100 px-2 py-0.5 text-center text-xs text-blue-700">
                      {dg.matchCount}試合
                    </span>
                    <span className="inline-block w-[5.5rem] rounded-full bg-gray-100 px-2 py-0.5 text-center text-xs text-gray-600">
                      {dg.participantCount}人参加
                    </span>
                    {hasUnrecorded && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                        未記録あり
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 text-gray-400">{isDateExpanded ? '▲' : '▼'}</span>
                </button>

                {isDateExpanded && (
                  <div className="space-y-2 border-t border-gray-200 px-2 py-2">
                    {dg.matchGroups
                      .sort((a, b) => a.matchNo - b.matchNo)
                      .map((group) => (
                        <MatchGroupRow
                          key={group.key}
                          group={group}
                          isExpanded={expandedKeys.has(group.key)}
                          onToggle={() => toggleKey(group.key)}
                          onToggleLock={onToggleLock}
                          indent
                          restInfo={restPlayerMap?.get(restKey(group.date, group.matchNo))}
                          teamMatchMap={teamMatchMap}
                        />
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
