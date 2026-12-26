'use client';

import type { AnchorHTMLAttributes, MouseEvent } from 'react';

import { useNavigation } from '@personal/contexts/navigation-context';

type ScreenLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'> & {
  href: string;
};

/** アプリの中の画面へのリンク（通信せずに切り替える．新しいタブで開く操作は普通のリンクのまま） */
export function ScreenLink({ href, ...props }: ScreenLinkProps) {
  const { navigate } = useNavigation();

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(href);
  }

  return <a href={href} onClick={handleClick} {...props} />;
}
