import { ROUTES } from '@personal/constants/routes';

/** プライバシーポリシーへのリンク．圏外で押しても表示中の成績が消えないよう，別のタブで開く */
export function PrivacyLink() {
  return (
    <a
      href={ROUTES.privacy}
      target="_blank"
      rel="noopener"
      className="inline-flex min-h-11 items-center px-3 text-gray-600 underline"
    >
      プライバシーポリシー
    </a>
  );
}
