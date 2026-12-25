'use client';

import { useEffect, useState, type RefObject } from 'react';

type Fullscreen = {
  /** ブラウザの全画面表示を使えるか（使えなければ切り替えのボタンを出さない） */
  supported: boolean;
  isFullscreen: boolean;
  toggle: () => Promise<void>;
};

/**
 * 要素をブラウザの全画面表示（Fullscreen API）に切り替えるフック．
 * 対応しているかを描画中に調べるため，利用者の操作で開いた後など，ブラウザでだけ描画するコンポーネントで使う
 * @param ref - 全画面にする要素（`<dialog>` は仕様で全画面にできない）
 */
export function useFullscreen(ref: RefObject<HTMLElement | null>): Fullscreen {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    // Esc やブラウザの操作でも終わるため，押したボタンではなく実際の状態に合わせる
    const sync = () => setIsFullscreen(ref.current !== null && document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [ref]);

  const toggle = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await ref.current?.requestFullscreen();
    } catch {
      // ブラウザの設定等で断られることがある．大きな表示はそのまま使えるため，何もしない
    }
  };

  // 対応していないブラウザ（iPhone の Safari 等）では fullscreenEnabled が無い
  return { supported: document.fullscreenEnabled === true, isFullscreen, toggle };
}
