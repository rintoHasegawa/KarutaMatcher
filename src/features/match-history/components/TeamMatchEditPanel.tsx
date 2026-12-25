'use client';

import { useState, type ReactNode } from 'react';

import { PairCheckList } from '@/components/team-match/PairCheckList';
import { PairDropZone } from '@/components/team-match/PairDropZone';
import { TeamPairActions } from '@/components/team-match/TeamPairActions';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { DEFAULT_TEAM_NAMES, TEAM_MATCH_MESSAGES, TEAM_NAME_MAX_LENGTH } from '@/constants/team-match';
import { isIndividualPair, normalizeTeamName } from '@/utils/team-match';

import type { TeamMatchInput } from '../hooks/use-team-match-edit';
import { removePairFromTeam, teamInputWithPairs } from '../utils/team-match-input';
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
  /** 役目の済んだ error を消す（別の団体戦の操作を始めたとき） */
  onClearError?: () => void;
  /** 自分が解除した（解除中の）団体戦の ID（一覧から消えても，ほかの人の解除として知らせない） */
  ownDissolvedTeamIds?: readonly string[];
  /** 変更の保存が，ほかの人の変更とぶつかって止まったことの知らせ（止まるたびに新しい値にし，matches・teamMatches は取り直した後のもの） */
  updateConflict?: { teamId: string } | null;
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
  /** ペアごとドラッグしているペアの ID（ドラッグしていない・ドラッグできないときは null） */
  draggingMatchId?: string | null;
  /** ペアを団体戦の枠に落としたとき（ドラッグの状態を終えるため） */
  onPairDropped?: () => void;
};

/** 編集中のフォーム（new は新しい団体戦，それ以外は変更する団体戦の ID） */
type FormState = {
  target: 'new' | string;
  team1Name: string;
  team2Name: string;
  matchIds: Set<string>;
  /** フォームを開いたときの保存済みの内容（開いている間にほかの人が変えていないかを確かめるため） */
  base: string | null;
};

/** 団体戦の保存済みの内容（チーム名・ペア）を，比べられる形にする */
function teamSignature(team: TeamMatch, matches: readonly MatchEditData[]): string {
  const matchIds = matches.filter((m) => m.team_match_id === team.id).map((m) => m.id);
  return JSON.stringify([team.team1_name, team.team2_name, matchIds.sort()]);
}

