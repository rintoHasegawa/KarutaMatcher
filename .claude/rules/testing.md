---
paths: ["**/*.test.ts", "**/*.test.tsx", "src/test-utils/**", "vitest.config.ts", "stryker.conf.json", "scripts/browser-verify/**"]
---

# テスト方針 (Testing Strategy)

## テストフレームワーク (Test Framework)

- **単体テスト・統合テスト**: Vitest
- **コンポーネントテスト**: Vitest + Testing Library
- **E2E テスト（ブラウザのスモーク）**: Playwright 本体と自前のランナー（`scripts/browser-verify/`．`@playwright/test` は使わない）

## テストの種類と対象 (Test Types)

| 種類 | 対象 | 優先度 |
| --- | --- | --- |
| 単体テスト | ユーティリティ関数，アルゴリズム（対戦決定ロジック等） | 高 |
| 統合テスト | API Routes，Supabase とのデータ連携 | 中 |
| コンポーネントテスト | 重要な UI コンポーネント（対戦決定画面等） | 中 |
| E2E テスト（スモーク） | 主要な操作の流れ，権限ごとの表示，過去に直した画面の不具合 | 中（薄く保つ） |

## 確認の役割分担 (Who Checks What)

| 手段 | 受け持つもの |
| --- | --- |
| 単体テスト・DB テスト（CI の `test`・`db-test`） | 計算，入力検証，RLS |
| ブラウザのスモーク（CI の `smoke`．`scripts/browser-verify/smoke/`） | 主要な操作の流れ，権限ごとの表示，過去に直した画面の不具合の再発防止 |
| verify（`/verify`．verifier エージェント） | 今回の変更に固有の動き，想定外の操作，見た目，staging 固有のこと |
| 人間 | 操作感，実際の Google ログイン，実機 |

- **verify で見つけた不具合のうち再発しうるものは，直すときに自動テストへ移す**．単体テスト・DB テストで再現できるならそちらに，画面を通さないと再現できないならスモークに足す（verify の使い捨てシナリオは残らないため）
- スモークは流れの確認に絞る．入力値の組み合わせや計算の場合分けは単体テストで確かめる
- スモークは実行ごとに専用のかるた会と検証用ユーザーを作り，最後にその実行のものだけを消すため，同じ DB に対して複数の実行を同時に流してよい（1 つの実行の中のシナリオは同じかるた会を使うので順に実行する）

## テストファイルの配置 (File Placement)

- テストファイルは対象ファイルと同じディレクトリに配置する
- ファイル名: `<対象ファイル名>.test.ts`（または `.test.tsx`）

```text
src/features/match-decision/
├── utils/
│   ├── scoring.ts
│   └── scoring.test.ts
└── components/
    ├── MatchBoard.tsx
    └── MatchBoard.test.tsx
```

## テストの書き方 (Writing Tests)

### 基本方針

- テストは「何をテストしているか」が一目で分かるようにする
- テスト名は日本語で記述してもよい
- Arrange-Act-Assert パターンに従う

```typescript
describe('scoring', () => {
  test('級差が正しく計算される', () => {
    // Arrange
    const playerA = { rank: 'A' };
    const playerB = { rank: 'C' };

    // Act
    const diff = calculateRankDiff(playerA, playerB);

    // Assert
    expect(diff).toBe(2);
  });
});
```

### テストデータの管理

- テスト用のダミーデータ（選手，対戦履歴等）は `src/test-utils/fixtures/` にまとめる
- ファクトリ関数でデータを生成し，テストごとに必要な値だけ上書きする

```typescript
// src/test-utils/fixtures/player.ts
export function createPlayer(overrides?: Partial<Player>): Player {
  return {
    id: crypto.randomUUID(),
    name: 'テスト選手',
    rank: 'C',
    is_guest: false,
    ...overrides,
  };
}

// テスト内で使用
const playerA = createPlayer({ rank: 'A' });
const playerB = createPlayer({ rank: 'F' });
```

### モックの方針

- 外部サービス（Supabase）への通信はモックする
- ユーティリティ関数やアルゴリズムはモックしない（実際の値でテストする）

### API Routes の統合テスト

- route ハンドラ（`src/app/api/**/route.ts`）を直接 import し，`Request` を組み立てて呼び出し，レスポンスの status と body を検証する．
- Supabase クライアントは `src/test-utils/supabase-mock.ts` の共通モックを使う．
  - `createMockSupabaseClient`（基本）/ `createAuthedMockClient`（認証・権限付き）でクライアントを生成し，`vi.mock('@/lib/supabase/...')` で差し替える．
  - テーブル別に `data` / `error` を仕込み，`insert` / `update` / `eq` 等に渡る引数も検証できる（呼び出し記録）．
- **モックに仕込んだ値がそのまま返るだけのテスト（トートロジー）を避ける**．route 内のバリデーション・権限判定・整形・エラーハンドリングなどの分岐を実際に検証する．

## 実行タイミング (When to Run)

| タイミング | 実行内容 |
| --- | --- |
| 開発中 | 変更したファイルに関連するテストを手動実行 |
| コミット前 | 全テストを実行（将来的に CI で自動化） |
| PR 作成時 | CI で全テストを実行（CI 導入後） |

- マイグレーションを含むブランチの DB テスト（`supabase/tests/`）は `npm run test:db:isolated` で実行する（`npm run test:db` は全ワークツリー共有の DB を使う．使い方は `ENV_04`「独立した DB での DB テスト」）

## カバレッジ基準 (Coverage)

- 対戦決定アルゴリズム: 90% 以上を目標
- ユーティリティ関数: 80% 以上を目標
- UI コンポーネント: カバレッジ目標は設けず，重要な操作のテストを優先
