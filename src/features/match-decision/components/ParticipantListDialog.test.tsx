import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';

import type { AttendanceAnswer } from '@/constants/attendance';
import { PLAYER_MESSAGES } from '@/constants/messages';

import type { MatchPlayer } from '../utils/types';

import { ParticipantListDialog } from './ParticipantListDialog';

function player(id: string, name: string, name_kana: string, overrides: Partial<MatchPlayer> = {}): MatchPlayer {
  return { id, name, name_kana, rank: 'A', grade_option_id: null, is_active: true, ...overrides };
}

const YAMADA = player('p1', '山田太郎', 'やまだたろう', { gradeLabel: '2年', gradeSortOrder: 2 });
const SUZUKI = player('p2', '鈴木花子', 'すずきはなこ', { rank: 'B', gradeLabel: '1年', gradeSortOrder: 1 });
const SATO = player('p3', '佐藤一郎', 'さとういちろう', { rank: 'B', gradeLabel: '2年', gradeSortOrder: 2 });
const INACTIVE = player('p4', '高橋美咲', 'たかはしみさき', { rank: 'C', is_active: false, gradeLabel: '1年', gradeSortOrder: 1 });
const PLAYERS = [YAMADA, SUZUKI, SATO, INACTIVE];

type Props = React.ComponentProps<typeof ParticipantListDialog>;

/** 参加者を手元の状態で持つ（押した結果が一覧に反映される） */
function setup(selected: string[] = [], overrides: Partial<Props> = {}) {
  const spies = { onSetParticipant: vi.fn(), onAddParticipants: vi.fn(), onClearParticipants: vi.fn() };
  function Harness({ open }: { open: boolean }) {
    const [ids, setIds] = useState(() => new Set(selected));
    return (
      <ParticipantListDialog
        open={open}
        onClose={vi.fn()}
        players={PLAYERS}
        selectedIds={ids}
        onSetParticipant={(id, on) => {
          spies.onSetParticipant(id, on);
          setIds((prev) => new Set(on ? [...prev, id] : [...prev].filter((x) => x !== id)));
        }}
        onAddParticipants={(added) => {
          spies.onAddParticipants(added);
          setIds((prev) => new Set([...prev, ...added]));
        }}
        onClearParticipants={() => {
          spies.onClearParticipants();
          setIds(new Set());
        }}
        {...overrides}
      />
    );
  }
  const { rerender } = render(<Harness open />);
  return { ...spies, setOpen: (open: boolean) => rerender(<Harness open={open} />) };
}

const toggle = (name: string) => screen.getByRole('button', { name: new RegExp(name) });
const queryToggle = (name: string) => screen.queryByRole('button', { name: new RegExp(name) });
const shownNames = () => PLAYERS.filter((p) => queryToggle(p.name)).map((p) => p.name);
const search = () => screen.getByRole('textbox', { name: '一覧を検索' });
const filter = () => screen.getByRole('combobox', { name: '状態での絞り込み' });
const sort = () => screen.getByRole('combobox', { name: '並べ替え' });
/** 見出しごとの選手の名前 */
const sections = () =>
  screen.getAllByRole('region').map((region) => [
    region.getAttribute('aria-label'),
    within(region)
      .getAllByRole('button')
      .map((b) => PLAYERS.find((p) => b.textContent?.includes(p.name))?.name),
  ]);

