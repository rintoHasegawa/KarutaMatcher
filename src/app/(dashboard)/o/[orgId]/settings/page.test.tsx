import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import type { UserRole } from '@/lib/auth/roles';
import { renderWithAuth } from '@/test-utils/auth';

// 設定画面が使うデータ取得フックは Supabase に依存するため差し替え，
// 画面の表示（ロールごとに変更操作が出るか）だけを検証する
const gradeTemplateState = vi.hoisted(() => ({
  current: null as { id: string; name: string } | null,
}));
const hookMocks = vi.hoisted(() => ({
  applyPreset: vi.fn(),
  removeTemplate: vi.fn(),
  addOption: vi.fn(),
  updateOption: vi.fn(),
  deleteOption: vi.fn(),
  reorderOptions: vi.fn(),
  refetch: vi.fn(),
  updateSortOrder: vi.fn(),
}));

vi.mock('@/features/grade-management/hooks/use-grade-template', () => ({
  useGradeTemplate: () => ({
    template: gradeTemplateState.current,
    loading: false,
    error: null,
    applyPreset: hookMocks.applyPreset,
    removeTemplate: hookMocks.removeTemplate,
    refetch: hookMocks.refetch,
  }),
}));

vi.mock('@/features/grade-management/hooks/use-grade-options-manager', () => ({
  useGradeOptionsManager: () => ({
    options: gradeTemplateState.current
      ? [
          { id: 'o1', label: '社会人', sort_order: 1 },
          { id: 'o2', label: '大学生', sort_order: 2 },
        ]
      : [],
    loading: false,
    error: null,
    addOption: hookMocks.addOption,
    updateOption: hookMocks.updateOption,
    deleteOption: hookMocks.deleteOption,
    reorderOptions: hookMocks.reorderOptions,
    refetch: hookMocks.refetch,
  }),
}));

vi.mock('@/features/grade-management/hooks/use-sort-settings', () => ({
  useSortSettings: () => ({
    sortOrder: ['name', 'rank', 'grade'],
    loading: false,
    error: null,
    updateSortOrder: hookMocks.updateSortOrder,
  }),
}));

import SettingsPage from './page';

/** GradeTemplateSelector の説明文（テンプレート選択 UI が出ているかの目印） */
const SELECTOR_TEXT = /テンプレートを選択すると/;
/** editor 向けの案内文（テンプレート・ソート順は master 以上が変更する） */
const TEMPLATE_GUIDE_TEXT = /区分のテンプレートはマスターが設定できます。/;
const SORT_GUIDE_TEXT = 'ソート順はマスターが変更できます。';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  gradeTemplateState.current = null;
});

function renderAs(role: UserRole) {
  return renderWithAuth(<SettingsPage />, { session: { role } });
}

function withTemplate() {
  gradeTemplateState.current = { id: 't1', name: 'かるた会用' };
}

describe('SettingsPage（viewer: 閲覧のみ）', () => {
  test('閲覧のみの案内が表示される', () => {
    withTemplate();
    renderAs('viewer');

    expect(screen.getByText(/閲覧のみ可能です/)).toBeInTheDocument();
  });

  test('テンプレートありの場合，区分は一覧表示されるが変更操作は一切出ない', () => {
    withTemplate();
    const { container } = renderAs('viewer');

    expect(screen.getByText('かるた会用')).toBeInTheDocument();
    expect(screen.getByText('社会人')).toBeInTheDocument();
    expect(screen.getByText('大学生')).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: '編集' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '削除' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '追加' })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('新しい区分名')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'テンプレートを変更' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '区分を削除' })).not.toBeInTheDocument();
    expect(screen.queryByText('⠿')).not.toBeInTheDocument();
    expect(container.querySelector('[draggable="true"]')).toBeNull();
    expect(container.querySelector('.cursor-grab')).toBeNull();
  });

  test('テンプレート未設定の場合，テンプレート選択 UI は出ず「区分が設定されていません。」のみ表示される', () => {
    renderAs('viewer');

    expect(screen.getByText('区分が設定されていません。')).toBeInTheDocument();
    expect(screen.queryByText(SELECTOR_TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText(/テンプレートから選択して始めることができます/)).not.toBeInTheDocument();
    // プリセット名のボタンも出ない
    expect(screen.queryByRole('button', { name: /かるた会用/ })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('新しい区分名')).not.toBeInTheDocument();
    // editor 向けの案内文は viewer には出さない
    expect(screen.queryByText(TEMPLATE_GUIDE_TEXT)).not.toBeInTheDocument();
  });

  test('ソート順設定は並び順を表示するだけで，ドラッグ並べ替えはできない', async () => {
    const user = userEvent.setup();
    const { container } = renderAs('viewer');

    await user.click(screen.getByRole('button', { name: 'ソート順設定' }));

    expect(screen.queryByText(SORT_GUIDE_TEXT)).not.toBeInTheDocument();

    expect(screen.getByText('名前順')).toBeInTheDocument();
    expect(screen.getByText('級順')).toBeInTheDocument();
    expect(screen.getByText('区分順')).toBeInTheDocument();
    expect(screen.queryByText('⠿')).not.toBeInTheDocument();
    expect(container.querySelector('[draggable="true"]')).toBeNull();
    expect(container.querySelector('.cursor-grab')).toBeNull();
  });
});

