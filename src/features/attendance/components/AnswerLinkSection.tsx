'use client';

import { Button } from '@/components/ui/Button';

type AnswerLinkSectionProps = {
  /** 回答用 URL のパス（発行していない・受け取れないときは null） */
  answerPath: string | null | undefined;
  busy: boolean;
  /** URL の発行・作り直しができる（master 以上） */
  canManage: boolean;
  /** 「コピーしました」を出すか */
  copied: boolean;
  onCopiedChange: (copied: boolean) => void;
  onIssue: () => void;
  onRegenerate: () => void;
};

/** 回答用 URL の表示・コピー・発行・作り直しの欄（作り直しの確認は呼び出し側で出す） */
export function AnswerLinkSection({
  answerPath,
  busy,
  canManage,
  copied,
  onCopiedChange,
  onIssue,
  onRegenerate,
}: AnswerLinkSectionProps) {
  // 画面を開いている端末のオリジンで URL を作る（staging・本番・ローカルで同じ表示になる）
  const answerUrl = answerPath && typeof window !== 'undefined' ? `${window.location.origin}${answerPath}` : null;

  const copy = async () => {
    if (!answerUrl) return;
    try {
      await navigator.clipboard.writeText(answerUrl);
      onCopiedChange(true);
    } catch {
      // クリップボードが使えない端末では，表示した URL を手で選んでコピーしてもらう
      onCopiedChange(false);
    }
  };

  return (
    <>
      {answerUrl && (
        <section className="rounded-lg border border-blue-200 bg-blue-50 p-4">
          <h2 className="text-sm font-semibold text-blue-900">回答用 URL</h2>
          <p className="mt-1 text-xs text-blue-900">
            LINE 等で共有してください。URL を知っている人は、ログインせずに名前を入力して回答でき、全員の回答を見られます。
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={answerUrl}
              aria-label="回答用 URL"
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-md border border-blue-200 bg-white px-3 py-2 text-sm"
            />
            <Button type="button" variant="secondary" onClick={copy}>
              {copied ? 'コピーしました' : 'コピー'}
            </Button>
            <a
              href={answerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md px-3 py-2 text-sm text-blue-600 hover:bg-blue-100"
            >
              開く
            </a>
            {canManage && (
              <Button type="button" variant="ghost" onClick={onRegenerate} disabled={busy}>
                URL を作り直す
              </Button>
            )}
          </div>
        </section>
      )}
      {!answerPath && canManage && (
        <section className="rounded-lg border border-gray-200 bg-white p-4 text-sm">
          <p className="text-gray-700">回答用 URL がまだありません。</p>
          <Button type="button" className="mt-2" onClick={onIssue} disabled={busy}>
            回答用 URL を発行
          </Button>
        </section>
      )}
    </>
  );
}
