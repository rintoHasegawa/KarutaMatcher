import type { ReactNode } from 'react';

type ErrorAlertProps = {
  /** 余白等の追加のクラス */
  className?: string;
  children: ReactNode;
};

const BASE_CLASS = 'rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700';

/** 操作の失敗を伝える赤枠のメッセージ（出たときに読み上げる） */
export function ErrorAlert({ className, children }: ErrorAlertProps) {
  return (
    <p role="alert" className={className ? `${className} ${BASE_CLASS}` : BASE_CLASS}>
      {children}
    </p>
  );
}
