'use client';

import { useRef, type InputHTMLAttributes } from 'react';

import { Input } from '@/components/ui/Input';
import { toHiragana } from '@/utils/kana';

type HiraganaInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  label?: string;
  error?: string;
  hint?: string;
  softLimit?: number;
  value: string;
  onChange: (value: string) => void;
  /** IME入力中かどうかの変化を通知する（終了は，確定した値を onChange で伝えた後に通知する） */
  onComposingChange?: (composing: boolean) => void;
};

/**
 * カタカナ入力を自動でひらがなに変換する Input コンポーネント（選手の読み欄用．IME対応）
 * IME の変換中は確定前の文字を書き換えないよう変換せず，確定時にまとめて変換する
 */
export function HiraganaInput({ value, onChange, onComposingChange, ...props }: HiraganaInputProps) {
  const composingRef = useRef(false);

  return (
    <Input
      value={value}
      onCompositionStart={() => { composingRef.current = true; onComposingChange?.(true); }}
      onCompositionEnd={(e) => {
        composingRef.current = false;
        // 確定した値を伝えてから，変換の終了を伝える．逆にすると，変換を取り消したときに，変換中に親が差し替えた値を
        // 入力欄に残っている古い値で上書きしてしまう（ほかの人の保存を元に戻す．Issue #258）
        onChange(toHiragana((e.target as HTMLInputElement).value));
        onComposingChange?.(false);
      }}
      onChange={(e) => {
        if (composingRef.current) {
          onChange(e.target.value);
        } else {
          onChange(toHiragana(e.target.value));
        }
      }}
      {...props}
    />
  );
}
