import { FORM_SHARE_AHEAD_MARGIN_MS, FORM_SHARE_MAX_AHEAD_MS } from '@/constants/realtime';

/**
 * この画面が付ける番号の時計
 * @param now - サーバーの時刻の見積もり
 */
export function createStampClock(now: () => number) {
  let clock = 0;

  /**
   * 受け取る番号の上限．端末の時計は，サーバーの時刻の見積もりがまだ無い・止まっている（端末のスリープ中）ときに，
   * ほかの人の正しい番号まで断らないために見る（番号を付けるのには使わない）
   */
  const limit = () => Math.max(now(), Date.now()) + FORM_SHARE_MAX_AHEAD_MS;

  return {
    limit,

    /** ほかの画面の番号を見た（以後は，それより大きい番号を付ける） */
    witness(n: number) {
      clock = Math.max(clock, n);
    },

    /**
     * 次に付ける番号を決める
     * @param last - その欄で見たことのある最大の番号
     * @returns isNearLimit は，上限のそばの番号のため相手に断られうるか（後で送り直す）
     */
    next(last: number): { n: number; isNearLimit: boolean } {
      const safeLimit = limit() - FORM_SHARE_AHEAD_MARGIN_MS;
      const lowest = Math.max(last + 1, now());
      const n = Math.max(clock + 1, lowest);
      if (n <= safeLimit) {
        clock = n;
        return { n, isNearLimit: false };
      }
      // 上限のそばの番号が届いた後．続きの番号は相手に断られうるため，その欄で新しいと分かる最小の番号にする
      return { n: lowest, isNearLimit: lowest > safeLimit };
    },
  };
}
