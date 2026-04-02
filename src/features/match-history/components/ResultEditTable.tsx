import type { MatchEditData, ResultEditState } from '../utils/types';

type ResultEditTableProps = {
  matches: MatchEditData[];
  edits: Map<string, ResultEditState>;
  onUpdateEdit: (id: string, field: keyof ResultEditState, value: string | null) => void;
};

export function ResultEditTable({ matches, edits, onUpdateEdit }: ResultEditTableProps) {
  return (
    <table className="w-full table-fixed rounded-lg border border-gray-200 bg-white text-sm">
      <colgroup>
        <col className="w-[11rem]" />
        <col className="w-[5rem]" />
        <col className="w-[11rem]" />
        <col />
      </colgroup>
      <thead>
        <tr className="border-b bg-gray-50 text-gray-600">
          <th className="px-3 py-2 text-center">選手1</th>
          <th className="px-2 py-2 text-center">枚差</th>
          <th className="px-3 py-2 text-center">選手2</th>
          <th className="px-3 py-2 text-center">備考</th>
        </tr>
      </thead>
      <tbody className="divide-y">
      {matches.map((match) => {
        const edit = edits.get(match.id);
        if (!edit) return null;
        const player1Name = match.player1?.name ?? '不明';
        const player2Name = match.player2?.name ?? '不明';

        return (
          <tr key={match.id}>
            <td className="overflow-hidden px-3 py-2 text-right">
              <button
                type="button"
                className={`block w-full truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
                  edit.winnerId === match.player1_id
                    ? 'border-green-500 bg-green-100 font-bold text-green-700'
                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                }`}
                onClick={() => onUpdateEdit(match.id, 'winnerId', edit.winnerId === match.player1_id ? null : match.player1_id)}
              >
                {player1Name}
                {match.player1?.deleted_at && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
              </button>
            </td>
            <td className="px-2 py-2 text-center">
              <input
                id={`diff-${match.id}`}
                type="text"
                inputMode="numeric"
                value={edit.cardDiff}
                onChange={(e) => onUpdateEdit(match.id, 'cardDiff', e.target.value.replace(/[^0-9]/g, ''))}
                className="w-16 rounded-md border border-gray-300 px-2 py-1.5 text-center text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="-"
              />
            </td>
            <td className="overflow-hidden px-3 py-2">
              <button
                type="button"
                className={`block w-full truncate rounded-md border px-3 py-1.5 text-sm transition-colors ${
                  edit.winnerId === match.player2_id
                    ? 'border-green-500 bg-green-100 font-bold text-green-700'
                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                }`}
                onClick={() => onUpdateEdit(match.id, 'winnerId', edit.winnerId === match.player2_id ? null : match.player2_id)}
              >
                {player2Name}
                {match.player2?.deleted_at && <span className="ml-1 text-xs text-gray-400">(削除済み)</span>}
              </button>
            </td>
            <td className="px-3 py-2">
              <input
                type="text"
                value={edit.note}
                onChange={(e) => onUpdateEdit(match.id, 'note', e.target.value)}
                className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="備考"
              />
            </td>
          </tr>
        );
      })}
      </tbody>
    </table>
  );
}