/** 試合の編集画面の団体戦の欄（団体戦の作成・チーム名とペアの変更・解除・ペアの左右の入れ替え） */
export function TeamMatchEditPanel({
  matches,
  teamMatches,
  playerName,
  busy,
  error,
  onClearError,
  ownDissolvedTeamIds = [],
  updateConflict = null,
  disabledReason,
  onCreate,
  onUpdate,
  onDissolve,
  onSwapSides,
  renderTeamPairs,
  draggingMatchId = null,
  onPairDropped,
}: TeamMatchEditPanelProps) {
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [dissolveTarget, setDissolveTarget] = useState<TeamMatch | null>(null);
  /** ペアを追加している団体戦と，選んだ個人戦のペア */
  const [adding, setAdding] = useState<{ teamId: string; matchIds: Set<string> } | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  const teams = teamMatches.filter((t) => matches.some((m) => m.team_match_id === t.id));
  const teamIds = new Set(teams.map((t) => t.id));
  const individuals = matches.filter((m) => isIndividualPair(m.team_match_id, teamIds));
  const disabled = busy || disabledReason !== null;

  // 保存が API で止まったときは，理由と今の内容を出している．その変更を，次の保存で submitForm がもう一度止めないようにする
  const [seenConflict, setSeenConflict] = useState(updateConflict);
  if (updateConflict !== seenConflict) {
    setSeenConflict(updateConflict);
    const team = teams.find((t) => t.id === updateConflict?.teamId);
    if (form && team && form.target === team.id) setForm({ ...form, base: teamSignature(team, matches) });
  }

  /** 変更中・ペアの追加中の団体戦を，ほかの人が解除した */
  const [dissolvedByOthers, setDissolvedByOthers] = useState(false);

  // 次の操作を送り始めたら，前の知らせを消す
  const [seenBusy, setSeenBusy] = useState(busy);
  if (busy !== seenBusy) {
    setSeenBusy(busy);
    if (busy) setDissolvedByOthers(false);
  }

  // 変更中・ペアの追加中の団体戦が無くなったら閉じる．ペアと一覧は別々に取り直されるので，
  // ペアで絞り込んだ teams ではなく一覧で確かめる（一時的なずれで閉じない）
  const editingTeamId = form && form.target !== 'new' ? form.target : (adding?.teamId ?? null);
  if (editingTeamId !== null && !teamMatches.some((t) => t.id === editingTeamId)) {
    setForm(null);
    setAdding(null);
    if (!ownDissolvedTeamIds.includes(editingTeamId)) setDissolvedByOthers(true);
  }

  // 保存して初めて分かったとき（API の「見つかりません」）も，同じ知らせを 1 つだけ出す
  const isTeamGoneError = error === TEAM_MATCH_MESSAGES.notFound;
  // 団体戦が無くなる前の操作のエラーは役目が済んでいるので，知らせと並べて出さない
  const showsDissolvedNotice = dissolvedByOthers || isTeamGoneError;
  const dismissDissolvedNotice = () => {
    setDissolvedByOthers(false);
    if (showsDissolvedNotice) onClearError?.();
  };

  // 落とせるのは個人戦のペアだけ．別の団体戦からの移動は 2 回の保存に分かれ，途中で失敗すると
  // どちらの団体戦にも入っていない状態が残るため受け付けない（いったん個人戦に外してから入れる）
  const canDropPair = !disabled && individuals.some((m) => m.id === draggingMatchId);

  /** 個人戦のペアを団体戦の枠に落としたとき，その団体戦に加える */
  const dropPairToTeam = (team: TeamMatch, currentPairs: MatchEditData[], matchId: string) => {
    onPairDropped?.();
    if (!individuals.some((m) => m.id === matchId)) return;
    void onUpdate(team.id, teamInputWithPairs(team, [...currentPairs.map((m) => m.id), matchId]));
  };

  const pairLabel = (m: MatchEditData) => `${playerName(m.player1_id)} vs ${playerName(m.player2_id)}`;

  const startAdding = (team: TeamMatch) => {
    dismissDissolvedNotice();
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
    const ok = await onUpdate(team.id, teamInputWithPairs(team, [...currentPairs.map((m) => m.id), ...picked]));
    if (ok) setAdding(null);
  };

  const openForm = (team?: TeamMatch) => {
    dismissDissolvedNotice();
    setAdding(null);
    setFormError(null);
    setForm(
      team
        ? {
            target: team.id,
            team1Name: team.team1_name,
            team2Name: team.team2_name,
            matchIds: new Set(matches.filter((m) => m.team_match_id === team.id).map((m) => m.id)),
            base: teamSignature(team, matches),
          }
        : {
            target: 'new',
            team1Name: DEFAULT_TEAM_NAMES.team1,
            team2Name: DEFAULT_TEAM_NAMES.team2,
            matchIds: new Set(),
            base: null,
          },
    );
  };

  const togglePair = (id: string) => {
    if (!form) return;
    const next = new Set(form.matchIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setForm({ ...form, matchIds: next });
  };

  // フォームで選べるペア: 個人戦のペアと，変更中の団体戦に入っているペア
  const selectablePairs = form
    ? matches.filter((m) => individuals.includes(m) || (form.target !== 'new' && m.team_match_id === form.target))
    : [];

  const submitForm = async () => {
    if (!form) return;
    const team1Name = normalizeTeamName(form.team1Name);
    const team2Name = normalizeTeamName(form.team2Name);
    if (!team1Name || !team2Name) {
      setFormError(TEAM_MATCH_MESSAGES.invalidTeamName);
      return;
    }
    // 開いている間に，ほかの人が削除した・別の団体戦に入れたペアは，一覧に出ておらず外せないため送らない
    const matchIds = [...form.matchIds].filter((id) => selectablePairs.some((m) => m.id === id));
    if (matchIds.length === 0) {
      setFormError(TEAM_MATCH_MESSAGES.noPairs);
      return;
    }
    // フォームを開いている間にほかの人が変えていたら，いったん止めて知らせる（もう一度押すと今の入力で保存する）
    const team = teams.find((t) => t.id === form.target);
    const current = team ? teamSignature(team, matches) : null;
    if (team && current !== form.base) {
      setForm({ ...form, base: current });
      setFormError(TEAM_MATCH_MESSAGES.formChangedByOthers(team.team1_name, team.team2_name));
      return;
    }
    setFormError(null);
    const input = { team1Name, team2Name, matchIds };
    const ok = form.target === 'new' ? await onCreate(input) : await onUpdate(form.target, input);
    if (ok) setForm(null);
  };

  return (
    // ページ全体の背景クリック（入れ替えの選択解除）に反応させない
    <section className="mb-4 rounded-lg border border-gray-200 bg-white p-3" onClick={(e) => e.stopPropagation()}>
      <h2 className="mb-2 text-sm font-semibold text-gray-800">団体戦</h2>
      {disabledReason && <p className="mb-2 text-xs text-amber-700">{disabledReason}</p>}
      {showsDissolvedNotice && (
        <p role="alert" className="mb-2 text-sm text-amber-700">
          {TEAM_MATCH_MESSAGES.dissolvedByOthers}
        </p>
      )}
      {error && !showsDissolvedNotice && (
        <p role="alert" className="mb-2 text-sm text-red-700">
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
            <TeamPairActions
              layout="inline"
              disabled={disabled}
              onSwapSides={() => void onSwapSides(m)}
              onRemove={() => void removePairFromTeam({ team, matches, matchId: m.id, onUpdate, onDissolve })}
            />
          );
          const isAdding = adding?.teamId === team.id;
          return (
            <PairDropZone
              key={team.id}
              enabled={canDropPair}
              onDropPair={(matchId) => dropPairToTeam(team, pairs, matchId)}
              className="rounded border p-2"
              idleClassName="border-indigo-100 bg-indigo-50/40"
              activeClassName="border-dashed border-indigo-400 bg-indigo-50 ring-2 ring-indigo-200"
              overClassName="border-dashed border-green-500 bg-green-50 ring-2 ring-green-300"
            >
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
                    <PairCheckList
                      items={individuals.map((m) => ({
                        key: m.id,
                        label: pairLabel(m),
                        checked: adding.matchIds.has(m.id),
                        onToggle: () => toggleAdding(m.id),
                      }))}
                    />
                  </fieldset>
                  {addError && (
                    <p role="alert" className="text-sm text-red-700">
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
            </PairDropZone>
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
              <PairCheckList
                items={selectablePairs.map((m) => ({
                  key: m.id,
                  label: pairLabel(m),
                  checked: form.matchIds.has(m.id),
                  onToggle: () => togglePair(m.id),
                }))}
              />
            </fieldset>
            {formError && (
              <p role="alert" className="text-sm text-red-700">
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
