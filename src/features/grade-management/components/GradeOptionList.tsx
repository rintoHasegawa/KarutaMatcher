'use client';

import { useRef, useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { GRADE_LABEL_MAX_LENGTH } from '@/constants/grade';

type GradeOption = {
  id: string;
  label: string;
  sort_order: number;
};

type GradeOptionListProps = {
  options: GradeOption[];
  onAdd: (label: string) => Promise<boolean>;
  onUpdate: (id: string, label: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onReorder: (orderedIds: string[]) => Promise<boolean>;
};

/** fromIndex の要素を toIndex に移動した結果の配列を返す */
function reorder<T>(arr: T[], fromIndex: number, toIndex: number): T[] {
  const result = [...arr];
  const [moved] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, moved);
  return result;
}

/**
 * 各アイテムの translateY を計算する。
 * DOM 順は変えず、CSS transform で視覚的にプレビュー位置を表現する。
 */
function calcOffsets(
  count: number,
  fromIndex: number,
  toIndex: number,
  itemHeight: number,
): number[] {
  const offsets = new Array(count).fill(0) as number[];
  if (fromIndex === toIndex) return offsets;

  // ドラッグ中のアイテムを移動先の位置に表示
  offsets[fromIndex] = (toIndex - fromIndex) * itemHeight;

  // 間のアイテムを1つ分ずらす
  const direction = toIndex > fromIndex ? -1 : 1;
  const start = Math.min(fromIndex, toIndex);
  const end = Math.max(fromIndex, toIndex);
  for (let i = start; i <= end; i++) {
    if (i === fromIndex) continue;
    offsets[i] = direction * itemHeight;
  }

  return offsets;
}

/** 区分選択肢の一覧・編集・追加・削除・ドラッグ並べ替え */
export function GradeOptionList({ options, onAdd, onUpdate, onDelete, onReorder }: GradeOptionListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [adding, setAdding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GradeOption | null>(null);
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);
  const [dragToIndex, setDragToIndex] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const itemHeightRef = useRef(0);

  const handleStartEdit = (option: GradeOption) => {
    setEditingId(option.id);
    setEditLabel(option.label);
  };

  const handleSaveEdit = async () => {
    if (!editingId || editLabel.trim() === '') return;
    await onUpdate(editingId, editLabel.trim());
    setEditingId(null);
    setEditLabel('');
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditLabel('');
  };

  const handleAdd = async () => {
    if (newLabel.trim() === '') return;
    setAdding(true);
    await onAdd(newLabel.trim());
    setNewLabel('');
    setAdding(false);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    await onDelete(deleteTarget.id);
    setDeleteTarget(null);
  };

  const handleDragStart = (e: React.DragEvent, index: number) => {
    const el = e.currentTarget as HTMLElement;
    itemHeightRef.current = el.getBoundingClientRect().height;

    // ブラウザのゴースト画像を非表示にする
    const emptyImg = document.createElement('img');
    emptyImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    e.dataTransfer.setDragImage(emptyImg, 0, 0);

    setDragFromIndex(index);
    setDragToIndex(index);
  };

  // コンテナの dragOver でマウスY座標からターゲットインデックスを計算
  const handleContainerDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (dragFromIndex === null) return;
    const container = containerRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const mouseY = e.clientY - containerRect.top;
    const h = itemHeightRef.current;
    if (h <= 0) return;

    // マウス位置からターゲットインデックスを算出（範囲制限付き）
    const rawIndex = Math.floor(mouseY / h);
    const targetIndex = Math.max(0, Math.min(rawIndex, options.length - 1));

    if (targetIndex !== dragToIndex) {
      setDragToIndex(targetIndex);
    }
  };

  const handleDrop = () => {
    if (dragFromIndex !== null && dragToIndex !== null && dragFromIndex !== dragToIndex) {
      const reordered = reorder(options, dragFromIndex, dragToIndex);
      onReorder(reordered.map((o) => o.id));
    }
    setDragFromIndex(null);
    setDragToIndex(null);
  };

  const handleDragEnd = () => {
    setDragFromIndex(null);
    setDragToIndex(null);
  };

  // CSS transform のオフセットを計算
  const offsets = dragFromIndex !== null && dragToIndex !== null
    ? calcOffsets(options.length, dragFromIndex, dragToIndex, itemHeightRef.current)
    : null;

  if (options.length === 0) {
    return (
      <div className="space-y-3">
        <p className="py-4 text-center text-sm text-gray-500">区分が設定されていません</p>
        <AddForm
          value={newLabel}
          onChange={setNewLabel}
          onAdd={handleAdd}
          adding={adding}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        onDragOver={handleContainerDragOver}
        onDrop={handleDrop}
        className="rounded-lg border border-gray-200"
      >
        {options.map((option, index) => {
          const isDragging = dragFromIndex === index;
          const offsetY = offsets?.[index] ?? 0;

          return (
            <div
              key={option.id}
              data-id={option.id}
              draggable={editingId !== option.id}
              onDragStart={(e) => handleDragStart(e, index)}
              onDragEnd={handleDragEnd}
              style={{
                transform: offsetY ? `translateY(${offsetY}px)` : undefined,
                transition: dragFromIndex !== null ? 'transform 150ms ease-out' : undefined,
                zIndex: isDragging ? 10 : 1,
                position: 'relative',
              }}
              className={`flex items-center gap-2 border-b border-gray-200 px-3 py-2 last:border-b-0 ${
                isDragging ? 'rounded-md bg-blue-50 shadow-md ring-2 ring-blue-300' : 'bg-white'
              } ${editingId !== option.id ? 'cursor-grab active:cursor-grabbing' : ''}`}
            >
              {editingId === option.id ? (
                <>
                  <input
                    type="text"
                    value={editLabel}
                    maxLength={GRADE_LABEL_MAX_LENGTH}
                    onChange={(e) => setEditLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveEdit();
                      if (e.key === 'Escape') handleCancelEdit();
                    }}
                    className="flex-1 rounded border border-gray-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    autoFocus
                  />
                  <Button variant="primary" className="px-2 py-1 text-xs" onClick={handleSaveEdit}>
                    保存
                  </Button>
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={handleCancelEdit}>
                    取消
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-gray-300" aria-hidden="true">⠿</span>
                  <span className="flex-1 text-sm">{option.label}</span>
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => handleStartEdit(option)}>
                    編集
                  </Button>
                  <Button
                    variant="ghost"
                    className="px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                    onClick={() => setDeleteTarget(option)}
                  >
                    削除
                  </Button>
                </>
              )}
            </div>
          );
        })}
      </div>

      <AddForm
        value={newLabel}
        onChange={setNewLabel}
        onAdd={handleAdd}
        adding={adding}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="区分の削除"
        message={`「${deleteTarget?.label ?? ''}」を削除しますか？この区分が設定されている選手は「未設定」になります。`}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

/** 区分追加フォーム */
function AddForm({
  value,
  onChange,
  onAdd,
  adding,
}: {
  value: string;
  onChange: (v: string) => void;
  onAdd: () => void;
  adding: boolean;
}) {
  return (
    <div className="flex gap-2">
      <input
        type="text"
        placeholder="新しい区分名"
        value={value}
        maxLength={GRADE_LABEL_MAX_LENGTH}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onAdd();
        }}
        className="flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <Button onClick={onAdd} disabled={adding || value.trim() === ''} className="text-sm">
        追加
      </Button>
    </div>
  );
}
