'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { GradeOptionList } from '@/features/grade-management/components/GradeOptionList';
import { GradeTemplateSelector } from '@/features/grade-management/components/GradeTemplateSelector';
import { SortOrderEditor } from '@/features/grade-management/components/SortOrderEditor';
import { useGradeOptionsManager } from '@/features/grade-management/hooks/use-grade-options-manager';
import { useGradeTemplate } from '@/features/grade-management/hooks/use-grade-template';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

export default function SettingsPage() {
  const { template, loading: templateLoading, error: templateError, applyPreset, removeTemplate, refetch: refetchTemplate } = useGradeTemplate();
  const { options, loading: optionsLoading, error: optionsError, addOption, updateOption, deleteOption, reorderOptions, refetch: refetchOptions } = useGradeOptionsManager();
  const { settings: sortSettings, error: sortError, updateMatchSortOrder, updateStatisticsSortOrder } = useSortSettings();
  const [showSelector, setShowSelector] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const handleApplyPreset = async (presetKey: string) => {
    const result = await applyPreset(presetKey);
    if (result) {
      setShowSelector(false);
      await refetchOptions();
    }
    return result;
  };

  const handleRemoveTemplate = async () => {
    setConfirmRemove(false);
    const result = await removeTemplate();
    if (result) {
      await refetchOptions();
    }
  };

  if (templateLoading) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  const error = templateError || optionsError || sortError;

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">設定</h1>

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">区分設定</h2>
          {template && !showSelector && (
            <div className="flex gap-2">
              <Button variant="secondary" className="text-xs" onClick={() => setShowSelector(true)}>
                テンプレートを変更
              </Button>
              <Button variant="ghost" className="text-xs text-red-600" onClick={() => setConfirmRemove(true)}>
                区分を削除
              </Button>
            </div>
          )}
        </div>

        {!template && !showSelector && (
          <div className="space-y-4">
            <p className="text-sm text-gray-500">区分が設定されていません。テンプレートから選択して始めることができます。</p>
            <GradeTemplateSelector
              hasExisting={false}
              onSelect={handleApplyPreset}
            />
          </div>
        )}

        {showSelector && (
          <div className="mb-6">
            <GradeTemplateSelector
              hasExisting={!!template}
              onSelect={handleApplyPreset}
              onSkip={() => setShowSelector(false)}
            />
          </div>
        )}

        {template && !showSelector && (
          <div className="space-y-3">
            <p className="text-sm text-gray-500">
              現在のテンプレート: <span className="font-medium text-gray-700">{template.name}</span>
            </p>
            {optionsLoading ? (
              <p className="text-sm text-gray-500">読み込み中...</p>
            ) : (
              <GradeOptionList
                options={options}
                onAdd={addOption}
                onUpdate={updateOption}
                onDelete={deleteOption}
                onReorder={reorderOptions}
              />
            )}
          </div>
        )}
      </section>

      <section className="mt-8">
        <h2 className="mb-4 text-lg font-semibold">ソート順設定</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SortOrderEditor
            label="対戦決定"
            order={sortSettings.matchSortOrder}
            onChange={updateMatchSortOrder}
          />
          <SortOrderEditor
            label="統計"
            order={sortSettings.statisticsSortOrder}
            onChange={updateStatisticsSortOrder}
          />
        </div>
      </section>

      <ConfirmDialog
        open={confirmRemove}
        title="区分設定の削除"
        message="区分設定を削除すると、全選手の区分が「未設定」にリセットされます。削除しますか？"
        onConfirm={handleRemoveTemplate}
        onCancel={() => setConfirmRemove(false)}
      />
    </div>
  );
}