describe.each<UserRole>(['master', 'admin'])('SettingsPage（%s: 区分・テンプレート・ソート順の全操作が表示される）', (role) => {
  test('閲覧のみの案内は表示されない', () => {
    withTemplate();
    renderAs(role);

    expect(screen.queryByText(/閲覧のみ可能です/)).not.toBeInTheDocument();
  });

  test('テンプレートありの場合，区分の追加・編集・削除・並べ替えとテンプレート操作が表示される', () => {
    withTemplate();
    const { container } = renderAs(role);

    expect(screen.getAllByRole('button', { name: '編集' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: '削除' })).toHaveLength(2);
    expect(screen.getByPlaceholderText('新しい区分名')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '追加' })).toBeInTheDocument();
    expect(screen.getAllByText('⠿')).toHaveLength(2);
    expect(container.querySelectorAll('[data-id][draggable="true"]')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'テンプレートを変更' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '区分を削除' })).toBeInTheDocument();
  });

  test('「テンプレートを変更」を押すとテンプレート選択 UI が表示される', async () => {
    const user = userEvent.setup();
    withTemplate();
    renderAs(role);

    await user.click(screen.getByRole('button', { name: 'テンプレートを変更' }));

    expect(screen.getByText(SELECTOR_TEXT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '戻る' })).toBeInTheDocument();
  });

  test('テンプレート未設定の場合，案内とテンプレート選択 UI が表示される', () => {
    renderAs(role);

    expect(screen.getByText(/テンプレートから選択して始めることができます/)).toBeInTheDocument();
    expect(screen.getByText(SELECTOR_TEXT)).toBeInTheDocument();
    const selector = screen.getByText(SELECTOR_TEXT).parentElement as HTMLElement;
    expect(within(selector).getAllByRole('button').length).toBeGreaterThan(0);
  });

  test('ソート順設定でドラッグハンドルが表示され，各行が draggable である', async () => {
    const user = userEvent.setup();
    const { container } = renderAs(role);

    await user.click(screen.getByRole('button', { name: 'ソート順設定' }));

    expect(screen.getAllByText('⠿')).toHaveLength(3);
    expect(container.querySelectorAll('[draggable="true"]')).toHaveLength(3);
    expect(screen.queryByText(SORT_GUIDE_TEXT)).not.toBeInTheDocument();
  });

  test('editor 向けの案内文は表示されない', () => {
    renderAs(role);

    expect(screen.queryByText(TEMPLATE_GUIDE_TEXT)).not.toBeInTheDocument();
  });
});

// 仕様（SPEC_02「権限ごとの操作範囲」．Issue #163）:
// editor は区分の追加・編集・削除・並べ替えのみ可能．テンプレートの選択・変更・削除とソート順の並べ替えは出さない
describe('SettingsPage（editor: 区分の編集のみ）', () => {
  test('閲覧のみの案内は表示されない', () => {
    withTemplate();
    renderAs('editor');

    expect(screen.queryByText(/閲覧のみ可能です/)).not.toBeInTheDocument();
  });

  test('テンプレートありの場合，区分の追加・編集・削除・並べ替えは表示される', () => {
    withTemplate();
    const { container } = renderAs('editor');

    expect(screen.getByText('かるた会用')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '編集' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: '削除' })).toHaveLength(2);
    expect(screen.getByPlaceholderText('新しい区分名')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '追加' })).toBeInTheDocument();
    expect(screen.getAllByText('⠿')).toHaveLength(2);
    expect(container.querySelectorAll('[data-id][draggable="true"]')).toHaveLength(2);
  });

  test('テンプレートありの場合，「テンプレートを変更」「区分を削除」とテンプレート選択 UI は表示されない', () => {
    withTemplate();
    renderAs('editor');

    expect(screen.queryByRole('button', { name: 'テンプレートを変更' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '区分を削除' })).not.toBeInTheDocument();
    expect(screen.queryByText(SELECTOR_TEXT)).not.toBeInTheDocument();
  });

  test('テンプレート未設定の場合，テンプレート選択 UI は出ず「区分が設定されていません。」とマスターへの案内が表示される', () => {
    renderAs('editor');

    expect(screen.getByText(/^区分が設定されていません。/)).toBeInTheDocument();
    expect(screen.getByText(TEMPLATE_GUIDE_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(SELECTOR_TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText(/テンプレートから選択して始めることができます/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /かるた会用/ })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('新しい区分名')).not.toBeInTheDocument();
  });

  test('ソート順設定は並び順を表示するだけでドラッグできず，マスターへの案内が表示される', async () => {
    const user = userEvent.setup();
    const { container } = renderAs('editor');

    await user.click(screen.getByRole('button', { name: 'ソート順設定' }));

    expect(screen.getByText('名前順')).toBeInTheDocument();
    expect(screen.getByText('級順')).toBeInTheDocument();
    expect(screen.getByText('区分順')).toBeInTheDocument();
    expect(screen.queryByText('⠿')).not.toBeInTheDocument();
    expect(container.querySelector('[draggable="true"]')).toBeNull();
    expect(container.querySelector('.cursor-grab')).toBeNull();
    expect(screen.getByText(SORT_GUIDE_TEXT)).toBeInTheDocument();
  });
});
