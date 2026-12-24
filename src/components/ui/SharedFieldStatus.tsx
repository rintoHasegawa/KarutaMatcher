type SharedFieldStatusProps = {
  /** 「○○さんが入力中」（いなければ null） */
  typing?: string | null;
  /** 保存がぶつかったときの，今の保存済みの内容（ぶつかっていなければ null） */
  conflict?: string | null;
};

/** 入力欄のそばに出す，共同編集の状態（ほかの人が入力中・保存済みの内容とぶつかった） */
export function SharedFieldStatus({ typing, conflict }: SharedFieldStatusProps) {
  if (!typing && !conflict) return null;
  return (
    <>
      {conflict && (
        <p className="mt-1 text-xs wrap-anywhere text-red-700">保存済みの内容: {conflict}</p>
      )}
      {typing && <p className="mt-1 text-xs text-blue-700">{typing}</p>}
    </>
  );
}
