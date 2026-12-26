import { LogoutButton } from './LogoutButton';
import { PageHeader } from './PageHeader';
import { ReloadButton } from './ReloadButton';

/** どのかるた会でも選手と結びついていない人への案内 */
export function NotLinkedNotice({ clubNames }: { clubNames: string[] }) {
  const isMember = clubNames.length > 0;
  return (
    <>
      <PageHeader />
      <main className="mx-auto w-full max-w-md space-y-4 px-4 py-10 text-sm leading-6 text-gray-700">
        <h1 className="text-xl font-bold text-gray-900">
          {isMember ? 'あと少しで成績を見られます' : 'かるた会にまだ参加していません'}
        </h1>
        {isMember ? (
          <>
            <p>
              このアカウントが、かるた会のどの選手なのかがまだ設定されていません。かるた会のマスターに、次のことを頼んでください。
            </p>
            <p className="rounded-lg border border-gray-200 bg-surface p-4 font-medium text-gray-900">
              KarutaMatcher
              の「メンバー」画面で、自分のアカウントの「選手」に自分の名前を設定してもらう
            </p>
            <div>
              <p>参加しているかるた会</p>
              <ul className="mt-1 list-disc pl-6">
                {clubNames.map((name, index) => (
                  <li key={index}>{name}</li>
                ))}
              </ul>
            </div>
          </>
        ) : (
          <p>
            かるた会のマスターに、このアカウントのメールアドレスを KarutaMatcher
            の「メンバー」画面で招待し、自分の選手を設定してもらってください。別の Google
            アカウントで参加しているときは、ログアウトしてから、そのアカウントでログインし直してください。
          </p>
        )}
        <ReloadButton label="設定してもらったので確認する" pendingLabel="確認しています..." />
        <LogoutButton />
      </main>
    </>
  );
}
