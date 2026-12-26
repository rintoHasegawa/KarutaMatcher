import type { Metadata } from 'next';

export const metadata: Metadata = { title: '相手との成績' };

/** 相手 1 人との成績の画面．URL の ID は，読み込み済みの自分の対戦から探すのに使うだけで，DB の問い合わせには使わない（中身は AppShell が出す） */
export default function Page() {
  return null;
}
