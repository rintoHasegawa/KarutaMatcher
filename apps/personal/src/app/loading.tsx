/** 記録を読み込んでいる間の画面 */
export default function Loading() {
  return (
    <p role="status" className="flex flex-1 items-center justify-center p-8 text-sm text-gray-500">
      読み込み中...
    </p>
  );
}
