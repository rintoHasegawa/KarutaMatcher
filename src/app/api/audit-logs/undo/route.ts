import { NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';

/** 直近の変更を取り消す */
export async function POST() {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  // 自分の直近 1 件の audit_log を取得（5 分以内）
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();

  const { data: log, error: logError } = await supabase
    .from('audit_logs')
    .select('*')
    .eq('user_id', session.userId)
    .eq('org_id', session.orgId)
    .gte('created_at', fiveMinutesAgo)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (logError || !log) {
    return NextResponse.json({ error: '取り消し可能な変更がありません' }, { status: 404 });
  }

  const { action, table_name, record_id, old_data } = log;

  // admin client を使って Undo 実行（テーブル名が動的なため型アサーションが必要）
  const admin = createAdminClient();

  // テーブル名のバリデーション
  const allowedTables = ['players', 'matches', 'match_rests'] as const;
  type AllowedTable = (typeof allowedTables)[number];

  if (!allowedTables.includes(table_name as AllowedTable)) {
    return NextResponse.json({ error: 'この変更は取り消しできません' }, { status: 400 });
  }

  const tableName = table_name as AllowedTable;
  let undoError: string | null = null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const table = admin.from(tableName) as any;

  if (action === 'INSERT') {
    const { error } = await table.delete().eq('id', record_id);
    if (error) undoError = error.message;
  } else if (action === 'UPDATE' && old_data) {
    const { error } = await table.update(old_data).eq('id', record_id);
    if (error) undoError = error.message;
  } else if (action === 'DELETE' && old_data) {
    const { error } = await table.insert(old_data);
    if (error) undoError = error.message;
  } else {
    return NextResponse.json({ error: 'この変更は取り消しできません' }, { status: 400 });
  }

  if (undoError) {
    return NextResponse.json({ error: '取り消しに失敗しました' }, { status: 500 });
  }

  // 使用済みの audit_log を削除
  await supabase.from('audit_logs').delete().eq('id', log.id);

  return NextResponse.json({ success: true });
}
