// run.mjs の --shard=<番号>/<台数>（例: --shard=1/2）で，ディレクトリ内のシナリオを複数の台に分ける（Issue #330）．
// 割り当て表は持たず，名前順の一覧から機械的に決める．シナリオを足しても，必ずどれか 1 台だけに入る．

/**
 * 引数から --shard の指定を読む．不正な指定は，全部や一部だけを流してしまわないよう例外にする
 * @param {string[]} args コマンドライン引数
 * @returns {{ index: number, total: number } | null} 指定が無ければ null
 */
export function parseShard(args) {
  const specs = args.filter((arg) => arg === '--shard' || arg.startsWith('--shard='));
  if (specs.length === 0) return null;
  if (specs.length > 1) throw new Error('--shard は 1 回だけ指定してください');
  const match = /^--shard=([1-9]\d*)\/([1-9]\d*)$/.exec(specs[0]);
  const index = Number(match?.[1]);
  const total = Number(match?.[2]);
  if (!match || index > total) {
    throw new Error(
      `--shard の指定が不正です: ${specs[0]}（--shard=<番号>/<台数> の形．例: --shard=1/2）`,
    );
  }
  return { index, total };
}

/**
 * 一覧のうち，この台が受け持つものを元の順で返す．
 * 1 → 2 → 2 → 1 → 1 → 2 …のように折り返して配る（単純な交互より，長いシナリオが同じ台に偏りにくい）．
 * @template T
 * @param {T[]} items
 * @param {{ index: number, total: number }} shard
 * @returns {T[]}
 */
export function selectShard(items, { index, total }) {
  return items.filter((_, i) => {
    const position = i % (total * 2);
    return (position < total ? position + 1 : total * 2 - position) === index;
  });
}
