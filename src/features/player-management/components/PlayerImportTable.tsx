'use client';

import { GUEST_PLAYER_LABEL, REGULAR_PLAYER_LABEL, UNSET_GRADE_LABEL } from '@/constants/player';

import type { PlayerImportPreviewRow } from '../hooks/use-player-import';
import { importRankLabel } from '../utils/player-import';

const HEADERS = ['登録', '行', '名前', 'よみ', '級', '区分', '種別', '確認'] as const;

type PlayerImportTableProps = {
  rows: PlayerImportPreviewRow[];
  disabled: boolean;
  onIncludedChange: (line: number, included: boolean) => void;
};

function rowClass(row: PlayerImportPreviewRow): string {
  if (row.errors.length > 0) return 'bg-red-50';
  return row.included ? '' : 'bg-gray-50 text-gray-500';
}

/** まとめて登録の確認の表（行ごとの解釈の結果・エラー・注意を示し，登録するかを選べる） */
export function PlayerImportTable({ rows, disabled, onIncludedChange }: PlayerImportTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse bg-white text-sm">
        <thead>
          <tr className="border-b bg-gray-50 text-left">
            {HEADERS.map((header) => (
              <th key={header} className="whitespace-nowrap px-3 py-2 font-medium text-gray-700">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.line} className={`border-b ${rowClass(row)}`}>
              <td className="px-3 py-2">
                {/* エラーの行だけを外して登録することはできないため，選べるようにしない */}
                {row.errors.length === 0 && (
                  <input
                    type="checkbox"
                    aria-label={`${row.line}行目の ${row.name} を登録する`}
                    checked={row.included}
                    disabled={disabled}
                    onChange={(e) => onIncludedChange(row.line, e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300"
                  />
                )}
              </td>
              <td className="px-3 py-2">{row.line}</td>
              <td className="px-3 py-2">{row.name}</td>
              <td className="px-3 py-2">{row.nameKana}</td>
              <td className="whitespace-nowrap px-3 py-2">{importRankLabel(row.rank)}</td>
              <td className="px-3 py-2">{row.gradeLabel || UNSET_GRADE_LABEL}</td>
              <td className="px-3 py-2">
                {row.guestOrgName ? `${GUEST_PLAYER_LABEL}（${row.guestOrgName}）` : REGULAR_PLAYER_LABEL}
              </td>
              <td className="px-3 py-2">
                {row.errors.map((message) => (
                  <p key={message} className="text-red-700">
                    {message}
                  </p>
                ))}
                {row.warnings.map((message) => (
                  <p key={message} className="text-amber-700">
                    {message}
                  </p>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
