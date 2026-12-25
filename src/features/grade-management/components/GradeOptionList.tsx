'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { isOverSoftLimit } from '@/components/ui/Input';
import { GRADE_LABEL_MAX_LENGTH } from '@/constants/grade';
import { useDragReorder } from '@/hooks/use-drag-reorder';

import type { GradeLabelDrafts } from '../hooks/use-grade-options-manager';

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
  /** true の場合は一覧表示のみ（追加・編集・削除・並べ替えの操作を出さない．viewer 向け） */
  readOnly?: boolean;
  /** 名前の変更の入力途中の内容を，同じ画面を開いている人と共有する（省略時はこの一覧の中だけで持つ） */
  labelDrafts?: GradeLabelDrafts;
};

/** 区分選択肢の一覧・編集・追加・削除・ドラッグ並べ替え */
export function GradeOptionList({ options, onAdd, onUpdate, onDelete, onReorder, readOnly = false, labelDrafts }: GradeOptionListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [localEditLabel, setLocalEditLabel] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [adding, setAdding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GradeOption | null>(null);

  const {
    containerRef,
    dragFromIndex,
    offsets,
    handleDragStart,
    handleContainerDragOver,
    handleDrop,
    handleDragEnd,
  } = useDragReorder({
    items: options,
    onReorder: (reordered) => onReorder(reordered.map((o) => o.id)),
  });

  const editLabel = (editingId !== null ? labelDrafts?.valueOf(editingId) : undefined) ?? localEditLabel;

  const handleStartEdit = (option: GradeOption) => {
    setEditingId(option.id);
    setLocalEditLabel(option.label);
  };

  const handleChangeLabel = (label: string) => {
    setLocalEditLabel(label);
    if (editingId) labelDrafts?.setValue(editingId, label);
  };

  const editOverLimit = isOverSoftLimit(editLabel, GRADE_LABEL_MAX_LENGTH);

  const handleSaveEdit = async () => {
    if (!editingId || editLabel.trim() === '' || editOverLimit) return;
    // 保存できなかったとき（ほかの人の変更とぶつかった等）は，入力を残してやり直せるようにする
    if (!(await onUpdate(editingId, editLabel.trim()))) return;
    setEditingId(null);
    setLocalEditLabel('');
  };

  const handleCancelEdit = () => {
    if (editingId) labelDrafts?.discard(editingId);
    setEditingId(null);
    setLocalEditLabel('');
  };

  const handleAdd = async () => {
    // 送信中は「追加」ボタンが無効だが，Enter では押せるため，ここでも止める（二重の追加を防ぐ）
    if (adding || newLabel.trim() === '') return;
    setAdding(true);
    // 追加できなかったときは，入力を残してやり直せるようにする
    if (await onAdd(newLabel.trim())) setNewLabel('');
    setAdding(false);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    await onDelete(deleteTarget.id);
    setDeleteTarget(null);
  };

  if (options.length === 0) {
    return (
      <div className="space-y-3">
        <p className="py-4 text-center text-sm text-gray-500">区分が設定されていません</p>
        {!readOnly && (
          <AddForm
            value={newLabel}
            onChange={setNewLabel}
            onAdd={handleAdd}
            adding={adding}
          />
        )}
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
          const canDrag = !readOnly && editingId !== option.id;
          const draftLabel = labelDrafts?.valueOf(option.id);
          const typing = labelDrafts?.typingLabel(option.id);

          return (
            <div
              key={option.id}
              data-id={option.id}
              draggable={canDrag}
              onDragStart={canDrag ? (e) => handleDragStart(e, index) : undefined}
              onDragEnd={canDrag ? handleDragEnd : undefined}
              style={{
                transform: offsetY ? `translateY(${offsetY}px)` : undefined,
                transition: dragFromIndex !== null ? 'transform 150ms ease-out' : undefined,
                zIndex: isDragging ? 10 : 1,
                position: 'relative',
              }}
              className={`flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 last:border-b-0 ${
                isDragging ? 'rounded-md bg-blue-50 shadow-md ring-2 ring-blue-300' : ''
              } ${canDrag ? 'cursor-grab active:cursor-grabbing' : ''}`}
            >
              {editingId === option.id ? (
                <>
                  <div className="min-w-0 flex-1">
                    <input
                      type="text"
                      value={editLabel}
                      maxLength={GRADE_LABEL_MAX_LENGTH * 2}
                      onChange={(e) => handleChangeLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !editOverLimit) handleSaveEdit();
                        if (e.key === 'Escape') handleCancelEdit();
                      }}
                      className="w-full rounded border border-gray-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      autoFocus
                      {...labelDrafts?.compositionHandlers(option.id)}
                    />
                    {labelDrafts?.conflictMessage(option.id) && (
                      <p role="alert" className="mt-1 text-xs wrap-anywhere text-red-700">
                        {labelDrafts.conflictMessage(option.id)}
                      </p>
                    )}
                    {typing && <p className="mt-1 text-xs text-blue-700">{typing}</p>}
                  </div>
                  {editOverLimit && (
                    <span className="text-xs text-amber-700">{GRADE_LABEL_MAX_LENGTH}文字以内</span>
                  )}
                  <Button variant="primary" className="px-2 py-1 text-xs" onClick={handleSaveEdit} disabled={editOverLimit}>
                    保存
                  </Button>
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={handleCancelEdit}>
                    取消
                  </Button>
                </>
              ) : (
                <>
                  {!readOnly && <span className="text-gray-300" aria-hidden="true">⠿</span>}
                  <span className="min-w-0 flex-1 break-all text-sm">
                    {option.label}
                    {draftLabel !== undefined && draftLabel !== option.label && (
                      <span className="block text-xs text-gray-500">保存前の入力: {draftLabel || '（空欄）'}</span>
                    )}
                    {typing && <span className="block text-xs text-blue-700">{typing}</span>}
                  </span>
                  {!readOnly && (
                    <>
                      <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => handleStartEdit(option)}>
                        編集
                      </Button>
                      <Button
                        variant="ghost"
                        className="px-2 py-1 text-xs text-red-700 hover:bg-red-50"
                        onClick={() => setDeleteTarget(option)}
                      >
                        削除
                      </Button>
                    </>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {!readOnly && (
        <AddForm
          value={newLabel}
          onChange={setNewLabel}
          onAdd={handleAdd}
          adding={adding}
        />
      )}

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
  const overLimit = isOverSoftLimit(value, GRADE_LABEL_MAX_LENGTH);

  return (
    <div>
      <div className="flex gap-2">
        <input
          type="text"
          placeholder="新しい区分名"
          value={value}
          maxLength={GRADE_LABEL_MAX_LENGTH * 2}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !overLimit) onAdd();
          }}
          className="min-w-0 flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <Button onClick={onAdd} disabled={adding || value.trim() === '' || overLimit} className="text-sm">
          追加
        </Button>
      </div>
      <p className="mt-1 text-xs text-gray-500">最大{GRADE_LABEL_MAX_LENGTH}文字</p>
      {overLimit && (
        <p className="mt-1 text-xs text-amber-700">区分名は{GRADE_LABEL_MAX_LENGTH}文字以内で入力してください</p>
      )}
    </div>
  );
}
