import Link from 'next/link';

import { Button } from '@/components/ui/Button';
import { HELP_PATH } from '@/constants/help';
import {
  AI_CONNECTIONS_PATH,
  OAUTH_AUTHORIZATION_ID_PARAM,
  OAUTH_CONSENT_DECISION_PATH,
} from '@/constants/mcp';
import { PRIVACY_POLICY_PATH } from '@/constants/privacy';
import { describeScopes } from '@/lib/mcp/oauth-consent';

type OAuthConsentViewProps = {
  authorizationId: string;
  clientName: string;
  /** クライアントが登録した Web サイトの URL（任意．リンクにはしない） */
  clientUri: string;
  redirectUri: string;
  /** 要求スコープ（空白区切り） */
  scope: string;
  /** ログイン中のユーザーのメールアドレス */
  userEmail: string;
};

/**
 * AI クライアントの接続の同意画面（クライアント名・戻り先・要求スコープ・AI に渡る範囲を示し，許可・拒否を送る）。
 * 動的クライアント登録ではどのクライアントでも登録できるため，利用者が「自分がつなごうとしている AI か」を
 * 確かめられるよう，クライアントが名乗る名前に加えて戻り先の URL を必ず表示する（TECH_01「同意画面」）。
 * クライアントの URL はクライアント自身が登録した値なので，リンクにせず文字として出す
 */
export function OAuthConsentView({
  authorizationId,
  clientName,
  clientUri,
  redirectUri,
  scope,
  userEmail,
}: OAuthConsentViewProps) {
  const scopes = describeScopes(scope);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">AI クライアントの接続</h1>
        <p className="mt-2 text-sm text-gray-700">
          次の AI クライアントが、あなたの KarutaMatcher のデータを読み取る許可を求めています。
          自分で接続しようとしている AI かどうかを確かめてください。
        </p>
      </div>

      <dl className="space-y-3 rounded border border-gray-200 bg-white p-4 text-sm">
        <div>
          <dt className="font-medium text-gray-500">クライアント名</dt>
          <dd className="mt-1 break-all text-gray-900">{clientName || '（名前なし）'}</dd>
        </div>
        {clientUri && (
          <div>
            <dt className="font-medium text-gray-500">クライアントの Web サイト（クライアントの申告）</dt>
            <dd className="mt-1 break-all text-gray-900">{clientUri}</dd>
          </div>
        )}
        <div>
          <dt className="font-medium text-gray-500">許可した後の戻り先</dt>
          <dd className="mt-1 break-all font-mono text-gray-900">{redirectUri}</dd>
        </div>
        <div>
          <dt className="font-medium text-gray-500">要求されている情報</dt>
          <dd className="mt-1 text-gray-900">
            {scopes.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5">
                {scopes.map((s) => (
                  <li key={s.scope}>{s.description}</li>
                ))}
              </ul>
            ) : (
              'なし'
            )}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-gray-500">ログイン中のアカウント</dt>
          <dd className="mt-1 break-all text-gray-900">{userEmail}</dd>
        </div>
      </dl>

      <div className="space-y-2 text-sm text-gray-700">
        <h2 className="font-bold text-gray-900">AI が読み取れる範囲</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            あなたが所属するかるた会の、あなたの権限で見られるデータ（かるた会の名前とあなたの権限、選手の名前・ふりがな・級・区分、対戦の記録、成績、「対戦決定」で決めている途中の組み合わせ・参加者・対戦希望）
          </li>
          <li>
            つないだ直後の AI は、データを読み取るだけで、登録・変更・削除はできません。後から「AI 連携」画面で許可すると、対戦結果の記録と選手の登録・編集、対戦の組み合わせの下書きの作成を頼めるようになります（対戦の確定・保存は人が画面で行います）
          </li>
          <li>
            読み取ったデータ（選手の名前や対戦の結果を含む）は、AI クライアントを提供する外部のサービスに送られます
          </li>
        </ul>
        <p>
          詳しくは
          <Link href={PRIVACY_POLICY_PATH} className="mx-1 underline hover:text-gray-900">
            プライバシーポリシー
          </Link>
          と
          <Link href={HELP_PATH} className="mx-1 underline hover:text-gray-900">
            使い方ガイド
          </Link>
          を確かめてください。
        </p>
        <p>
          許可した AI はいつでも
          <Link href={AI_CONNECTIONS_PATH} className="mx-1 underline hover:text-gray-900">
            「AI 連携」画面
          </Link>
          から解除できます。
        </p>
      </div>

      <form method="post" action={OAUTH_CONSENT_DECISION_PATH} className="flex gap-3">
        <input type="hidden" name={OAUTH_AUTHORIZATION_ID_PARAM} value={authorizationId} />
        <Button type="submit" name="decision" value="deny" variant="secondary" className="flex-1">
          拒否する
        </Button>
        <Button type="submit" name="decision" value="approve" className="flex-1">
          許可する
        </Button>
      </form>
    </div>
  );
}

/** 同意画面で認可リクエストを扱えないときの案内 */
export function OAuthConsentMessage({ message }: { message: string }) {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">AI クライアントの接続</h1>
      <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p>
    </div>
  );
}
