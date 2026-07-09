---
paths: ["src/**"]
---

# エラーハンドリング方針 (Error Handling Strategy)

## エラーの分類 (Error Classification)

| 分類 | 説明 | 例 |
| --- | --- | --- |
| ユーザーエラー | ユーザーの入力や操作に起因するエラー | 未入力，不正な値，権限不足 |
| 通信エラー | ネットワークや外部サービスの障害 | Supabase への接続失敗，タイムアウト |
| アプリケーションエラー | プログラムのバグや想定外の状態 | 型の不整合，未処理の状態 |

## 処理方針 (Handling Strategy)

### ユーザーエラー

- フォームバリデーションで事前に防ぐ
- エラーメッセージは具体的に，何をすればよいかを示す
  - NG: 「エラーが発生しました」
  - OK: 「選手名を入力してください」

### 通信エラー

- ユーザーにリトライを促すメッセージを表示する
- 自動リトライは行わない（ユーザーの操作に委ねる）

### アプリケーションエラー

- `console.error` でログを出力する
- ユーザーには「予期しないエラーが発生しました」と表示する
- Next.js の `error.tsx` でページ単位のエラーバウンダリを設定する

## Server Components / API Routes でのエラー処理 (Server-Side)

```typescript
try {
  const { data, error } = await supabase.from('players').select();
  if (error) throw error;
  return data;
} catch (error) {
  console.error('Failed to fetch players:', error);
  throw new Error('選手データの取得に失敗しました');
}
```

- Supabase クライアントは例外を投げずに `{ data, error }` を返すため，`error` を明示的にチェックする

## Client Components でのエラー処理 (Client-Side)

- データ取得のエラーはカスタムフック内で処理し，コンポーネントには `error` 状態として渡す
- フォーム送信のエラーは `try/catch` で捕捉し，画面にフィードバックを表示する

## バリデーション (Validation)

| レイヤー | 役割 |
| --- | --- |
| フロントエンド | UX 向上のための即時フィードバック |
| API Routes | セキュリティのための入力検証（信頼境界） |
| データベース（RLS） | データアクセス権の最終防衛 |

- フロントエンドとサーバーサイドの両方でバリデーションする
- サーバーサイドのバリデーションを省略しない
