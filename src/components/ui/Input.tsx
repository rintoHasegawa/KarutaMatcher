'use client';

import { type InputHTMLAttributes } from 'react';

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  error?: string;
  /** 説明テキスト（入力欄の下に表示） */
  hint?: string;
  /** ソフトリミット（超過で警告表示、ハードリミットは2倍） */
  softLimit?: number;
};

/** ラベル・エラー・ヒント・文字数制限警告付きテキスト入力コンポーネント */
export function Input({ label, error, hint, softLimit, id, className = '', value, maxLength, ...props }: InputProps) {
  const currentLength = typeof value === 'string' ? value.length : 0;
  const isOverLimit = softLimit !== undefined && currentLength > softLimit;
  const effectiveMaxLength = maxLength ?? (softLimit ? softLimit * 2 : undefined);

  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={id} className="text-sm font-medium text-gray-700">
          {label}
        </label>
      )}
      <input
        id={id}
        value={value}
        maxLength={effectiveMaxLength}
        className={`rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${
          error || isOverLimit ? 'border-red-500' : 'border-gray-300'
        } ${className}`}
        {...props}
      />
      {hint && <p className="text-xs text-gray-500">{hint}</p>}
      {isOverLimit && (
        <p className="text-xs text-amber-700">{softLimit}文字以内で入力してください</p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

/** 入力値がソフトリミットを超過しているか判定するヘルパー */
export function isOverSoftLimit(value: string, softLimit: number): boolean {
  return value.length > softLimit;
}
