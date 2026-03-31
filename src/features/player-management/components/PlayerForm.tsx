'use client';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { PLAYER_NAME_MAX_LENGTH } from '@/constants/player';
import { RANKS } from '@/constants/rank';
import type { Database } from '@/types/database';

import type { PlayerFormData, PlayerFormErrors } from '../hooks/use-player-form';

type GradeOption = Database['public']['Tables']['grade_options']['Row'];

type PlayerFormProps = {
  formData: PlayerFormData;
  errors: PlayerFormErrors;
  gradeOptions: GradeOption[];
  submitting: boolean;
  submitLabel: string;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
  onFieldChange: <K extends keyof PlayerFormData>(key: K, value: PlayerFormData[K]) => void;
};

/** 選手登録・編集の共通フォーム */
export function PlayerForm({
  formData,
  errors,
  gradeOptions,
  submitting,
  submitLabel,
  onSubmit,
  onCancel,
  onFieldChange,
}: PlayerFormProps) {
  const rankOptions = RANKS.map((r) => ({ value: r, label: `${r}級` }));
  const gradeSelectOptions = gradeOptions.map((g) => ({ value: g.id, label: g.label }));

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Input
        id="name"
        label="名前"
        value={formData.name}
        error={errors.name}
        maxLength={PLAYER_NAME_MAX_LENGTH}
        onChange={(e) => onFieldChange('name', e.target.value)}
        placeholder="選手名を入力"
        required
      />

      <Select
        id="rank"
        label="級"
        value={formData.rank}
        error={errors.rank}
        options={rankOptions}
        onChange={(e) => onFieldChange('rank', e.target.value as PlayerFormData['rank'])}
      />

      <Select
        id="gradeOptionId"
        label="区分"
        value={formData.gradeOptionId}
        options={gradeSelectOptions}
        placeholder="未設定"
        onChange={(e) => onFieldChange('gradeOptionId', e.target.value)}
      />

      <div className="flex items-center gap-2">
        <input
          id="isGuest"
          type="checkbox"
          checked={formData.isGuest}
          onChange={(e) => onFieldChange('isGuest', e.target.checked)}
          className="h-4 w-4 rounded border-gray-300"
        />
        <label htmlFor="isGuest" className="text-sm font-medium text-gray-700">
          ゲスト選手
        </label>
      </div>

      {formData.isGuest && (
        <Input
          id="guestOrgName"
          label="所属かるた会名"
          value={formData.guestOrgName}
          onChange={(e) => onFieldChange('guestOrgName', e.target.value)}
          placeholder="所属かるた会名を入力"
        />
      )}

      <div className="flex justify-end gap-2 pt-4">
        <Button type="button" variant="secondary" onClick={onCancel}>
          キャンセル
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? '保存中...' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
