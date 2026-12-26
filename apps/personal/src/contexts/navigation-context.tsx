'use client';

import { usePathname } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { SCREEN_POPSTATE_EVENT } from '@personal/constants/navigation';
import { isScreenPath } from '@personal/constants/routes';

/** ブラウザの履歴 1 件に付ける情報 */
type HistoryEntry = {
  /** 履歴ごとの目印（スクロールの位置を覚えるのに使う） */
  screenKey: string;
  /** アプリの中のどの画面から来たか（ページを開いた最初の画面は null） */
  screenFrom: string | null;
};

type CurrentScreen = HistoryEntry & { pathname: string };

type NavigationContextValue = {
  pathname: string;
  from: string | null;
  /** 通信せずに画面を切り替える */
  navigate: (path: string) => void;
};

const NavigationContext = createContext<NavigationContextValue | null>(null);

const INITIAL_KEY = 'initial';

/** 履歴の情報を読む（このアプリが付けていなければ，開いた最初の画面として扱う） */
function readEntry(state: unknown): HistoryEntry {
  const entry = (state ?? {}) as Partial<HistoryEntry>;
  return {
    screenKey: typeof entry.screenKey === 'string' ? entry.screenKey : INITIAL_KEY,
    screenFrom: typeof entry.screenFrom === 'string' ? entry.screenFrom : null,
  };
}

/**
 * 画面の切り替え．
 * 記録はすべて読み込み済みなので，Next.js のページ移動（サーバーとの通信が要り，圏外では失敗して
 * 表示中の成績ごと消える）を使わず，URL と表示する画面だけを変える
 */
export function NavigationProvider({ children }: { children: ReactNode }) {
  const initialPathname = usePathname();
  const [screen, setScreen] = useState<CurrentScreen>({
    pathname: initialPathname,
    screenKey: INITIAL_KEY,
    screenFrom: null,
  });
  const screenRef = useRef(screen);
  const scrollPositionsRef = useRef(new Map<string, number>());

  const show = useCallback((next: CurrentScreen) => {
    scrollPositionsRef.current.set(screenRef.current.screenKey, window.scrollY);
    screenRef.current = next;
    setScreen(next);
  }, []);

  const navigate = useCallback(
    (path: string) => {
      const { pathname } = screenRef.current;
      if (path === pathname) {
        window.scrollTo(0, 0);
        return;
      }
      const entry: HistoryEntry = { screenKey: crypto.randomUUID(), screenFrom: pathname };
      show({ ...entry, pathname: path });
      window.history.pushState(entry, '', path);
    },
    [show],
  );

  useEffect(() => {
    function handlePopState(event: CustomEvent<unknown>) {
      const { pathname } = window.location;
      if (!isScreenPath(pathname)) return;
      // 引き受けたことを知らせて，Next.js に渡さない（instrumentation-client.ts）
      event.preventDefault();
      show({ ...readEntry(event.detail), pathname });
    }
    const listener = (event: Event) => {
      if (event instanceof CustomEvent) handlePopState(event);
    };
    window.addEventListener(SCREEN_POPSTATE_EVENT, listener);
    return () => window.removeEventListener(SCREEN_POPSTATE_EVENT, listener);
  }, [show]);

  useEffect(() => {
    // ブラウザが戻す位置は，画面を描き替える前の高さで決まりずれるため，アプリの中の移動では自分で戻す．
    // 再読み込みのときはブラウザに任せる
    window.history.scrollRestoration = 'manual';
    const handlePageHide = () => {
      window.history.scrollRestoration = 'auto';
    };
    const handlePageShow = () => {
      window.history.scrollRestoration = 'manual';
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.history.scrollRestoration = 'auto';
    };
  }, []);

  const shownKeyRef = useRef(screen.screenKey);
  useLayoutEffect(() => {
    if (shownKeyRef.current === screen.screenKey) return;
    shownKeyRef.current = screen.screenKey;
    window.scrollTo(0, scrollPositionsRef.current.get(screen.screenKey) ?? 0);
  }, [screen.screenKey]);

  const value = useMemo(
    () => ({ pathname: screen.pathname, from: screen.screenFrom, navigate }),
    [screen, navigate],
  );
  return <NavigationContext value={value}>{children}</NavigationContext>;
}

/** 今の画面と，画面の切り替え */
export function useNavigation(): NavigationContextValue {
  const value = useContext(NavigationContext);
  if (!value) throw new Error('useNavigation は NavigationProvider の中で使ってください');
  return value;
}
