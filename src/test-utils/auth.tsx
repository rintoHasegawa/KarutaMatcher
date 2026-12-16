import { render } from '@testing-library/react';
import type { RenderOptions } from '@testing-library/react';

import { AuthProvider, type AuthSession } from '@/contexts/auth-context';
import { OrgProvider } from '@/contexts/org-context';

const DEFAULT_SESSION: AuthSession = {
  userId: 'test-user-id',
  orgId: 'test-org-id',
  role: 'editor',
  email: 'test@example.com',
};

/** AuthProvider + OrgProvider 付きで render する */
export function renderWithAuth(
  ui: React.ReactElement,
  options?: { session?: Partial<AuthSession> } & Omit<RenderOptions, 'wrapper'>,
) {
  const { session: sessionOverrides, ...renderOptions } = options ?? {};
  const session = { ...DEFAULT_SESSION, ...sessionOverrides };

  return render(ui, {
    wrapper: ({ children }) => (
      <AuthProvider session={session}>
        <OrgProvider orgId={session.orgId}>
          {children}
        </OrgProvider>
      </AuthProvider>
    ),
    ...renderOptions,
  });
}
