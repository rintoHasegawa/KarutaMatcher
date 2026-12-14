'use client';

import { SORT_FIELDS } from '@/constants/sort';
import type { SortField } from '@/constants/sort';
import { useDragReorder } from '@/hooks/use-drag-reorder';

type SortOrderEditorProps = {
  label: string;
  order: SortField[];
  onChange: (order: SortField[]) => void;
  /** true の場合は並び順の表示のみ（ドラッグ並べ替えを無効にする．viewer 向け） */
  readOnly?: boolean;
};

/** ソート項目の並び順エディタ（ドラッグ並べ替え） */
export function SortOrderEditor({ label, order, onChange, readOnly = false }: SortOrderEditorProps) {
  const labelMap = new Map(SORT_FIELDS.map((f) => [f.value, f.label]));

  const {
    containerRef,
    dragFromIndex,
    offsets,
    handleDragStart,
    handleContainerDragOver,
    handleDrop,
    handleDragEnd,
  } = useDragReorder({
    items: order,
    onReorder: onChange,
  });

  return (
    <div>
      <p className="mb-2 text-sm font-medium text-gray-700">{label}</p>
      <div
        ref={containerRef}
        onDragOver={handleContainerDragOver}
        onDrop={handleDrop}
        className="rounded-lg border border-gray-200"
      >
        {order.map((field, index) => {
          const isDragging = dragFromIndex === index;
          const offsetY = offsets?.[index] ?? 0;

          return (
            <div
              key={field}
              draggable={!readOnly}
              onDragStart={readOnly ? undefined : (e) => handleDragStart(e, index)}
              onDragEnd={readOnly ? undefined : handleDragEnd}
              style={{
                transform: offsetY ? `translateY(${offsetY}px)` : undefined,
                transition: dragFromIndex !== null ? 'transform 150ms ease-out' : undefined,
                zIndex: isDragging ? 10 : 1,
                position: 'relative',
              }}
              className={`flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-1.5 last:border-b-0 ${
                isDragging ? 'rounded-md bg-blue-50 shadow-md ring-2 ring-blue-300' : ''
              } ${readOnly ? '' : 'cursor-grab active:cursor-grabbing'}`}
            >
              {!readOnly && <span className="text-gray-300" aria-hidden="true">⠿</span>}
              <span className="text-sm">{labelMap.get(field) ?? field}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
