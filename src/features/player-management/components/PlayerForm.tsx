'use client';

import { useRef, useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Input, isOverSoftLimit } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { PLAYER_NAME_MAX_LENGTH, PLAYER_NAME_KANA_MAX_LENGTH, GUEST_ORG_NAME_MAX_LENGTH } from '@/constants/player';
import { RANKS } from '@/constants/rank';
import type { Database } from '@/types/database';
import { isKatakanaOnly, toKatakana } from '@/utils/kana';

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
  const composingRef = useRef(false);
  const [isComposing, setIsComposing] = useState(false);
  const rankOptions = RANKS.map((r) => ({ value: r, label: `${r}級` }));
  const gradeSelectOptions = gradeOptions.map((g) => ({ value: g.id, label: g.label }));

  const kanaHasInvalidChars = !isComposing && formData.nameKana.trim() !== '' && !isKatakanaOnly(formData.nameKana.trim());
  const hasLimitError =
    isOverSoftLimit(formData.name, PLAYER_NAME_MAX_LENGTH) ||
    isOverSoftLimit(formData.nameKana, PLAYER_NAME_KANA_MAX_LENGTH) ||
    isOverSoftLimit(formData.guestOrgName, GUEST_ORG_NAME_MAX_LENGTH);
  const hasValidationError = kanaHasInvalidChars || hasLimitError;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Input
        id="name"
        label="名前"
        value={formData.name}
        error={errors.name}
        softLimit={PLAYER_NAME_MAX_LENGTH}
        hint={`表示用の名前です（最大${PLAYER_NAME_MAX_LENGTH}文字）`}
        onChange={(e) => onFieldChange('name', e.target.value)}
        placeholder="選手名を入力"
        required
      />

      <div>
        <Input
          id="nameKana"
          label="ナマエ（カナ）"
          value={formData.nameKana}
          error={errors.nameKana}
          softLimit={PLAYER_NAME_KANA_MAX_LENGTH}
          hint="並べ替え・検索に使用します"
          onCompositionStart={() => { composingRef.current = true; setIsComposing(true); }}
          onCompositionEnd={(e) => {
            composingRef.current = false;
            setIsComposing(false);
            onFieldChange('nameKana', toKatakana((e.target as HTMLInputElement).value));
          }}
          onChange={(e) => {
            if (composingRef.current) {
              onFieldChange('nameKana', e.target.value);
            } else {
              onFieldChange('nameKana', toKatakana(e.target.value));
            }
          }}
          placeholder="カタカナで入力"
          required
        />
        {kanaHasInvalidChars && (
          <p className="mt-1 text-xs text-amber-600">カタカナで入力してください</p>
        )}
      </div>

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
          softLimit={GUEST_ORG_NAME_MAX_LENGTH}
          hint={`最大${GUEST_ORG_NAME_MAX_LENGTH}文字`}
          onChange={(e) => onFieldChange('guestOrgName', e.target.value)}
          placeholder="所属かるた会名を入力"
        />
      )}

      <div className="flex items-center gap-2">
        <input
          id="isActive"
          type="checkbox"
          checked={formData.isActive}
          onChange={(e) => onFieldChange('isActive', e.target.checked)}
          className="h-4 w-4 rounded border-gray-300"
        />
        <label htmlFor="isActive" className="text-sm font-medium text-gray-700">
          アクティブ
        </label>
        {!formData.isActive && (
          <span className="text-xs text-gray-500">（対戦決定の参加者選択に表示されません）</span>
        )}
      </div>

      <div className="flex justify-end gap-2 pt-4">
        <Button type="button" variant="secondary" onClick={onCancel}>
          キャンセル
        </Button>
        <Button type="submit" disabled={submitting || hasValidationError}>
          {submitting ? '保存中...' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
