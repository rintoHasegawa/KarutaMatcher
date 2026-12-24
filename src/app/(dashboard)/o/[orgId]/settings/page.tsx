'use client';

import { useState } from 'react';

import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { orgPath } from '@/constants/org';
import { useSession } from '@/contexts/auth-context';
import { ORG_SETTINGS_ROLES, WRITE_ROLES } from '@/lib/auth/roles';
import { GradeOptionList } from '@/features/grade-management/components/GradeOptionList';
import { GradeTemplateSelector } from '@/features/grade-management/components/GradeTemplateSelector';
import { SortOrderEditor } from '@/features/grade-management/components/SortOrderEditor';
import {
  useGradeOptionsManager,
  type GradeLabelDrafts,
} from '@/features/grade-management/hooks/use-grade-options-manager';
import { useGradeTemplate } from '@/features/grade-management/hooks/use-grade-template';
import { useSortSettings } from '@/features/grade-management/hooks/use-sort-settings';

type SettingsSection = 'grade' | 'sort';

const MENU_ITEMS: { key: SettingsSection; label: string }[] = [
  { key: 'grade', label: '区分設定' },
  { key: 'sort', label: 'ソート順設定' },
];

export default function SettingsPage() {
  const session = useSession();
  // ロール判定はここで一括して行い、子には boolean で渡す（RoleGuard と併用しない）。
  // 区分（grade_options）の追加・編集・削除・並べ替えは editor 以上、
  // テンプレートの選択・変更・削除とソート順の変更は master 以上（SPEC_02「権限ごとの操作範囲」）
  const canEditOptions = WRITE_ROLES.includes(session.role);
  const canManageOrgSettings = ORG_SETTINGS_ROLES.includes(session.role);
  const { template, loading: templateLoading, error: templateError, applyPreset, removeTemplate } = useGradeTemplate();
  const {
    options,
    labelDrafts,
    notice,
    loading: optionsLoading,
    error: optionsError,
    addOption,
    updateOption,
    deleteOption,
    reorderOptions,
    refetch: refetchOptions,
  } = useGradeOptionsManager({ sharePath: orgPath(session.orgId, '/settings'), readOnly: !canEditOptions });
  const { sortOrder, error: sortError, updateSortOrder } = useSortSettings();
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
      <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
        <p className="text-gray-500">読み込み中...</p>
      </div>
    );
  }

  const error = templateError || optionsError || sortError;

  return (
    <div className={`${PAGE_CONTAINER_CLASS} py-8`}>
      <h1 className="mb-6 text-2xl font-bold">設定</h1>

      {!canEditOptions && (
        <p className="mb-4 rounded bg-gray-50 px-3 py-2 text-sm text-gray-500">閲覧のみ可能です。変更するには編集権限が必要です。</p>
      )}

      {error && <p className="mb-4 text-sm text-red-700">{error}</p>}
      {notice && (
        <p role="alert" className="mb-4 text-sm text-amber-800">
          {notice}
        </p>
      )}

      {/* 狭い幅ではサイドバーの固定幅で本文が潰れるため，sm 未満は縦並びにする */}
      <div className="flex flex-col gap-6 sm:flex-row">
        {/* サイドバー */}
        <nav className="rounded-lg bg-gray-100 p-3 sm:w-44 sm:shrink-0">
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
              labelDrafts={labelDrafts}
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
              canEditOptions={canEditOptions}
              canManageTemplate={canManageOrgSettings}
            />
          )}

          {activeSection === 'sort' && (
            <section>
              <h2 className="mb-4 text-lg font-semibold">ソート順設定</h2>
              <SortOrderEditor label="ソート項目の並び順" order={sortOrder} onChange={updateSortOrder} readOnly={!canManageOrgSettings} />
              {canEditOptions && !canManageOrgSettings && (
                <p className="mt-2 text-sm text-gray-500">ソート順はマスターが変更できます。</p>
              )}
            </section>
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
  labelDrafts,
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
  canEditOptions,
  canManageTemplate,
}: {
  template: { id: string; name: string } | null;
  options: { id: string; label: string; sort_order: number }[];
  labelDrafts: GradeLabelDrafts;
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
  /** 区分の追加・編集・削除・並べ替えを出すか（editor 以上） */
  canEditOptions: boolean;
  /** テンプレートの選択・変更・削除を出すか（master 以上） */
  canManageTemplate: boolean;
}) {
  return (
    <section>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">区分設定</h2>
        {canManageTemplate && template && !showSelector && (
          <div className="flex gap-2">
            <Button variant="secondary" className="text-xs" onClick={onShowSelector}>
              テンプレートを変更
            </Button>
            <Button variant="ghost" className="text-xs text-red-700" onClick={onConfirmRemove}>
              区分を削除
            </Button>
          </div>
        )}
      </div>

      {!template && !showSelector && (
        <div className="space-y-4">
          {!canManageTemplate ? (
            <p className="text-sm text-gray-500">
              区分が設定されていません。
              {/* editor は自分では設定できないため，誰に頼めばよいかを示す */}
              {canEditOptions && '区分のテンプレートはマスターが設定できます。'}
            </p>
          ) : (
            <>
              <p className="text-sm text-gray-500">区分が設定されていません。テンプレートから選択して始めることができます。</p>
              <GradeTemplateSelector hasExisting={false} onSelect={onApplyPreset} />
            </>
          )}
        </div>
      )}

      {showSelector && canManageTemplate && (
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
              readOnly={!canEditOptions}
              labelDrafts={labelDrafts}
            />
          )}
        </div>
      )}
    </section>
  );
}

