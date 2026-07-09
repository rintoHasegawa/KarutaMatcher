---
paths: ["src/**"]
---

# コーディング規約 (Coding Standards)

本プロジェクトは TypeScript + Next.js (App Router) + Supabase で構成される．
基本方針として公式ガイドラインおよび広く採用されている標準規約に則り，本ルールではプロジェクト固有のルールのみ定義する．

## 参照元ガイドライン (References)

- [TypeScript Handbook](https://www.typescriptlang.org/docs/handbook/)
- [React Documentation](https://react.dev/)
- [Next.js Documentation](https://nextjs.org/docs)
- [Effective TypeScript](https://effectivetypescript.com/)

## フォーマット (Formatting)

- フォーマッターは **Prettier** を使用する（設定は `.prettierrc` に定義）
- リンターは **ESLint** を使用する（設定は `eslint.config.mjs` に定義）
- 保存時に自動フォーマットする（VSCode 設定で `editor.formatOnSave: true`）

## 命名規則 (Naming Conventions)

| 対象 | 規則 | 例 |
| --- | --- | --- |
| 変数・関数 | camelCase | `playerName`，`getMatches()` |
| 定数 | UPPER_SNAKE_CASE | `MAX_SEARCH_TIME` |
| 型・インターフェース | PascalCase | `Player`，`MatchResult` |
| コンポーネント | PascalCase | `PlayerCard`，`MatchList` |
| ファイル（コンポーネント） | PascalCase | `PlayerCard.tsx` |
| ファイル（それ以外） | kebab-case | `match-utils.ts`，`use-players.ts` |
| ディレクトリ | kebab-case | `player-management/` |
| CSS クラス | kebab-case | `player-card`，`match-list` |

## 型 (Types)

- `any` の使用は禁止する．やむを得ない場合は `unknown` を使用し，型ガードで絞り込む
- 型定義には `type` を基本とし，`interface` はオブジェクトの構造定義に限定する
- API レスポンスやテーブルの型は Supabase CLI の型生成（`supabase gen types`）を利用する

## import 順序 (Import Order)

ESLint で自動ソートする．手動で書く場合は以下の順序に従う:

1. 外部ライブラリ（`react`，`next` 等）
2. 内部モジュール（`@/` プレフィックス）
3. 相対パス

```typescript
import { useState } from 'react';
import { createClient } from '@supabase/supabase-js';

import { Player } from '@/types/player';
import { usePlayers } from '@/hooks/use-players';

import { formatDate } from './utils';
```

## コンポーネント (Components)

- 関数コンポーネントのみ使用する（クラスコンポーネントは使用しない）
- `export default` は `page.tsx`，`layout.tsx` 等の Next.js 規約ファイルのみに使用する
- それ以外は名前付きエクスポート（`export function`）を使用する

## ドキュメント (Documentation)

- 機能の実装時には，コード内のドキュメント（JSDoc・Why コメント）を必ず書く
- コードだけでは伝わらない設計意図・仕様の背景は，コード内コメントで補足する
- 具体的な書き方は下記「コメント」セクションを参照

## コメント (Comments)

### 基本方針

- コードで意図が伝わる場合はコメントを書かない
- 「なぜそうしたか（Why）」を書く．「何をしているか（What）」は書かない
  - NG: `// 配列をフィルタする`
  - OK: `// 削除済み選手は対戦決定の候補から除外する`

### JSDoc

- `export` している関数・型・コンポーネントには JSDoc を付与する
- 内部でしか使わないヘルパー関数には不要
- コンポーネントやフックは 1 行の概要で十分．引数が複雑な関数は `@param` / `@returns` も書く

```typescript
/** 選手一覧テーブル（名前・区分・級・種別を表示し、編集・削除操作を提供する） */
export function PlayerTable({ players, onEdit, onDelete }: PlayerTableProps) {
```

```typescript
/**
 * 参加者リストから対戦の組み合わせを決定する
 * @param participants - 参加者リスト（偶数人数であること）
 * @param history - 参照期間内の対戦履歴
 * @param settings - 探索設定（時間上限，重み等）
 * @returns スコアが最良の対戦案
 */
export function decideMatches(
  participants: Player[],
  history: Match[],
  settings: MatchSettings,
): MatchProposal[] {
```

### TODO コメント

- 一時的な対処や後で修正が必要な箇所には `TODO` を付ける
- 必ず理由を添える

```typescript
// TODO: 探索アルゴリズムを最適化する（参加者20人以上で遅くなる）
```

## スタイリング (Styling)

- **Tailwind CSS** を使用する（Next.js 公式サポート）
- インラインスタイル（`style` 属性）は使用しない
- 共通のデザイントークン（色，間隔等）は `src/app/globals.css` の `@theme` ブロックで定義する（Tailwind v4 の CSS ファースト設定．`tailwind.config.ts` は作成しない）
- 複雑なスタイルの組み合わせが繰り返される場合はコンポーネントとして切り出す

## 定数 (Constants)

- コード中にマジックナンバーや文字列リテラルを直接書かない
- 定数は `src/constants/` ディレクトリにまとめる

```typescript
// src/constants/rank.ts
export const RANKS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export const RANK_VALUES: Record<string, number> = {
  A: 0, B: 1, C: 2, D: 3, E: 4, F: 5,
};

// src/constants/role.ts
export const ROLES = {
  ADMIN: 'admin',
  MASTER: 'master',
  EDITOR: 'editor',
  VIEWER: 'viewer',
} as const;
```

## 非同期処理 (Async)

- `async/await` を基本とする（`.then()` チェーンは使用しない）
- Server Components ではコンポーネント関数を `async` にして直接データ取得する
- Client Components ではカスタムフック内でデータ取得する
