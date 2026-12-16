import { readGuide } from '@/features/help/utils/read-guide';

// 内容は使い方ガイドの Markdown だけでリクエストに依存しないため、ビルド時に生成して配信する
export const dynamic = 'force-static';

/**
 * 使い方ガイドを AI 向けのテキストとして返す（/llms.txt．未ログインでも取得できる）。
 * /help と同じ Markdown をそのまま返す。text/markdown はブラウザによってはダウンロード扱いになるため、
 * 人がブラウザで開いても読める text/plain にする
 */
export async function GET() {
  const markdown = await readGuide();

  return new Response(markdown, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
