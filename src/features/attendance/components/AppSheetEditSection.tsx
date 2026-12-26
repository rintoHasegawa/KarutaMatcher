'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import type { AttendanceSheetDetail } from '@/types/attendance';
import type { AppChoiceInput, AppSheetSnapshot } from '@/utils/attendance-choice';

import type { AppSheetUpdateResult } from '../hooks/use-attendance-sheet';

import { AppAttendanceSheetForm } from './AppAttendanceSheetForm';

type AppSheetEditSectionProps = {
  sheet: AttendanceSheetDetail;
  busy: boolean;
  canManage: boolean;
  update: (title: string, choices: AppChoiceInput[], expected: AppSheetSnapshot) => Promise<AppSheetUpdateResult>;
};

/** 出欠表の詳細から，編集する名前・候補を取り出す（アプリの出欠表の候補は必ず日付を持つ） */
function toSnapshot(sheet: AttendanceSheetDetail): AppSheetSnapshot {
  return {
    title: sheet.title,
    choices: sheet.choices
      .filter((c): c is typeof c & { date: string } => c.date !== null)
      .map((c) => ({ id: c.id, date: c.date, timeLabel: c.timeLabel })),
  };
}

/** アプリの出欠表の名前・候補を変える欄（master 以上） */
export function AppSheetEditSection({ sheet, busy, canManage, update }: AppSheetEditSectionProps) {
  const [editingSheet, setEditingSheet] = useState(false);

  // 欄を出さない間も編集中の状態を保つため，呼び出し側ではなくここで出し分ける
  if (!canManage) return null;

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4">
      {editingSheet ? (
        <>
          <h2 className="mb-3 text-base font-semibold text-gray-800">出欠表を編集</h2>
          <AppAttendanceSheetForm
            initial={toSnapshot(sheet)}
            submitLabel="保存"
            submitting={busy}
            onSubmit={async ({ title, choices }, expected) => {
              // 編集では，フォームが編集を始めたときの内容を必ず渡す
              if (!expected) return null;
              const result = await update(title, choices, expected);
              if (result.kind === 'saved') setEditingSheet(false);
              return result.kind === 'conflict' ? toSnapshot(result.latest) : null;
            }}
            onCancel={() => setEditingSheet(false)}
          />
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-gray-700">名前・候補（日付と時間帯）を変えられます。</p>
          <Button type="button" variant="secondary" onClick={() => setEditingSheet(true)} disabled={busy}>
            出欠表を編集
          </Button>
        </div>
      )}
    </section>
  );
}
