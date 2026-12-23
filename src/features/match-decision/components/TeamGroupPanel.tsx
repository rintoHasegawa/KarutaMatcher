'use client';

import { useState, type ReactNode } from 'react';

import { PairCheckList } from '@/components/team-match/PairCheckList';
import { TeamPairActions } from '@/components/team-match/TeamPairActions';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { DEFAULT_TEAM_NAMES, TEAM_MATCH_MESSAGES, TEAM_NAME_MAX_LENGTH } from '@/constants/team-match';
import { isIndividualPair, normalizeTeamName } from '@/utils/team-match';

import type { MatchPair, TeamGroup } from '../utils/types';
import { PairDropZone } from './PairDropZone';

type TeamGroupPanelProps = {
  pairs: MatchPair[];
  /** ペアが 1 組以上ある団体戦（activeTeamGroups で絞ったもの） */
  teamGroups: TeamGroup[];
  disabled?: boolean;
  onCreate: (pairIndices: number[], team1Name: string, team2Name: string) => void;
  onDissolve: (groupId: string) => void;
  onSwapSides: (pairIndex: number) => void;
  onAddPairs: (groupId: string, pairIndices: number[]) => void;
  onRemovePair: (pairIndex: number) => void;
  /**
   * 団体戦に入っているペアのカードを描く（対戦ペアの一覧と同じカード・操作で出すため，呼び出し元が描く）．
   * renderPairActions はカードに足す団体戦の操作
   */
  renderPairs: (pairIndices: number[], renderPairActions: (pairIndex: number) => ReactNode) => ReactNode;
  /** ペアごとドラッグしているペアの添字（ドラッグしていない・ドラッグできないときは null） */
  draggingPairIndex?: number | null;
  /** ペアを団体戦の枠に落としたとき（ドラッグの状態を終えるため） */
  onPairDropped?: () => void;
};

/** ペアを見分けるキー（左右の順は問わない） */
function pairKey(pair: MatchPair): string {
  return [pair.player1.id, pair.player2.id].sort().join(':');
}

/**
 * 対戦決定画面の団体戦の欄．
 * 団体戦ごとに入っているペアのカードを並べ，団体戦の作成・ペアの追加・ペアを外す・解除・ペアの左右の入れ替えができる
 */
