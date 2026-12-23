import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { PLAYER_MESSAGES } from '@/constants/messages';
import { DEFAULT_SORT_ORDER } from '@/constants/sort';
import type { AuthSession } from '@/contexts/auth-context';
import { renderWithAuth } from '@/test-utils/auth';
import { createPlayerWithGrade } from '@/test-utils/fixtures/player';

import { usePlayerTableView } from '../hooks/use-player-table-view';

import { PlayerTable } from './PlayerTable';

const ADULT = { id: 'grade-adult', label: '社会人', sort_order: 1 };
const HIGH_SCHOOL = { id: 'grade-high', label: '高校生', sort_order: 2 };

type TableProps = Omit<React.ComponentProps<typeof PlayerTable>, 'view'>;

/** ページと同じく，並び順・絞り込みの状態を表の外に持つ */
function TableWithView(props: TableProps) {
  const view = usePlayerTableView(DEFAULT_SORT_ORDER);
  return <PlayerTable {...props} view={view} />;
}

function renderTable(props: Partial<TableProps> = {}, session?: Partial<AuthSession>) {
  const base: TableProps = { players: [], onDelete: vi.fn(), ...props };
  const { rerender } = renderWithAuth(<TableWithView {...base} />, { session });
  return { rerenderTable: (next: Partial<TableProps>) => rerender(<TableWithView {...base} {...next} />) };
}

/** 表の本体（見出しを除く） */
function tableBody() {
  return screen.getAllByRole('rowgroup')[1];
}

/** 表に出ている選手名を上から順に返す（名前が「選手」で始まる選手だけ） */
function shownNames() {
  return within(tableBody())
    .queryAllByText(/^選手/)
    .map((el) => el.textContent);
}

function filterPanel(label: string) {
  return screen.getByRole('group', { name: `${label}の絞り込み` });
}

