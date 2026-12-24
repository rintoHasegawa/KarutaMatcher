type ThrottledSender = {
  /** 送信を頼む．上限に達していれば，送れるようになったときに 1 回だけ送る */
  request: () => void;
  /** 待っている送信を取りやめる（送った回数は忘れない） */
  cancel: () => void;
};

/**
 * windowMs の間に max 回までしか送らない送信係を作る．
 * 上限を超えた分は 1 回にまとめて後で送るため，send は呼ばれた時点の最新の内容を送ること
 * @param send - 送る処理．送れる状態になく送らなかったときは false を返す（回数に数えない）
 */
export function createThrottledSender(
  send: () => boolean,
  { max, windowMs }: { max: number; windowMs: number },
): ThrottledSender {
  let sentAt: number[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  function request() {
    if (timer !== null) return;
    // 端末の時計が変わっても待ち時間が狂わないよう，Date.now() は使わない
    const now = performance.now();
    sentAt = sentAt.filter((at) => now - at < windowMs);
    if (sentAt.length < max) {
      if (send()) sentAt.push(now);
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      request();
    }, sentAt[0] + windowMs - now);
  }

  return {
    request,
    cancel: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
