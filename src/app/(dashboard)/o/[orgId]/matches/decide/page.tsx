import { redirect } from 'next/navigation';

import { orgPath } from '@/constants/org';

/** 以前の「対戦を決める」画面の URL（ブックマーク等）．参加者の選択と 1 つの画面にまとめたため，そこへ移す */
export default async function MatchDecidePage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  redirect(orgPath(orgId, '/matches'));
}
