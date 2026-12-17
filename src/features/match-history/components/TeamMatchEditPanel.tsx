'use client';

import { useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { DEFAULT_TEAM_NAMES, TEAM_MATCH_MESSAGES, TEAM_NAME_MAX_LENGTH } from '@/constants/team-match';
import { normalizeTeamName } from '@/utils/team-match';

import type { TeamMatchInput } from '../hooks/use-team-match-edit';
import type { MatchEditData, TeamMatch } from '../utils/types';
import { TeamMatchHeading } from './TeamMatchHeading';

type TeamMatchEditPanelProps = {
  /** この試合の保存済みのペア */
  matches: MatchEditData[];
  /** この日の団体戦（この試合のペアが入っているものだけを表示する） */
  teamMatches: TeamMatch[];
  playerName: (playerId: string) => string;
  busy: boolean;
  error: string | null;
  /** 操作できない理由（未保存のペアの変更がある等．null なら操作できる） */
  disabledReason: string | null;
  onCreate: (input: TeamMatchInput) => Promise<boolean>;
  onUpdate: (id: string, input: TeamMatchInput) => Promise<boolean>;
  onDissolve: (id: string) => Promise<boolean>;
  onSwapSides: (match: MatchEditData) => Promise<boolean>;
  /**
   * 団体戦に入っているペアを描く（結果の入力表など，呼び出し元の表で出すとき．省略時は選手名の一覧を出す）．
   * renderPairActions はペアごとの団体戦の操作
   */
  renderTeamPairs?: (pairs: MatchEditData[], renderPairActions: (match: MatchEditData) => ReactNode) => ReactNode;
};

/** 編集中のフォーム（new は新しい団体戦，それ以外は変更する団体戦の ID） */
type FormState = { target: 'new' | string; team1Name: string; team2Name: string; matchIds: Set<string> };

/** 試合の編集画面の団体戦の欄（団体戦の作成・チーム名とペアの変更・解除・ペアの左右の入れ替え） */
export function TeamMatchEditPanel({
  matches,
  teamMatches,
  playerName,
  busy,
  error,
  disabledReason,
  onCreate,
  onUpdate,
  onDissolve,
  onSwapSides,
  renderTeamPairs,
}: TeamMatchEditPanelProps) {
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [dissolveTarget, setDissolveTarget] = useState<TeamMatch | null>(null);
  /** ペアを追加している団体戦と，選んだ個人戦のペア */
  const [adding, setAdding] = useState<{ teamId: string; matchIds: Set<string> } | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  const teams = teamMatches.filter((t) => matches.some((m) => m.team_match_id === t.id));
  const teamIds = new Set(teams.map((t) => t.id));
  const individuals = matches.filter((m) => !m.team_match_id || !teamIds.has(m.team_match_id));
  const disabled = busy || disabledReason !== null;

  const pairLabel = (m: MatchEditData) => `${playerName(m.player1_id)} vs ${playerName(m.player2_id)}`;

  const teamInput = (team: TeamMatch, matchIds: string[]): TeamMatchInput => ({
    team1Name: team.team1_name,
    team2Name: team.team2_name,
    matchIds,
  });

  const startAdding = (team: TeamMatch) => {
    setForm(null);
    setAddError(null);
    setAdding({ teamId: team.id, matchIds: new Set() });
  };

  const toggleAdding = (id: string) => {
    if (!adding) return;
    const next = new Set(adding.matchIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setAdding({ ...adding, matchIds: next });
  };

  /** 選んだ個人戦のペアを団体戦に加える（PUT の matchIds を今のペア＋選んだペアに置き換える） */
  const submitAdding = async (team: TeamMatch, currentPairs: MatchEditData[]) => {
    if (!adding) return;
    const picked = [...adding.matchIds].filter((id) => individuals.some((m) => m.id === id));
    if (picked.length === 0) {
      setAddError(TEAM_MATCH_MESSAGES.noPairs);
      return;
    }
    const ok = await onUpdate(team.id, teamInput(team, [...currentPairs.map((m) => m.id), ...picked]));
    if (ok) setAdding(null);
  };

  /** ペアを 1 組だけ団体戦から外す（最後の 1 組なら団体戦ごと解除する．PUT は空の matchIds を受け付けないため） */
  const removeFromTeam = (team: TeamMatch, currentPairs: MatchEditData[], match: MatchEditData) => {
    const rest = currentPairs.filter((m) => m.id !== match.id).map((m) => m.id);
    if (rest.length === 0) void onDissolve(team.id);
    else void onUpdate(team.id, teamInput(team, rest));
  };

  const openForm = (team?: TeamMatch) => {
    setAdding(null);
    setFormError(null);
    setForm(
      team
        ? {
            target: team.id,
            team1Name: team.team1_name,
            team2Name: team.team2_name,
            matchIds: new Set(matches.filter((m) => m.team_match_id === team.id).map((m) => m.id)),
          }
        : { target: 'new', team1Name: DEFAULT_TEAM_NAMES.team1, team2Name: DEFAULT_TEAM_NAMES.team2, matchIds: new Set() },
    );
  };

  const togglePair = (id: string) => {
    if (!form) return;
    const next = new Set(form.matchIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setForm({ ...form, matchIds: next });
  };

  const submitForm = async () => {
    if (!form) return;
    const team1Name = normalizeTeamName(form.team1Name);
    const team2Name = normalizeTeamName(form.team2Name);
    if (!team1Name || !team2Name) {
      setFormError(TEAM_MATCH_MESSAGES.invalidTeamName);
      return;
    }
    if (form.matchIds.size === 0) {
      setFormError(TEAM_MATCH_MESSAGES.noPairs);
      return;
    }
    const input = { team1Name, team2Name, matchIds: [...form.matchIds] };
    const ok = form.target === 'new' ? await onCreate(input) : await onUpdate(form.target, input);
    if (ok) setForm(null);
  };

  // フォームで選べるペア: 個人戦のペアと，変更中の団体戦に入っているペア
  const selectablePairs = form
    ? matches.filter((m) => individuals.includes(m) || (form.target !== 'new' && m.team_match_id === form.target))
    : [];

  return (
    // ページ全体の背景クリック（入れ替えの選択解除）に反応させない
    <section className="mb-4 rounded-lg border border-gray-200 p-3" onClick={(e) => e.stopPropagation()}>
      <h2 className="mb-2 text-sm font-semibold text-gray-800">団体戦</h2>
      {disabledReason && <p className="mb-2 text-xs text-amber-700">{disabledReason}</p>}
      {error && (
        <p role="alert" className="mb-2 text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="space-y-2">
        {teams.length === 0 && !form && (
          <p className="text-xs text-gray-500">この試合に団体戦はありません（すべて個人戦です）</p>
        )}

        {teams.map((team) => {
          const pairs = matches.filter((m) => m.team_match_id === team.id);
          const renderPairActions = (m: MatchEditData) => (
            <span className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => void onSwapSides(m)}
                disabled={disabled}
                className="rounded px-2 py-0.5 text-xs text-blue-600 hover:bg-blue-50 disabled:text-gray-300"
              >
                左右を入れ替え
              </button>
              <button
                type="button"
                onClick={() => removeFromTeam(team, pairs, m)}
                disabled={disabled}
                className="rounded px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-100 disabled:text-gray-300"
              >
                団体戦から外す
              </button>
            </span>
          );
          const isAdding = adding?.teamId === team.id;
          return (
            <div key={team.id} className="rounded border border-indigo-100 bg-indigo-50/40 p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <TeamMatchHeading team1Name={team.team1_name} team2Name={team.team2_name} pairs={pairs} />
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    onClick={() => startAdding(team)}
                    disabled={disabled || isAdding || individuals.length === 0}
                  >
                    ペアを追加
                  </Button>
                  <Button variant="ghost" onClick={() => openForm(team)} disabled={disabled}>
                    変更
                  </Button>
                  <Button variant="ghost" onClick={() => setDissolveTarget(team)} disabled={disabled}>
                    団体戦を解除
                  </Button>
                </div>
              </div>
              <p className="mt-1 text-xs text-gray-500">
                選手1（左）が{team.team1_name}，選手2（右）が{team.team2_name}の選手です
              </p>
              <div className="mt-1">
                {renderTeamPairs ? (
                  renderTeamPairs(pairs, renderPairActions)
                ) : (
                  <ul className="space-y-1 text-sm">
                    {pairs.map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1 wrap-anywhere">
                          <span className="text-xs text-gray-500">{team.team1_name}:</span> {playerName(m.player1_id)}
                          <span className="mx-2 text-xs text-gray-400">vs</span>
                          <span className="text-xs text-gray-500">{team.team2_name}:</span> {playerName(m.player2_id)}
                        </span>
                        {renderPairActions(m)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {isAdding && adding && (
                <div className="mt-2 space-y-2 rounded border border-gray-200 bg-white p-3">
                  <fieldset>
                    <legend className="mb-1 text-sm font-medium text-gray-700">
                      この団体戦に加えるペア（選手1が{team.team1_name}側になります）
                    </legend>
                    <ul className="space-y-1 text-sm">
                      {individuals.map((m) => (
                        <li key={m.id}>
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={adding.matchIds.has(m.id)}
                              onChange={() => toggleAdding(m.id)}
                            />
                            {pairLabel(m)}
                          </label>
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                  {addError && (
                    <p role="alert" className="text-sm text-red-600">
                      {addError}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <Button onClick={() => void submitAdding(team, pairs)} disabled={disabled}>
                      追加する
                    </Button>
                    <Button variant="secondary" onClick={() => setAdding(null)} disabled={busy}>
                      キャンセル
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {form ? (
          <div className="space-y-3 rounded border border-gray-200 bg-gray-50 p-3">
            <p className="text-xs text-gray-600">
              各ペアの左（選手1）がチームA側，右（選手2）がチームB側になります．逆のときは「左右を入れ替え」を押してください．
            </p>
            <div className="flex flex-wrap gap-3">
              <Input
                id="edit-team1-name"
                label="チームA の名前"
                value={form.team1Name}
                maxLength={TEAM_NAME_MAX_LENGTH}
                onChange={(e) => setForm({ ...form, team1Name: e.target.value })}
              />
              <Input
                id="edit-team2-name"
                label="チームB の名前"
                value={form.team2Name}
                maxLength={TEAM_NAME_MAX_LENGTH}
                onChange={(e) => setForm({ ...form, team2Name: e.target.value })}
              />
            </div>
            <fieldset>
              <legend className="mb-1 text-sm font-medium text-gray-700">団体戦に入れるペア</legend>
              <ul className="space-y-1 text-sm">
                {selectablePairs.map((m) => (
                  <li key={m.id}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={form.matchIds.has(m.id)} onChange={() => togglePair(m.id)} />
                      {pairLabel(m)}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
            {formError && (
              <p role="alert" className="text-sm text-red-600">
                {formError}
              </p>
            )}
            <div className="flex gap-2">
              <Button onClick={() => void submitForm()} disabled={disabled}>
                {form.target === 'new' ? '団体戦を作る' : '変更を保存'}
              </Button>
              <Button variant="secondary" onClick={() => setForm(null)} disabled={busy}>
                キャンセル
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" onClick={() => openForm()} disabled={disabled || individuals.length === 0}>
            団体戦を作る
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={dissolveTarget !== null}
        title="団体戦を解除"
        message={
          dissolveTarget
            ? `団体戦「${dissolveTarget.team1_name} vs ${dissolveTarget.team2_name}」を解除しますか？ペアと結果は個人戦として残ります。`
            : ''
        }
        confirmLabel="解除"
        confirmVariant="danger"
        cancelLabel="キャンセル"
        onConfirm={() => {
          const target = dissolveTarget;
          setDissolveTarget(null);
          if (target) void onDissolve(target.id);
        }}
        onCancel={() => setDissolveTarget(null)}
      />
    </section>
  );
}
