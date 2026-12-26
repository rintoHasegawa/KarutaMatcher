import type { Metadata } from 'next';
import Image from 'next/image';

import { ErrorAlert } from '@/components/ui/ErrorAlert';
import { GoogleLoginButton } from '@personal/components/GoogleLoginButton';
import { PrivacyLink } from '@personal/components/PrivacyLink';
import { APP_NAME } from '@personal/constants/app';

export const metadata: Metadata = { title: 'ログイン' };

/** ログイン画面（Google のみ） */
export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 pt-[calc(env(safe-area-inset-top)+2rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]">
      <Image src="/icon-192.png" alt="" width={72} height={72} className="mx-auto rounded-2xl" />
      <h1 className="mt-4 text-center text-2xl font-bold">{APP_NAME}</h1>
      <p className="mt-3 text-center text-sm leading-6 text-gray-600">
        かるた会の練習で記録された、
        <br />
        自分の対戦結果だけを見られるアプリです。
      </p>
      {error !== undefined && (
        <ErrorAlert className="mt-6">ログインできませんでした。もう一度お試しください。</ErrorAlert>
      )}
      <GoogleLoginButton />
      <p className="mt-4 text-center text-xs leading-5 text-gray-500">
        KarutaMatcher（かるた会のアプリ）と同じ Google アカウントでログインしてください。
      </p>
      <p className="mt-6 text-center text-sm">
        <PrivacyLink />
      </p>
    </main>
  );
}
