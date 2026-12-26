import { LogoutButton } from './LogoutButton';
import { PageHeader } from './PageHeader';
import { ReloadButton } from './ReloadButton';

/** 記録を読み込めなかったときの画面（一部だけの数字は出さない） */
export function LoadErrorNotice() {
  return (
    <>
      <PageHeader />
      <main className="mx-auto w-full max-w-md space-y-4 px-4 py-10">
        <h1 className="text-xl font-bold">成績を読み込めませんでした</h1>
        <p role="alert" className="text-sm leading-6 text-gray-600">
          通信の状態を確認して、もう一度お試しください。続くときは、時間をおいて開き直してください。
        </p>
        <ReloadButton label="もう一度読み込む" pendingLabel="読み込み中..." />
        <LogoutButton />
      </main>
    </>
  );
}
