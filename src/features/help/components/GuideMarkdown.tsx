import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** react-markdown が渡す構文木（node）を DOM の属性として出力しないよう取り除く */
function omitNode<P extends { node?: unknown }>(props: P): Omit<P, 'node'> {
  const rest = { ...props };
  delete rest.node;
  return rest;
}

/**
 * Markdown の要素ごとの見た目。Tailwind の Preflight が見出し・リスト・表の既定スタイルを
 * 打ち消すため、要素ごとにクラスを当てる（typography プラグインは導入していない）
 */
const COMPONENTS: Components = {
  h1: (props) => <h1 className="text-2xl font-bold" {...omitNode(props)} />,
  h2: (props) => <h2 className="mt-10 border-b pb-1 text-xl font-bold" {...omitNode(props)} />,
  h3: (props) => <h3 className="mt-6 text-lg font-semibold" {...omitNode(props)} />,
  h4: (props) => <h4 className="mt-4 font-semibold" {...omitNode(props)} />,
  p: (props) => <p className="mt-3" {...omitNode(props)} />,
  ul: (props) => <ul className="mt-3 list-disc space-y-1 pl-6" {...omitNode(props)} />,
  ol: (props) => <ol className="mt-3 list-decimal space-y-1 pl-6" {...omitNode(props)} />,
  blockquote: (props) => (
    <blockquote
      className="mt-4 border-l-4 border-blue-200 bg-blue-50 px-4 py-2"
      {...omitNode(props)}
    />
  ),
  a: (props) => <a className="text-blue-600 underline" {...omitNode(props)} />,
  code: (props) => (
    <code className="rounded bg-gray-100 px-1 py-0.5 text-[0.9em]" {...omitNode(props)} />
  ),
  // 狭い画面では表を横スクロールさせ、本文の幅からはみ出さないようにする
  table: (props) => (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full border-collapse bg-white text-sm" {...omitNode(props)} />
    </div>
  ),
  th: (props) => (
    <th className="border border-gray-200 bg-gray-50 px-3 py-2 text-left" {...omitNode(props)} />
  ),
  td: (props) => <td className="border border-gray-200 px-3 py-2" {...omitNode(props)} />,
};

/** 使い方ガイドの Markdown を HTML として描画する（表は GFM 記法を使うため remark-gfm を通す） */
export function GuideMarkdown({ markdown }: { markdown: string }) {
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
      {markdown}
    </Markdown>
  );
}
