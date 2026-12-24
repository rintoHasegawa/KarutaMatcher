'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { GRADE_PRESETS } from '@/constants/grade';

type GradeTemplateSelectorProps = {
  hasExisting: boolean;
  onSelect: (presetKey: string) => Promise<boolean>;
  onSkip?: () => void;
};

/** プリセットテンプレート選択カード */
export function GradeTemplateSelector({ hasExisting, onSelect, onSkip }: GradeTemplateSelectorProps) {
  const [applying, setApplying] = useState(false);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  const handleSelect = async (key: string) => {
    if (hasExisting) {
      setConfirmKey(key);
      return;
    }
    setApplying(true);
    await onSelect(key);
    setApplying(false);
  };

  const handleConfirm = async () => {
    if (!confirmKey) return;
    setApplying(true);
    setConfirmKey(null);
    await onSelect(confirmKey);
    setApplying(false);
  };

  return (
    <>
      <div className="space-y-4">
        <p className="text-sm text-gray-600">
          テンプレートを選択すると、区分の選択肢が設定されます。あとから自由に編集できます。
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {GRADE_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              disabled={applying}
              onClick={() => handleSelect(preset.key)}
              className="rounded-lg border border-gray-200 bg-white p-4 text-left transition-colors hover:border-blue-300 hover:bg-blue-50 disabled:opacity-50"
            >
              <h3 className="mb-2 font-medium text-gray-900">{preset.name}</h3>
              <div className="flex flex-wrap gap-1">
                {preset.options.map((o) => (
                  <span
                    key={o.label}
                    className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600"
                  >
                    {o.label}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>

        {onSkip && (
          <div className="text-center">
            <Button variant="secondary" onClick={onSkip} disabled={applying}>
              戻る
            </Button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmKey !== null}
        title="テンプレートの変更"
        message="テンプレートを変更すると、全選手の区分が「未設定」にリセットされます。変更しますか？"
        confirmLabel="変更する"
        onConfirm={handleConfirm}
        onCancel={() => setConfirmKey(null)}
      />
    </>
  );
}
