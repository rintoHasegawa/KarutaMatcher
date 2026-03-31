'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import type { SortField } from '@/constants/sort';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { GradeOptionList } from '@/features/grade-management/components/GradeOptionList';
import { GradeTemplateSelector } from '@/features/grade-management/components/GradeTemplateSelector';
import { SortOrderEditor } from '@/features/grade-management/components/SortOrderEditor';
import { useGradeOptionsManager } from '@/features/grade-management/hooks/use-grade-options-manager';
import { useGradeTemplate } from '@/features/grade-management/hooks/use-grade-template';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

type SettingsSection = 'grade' | 'sort';

const MENU_ITEMS: { key: SettingsSection; label: string }[] = [
  { key: 'grade', label: '区分設定' },
  { key: 'sort', label: 'ソート順設定' },
];

export default function SettingsPage() {
  const { template, loading: templateLoading, error: templateError, applyPreset, removeTemplate } = useGradeTemplate();
  const { options, loading: optionsLoading, error: optionsError, addOption, updateOption, deleteOption, reorderOptions, refetch: refetchOptions } = useGradeOptionsManager();
  const { settings: sortSettings, error: sortError, updateMatchSortOrder, updateStatisticsSortOrder } = useSortSettings();
  const [activeSection, setActiveSection] = useState<SettingsSection>('grade');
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
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  const error = templateError || optionsError || sortError;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">設定</h1>

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      <div className="flex gap-6">
        {/* サイドバー */}
        <nav className="w-44 shrink-0 rounded-lg bg-gray-100 p-3">
          <ul className="space-y-1">
            {MENU_ITEMS.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => setActiveSection(item.key)}
                  className={`w-full rounded-md px-3 py-2 text-left text-sm transition-colors ${
                    activeSection === item.key
                      ? 'bg-blue-50 font-medium text-blue-700'
                      : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* メインコンテンツ */}
        <div className="min-w-0 flex-1">
          {activeSection === 'grade' && (
            <GradeSection
              template={template}
              options={options}
              optionsLoading={optionsLoading}
              showSelector={showSelector}
              onShowSelector={() => setShowSelector(true)}
              onHideSelector={() => setShowSelector(false)}
              onApplyPreset={handleApplyPreset}
              onConfirmRemove={() => setConfirmRemove(true)}
              onAdd={addOption}
              onUpdate={updateOption}
              onDelete={deleteOption}
              onReorder={reorderOptions}
            />
          )}

          {activeSection === 'sort' && (
            <SortSection
              matchSortOrder={sortSettings.matchSortOrder}
              statisticsSortOrder={sortSettings.statisticsSortOrder}
              onUpdateMatchSort={updateMatchSortOrder}
              onUpdateStatisticsSort={updateStatisticsSortOrder}
            />
          )}
        </div>
      </div>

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

/** 区分設定セクション */
function GradeSection({
  template,
  options,
  optionsLoading,
  showSelector,
  onShowSelector,
  onHideSelector,
  onApplyPreset,
  onConfirmRemove,
  onAdd,
  onUpdate,
  onDelete,
  onReorder,
}: {
  template: { id: string; name: string } | null;
  options: { id: string; label: string; sort_order: number }[];
  optionsLoading: boolean;
  showSelector: boolean;
  onShowSelector: () => void;
  onHideSelector: () => void;
  onApplyPreset: (key: string) => Promise<boolean>;
  onConfirmRemove: () => void;
  onAdd: (label: string) => Promise<boolean>;
  onUpdate: (id: string, label: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onReorder: (orderedIds: string[]) => Promise<boolean>;
}) {
  return (
    <section>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">区分設定</h2>
        {template && !showSelector && (
          <div className="flex gap-2">
            <Button variant="secondary" className="text-xs" onClick={onShowSelector}>
              テンプレートを変更
            </Button>
            <Button variant="ghost" className="text-xs text-red-600" onClick={onConfirmRemove}>
              区分を削除
            </Button>
          </div>
        )}
      </div>

      {!template && !showSelector && (
        <div className="space-y-4">
          <p className="text-sm text-gray-500">区分が設定されていません。テンプレートから選択して始めることができます。</p>
          <GradeTemplateSelector hasExisting={false} onSelect={onApplyPreset} />
        </div>
      )}

      {showSelector && (
        <div className="mb-6">
          <GradeTemplateSelector hasExisting={!!template} onSelect={onApplyPreset} onSkip={onHideSelector} />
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
              onAdd={onAdd}
              onUpdate={onUpdate}
              onDelete={onDelete}
              onReorder={onReorder}
            />
          )}
        </div>
      )}
    </section>
  );
}

/** ソート順設定セクション */
function SortSection({
  matchSortOrder,
  statisticsSortOrder,
  onUpdateMatchSort,
  onUpdateStatisticsSort,
}: {
  matchSortOrder: SortField[];
  statisticsSortOrder: SortField[];
  onUpdateMatchSort: (order: SortField[]) => void;
  onUpdateStatisticsSort: (order: SortField[]) => void;
}) {
  return (
    <section>
      <h2 className="mb-4 text-lg font-semibold">ソート順設定</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <SortOrderEditor label="対戦決定" order={matchSortOrder} onChange={onUpdateMatchSort} />
        <SortOrderEditor label="統計" order={statisticsSortOrder} onChange={onUpdateStatisticsSort} />
      </div>
    </section>
  );
}