describe('PlayerTable', () => {
  test('選手が0人の場合にメッセージを表示する', () => {
    renderTable({ players: [] });
    expect(screen.getByText('選手が登録されていません')).toBeInTheDocument();
  });

  // 仕様（Issue #251）: 検索・絞り込みで 0 件のときは「条件に一致する選手がいません」，
  // 会に選手がいない（既定の表示で 0 件）ときは「選手が登録されていません」
  test('isFiltered を指定しない 0 件では「選手が登録されていません」を表示し，「条件に一致する」は出さない', () => {
    renderTable({ players: [] });
    expect(screen.getByText('選手が登録されていません')).toBeInTheDocument();
    expect(screen.queryByText('条件に一致する選手がいません')).not.toBeInTheDocument();
  });

  test('isFiltered=false の 0 件では「選手が登録されていません」を表示する', () => {
    renderTable({ players: [], isFiltered: false });
    expect(screen.getByText('選手が登録されていません')).toBeInTheDocument();
    expect(screen.queryByText('条件に一致する選手がいません')).not.toBeInTheDocument();
  });

  test('isFiltered=true の 0 件では「条件に一致する選手がいません」を表示し，「登録されていません」は出さない', () => {
    renderTable({ players: [], isFiltered: true });
    expect(screen.getByText('条件に一致する選手がいません')).toBeInTheDocument();
    expect(screen.queryByText('選手が登録されていません')).not.toBeInTheDocument();
  });

  test('0 件の文言は PLAYER_MESSAGES の定数と一致する', () => {
    expect(PLAYER_MESSAGES.empty).toBe('選手が登録されていません');
    expect(PLAYER_MESSAGES.noMatch).toBe('条件に一致する選手がいません');
  });

  test('isFiltered=true でも選手がいれば一覧を表示し，0 件の文言は出さない', () => {
    const players = [createPlayerWithGrade({ name: '山田太郎' })];
    renderTable({ players, isFiltered: true });
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.queryByText('条件に一致する選手がいません')).not.toBeInTheDocument();
    expect(screen.queryByText('選手が登録されていません')).not.toBeInTheDocument();
  });

  test('選手一覧を表示する', () => {
    const players = [
      createPlayerWithGrade({ name: '山田太郎', rank: 'A' }, ADULT),
      createPlayerWithGrade({ name: '鈴木花子', rank: 'B' }, HIGH_SCHOOL),
    ];

    renderTable({ players });

    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    expect(screen.getByText('A級')).toBeInTheDocument();
    expect(screen.getByText('B級')).toBeInTheDocument();
    expect(screen.getByText('社会人')).toBeInTheDocument();
    expect(screen.getByText('高校生')).toBeInTheDocument();
  });

  test('区分が未設定の場合に「未設定」と表示する', () => {
    const players = [createPlayerWithGrade({ name: 'テスト' })];

    renderTable({ players });

    expect(screen.getByText('未設定')).toBeInTheDocument();
  });

  test('ゲスト選手を正しく表示する', () => {
    const players = [
      createPlayerWithGrade({
        name: 'ゲスト選手',
        is_guest: true,
        guest_org_name: '東京かるた会',
      }),
    ];

    renderTable({ players });

    expect(screen.getByText('東京かるた会')).toBeInTheDocument();
  });

  test('削除ボタンをクリックすると onDelete が呼ばれる', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const player = createPlayerWithGrade({ name: 'テスト選手' });

    renderTable({ players: [player], onDelete });

    await user.click(screen.getByText('削除'));
    expect(onDelete).toHaveBeenCalledWith(player);
  });

  // 仕様（Issue #322）: 編集できるロールには選手名が編集画面へのリンクになり，「操作」列は「削除」だけ．
  // viewer には選手名をただの文字で出し，「操作」列も出さない
  describe('ロールごとの編集・削除の導線', () => {
    const players = [
      createPlayerWithGrade({ id: 'player-1', name: '山田太郎' }),
      createPlayerWithGrade({ id: 'player-2', name: '鈴木花子' }),
    ];

    test.each(['admin', 'master', 'editor'] as const)(
      '%s には各選手の名前がその選手の編集画面へのリンクになり，操作は「削除」だけ',
      (role) => {
        renderTable({ players }, { role, orgId: 'org-1' });

        expect(screen.getByRole('link', { name: '山田太郎' })).toHaveAttribute('href', '/o/org-1/players/player-1/edit');
        expect(screen.getByRole('link', { name: '鈴木花子' })).toHaveAttribute('href', '/o/org-1/players/player-2/edit');
        expect(screen.getByRole('columnheader', { name: '操作' })).toBeInTheDocument();
        expect(within(tableBody()).getAllByRole('button').map((button) => button.textContent)).toEqual(['削除', '削除']);
      },
    );

    test('viewer には選手名をただの文字で 1 回だけ出し，リンク・「操作」列・「削除」は出さない', () => {
      renderTable({ players }, { role: 'viewer' });

      expect(screen.getByText('山田太郎')).toBeInTheDocument();
      expect(screen.getByText('鈴木花子')).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.queryByRole('columnheader', { name: '操作' })).not.toBeInTheDocument();
      expect(within(tableBody()).queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '削除' })).not.toBeInTheDocument();
    });

    test('複数の選手がいるとき，押した行の選手で onDelete が呼ばれる', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();
      renderTable({ players, onDelete });

      const row = screen.getByRole('row', { name: /鈴木花子/ });
      await user.click(within(row).getByRole('button', { name: '削除' }));

      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(onDelete).toHaveBeenCalledWith(players[1]);
    });
  });

  // 仕様（Issue #326）: 並べ替え・絞り込みは見出しで行う
  describe('見出しでの並べ替え・絞り込み', () => {
    // 読みの昇順（API から受け取る順）
    const players = [
      createPlayerWithGrade({ name: '選手ア', name_kana: 'あ', rank: 'B' }, HIGH_SCHOOL),
      createPlayerWithGrade({ name: '選手イ', name_kana: 'い', rank: 'A', is_guest: true }, null),
      createPlayerWithGrade({ name: '選手ウ', name_kana: 'う', rank: 'B' }, ADULT),
    ];

    function ariaSorts() {
      return ['名前', '区分', '級', '種別'].map((name) =>
        screen.getByRole('columnheader', { name }).getAttribute('aria-sort'),
      );
    }

    test('最初は設定の 1 番目の列の昇順で，見出しを押すと昇順・降順が切り替わり，別の列はその列の昇順から始まる', async () => {
      const user = userEvent.setup();
      renderTable({ players });
      expect(shownNames()).toEqual(['選手ア', '選手イ', '選手ウ']);
      expect(ariaSorts()).toEqual(['ascending', 'none', 'none', 'none']);

      await user.click(screen.getByRole('button', { name: '名前' }));
      expect(shownNames()).toEqual(['選手ウ', '選手イ', '選手ア']);
      expect(ariaSorts()).toEqual(['descending', 'none', 'none', 'none']);

      await user.click(screen.getByRole('button', { name: '区分' }));
      expect(shownNames()).toEqual(['選手ウ', '選手ア', '選手イ']);
      expect(ariaSorts()).toEqual(['none', 'ascending', 'none', 'none']);

      await user.click(screen.getByRole('button', { name: '級' }));
      expect(shownNames()).toEqual(['選手イ', '選手ア', '選手ウ']);
      expect(ariaSorts()).toEqual(['none', 'none', 'ascending', 'none']);

      await user.click(screen.getByRole('button', { name: '種別' }));
      expect(shownNames()).toEqual(['選手ア', '選手ウ', '選手イ']);
      expect(ariaSorts()).toEqual(['none', 'none', 'none', 'ascending']);
    });

    test('絞り込みボタンは区分・級・種別にだけあり，名前には無い', () => {
      renderTable({ players });
      expect(screen.getAllByRole('button', { name: /で絞り込む/ }).map((b) => b.getAttribute('aria-label'))).toEqual([
        '区分で絞り込む',
        '級で絞り込む',
        '種別で絞り込む',
      ]);
    });

    test('列をまたぐと AND で絞り込み，選択肢は絞り込み前の一覧のまま残る', async () => {
      const user = userEvent.setup();
      renderTable({ players });

      await user.click(screen.getByRole('button', { name: '級で絞り込む' }));
      await user.click(within(filterPanel('級')).getByRole('checkbox', { name: 'B級' }));
      expect(shownNames()).toEqual(['選手ア', '選手ウ']);
      expect(within(filterPanel('級')).getByRole('checkbox', { name: 'A級' })).not.toBeChecked();

      await user.click(screen.getByRole('button', { name: '区分で絞り込む' }));
      expect(
        within(filterPanel('区分'))
          .getAllByRole('checkbox')
          .map((c) => c.closest('label')?.textContent),
      ).toEqual(['社会人', '高校生', '未設定']);
      await user.click(within(filterPanel('区分')).getByRole('checkbox', { name: '社会人' }));
      expect(shownNames()).toEqual(['選手ウ']);
    });

    test('列の「解除」はその列だけ，「列の絞り込みをすべて解除」は全列を解除し，絞り込み中だけ出る', async () => {
      const user = userEvent.setup();
      renderTable({ players });
      expect(screen.queryByRole('button', { name: '列の絞り込みをすべて解除' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '種別で絞り込む' }));
      await user.click(within(filterPanel('種別')).getByRole('checkbox', { name: '正規' }));
      await user.click(screen.getByRole('button', { name: '区分で絞り込む' }));
      await user.click(within(filterPanel('区分')).getByRole('checkbox', { name: '社会人' }));
      expect(shownNames()).toEqual(['選手ウ']);

      await user.click(within(filterPanel('区分')).getByRole('button', { name: '解除' }));
      expect(shownNames()).toEqual(['選手ア', '選手ウ']);
      expect(screen.getByRole('button', { name: '種別で絞り込む（1件選択中）' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '列の絞り込みをすべて解除' }));
      expect(shownNames()).toEqual(['選手ア', '選手イ', '選手ウ']);
      expect(screen.queryByRole('button', { name: '列の絞り込みをすべて解除' })).not.toBeInTheDocument();
    });

    test('列の絞り込みで 0 件になっても見出しは残り，「条件に一致する選手がいません」を表示する', async () => {
      const user = userEvent.setup();
      renderTable({ players });
      await user.click(screen.getByRole('button', { name: '級で絞り込む' }));
      await user.click(within(filterPanel('級')).getByRole('checkbox', { name: 'A級' }));
      await user.click(screen.getByRole('button', { name: '種別で絞り込む' }));
      await user.click(within(filterPanel('種別')).getByRole('checkbox', { name: '正規' }));

      expect(shownNames()).toEqual([]);
      expect(ariaSorts()).toEqual(['ascending', 'none', 'none', 'none']);
      expect(screen.getByText(PLAYER_MESSAGES.noMatch)).toBeInTheDocument();
      expect(screen.queryByText(PLAYER_MESSAGES.empty)).not.toBeInTheDocument();
    });

    test('一覧から消えた値も，選択中なら選択肢に残って解除できる', async () => {
      const user = userEvent.setup();
      const { rerenderTable } = renderTable({ players });
      await user.click(screen.getByRole('button', { name: '級で絞り込む' }));
      await user.click(within(filterPanel('級')).getByRole('checkbox', { name: 'A級' }));

      rerenderTable({ players: [players[0]] });
      expect(shownNames()).toEqual([]);

      await user.click(within(filterPanel('級')).getByRole('checkbox', { name: 'A級' }));
      expect(shownNames()).toEqual(['選手ア']);
      expect(within(filterPanel('級')).queryByRole('checkbox', { name: 'A級' })).not.toBeInTheDocument();
    });

    test('一覧自体が 0 件なら見出しは出さず既存の文言のまま，列の絞り込みが残っていれば一括解除だけ出す', async () => {
      const user = userEvent.setup();
      const { rerenderTable } = renderTable({ players });
      await user.click(screen.getByRole('button', { name: '級で絞り込む' }));
      await user.click(within(filterPanel('級')).getByRole('checkbox', { name: 'A級' }));

      rerenderTable({ players: [] });
      expect(screen.getByText(PLAYER_MESSAGES.empty)).toBeInTheDocument();
      expect(screen.queryByRole('columnheader')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '列の絞り込みをすべて解除' }));
      expect(screen.queryByRole('button')).not.toBeInTheDocument();

      rerenderTable({ players });
      expect(shownNames()).toEqual(['選手ア', '選手イ', '選手ウ']);
    });

    test('viewer も並べ替え・絞り込みを使える', async () => {
      const user = userEvent.setup();
      renderTable({ players }, { role: 'viewer' });

      await user.click(screen.getByRole('button', { name: '名前' }));
      expect(shownNames()).toEqual(['選手ウ', '選手イ', '選手ア']);

      await user.click(screen.getByRole('button', { name: '種別で絞り込む' }));
      await user.click(within(filterPanel('種別')).getByRole('checkbox', { name: '正規' }));
      expect(shownNames()).toEqual(['選手ウ', '選手ア']);
    });
  });
});
