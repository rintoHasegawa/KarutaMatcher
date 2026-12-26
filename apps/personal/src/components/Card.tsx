import type { ReactNode } from 'react';

/** 見出し付きの白い面 */
export function Card({
  title,
  note,
  children,
}: {
  title: string;
  /** 数え方などの補足 */
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-surface p-4">
      <h2 className="font-bold">{title}</h2>
      {note && <p className="mt-1 text-xs leading-5 text-gray-500">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}
