import type { Metadata } from 'next';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { AttendanceAnswerView } from '@/features/attendance/components/AttendanceAnswerView';
import { isAnswerToken } from '@/lib/attendance/answer-token';
import { createAdminClient } from '@/lib/supabase/admin';
import { findAnswerLinkTarget, loadPublicAttendanceSheet } from '@/lib/supabase/attendance-app';

export const metadata: Metadata = {
  title: '出欠の回答 | KarutaMatcher',
  // 回答用 URL は知っている人だけが使う．検索エンジンに載せない
  robots: { index: false, follow: false, nocache: true },
  // URL にトークンが入るため，外部のリンク先へ Referer で渡さない
  referrer: 'no-referrer',
};

/**
 * 出欠の回答用ページ（ログイン不要．Issue #274）．
 * URL のトークンで出欠表を引き，かるた会名・出欠表の名前・候補・全員の回答・選手の名前だけを出す
 */
export default async function AttendanceAnswerPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  let sheet = null;
  if (isAnswerToken(token)) {
    const admin = createAdminClient();
    const { target, error } = await findAnswerLinkTarget(admin, token);
    if (error) {
      console.error('Failed to find attendance answer link:', error);
      throw new Error(ATTENDANCE_MESSAGES.detailFailed);
    }
    if (target) {
      const loaded = await loadPublicAttendanceSheet(admin, target);
      if (loaded.error) {
        console.error('Failed to load public attendance sheet:', loaded.error);
        throw new Error(ATTENDANCE_MESSAGES.detailFailed);
      }
      sheet = loaded.sheet;
    }
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8">
      {sheet ? (
        <AttendanceAnswerView token={token} initialSheet={sheet} />
      ) : (
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-gray-900">出欠の回答</h1>
          <p className="text-sm text-gray-700">{ATTENDANCE_MESSAGES.answerLinkNotFound}</p>
        </div>
      )}
    </main>
  );
}
