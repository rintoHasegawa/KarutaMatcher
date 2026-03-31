'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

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

/** 区分選択肢の一覧・編集・追加・削除・並べ替え */
export function GradeOptionList({ options, onAdd, onUpdate, onDelete, onReorder }: GradeOptionListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [adding, setAdding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GradeOption | null>(null);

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

  const handleMoveUp = (index: number) => {
    if (index === 0) return;
    const ids = options.map((o) => o.id);
    [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
    onReorder(ids);
  };

  const handleMoveDown = (index: number) => {
    if (index === options.length - 1) return;
    const ids = options.map((o) => o.id);
    [ids[index], ids[index + 1]] = [ids[index + 1], ids[index]];
    onReorder(ids);
  };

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
      <div className="divide-y rounded-lg border border-gray-200">
        {options.map((option, index) => (
          <div key={option.id} className="flex items-center gap-2 px-3 py-2">
            {editingId === option.id ? (
              <>
                <input
                  type="text"
                  value={editLabel}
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
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => handleMoveUp(index)}
                    className="text-xs text-gray-400 hover:text-gray-600 disabled:opacity-30"
                    aria-label="上へ移動"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    disabled={index === options.length - 1}
                    onClick={() => handleMoveDown(index)}
                    className="text-xs text-gray-400 hover:text-gray-600 disabled:opacity-30"
                    aria-label="下へ移動"
                  >
                    ▼
                  </button>
                </div>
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
        ))}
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
