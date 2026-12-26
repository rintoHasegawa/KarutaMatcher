import { SCREEN_POPSTATE_EVENT } from '@personal/constants/navigation';

/**
 * 端末の「戻る・進む」を，画面の切り替え（NavigationProvider）が引き受けたときは Next.js に渡さない．
 * 渡すと，再読み込みより前の履歴へ戻ったときにサーバーと通信し，圏外では表示中の成績が消える．
 * window の popstate は，capture を付けても登録した順に届く．Next.js より先に登録できるのは，
 * 画面の準備（ハイドレーション）より前に動くこのファイルだけなので，ここで受け取る
 */
window.addEventListener('popstate', (event) => {
  const isUnhandled = window.dispatchEvent(
    new CustomEvent(SCREEN_POPSTATE_EVENT, { detail: event.state, cancelable: true }),
  );
  if (!isUnhandled) event.stopImmediatePropagation();
});
