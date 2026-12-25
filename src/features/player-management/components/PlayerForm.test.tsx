import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { GUEST_ORG_NAME_MAX_LENGTH } from '@/constants/player';

import type { PlayerFormData } from '../hooks/use-player-form';

import { PlayerForm } from './PlayerForm';

const defaultFormData: PlayerFormData = {
  name: '',
  nameKana: '',
  rank: 'C',
  gradeOptionId: '',
  isGuest: false,
  isActive: true,
  guestOrgName: '',
};

const gradeOptions = [
  { id: 'g1', template_id: 't1', label: '小学生', sort_order: 1 },
  { id: 'g2', template_id: 't1', label: '中高生', sort_order: 2 },
  { id: 'g3', template_id: 't1', label: '大学生', sort_order: 3 },
];

function renderForm(overrides?: Partial<Parameters<typeof PlayerForm>[0]>) {
  const props = {
    formData: defaultFormData,
    errors: {},
    gradeOptions,
    submitting: false,
    submitLabel: '登録',
    onSubmit: vi.fn((e: React.FormEvent) => e.preventDefault()),
    onCancel: vi.fn(),
    onFieldChange: vi.fn(),
    ...overrides,
  };
  return { ...render(<PlayerForm {...props} />), props };
}

describe('PlayerForm', () => {
  test('フォームフィールドが表示される', () => {
    renderForm();

    expect(screen.getByLabelText('名前')).toBeInTheDocument();
    expect(screen.getByLabelText('級')).toBeInTheDocument();
    expect(screen.getByLabelText('区分')).toBeInTheDocument();
    expect(screen.getByLabelText('ゲスト選手')).toBeInTheDocument();
    expect(screen.getByText('登録')).toBeInTheDocument();
    expect(screen.getByText('キャンセル')).toBeInTheDocument();
  });

  test('名前を入力すると onFieldChange が呼ばれる', async () => {
    const user = userEvent.setup();
    const { props } = renderForm();

    await user.type(screen.getByLabelText('名前'), '山田');

    expect(props.onFieldChange).toHaveBeenCalledWith('name', '山');
  });

  test('ゲスト選手にチェックすると所属かるた会名フィールドが表示される', () => {
    renderForm({ formData: { ...defaultFormData, isGuest: true } });

    expect(screen.getByLabelText('所属かるた会名')).toBeInTheDocument();
  });

  test('ゲストでない場合は所属かるた会名フィールドが非表示', () => {
    renderForm();

    expect(screen.queryByLabelText('所属かるた会名')).not.toBeInTheDocument();
  });

  test('ゲストを外して会名の欄が消えたら，会名が上限を超えていても送信ボタンを押せる', () => {
    const formData = { ...defaultFormData, name: '山田', nameKana: 'やまだ', guestOrgName: 'あ'.repeat(GUEST_ORG_NAME_MAX_LENGTH + 1) };
    const { rerender, props } = renderForm({ formData: { ...formData, isGuest: true } });
    expect(screen.getByRole('button', { name: '登録' })).toBeDisabled();

    rerender(<PlayerForm {...props} formData={{ ...formData, isGuest: false }} />);

    expect(screen.queryByLabelText('所属かるた会名')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '登録' })).toBeEnabled();
  });

  test('エラーメッセージを表示する', () => {
    renderForm({ errors: { name: '名前を入力してください' } });

    expect(screen.getByText('名前を入力してください')).toBeInTheDocument();
  });

  test('送信中はボタンが無効になる', () => {
    renderForm({ submitting: true });

    expect(screen.getByText('保存中...')).toBeDisabled();
  });

  test('キャンセルボタンをクリックすると onCancel が呼ばれる', async () => {
    const user = userEvent.setup();
    const { props } = renderForm();

    await user.click(screen.getByText('キャンセル'));
    expect(props.onCancel).toHaveBeenCalled();
  });

  test('区分選択肢が表示される', () => {
    renderForm();

    expect(screen.getByText('小学生')).toBeInTheDocument();
    expect(screen.getByText('中高生')).toBeInTheDocument();
    expect(screen.getByText('大学生')).toBeInTheDocument();
  });

  // 仕様（SPEC_01「選手管理 > 送信失敗の表示」）: 送信失敗時はフォーム内にエラーメッセージを表示する
  test('submitError を渡すとフォーム内にエラーメッセージ（alert）を表示する', () => {
    const { container } = renderForm({ submitError: '選手の登録に失敗しました' });

    const form = container.querySelector('form')!;
    const alert = within(form).getByRole('alert');
    expect(alert).toHaveTextContent('選手の登録に失敗しました');
  });

  test.each([
    ['null', null],
    ['未指定', undefined],
  ])('submitError が %s ならエラーメッセージを表示しない', (_label, submitError) => {
    const { container } = renderForm({ submitError });

    const form = container.querySelector('form')!;
    expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
  });

  test('エラーメッセージ表示中も送信ボタンは押せる（再送信できる）', async () => {
    const user = userEvent.setup();
    const { props } = renderForm({
      formData: { ...defaultFormData, name: '山田', nameKana: 'やまだ' },
      submitError: '選手の登録に失敗しました',
    });

    const button = screen.getByRole('button', { name: '登録' });
    expect(button).toBeEnabled();
    await user.click(button);
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });

  /**
   * 仕様（今回合意）: 読み欄はラベル「よみ（ひらがな）」．ひらがな（ぁ〜ゖ・ゝゞ・ー）のみ受け付け，
   * カタカナは自動でひらがなに変換する（IME 変換中は変換せず確定時に変換）．
   * それ以外の文字を含むと警告「ひらがなで入力してください」を出し，送信ボタンを押せない．前後の空白は許容する．
   */
  describe('よみ（ひらがな）欄', () => {
    const WARNING = 'ひらがなで入力してください';

    function renderWithKana(nameKana: string) {
      return renderForm({ formData: { ...defaultFormData, name: '山田', nameKana } });
    }

    test('ラベル「よみ（ひらがな）」で表示される', () => {
      renderForm();

      expect(screen.getByLabelText('よみ（ひらがな）')).toBeInTheDocument();
    });

    test('カタカナを入力するとひらがなに変換して onFieldChange に渡す', async () => {
      const user = userEvent.setup();
      const { props } = renderForm();

      await user.type(screen.getByLabelText('よみ（ひらがな）'), 'ヤ');

      expect(props.onFieldChange).toHaveBeenCalledWith('nameKana', 'や');
    });

    test('ひらがなはそのまま onFieldChange に渡す', async () => {
      const user = userEvent.setup();
      const { props } = renderForm();

      await user.type(screen.getByLabelText('よみ（ひらがな）'), 'や');

      expect(props.onFieldChange).toHaveBeenCalledWith('nameKana', 'や');
    });

    test.each([
      ['ひらがな', 'やまだ'],
      ['長音符', 'おーの'],
      ['小書き・ゔ・ゕゖ', 'ぁぃぅぇぉっゃゅょゎゔゕゖ'],
      ['踊り字', 'さゝき'],
      ['前後の半角空白', ' やまだ '],
      ['前後の全角空白', '　やまだ　'],
    ])('%s なら警告を出さず，送信ボタンを押せる', (_label, nameKana) => {
      renderWithKana(nameKana);

      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '登録' })).toBeEnabled();
    });

    test.each([
      ['カタカナ', 'ヤマダ'],
      ['英字', 'yamada'],
      ['漢字', '山田'],
      ['半角カナ', 'ﾔﾏﾀﾞ'],
      ['途中の空白', 'やま だ'],
      ['中黒「・」', 'やまだ・たろう'],
      ['数字', 'やまだ1'],
    ])('%s を含むと警告を出し，送信ボタンを押せない', (_label, nameKana) => {
      renderWithKana(nameKana);

      expect(screen.getByText(WARNING)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '登録' })).toBeDisabled();
    });

    test('空のときは警告を出さない', () => {
      renderWithKana('');

      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });

    test('IME 変換中はカタカナを変換せず，変換中は警告も出さない．確定時にひらがなに変換する', () => {
      const onFieldChange = vi.fn();
      const { rerender, props } = renderForm({ onFieldChange });
      const input = screen.getByLabelText('よみ（ひらがな）');

      fireEvent.compositionStart(input);
      fireEvent.change(input, { target: { value: 'ヤマ' } });
      expect(onFieldChange).toHaveBeenLastCalledWith('nameKana', 'ヤマ');

      // 変換中に親から変換前の値が渡っても警告は出ない
      rerender(<PlayerForm {...props} formData={{ ...defaultFormData, name: '山田', nameKana: 'ヤマ' }} />);
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();

      fireEvent.compositionEnd(input, { target: { value: 'ヤマ' } });
      expect(onFieldChange).toHaveBeenLastCalledWith('nameKana', 'やま');
    });
  });
});

