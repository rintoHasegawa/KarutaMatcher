'use client';

import { ErrorAlert } from '@/components/ui/ErrorAlert';
import { useLogout } from '@personal/hooks/use-logout';

import { ActionButton } from './ActionButton';

/** ログアウトのボタン */
export function LogoutButton() {
  const { logout, pending, error } = useLogout();
  return (
    <div className="space-y-2">
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <ActionButton variant="secondary" className="w-full" disabled={pending} onClick={logout}>
        {pending ? 'ログアウトしています...' : 'ログアウト'}
      </ActionButton>
    </div>
  );
}
