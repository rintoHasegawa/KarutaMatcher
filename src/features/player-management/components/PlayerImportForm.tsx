'use client';

import { Button } from '@/components/ui/Button';
import { ErrorAlert } from '@/components/ui/ErrorAlert';
import { PLAYER_BULK_MAX } from '@/constants/player';
import { DEFAULT_RANK, RANK_LABELS } from '@/constants/rank';

import { usePlayerImport } from '../hooks/use-player-import';
import { PLAYER_IMPORT_COLUMNS } from '../utils/player-import';

import { PlayerImportTable } from './PlayerImportTable';

const EXAMPLE_ROWS = [
  ['山田太郎', 'やまだたろう', 'A', '', ''],
  ['佐藤花子', 'さとうはなこ', 'B級', '', ''],
  ['鈴木一郎', 'すずきいちろう', '', '', '○○会'],
] as const;

const INPUT_ROWS = 10;

type PlayerImportFormProps = {
  /** 登録できたとき */
  onSuccess: () => void;
  onCancel: () => void;
};

/** 選手のまとめて登録（表を貼り付け，行ごとの解釈を確かめてから登録する） */
export function PlayerImportForm({ onSuccess, onCancel }: PlayerImportFormProps) {
  const form = usePlayerImport(onSuccess);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void form.submit();
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="text-sm text-gray-600">
        <p>
          Excel やスプレッドシートの表をコピーして、下の欄に貼り付けてください（カンマ区切りも可）。
          列は {PLAYER_IMPORT_COLUMNS.join('・')} の順です。1 行目の見出しは、あってもなくてもかまいません。
        </p>
        <ul className="mt-2 list-disc pl-5">
          <li>級以降は省略できます。級が空なら{RANK_LABELS[DEFAULT_RANK]}、区分が空なら未設定になります</li>
          <li>所属かるた会名を書いた人は、ゲスト選手として登録します</li>
          <li>一度に登録できるのは {PLAYER_BULK_MAX} 人までです</li>
        </ul>
      </div>

      <div className="overflow-x-auto">
        <table className="border-collapse bg-white text-sm">
          <caption className="mb-1 text-left text-sm font-medium text-gray-700">記入例</caption>
          <thead>
            <tr className="bg-gray-50 text-left">
              {PLAYER_IMPORT_COLUMNS.map((column) => (
                <th key={column} className="whitespace-nowrap border px-3 py-1 font-medium text-gray-700">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {EXAMPLE_ROWS.map((cells) => (
              <tr key={cells[0]}>
                {cells.map((cell, i) => (
                  <td key={PLAYER_IMPORT_COLUMNS[i]} className="whitespace-nowrap border px-3 py-1 text-gray-600">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <label htmlFor="player-import-text" className="block text-sm font-medium text-gray-700">
          選手の表
        </label>
        <textarea
          id="player-import-text"
          value={form.text}
          rows={INPUT_ROWS}
          wrap="off"
          readOnly={form.submitting}
          onChange={(e) => form.setText(e.target.value)}
          className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
        />
      </div>

      {form.loadError && <ErrorAlert>{form.loadError}</ErrorAlert>}
      {form.tooMany && (
        <ErrorAlert>
          {form.pastedCount} 人分あります。一度に登録できるのは {PLAYER_BULK_MAX} 人までなので、分けて貼り付けてください
        </ErrorAlert>
      )}

      {form.loading && form.text.trim() !== '' && <p className="text-sm text-gray-500">読み込み中...</p>}
      {!form.loading && !form.loadError && form.rows.length > 0 && (
        <section aria-label="登録する内容の確認" className="flex flex-col gap-2">
          <p role="status" className="text-sm text-gray-700">
            {form.errorCount > 0 ? (
              <span className="text-red-700">
                {form.rows.length} 人中 {form.errorCount} 行にエラーがあります。表を直すまで登録できません
              </span>
            ) : (
              `${form.rows.length} 人中 ${form.includedCount} 人を登録します`
            )}
          </p>
          <p className="text-xs text-gray-500">
            登録済みの選手と同じ名前の行は、最初は登録から外しています。別の人なら「登録」にチェックを付けてください。
          </p>
          <PlayerImportTable rows={form.rows} disabled={form.submitting} onIncludedChange={form.setIncluded} />
        </section>
      )}

      {form.submitError && <ErrorAlert>{form.submitError}</ErrorAlert>}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          キャンセル
        </Button>
        <Button type="submit" disabled={!form.canSubmit}>
          {form.submitting ? '登録中...' : `${form.includedCount} 人を登録`}
        </Button>
      </div>
    </form>
  );
}
