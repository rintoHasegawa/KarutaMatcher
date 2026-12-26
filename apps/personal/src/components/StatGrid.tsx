/** 数字と項目名を並べる */
export function StatGrid({ items }: { items: { label: string; value: string; note?: string }[] }) {
  return (
    <dl
      className={`grid gap-4 ${items.length === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}`}
    >
      {items.map(({ label, value, note }) => (
        <div key={label}>
          <dt className="text-xs text-gray-600">{label}</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums">{value}</dd>
          {note && <dd className="text-xs text-gray-500">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}
