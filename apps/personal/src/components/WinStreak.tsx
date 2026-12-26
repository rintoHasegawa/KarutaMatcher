/** 「3連勝中」の表示（1 勝だけなら出さない） */
export function WinStreak({ count }: { count: number }) {
  if (count < 2) return null;
  return (
    <>
      {' '}
      <strong className="ml-1 text-win">{count}連勝中</strong>
    </>
  );
}