describe('ParticipantListDialog の選択', () => {
  test('参加中かを aria-pressed と「N / M 人選択中」で示し，押すとすぐ切り替わる', async () => {
    const { onSetParticipant } = setup([YAMADA.id]);
    expect(toggle('山田太郎')).toHaveAttribute('aria-pressed', 'true');
    expect(toggle('鈴木花子')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('1 / 4 人選択中')).toBeInTheDocument();

    await userEvent.click(toggle('鈴木花子'));
    expect(onSetParticipant).toHaveBeenLastCalledWith(SUZUKI.id, true);
    expect(toggle('鈴木花子')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('2 / 4 人選択中')).toBeInTheDocument();

    await userEvent.click(toggle('山田太郎'));
    expect(onSetParticipant).toHaveBeenLastCalledWith(YAMADA.id, false);
    expect(toggle('山田太郎')).toHaveAttribute('aria-pressed', 'false');
  });

  test('全選択は表示中の未参加の人だけを加える', async () => {
    const { onAddParticipants } = setup([SATO.id]);
    // 「さ行」の 2 人に絞る（佐藤は参加中）
    await userEvent.type(search(), 's');
    expect(shownNames()).toEqual(['鈴木花子', '佐藤一郎']);

    await userEvent.click(screen.getByRole('button', { name: '全選択' }));
    expect(onAddParticipants.mock.calls).toEqual([[[SUZUKI.id]]]);
    expect(screen.getByRole('button', { name: '全選択' })).toBeDisabled();
  });

  test('絞り込みで隠れている非アクティブの人は全選択で加えない', async () => {
    const { onAddParticipants } = setup();
    await userEvent.click(screen.getByRole('button', { name: '全選択' }));
    expect([...onAddParticipants.mock.calls[0][0]].sort()).toEqual([YAMADA.id, SUZUKI.id, SATO.id]);
  });

  test('全解除は表示中かどうかに関わらず全員を外す．参加者がいなければ押せない', async () => {
    const { onClearParticipants } = setup([YAMADA.id, SUZUKI.id]);
    await userEvent.type(search(), 'yamada');
    await userEvent.click(screen.getByRole('button', { name: '全解除' }));
    expect(onClearParticipants).toHaveBeenCalledTimes(1);
    expect(screen.getByText('0 / 4 人選択中')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全解除' })).toBeDisabled();
  });
});

describe('ParticipantListDialog の検索・絞り込み・並べ替え', () => {
  test.each([
    ['名前', '山田'],
    ['ひらがな', 'やまだ'],
    ['カタカナ', 'ヤマダ'],
    ['ローマ字', 'yamada'],
  ])('%s で探せ，打った文字はそのまま残る', async (_label, keyword) => {
    setup();
    await userEvent.type(search(), keyword);
    expect(shownNames()).toEqual(['山田太郎']);
    expect(search()).toHaveValue(keyword);
  });

  test('参加中の人もよみ・ローマ字で探せる', async () => {
    setup([YAMADA.id, SUZUKI.id]);
    await userEvent.type(search(), 'suzuki');
    expect(shownNames()).toEqual(['鈴木花子']);
  });

  test('誰にも当たらなければその旨を出す', async () => {
    setup();
    await userEvent.type(search(), 'zzz');
    expect(screen.getByText(PLAYER_MESSAGES.noMatch)).toBeInTheDocument();
    expect(shownNames()).toEqual([]);
  });

  test('既定はアクティブの人だけ．絞り込みで非アクティブ・すべてに替えられる', async () => {
    setup();
    expect(shownNames()).toEqual(['山田太郎', '鈴木花子', '佐藤一郎']);
    await userEvent.selectOptions(filter(), 'inactive');
    expect(shownNames()).toEqual(['高橋美咲']);
    await userEvent.selectOptions(filter(), 'all');
    expect(shownNames()).toHaveLength(4);
  });

  test('参加中の非アクティブの人は絞り込みに関わらず出し，外しても消えない（押し間違いを戻せる）', async () => {
    const { onSetParticipant } = setup([INACTIVE.id]);
    await userEvent.click(toggle('高橋美咲'));
    expect(toggle('高橋美咲')).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(toggle('高橋美咲'));
    expect(onSetParticipant.mock.calls).toEqual([
      [INACTIVE.id, false],
      [INACTIVE.id, true],
    ]);
  });

  test('並べ替えに応じて，五十音の行・級・区分の見出しにまとめる', async () => {
    setup([INACTIVE.id]);
    expect(sections()).toEqual([
      ['さ行', ['佐藤一郎', '鈴木花子']],
      ['た行', ['高橋美咲']],
      ['や行', ['山田太郎']],
    ]);
    await userEvent.selectOptions(sort(), 'rank');
    expect(sections()).toEqual([
      ['A級', ['山田太郎']],
      ['B級', ['佐藤一郎', '鈴木花子']],
      ['C級', ['高橋美咲']],
    ]);
    await userEvent.selectOptions(sort(), 'grade');
    expect(sections()).toEqual([
      ['1年', ['鈴木花子', '高橋美咲']],
      ['2年', ['佐藤一郎', '山田太郎']],
    ]);
  });

  test('並べ替えの初期値は，設定した並び順の先頭にする', () => {
    setup([], { sortOrder: ['rank', 'name', 'grade'] });
    expect(sort()).toHaveValue('rank');
    expect(sections()[0][0]).toBe('A級');
  });

  test('開くたびに検索・並べ替え・絞り込み・外した人の表示が最初の状態に戻る', async () => {
    const { setOpen } = setup([INACTIVE.id]);
    await userEvent.click(toggle('高橋美咲'));
    await userEvent.type(search(), 'たか');
    await userEvent.selectOptions(filter(), 'all');
    await userEvent.selectOptions(sort(), 'rank');

    setOpen(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    setOpen(true);

    expect(screen.getByRole('dialog', { name: '参加者を一覧から選ぶ' })).toBeInTheDocument();
    expect(search()).toHaveValue('');
    expect(filter()).toHaveValue('active');
    expect(sort()).toHaveValue('name');
    expect(shownNames()).toEqual(['山田太郎', '鈴木花子', '佐藤一郎']);
  });
});

/** 仕様（SPEC_01「出欠（調整さん）の反映」/ Issue #208）: 選んだ時間帯の回答で ○・△ の印を付ける（× と未回答は印なし） */
describe('ParticipantListDialog: 出欠の印', () => {
  const marks = (entries: [string, AttendanceAnswer][]) => ({ attendanceMarks: new Map(entries) });

  test('時間帯を選んでいなければ印を出さない', () => {
    setup();
    expect(screen.queryByText(/^[○△]$/)).not.toBeInTheDocument();
  });

  test('○・△ の人に印を付け，×・未回答（0）・回答の無い人には付けない', () => {
    setup([INACTIVE.id], marks([[YAMADA.id, 1], [SUZUKI.id, 2], [SATO.id, 3], [INACTIVE.id, 0]]));
    expect(toggle('山田太郎')).toHaveTextContent('○');
    expect(toggle('鈴木花子')).toHaveTextContent('△');
    expect(toggle('佐藤一郎')).not.toHaveTextContent(/[○△×－]/);
    expect(toggle('高橋美咲')).not.toHaveTextContent(/[○△×－]/);
  });

  test('参加中の人にも印を付け，印を付けても選択は変わらない', () => {
    const { onSetParticipant } = setup([YAMADA.id], marks([[YAMADA.id, 1], [SUZUKI.id, 2]]));
    expect(toggle('山田太郎')).toHaveTextContent('○');
    expect(toggle('鈴木花子')).toHaveAttribute('aria-pressed', 'false');
    expect(onSetParticipant).not.toHaveBeenCalled();
  });
});
