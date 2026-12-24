import { useRef, useState } from 'react';

import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { HiraganaInput } from './HiraganaInput';

/**
 * 仕様（今回合意）: 選手の読み欄の入力部品．カタカナは自動でひらがなに変換する．
 * IME 変換中（compositionstart〜compositionend の間）は変換せず，確定時に変換する．
 * ひらがな・長音符・それ以外の文字（英字等）は書き換えない（警告は PlayerForm 側の責務）．
 */

/** 親が値を保持する通常の使い方を再現する */
function Controlled({ onChange, onComposingChange }: {
  onChange?: (v: string) => void;
  onComposingChange?: (c: boolean) => void;
}) {
  const [value, setValue] = useState('');
  return (
    <HiraganaInput
      id="kana"
      label="よみ"
      value={value}
      onChange={(v) => {
        setValue(v);
        onChange?.(v);
      }}
      onComposingChange={onComposingChange}
    />
  );
}

describe('HiraganaInput', () => {
  test('ラベル・value・placeholder 等の属性がそのまま反映される', () => {
    render(
      <HiraganaInput id="kana" label="よみ" value="やまだ" placeholder="ひらがなで入力" onChange={vi.fn()} />,
    );

    const input = screen.getByLabelText('よみ');
    expect(input).toHaveValue('やまだ');
    expect(input).toHaveAttribute('placeholder', 'ひらがなで入力');
  });

  test.each([
    ['カタカナ', 'ヤマダ', 'やまだ'],
    ['小書き・ヴ・ヵヶ', 'ァッャヮヴヵヶ', 'ぁっゃゎゔゕゖ'],
    ['踊り字', 'ヽヾ', 'ゝゞ'],
    ['長音符を含むカタカナ', 'オーノ', 'おーの'],
    ['ひらがな', 'やまだ', 'やまだ'],
    ['カタカナとひらがなの混在', 'ヤまダ', 'やまだ'],
  ])('%s を入力するとひらがなで表示・通知する', async (_label, typed, expected) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    await user.type(screen.getByLabelText('よみ'), typed);

    expect(screen.getByLabelText('よみ')).toHaveValue(expected);
    expect(onChange).toHaveBeenLastCalledWith(expected);
  });

  test('英字・漢字・半角カナはひらがなに書き換えない（そのまま通知する）', () => {
    const onChange = vi.fn();
    render(<HiraganaInput id="kana" label="よみ" value="" onChange={onChange} />);
    const input = screen.getByLabelText('よみ');

    fireEvent.change(input, { target: { value: 'yamada山田ﾔﾏﾀﾞ' } });

    expect(onChange).toHaveBeenLastCalledWith('yamada山田ﾔﾏﾀﾞ');
  });

  test('IME 変換中はカタカナを変換せず，確定時にひらがなに変換する', () => {
    const onChange = vi.fn();
    render(<HiraganaInput id="kana" label="よみ" value="" onChange={onChange} />);
    const input = screen.getByLabelText('よみ');

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'ヤマ' } });
    expect(onChange).toHaveBeenLastCalledWith('ヤマ');

    fireEvent.compositionEnd(input, { target: { value: 'ヤマダ' } });
    expect(onChange).toHaveBeenLastCalledWith('やまだ');
  });

  test('IME 確定後の入力は再び変換される', () => {
    const onChange = vi.fn();
    render(<HiraganaInput id="kana" label="よみ" value="" onChange={onChange} />);
    const input = screen.getByLabelText('よみ');

    fireEvent.compositionStart(input);
    fireEvent.compositionEnd(input, { target: { value: 'や' } });
    fireEvent.change(input, { target: { value: 'やマ' } });

    expect(onChange).toHaveBeenLastCalledWith('やま');
  });

  // 仕様（Issue #258）: 逆の順だと，変換中に親が差し替えた値を，入力欄に残っている古い値で上書きしてしまう
  test('変換の終了では，確定した値をひらがなにして onChange で伝えてから，終了を伝える', () => {
    const calls: unknown[] = [];
    render(
      <Controlled onChange={(v) => calls.push(['change', v])} onComposingChange={(c) => calls.push(['composing', c])} />,
    );
    const input = screen.getByLabelText('よみ');

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'ヤマ' } });
    fireEvent.compositionEnd(input);

    expect(calls).toEqual([
      ['composing', true],
      ['change', 'ヤマ'],
      ['change', 'やま'],
      ['composing', false],
    ]);
    expect(input).toHaveValue('やま');
  });

  /** 親が，変換中は変換前後の値だけを持ち，変換の終了時に，変わっていなければほかの人の値に差し替える */
  function SharedParent({ onCommit }: { onCommit: (v: string) => void }) {
    const [value, setValue] = useState('やまだ');
    const draft = useRef<string | null>(null);
    return (
      <HiraganaInput
        id="kana"
        label="よみ"
        value={value}
        onChange={(v) => {
          setValue(v);
          if (draft.current === null) onCommit(v);
          else draft.current = v;
        }}
        onComposingChange={(composing) => {
          if (composing) {
            draft.current = 'やまだ';
            return;
          }
          const typed = draft.current!;
          draft.current = null;
          if (typed === 'やまだ') setValue('すずき');
          else onCommit(typed);
        }}
      />
    );
  }

  test('変換を取り消すと，親が差し替えた値が出て，古い値を入力として伝えない', () => {
    const onCommit = vi.fn();
    render(<SharedParent onCommit={onCommit} />);
    const input = screen.getByLabelText('よみ');

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'やまだサ' } });
    fireEvent.change(input, { target: { value: 'やまだ' } });
    fireEvent.compositionEnd(input);

    expect(input).toHaveValue('すずき');
    expect(onCommit).not.toHaveBeenCalled();
  });

  test('変換を確定すると，ひらがなにした値が 1 回だけ入力になる', () => {
    const onCommit = vi.fn();
    render(<SharedParent onCommit={onCommit} />);
    const input = screen.getByLabelText('よみ');

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'サトウ' } });
    fireEvent.compositionEnd(input);

    expect(input).toHaveValue('さとう');
    expect(onCommit.mock.calls).toEqual([['さとう']]);
  });

  test('IME の開始・終了を onComposingChange で通知する', () => {
    const onComposingChange = vi.fn();
    render(<Controlled onComposingChange={onComposingChange} />);
    const input = screen.getByLabelText('よみ');

    fireEvent.compositionStart(input);
    expect(onComposingChange).toHaveBeenLastCalledWith(true);

    fireEvent.compositionEnd(input, { target: { value: '' } });
    expect(onComposingChange).toHaveBeenLastCalledWith(false);
  });
});