export function TeamGroupPanel({
  pairs,
  teamGroups,
  disabled = false,
  onCreate,
  onDissolve,
  onSwapSides,
  onAddPairs,
  onRemovePair,
  renderPairs,
  draggingPairIndex = null,
  onPairDropped,
}: TeamGroupPanelProps) {
  const [creating, setCreating] = useState(false);
  const [team1Name, setTeam1Name] = useState<string>(DEFAULT_TEAM_NAMES.team1);
  const [team2Name, setTeam2Name] = useState<string>(DEFAULT_TEAM_NAMES.team2);
  /** ペアを追加している団体戦の id（追加していないときは null） */
  const [addingTo, setAddingTo] = useState<string | null>(null);
  /** 選んだペア（pairKey）．他の人の操作でペアが増減しても別のペアを指さないよう，添字では持たない */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const teamGroupIds = new Set(teamGroups.map((g) => g.id));
  const individualIndices = pairs
    .map((pair, i) => ({ pair, i }))
    .filter(({ pair }) => isIndividualPair(pair.teamGroupId, teamGroupIds))
    .map(({ i }) => i);

  const resetForms = () => {
    setCreating(false);
    setAddingTo(null);
    setTeam1Name(DEFAULT_TEAM_NAMES.team1);
    setTeam2Name(DEFAULT_TEAM_NAMES.team2);
    setSelected(new Set());
    setError(null);
  };

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  /** 選んだ後に「対戦を決める」等でペアが入れ替わった場合に備え，今の個人戦のペアだけに絞る */
  const selectedIndividuals = () => individualIndices.filter((i) => selected.has(pairKey(pairs[i])));

  const handleCreate = () => {
    const name1 = normalizeTeamName(team1Name);
    const name2 = normalizeTeamName(team2Name);
    if (!name1 || !name2) {
      setError(TEAM_MATCH_MESSAGES.invalidTeamName);
      return;
    }
    const indices = selectedIndividuals();
    if (indices.length === 0) {
      setError(TEAM_MATCH_MESSAGES.noPairs);
      return;
    }
    onCreate(indices, name1, name2);
    resetForms();
  };

  const handleAdd = (groupId: string) => {
    const indices = selectedIndividuals();
    if (indices.length === 0) {
      setError(TEAM_MATCH_MESSAGES.noPairs);
      return;
    }
    onAddPairs(groupId, indices);
    resetForms();
  };

  const startAdding = (groupId: string) => {
    resetForms();
    setAddingTo(groupId);
  };

  const startCreating = () => {
    resetForms();
    setCreating(true);
  };

  const renderPairActions = (pairIndex: number) => (
    <TeamPairActions
      layout="stacked"
      disabled={disabled}
      onSwapSides={() => onSwapSides(pairIndex)}
      onRemove={() => onRemovePair(pairIndex)}
      stopPropagation
    />
  );

  /** 個人戦のペアを選ぶ一覧の行（key は団体戦の作成・追加の欄ごとに分ける） */
  const checkItems = (idPrefix: string) =>
    individualIndices.map((i) => ({
      key: `${idPrefix}-${i}`,
      label: (
        <>
          {pairs[i].player1.name}
          <span className="text-xs text-gray-400">vs</span>
          {pairs[i].player2.name}
        </>
      ),
      checked: selected.has(pairKey(pairs[i])),
      onToggle: () => toggle(pairKey(pairs[i])),
    }));

  if (pairs.length === 0) return null;

  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-gray-800">団体戦</h3>
      <div className="space-y-2">
        {teamGroups.map((group) => {
          const memberIndices = pairs
            .map((pair, i) => ({ pair, i }))
            .filter(({ pair }) => pair.teamGroupId === group.id)
            .map(({ i }) => i);
          const isAdding = addingTo === group.id;
          // 個人戦のペア・別の団体戦のペアを落とすとこの団体戦に入る（別の団体戦からは移る）
          const canDropHere =
            !disabled && draggingPairIndex !== null && pairs[draggingPairIndex]?.teamGroupId !== group.id;
          return (
            <PairDropZone
              key={group.id}
              enabled={canDropHere}
              onDropPair={() => {
                onPairDropped?.();
                if (draggingPairIndex !== null) onAddPairs(group.id, [draggingPairIndex]);
              }}
              className="rounded-lg border p-3"
              idleClassName="border-indigo-200 bg-indigo-50/50"
              activeClassName="border-dashed border-indigo-400 bg-indigo-50 ring-2 ring-indigo-200"
              overClassName="border-dashed border-green-500 bg-green-50 ring-2 ring-green-300"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-indigo-900">
                  {group.team1Name}（左） vs {group.team2Name}（右）
                  <span className="ml-2 text-xs text-indigo-700">
                    （{memberIndices.length}対{memberIndices.length}）
                  </span>
                </span>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    onClick={() => startAdding(group.id)}
                    disabled={disabled || isAdding || individualIndices.length === 0}
                  >
                    ペアを追加
                  </Button>
                  <Button variant="ghost" onClick={() => onDissolve(group.id)} disabled={disabled}>
                    団体戦を解除
                  </Button>
                </div>
              </div>
              {renderPairs(memberIndices, renderPairActions)}
              {isAdding && (
                <div className="mt-2 space-y-2 rounded-lg border border-gray-200 bg-white p-3">
                  <fieldset>
                    <legend className="mb-1 text-sm font-medium text-gray-700">
                      この団体戦に加えるペア（左の選手が{group.team1Name}側になります）
                    </legend>
                    <PairCheckList items={checkItems(`add-${group.id}`)} />
                  </fieldset>
                  {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
                  <div className="flex gap-2">
                    <Button onClick={() => handleAdd(group.id)} disabled={disabled}>
                      追加する
                    </Button>
                    <Button variant="secondary" onClick={resetForms}>
                      キャンセル
                    </Button>
                  </div>
                </div>
              )}
            </PairDropZone>
          );
        })}

        {creating ? (
          <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-xs text-gray-600">
              各ペアの左の選手がチームA側，右の選手がチームB側になります．逆のときは作成後に「左右を入れ替え」を押してください．
            </p>
            <div className="flex flex-wrap gap-3">
              <Input
                id="team1-name"
                label="チームA の名前"
                value={team1Name}
                maxLength={TEAM_NAME_MAX_LENGTH}
                onChange={(e) => setTeam1Name(e.target.value)}
              />
              <Input
                id="team2-name"
                label="チームB の名前"
                value={team2Name}
                maxLength={TEAM_NAME_MAX_LENGTH}
                onChange={(e) => setTeam2Name(e.target.value)}
              />
            </div>
            <fieldset>
              <legend className="mb-1 text-sm font-medium text-gray-700">団体戦に入れるペア</legend>
              <PairCheckList items={checkItems('select')} />
            </fieldset>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <div className="flex gap-2">
              <Button onClick={handleCreate} disabled={disabled}>
                団体戦にまとめる
              </Button>
              <Button variant="secondary" onClick={resetForms}>
                キャンセル
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="secondary"
            onClick={startCreating}
            disabled={disabled || individualIndices.length === 0}
          >
            団体戦を作る
          </Button>
        )}
      </div>
    </section>
  );
}
