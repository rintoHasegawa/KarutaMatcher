import type { FormEvent } from 'react';

import { ROLE_LABELS } from '@/constants/role';
import type { Player } from '@/types/tables';

/** 招待で選べる権限 */
export type InviteRole = 'editor' | 'viewer';

type InviteFormProps = {
  email: string;
  role: InviteRole;
  /** 選んでいる選手（選んでいなければ空文字） */
  playerId: string;
  /** 選べる選手（どのメンバーにも結びついていない選手） */
  players: Player[];
  inviting: boolean;
  onEmailChange: (email: string) => void;
  onRoleChange: (role: InviteRole) => void;
  onPlayerChange: (playerId: string) => void;
  onSubmit: (e: FormEvent) => void;
};

/** メンバーの招待フォーム（入力内容は，送信の失敗や一覧の取り直しの後も残すため親が持つ） */
export function InviteForm({
  email,
  role,
  playerId,
  players,
  inviting,
  onEmailChange,
  onRoleChange,
  onPlayerChange,
  onSubmit,
}: InviteFormProps) {
  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-wrap items-end gap-3">
      <div className="min-w-56 flex-1">
        <label htmlFor="inviteEmail" className="block text-sm font-medium text-gray-700">
          メールアドレス
        </label>
        <input
          id="inviteEmail"
          type="email"
          required
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          className="mt-1 block w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          placeholder="member@example.com"
        />
      </div>
      <div>
        <label htmlFor="inviteRole" className="block text-sm font-medium text-gray-700">
          権限
        </label>
        <select
          id="inviteRole"
          value={role}
          onChange={(e) => onRoleChange(e.target.value as InviteRole)}
          className="mt-1 block rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
        >
          <option value="editor">{ROLE_LABELS.editor}</option>
          <option value="viewer">{ROLE_LABELS.viewer}</option>
        </select>
      </div>
      <div>
        <label htmlFor="invitePlayer" className="block text-sm font-medium text-gray-700">
          選手
        </label>
        <select
          id="invitePlayer"
          required
          value={playerId}
          onChange={(e) => onPlayerChange(e.target.value)}
          className="mt-1 block max-w-48 rounded border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
        >
          <option value="">選んでください</option>
          {players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <button
        type="submit"
        disabled={inviting}
        className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {inviting ? '送信中...' : '招待する'}
      </button>
    </form>
  );
}
