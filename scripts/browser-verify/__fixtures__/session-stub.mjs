// run.test.mjs 用の session.mjs スタブ（Supabase へ接続しない）．
// run.mjs は cleanupVerifyData だけを使う．
export async function cleanupVerifyData() {
  return { players: 0, organizations: 0 };
}
