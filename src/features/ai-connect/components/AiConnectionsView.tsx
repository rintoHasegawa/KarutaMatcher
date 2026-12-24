'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { OAuthGrant } from '@supabase/supabase-js';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ORGANIZATIONS_PATH } from '@/constants/org';
import { PRIVACY_POLICY_PATH } from '@/constants/privacy';
import { describeScopes } from '@/lib/mcp/oauth-consent';
import { formatJstDateTime } from '@/utils/jst-time';

import { useOAuthGrants } from '../hooks/use-oauth-grants';
import { useWritePermissions } from '../hooks/use-write-permissions';

const UNNAMED_CLIENT = '（名前なし）';

/** 確認ダイアログの対象の連携 */
type DialogTarget = { clientId: string; name: string };

/**
 * AI 連携の管理画面（同意画面で許可した AI クライアントの一覧・書き込みの許可・解除）。
 * クライアント名・URL はクライアント自身が登録した値なので，同意画面と同じくリンクにせず文字として出す
 */
export function AiConnectionsView() {
  const { grants, loading, error, actionError, revokingId, revoke } = useOAuthGrants();
  const [revokeTarget, setRevokeTarget] = useState<DialogTarget | null>(null);
  const writePermissions = useWritePermissions();
  // 書き込みの許可を ON にする確認の対象
  const [allowTarget, setAllowTarget] = useState<DialogTarget | null>(null);

  const handleAllowWrite = async () => {
    if (!allowTarget) return;
    const target = allowTarget;
    setAllowTarget(null);
    await writePermissions.setAllowed(target.clientId, true);
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    if (await revoke(target.clientId)) await writePermissions.clear(target.clientId);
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
        <p>
          つないだ直後の AI は読み取りだけができます。「書き込みを許可」を ON にすると、その AI に頼んで、対戦結果の記録（勝者・枚数差・備考）、選手の登録・編集、対戦の組み合わせの下書きの作成ができるようになります。組み合わせは「対戦決定」の下書きに入るところまでで、確定・保存は人が画面で行います。書き込めるのは、あなたに編集の権限があるかるた会だけです。選手や対戦の削除、メンバーの管理、設定の変更はできません。
        </p>
        <p className="text-gray-600">
          AI が記録した結果と、登録・編集した選手は、あなたの操作として「変更履歴」に残り、マスターが元に戻せます。組み合わせの下書きは変更履歴に残らず、置き換えると元に戻せません。連携を解除してつなぎ直すと、「書き込みを許可」は OFF に戻ります。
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

      {writePermissions.actionError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {writePermissions.actionError}
        </p>
      )}

      {writePermissions.error && !error && grants.length > 0 && (
        <p role="alert" className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">
          {writePermissions.error}
        </p>
      )}

      {loading && grants.length === 0 ? (
        <p className="text-sm text-gray-500">読み込み中...</p>
      ) : error ? (
        <p role="alert" className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : grants.length === 0 ? (
        <p className="rounded bg-gray-50 px-4 py-6 text-center text-sm text-gray-600">
          許可している AI クライアントはありません。
        </p>
      ) : (
        <ul className="divide-y rounded border border-gray-200 bg-white">
          {grants.map((grant) => (
            <GrantRow
              key={grant.client.id}
              grant={grant}
              // 状態が分からない間は null（OFF と出すと，実際は書けるのに書けないと誤解させるため）
              canWrite={writePermissions.allowedClientIds?.includes(grant.client.id) ?? null}
              writePermissionFailed={writePermissions.error !== null}
              saving={writePermissions.savingId !== null}
              revokingId={revokingId}
              onAllowWrite={setAllowTarget}
              onDenyWrite={(clientId) => void writePermissions.setAllowed(clientId, false)}
              onRevoke={setRevokeTarget}
            />
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={allowTarget !== null}
        title="書き込みを許可"
        message={`「${allowTarget?.name ?? ''}」に、対戦結果の記録、選手の登録・編集、対戦の組み合わせの下書きの作成を許可します（対戦の確定・保存は AI にはできません）。あなたに編集の権限があるかるた会すべてが対象です。AI は頼んだ内容を取り違えることがあるので、書き込んだ後は内容を確かめてください。`}
        confirmLabel="許可する"
        confirmVariant="primary"
        onConfirm={handleAllowWrite}
        onCancel={() => setAllowTarget(null)}
      />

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

type GrantRowProps = {
  grant: OAuthGrant;
  /** 書き込みを許可しているか（分からない間は null） */
  canWrite: boolean | null;
  /** 書き込みの許可の状態を取得できなかったか */
  writePermissionFailed: boolean;
  /** いずれかの連携の書き込みの許可を変更中か */
  saving: boolean;
  /** 解除中のクライアント ID */
  revokingId: string | null;
  onAllowWrite: (target: DialogTarget) => void;
  onDenyWrite: (clientId: string) => void;
  onRevoke: (target: DialogTarget) => void;
};

/** 連携 1 件分の行（クライアントの情報・書き込みの許可・解除） */
function GrantRow({
  grant,
  canWrite,
  writePermissionFailed,
  saving,
  revokingId,
  onAllowWrite,
  onDenyWrite,
  onRevoke,
}: GrantRowProps) {
  const clientId = grant.client.id;
  const name = grant.client.name || UNNAMED_CLIENT;
  const scopes = describeScopes(grant.scopes.join(' '));

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 space-y-1">
        <p className="break-all font-medium text-gray-900">{name}</p>
        {grant.client.uri && <p className="break-all text-xs text-gray-500">{grant.client.uri}</p>}
        <p className="text-xs text-gray-500">許可した日時: {formatJstDateTime(grant.granted_at)}</p>
        <p className="text-xs text-gray-500">
          許可した情報: {scopes.length > 0 ? scopes.map((s) => s.description).join('、') : 'なし'}
        </p>
        {canWrite === null ? (
          <p className="py-1 text-sm text-gray-500">
            書き込みを許可: {writePermissionFailed ? '確認できません' : '確認中...'}
          </p>
        ) : (
          <WritePermissionSwitch
            clientName={name}
            checked={canWrite}
            // 変更中・解除中は切り替えさせない
            disabled={saving || revokingId !== null}
            onChange={(allowed) => {
              // ON は確かめてから，OFF（安全な側）はすぐに切り替える
              if (allowed) onAllowWrite({ clientId, name });
              else onDenyWrite(clientId);
            }}
          />
        )}
      </div>
      <Button
        variant="secondary"
        onClick={() => onRevoke({ clientId, name })}
        disabled={revokingId !== null}
        className="shrink-0"
      >
        {revokingId === clientId ? '解除中...' : '解除'}
      </Button>
    </li>
  );
}

type WritePermissionSwitchProps = {
  clientName: string;
  checked: boolean;
  disabled: boolean;
  onChange: (allowed: boolean) => void;
};

/** 連携ごとの「書き込みを許可」のスイッチ */
function WritePermissionSwitch({ clientName, checked, disabled, onChange }: WritePermissionSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={`${clientName} の書き込みを許可`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2 py-1 text-sm text-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        aria-hidden="true"
        className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${checked ? 'bg-blue-600' : 'bg-gray-300'}`}
      >
        <span className={`h-4 w-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-4' : ''}`} />
      </span>
      書き込みを許可: {checked ? 'ON' : 'OFF'}
    </button>
  );
}
