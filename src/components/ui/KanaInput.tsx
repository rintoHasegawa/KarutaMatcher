'use client';

import { useRef, type InputHTMLAttributes } from 'react';

import { Input } from '@/components/ui/Input';
import { toKatakana } from '@/utils/kana';

type KanaInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  label?: string;
  error?: string;
  hint?: string;
  softLimit?: number;
  value: string;
  onChange: (value: string) => void;
  /** IME入力中かどうかの変化を通知する */
  onComposingChange?: (composing: boolean) => void;
};

/** ひらがな入力を自動でカタカナに変換する Input コンポーネント（IME対応） */
export function KanaInput({ value, onChange, onComposingChange, ...props }: KanaInputProps) {
  const composingRef = useRef(false);

  return (
    <Input
      value={value}
      onCompositionStart={() => { composingRef.current = true; onComposingChange?.(true); }}
      onCompositionEnd={(e) => {
        composingRef.current = false;
        onComposingChange?.(false);
        onChange(toKatakana((e.target as HTMLInputElement).value));
      }}
      onChange={(e) => {
        if (composingRef.current) {
          onChange(e.target.value);
        } else {
          onChange(toKatakana(e.target.value));
        }
      }}
      {...props}
    />
  );
}
