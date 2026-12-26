import type { MetadataRoute } from 'next';

import {
  APP_DESCRIPTION,
  APP_NAME,
  APP_SHORT_NAME,
  BACKGROUND_COLOR,
  HEADER_COLOR,
} from '@personal/constants/app';
import { ROUTES } from '@personal/constants/routes';

/** ホーム画面に追加して，ブラウザの枠なしで開けるようにする */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_SHORT_NAME,
    description: APP_DESCRIPTION,
    lang: 'ja',
    start_url: ROUTES.home,
    display: 'standalone',
    background_color: BACKGROUND_COLOR,
    theme_color: HEADER_COLOR,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
