'use client';

import { useState } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ORGANIZATIONS_PATH } from '@/constants/org';
import { PRIVACY_POLICY_PATH } from '@/constants/privacy';
import { describeScopes } from '@/lib/mcp/oauth-consent';
import { formatJstDateTime } from '@/utils/jst-time';

import { useOAuthGrants } from '../hooks/use-oauth-grants';

const UNNAMED_CLIENT = '（名前なし）';

/**
 * AI 連携の管理画面（同意画面で許可した AI クライアントの一覧と解除）。
 * クライアント名・URL はクライアント自身が登録した値なので，同意画面と同じくリンクにせず文字として出す
 */
export function AiConnectionsView() {
  const { grants, loading, error, actionError, revokingId, revoke } = useOAuthGrants();
  const [revokeTarget, setRevokeTarget] = useState<{ clientId: string; name: string } | null>(
    null,
  );

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    await revoke(target.clientId);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-bold">AI 連携</h1>
        <Link href={ORGANIZATIONS_PATH} className="text-xs text-gray-500 hover:text-gray-700">
          かるた会一覧へ戻る
        </Link>
      </div>

      <div className="space-y-2 text-sm text-gray-700">
        <p>
          AI クライアント（Claude・ChatGPT など）に、あなたが所属するかるた会のデータの読み取りを許可した一覧です。使わなくなった連携は解除してください。
        </p>
        <p className="text-gray-600">
          解除すると、その AI クライアントは AI 連携のツールをすぐに使えなくなり、新しく接続することもできなくなります。ただし、解除する前に発行された接続の情報を使ってデータベースの API を直接呼び出された場合は、解除後も最長 1 時間ほど読み取れることがあります。
        </p>
        <p className="text-gray-600">
          AI に渡るデータの扱いは
          <Link href={PRIVACY_POLICY_PATH} className="mx-1 underline hover:text-gray-900">
            プライバシーポリシー
          </Link>
          を確かめてください。
        </p>
      </div>

      {actionError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {actionError}
        </p>
      )}

      {loading && grants.length === 0 ? (
        <p className="text-sm text-gray-500">読み込み中...</p>
      ) : error ? (
        <p role="alert" className="rounded bg-red-50 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      ) : grants.length === 0 ? (
        <p className="rounded bg-gray-50 px-4 py-6 text-center text-sm text-gray-600">
          許可している AI クライアントはありません。
        </p>
      ) : (
        <ul className="divide-y rounded border border-gray-200">
          {grants.map((grant) => {
            const name = grant.client.name || UNNAMED_CLIENT;
            const scopes = describeScopes(grant.scopes.join(' '));
            return (
              <li key={grant.client.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="break-all font-medium text-gray-900">{name}</p>
                  {grant.client.uri && (
                    <p className="break-all text-xs text-gray-500">{grant.client.uri}</p>
                  )}
                  <p className="text-xs text-gray-500">
                    許可した日時: {formatJstDateTime(grant.granted_at)}
                  </p>
                  <p className="text-xs text-gray-500">
                    許可した情報: {scopes.length > 0 ? scopes.map((s) => s.description).join('、') : 'なし'}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => setRevokeTarget({ clientId: grant.client.id, name })}
                  disabled={revokingId !== null}
                  className="shrink-0"
                >
                  {revokingId === grant.client.id ? '解除中...' : '解除'}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={revokeTarget !== null}
        title="AI 連携を解除"
        message={`「${revokeTarget?.name ?? ''}」との連携を解除します。再び使うには、AI クライアントからもう一度接続して許可し直してください。`}
        confirmLabel="解除"
        onConfirm={handleRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
