'use client';

import { useState } from 'react';

import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { AttendanceSheetDetail } from '@/types/attendance';
import type { AnswerInput, AppChoiceInput, AppSheetSnapshot } from '@/utils/attendance-choice';

import type { AppSheetUpdateResult } from '../hooks/use-attendance-sheet';

import { AnswerLinkSection } from './AnswerLinkSection';
import { AppSheetEditSection } from './AppSheetEditSection';
import { ResponseEditSection, type ResponseDeleteTarget } from './ResponseEditSection';

type AppAttendanceSheetToolsProps = {
  sheet: AttendanceSheetDetail;
  busy: boolean;
  /** 出欠表の編集・URL の発行し直し・回答の修正と削除ができる（master 以上） */
  canManage: boolean;
  update: (title: string, choices: AppChoiceInput[], expected: AppSheetSnapshot) => Promise<AppSheetUpdateResult>;
  regenerateLink: () => Promise<boolean>;
  saveResponse: (responseId: string, input: AnswerInput) => Promise<boolean>;
  deleteResponse: (responseId: string) => Promise<boolean>;
};

/**
 * アプリの出欠表の操作（Issue #274）．
 * 回答用 URL の表示・コピー（editor 以上．API が editor 以上にだけ URL を返す），
 * 出欠表の編集・URL の発行し直し・回答の修正と削除（master 以上）
 */
export function AppAttendanceSheetTools({
  sheet,
  busy,
  canManage,
  update,
  regenerateLink,
  saveResponse,
  deleteResponse,
}: AppAttendanceSheetToolsProps) {
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ResponseDeleteTarget | null>(null);
  const [copied, setCopied] = useState(false);

  return (
    <div className="space-y-4">
      <AnswerLinkSection
        answerPath={sheet.answerPath}
        busy={busy}
        canManage={canManage}
        copied={copied}
        onCopiedChange={setCopied}
        onIssue={() => regenerateLink()}
        onRegenerate={() => setConfirmRegenerate(true)}
      />
      <AppSheetEditSection sheet={sheet} busy={busy} canManage={canManage} update={update} />
      <ResponseEditSection
        sheet={sheet}
        busy={busy}
        canManage={canManage}
        saveResponse={saveResponse}
        onDelete={setDeleteTarget}
      />

      {/* 直下の子の並び（space-y の余白）を保つため，確認ダイアログは欄の後ろにまとめて置く */}
      <ConfirmDialog
        open={confirmRegenerate}
        title="回答用 URL を作り直す"
        message="新しい URL を発行します。今の URL は使えなくなるので、新しい URL を共有し直してください（集めた回答は消えません）。"
        confirmLabel="作り直す"
        onConfirm={async () => {
          setConfirmRegenerate(false);
          setCopied(false);
          await regenerateLink();
        }}
        onCancel={() => setConfirmRegenerate(false)}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        title="回答を削除"
        message={`${deleteTarget?.name ?? ''} さんの回答を削除します。`}
        onConfirm={async () => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) await deleteResponse(target.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
