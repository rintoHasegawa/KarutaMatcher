import { NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/admin';
import { authenticate } from '@/lib/auth/authenticate';
import { WRITE_ROLES } from '@/lib/auth/session';

/** Undo の対象にできるテーブル（いずれも org_id を持つ） */
const ALLOWED_TABLES = ['players', 'matches', 'match_rests'] as const;
type AllowedTable = (typeof ALLOWED_TABLES)[number];

/** old_data が JSON オブジェクトなら Record として返す（配列・スカラーは対象外） */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** 直近の変更を取り消す */
export async function POST() {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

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
  if (!ALLOWED_TABLES.includes(table_name as AllowedTable)) {
    return NextResponse.json({ error: 'この変更は取り消しできません' }, { status: 400 });
  }

  const tableName = table_name as AllowedTable;
  let undoError: string | null = null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const table = () => admin.from(tableName) as any;

  // audit_log の record_id / old_data は「同じ org のメンバーが書いた」ことしか保証されない。
  // service role は RLS をバイパスするため，対象行が本当に自分の org のものかを
  // ここで検証しないと，他 org の行の UUID を指すログで他 org のデータを改竄できる。
  const belongsToSession = async (): Promise<boolean> => {
    const { data } = await table().select('org_id').eq('id', record_id).maybeSingle();
    return data?.org_id === session.orgId;
  };

  // old_data に他 org の org_id が混ざっていると，復元と称して行を他 org へ移送できる
  const oldRecord = asRecord(old_data);
  if (oldRecord && typeof oldRecord.org_id === 'string' && oldRecord.org_id !== session.orgId) {
    return NextResponse.json({ error: 'この変更は取り消しできません' }, { status: 403 });
  }

  if (action === 'INSERT') {
    if (!(await belongsToSession())) {
      return NextResponse.json({ error: '取り消し可能な変更がありません' }, { status: 404 });
    }
    // org_id 条件は多層防御（上の検証との間に割り込まれても他 org を消さない）
    const { error } = await table().delete().eq('id', record_id).eq('org_id', session.orgId);
    if (error) undoError = error.message;
  } else if (action === 'UPDATE' && oldRecord) {
    if (!(await belongsToSession())) {
      return NextResponse.json({ error: '取り消し可能な変更がありません' }, { status: 404 });
    }
    const { error } = await table()
      .update(oldRecord)
      .eq('id', record_id)
      .eq('org_id', session.orgId);
    if (error) undoError = error.message;
  } else if (action === 'DELETE' && oldRecord) {
    // 復元先は必ず自分の org に固定する（old_data に org_id が無い場合も含む）
    const { error } = await table().insert({ ...oldRecord, org_id: session.orgId });
    if (error) undoError = error.message;
  } else {
    return NextResponse.json({ error: 'この変更は取り消しできません' }, { status: 400 });
  }

  if (undoError) {
    return NextResponse.json({ error: '取り消しに失敗しました' }, { status: 500 });
  }

  // 使用済みの audit_log を削除する（Undo は 1 回限り）。
  // audit_logs にはクライアント向けの DELETE ポリシーが無く，RLS 適用クライアントでは
  // 0 行削除・エラー無しで握り潰されて Undo が何度でも再実行できてしまうため，
  // service role で削除し結果を検証する。
  const { data: consumed, error: consumeError } = await admin
    .from('audit_logs')
    .delete()
    .eq('id', log.id)
    .eq('org_id', session.orgId)
    .select('id');

  if (consumeError || !consumed || consumed.length === 0) {
    console.error('Failed to consume audit log:', consumeError ?? 'no rows deleted');
  }

  return NextResponse.json({ success: true });
}
