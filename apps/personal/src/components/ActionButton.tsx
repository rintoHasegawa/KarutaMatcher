import type { ButtonHTMLAttributes } from 'react';

type ActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary';
};

const VARIANT_CLASSES = {
  primary: 'bg-accent-solid text-white hover:opacity-90',
  secondary: 'border border-gray-300 bg-surface text-gray-800 hover:bg-gray-50',
} as const;

/** 指で押しやすい高さ（48px）のボタン */
export function ActionButton({ variant = 'primary', className = '', ...props }: ActionButtonProps) {
  return (
    <button
      type="button"
      className={`flex min-h-12 items-center justify-center rounded-lg px-4 text-base font-medium disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${className}`}
      {...props}
    />
  );
}
