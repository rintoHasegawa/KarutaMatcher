/**
 * サーバーの時刻の見積もり．入力途中の共有で，画面を開き直しても番号が前より小さくならないようにするために使う
 * （端末の時計は端末ごとにずれるため使わない）．
 * モジュール変数で持つのは，フックではない apiFetch から更新するため
 */
let offsetMs: number | null = null;

/** API の応答の Date ヘッダーから見積もりを更新する（ヘッダーが無ければ何もしない） */
export function noteServerTime(res: Response | undefined): void {
  const time = Date.parse(res?.headers?.get?.('date') ?? '');
  if (Number.isNaN(time)) return;
  // Date は秒未満が切り捨てられ，届くまでの時間もあるため，見積もりは必ず実際より遅い．一番進んだものを採る
  const offset = time - performance.now();
  if (offsetMs === null || offset > offsetMs) offsetMs = offset;
}

/** 今のサーバーの時刻（ミリ秒）の見積もり．まだ応答を受け取っていなければ 0 */
export function estimateServerTime(): number {
  return offsetMs === null ? 0 : Math.floor(offsetMs + performance.now());
}