/** 仕様（Issue #258）: ぶつかった欄のそばに，保存済みの値を画面の表記で出す */
describe('PlayerForm の共同編集の表示', () => {
  function renderSharing(conflicts: Partial<PlayerFormData>, formData: Partial<PlayerFormData> = {}) {
    return renderForm({
      formData: { ...defaultFormData, ...formData },
      sharing: {
        typingLabel: () => null,
        conflictValue: (field) => conflicts[field],
        compositionHandlers: () => ({ onCompositionStart: vi.fn(), onCompositionEnd: vi.fn() }),
        isGuestRemovedByOthers: false,
      },
    });
  }

  test.each<[string, Partial<PlayerFormData>, string]>([
    ['名前', { name: '鈴木' }, '鈴木'],
    ['級', { rank: 'A' }, 'A級'],
    ['区分', { gradeOptionId: 'g2' }, '中高生'],
    ['区分（未設定）', { gradeOptionId: '' }, '未設定'],
    ['区分（一覧に無い）', { gradeOptionId: 'gone' }, '削除された区分'],
    ['ゲスト', { isGuest: true }, 'ゲスト選手'],
    ['ゲスト（外された）', { isGuest: false }, 'ゲストではない'],
    ['アクティブ', { isActive: true }, 'アクティブ'],
    ['アクティブ（外された）', { isActive: false }, 'アクティブではない'],
  ])('%s の保存済みの値を出す', (_label, conflicts, text) => {
    renderSharing(conflicts);
    expect(screen.getAllByText(/^保存済みの内容:/).map((el) => el.textContent)).toEqual([`保存済みの内容: ${text}`]);
  });

  test('ゲストの会名が消されていたら（空欄）と出す', () => {
    renderSharing({ guestOrgName: '' }, { isGuest: true, guestOrgName: 'B会' });
    expect(screen.getByText('保存済みの内容: （空欄）')).toBeInTheDocument();
  });

  test('ほかの人がゲストから外して会名の欄が残っている間は，会名が上限を超えていれば送信ボタンを押せない', () => {
    renderForm({
      formData: { ...defaultFormData, name: '山田', nameKana: 'やまだ', guestOrgName: 'あ'.repeat(GUEST_ORG_NAME_MAX_LENGTH + 1) },
      sharing: {
        typingLabel: () => null,
        conflictValue: () => undefined,
        compositionHandlers: () => ({ onCompositionStart: vi.fn(), onCompositionEnd: vi.fn() }),
        isGuestRemovedByOthers: true,
      },
    });

    expect(screen.getByLabelText('所属かるた会名')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '登録' })).toBeDisabled();
  });

  test('共有しない（選手の追加）ときは，状態の表示を出さない', () => {
    renderForm();
    expect(screen.queryByText(/保存済みの内容|入力中/)).not.toBeInTheDocument();
  });
});
