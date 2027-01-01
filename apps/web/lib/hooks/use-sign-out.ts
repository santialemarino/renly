'use client';

import { userSignOut } from '@/auth';
import { LOGIN_ROUTE } from '@/config/routes';
import { usePendingRouter } from '@/lib/hooks/use-pending-router';
import { clearQuickSaveDrafts } from '@/lib/quick-save-draft';

// Signs the person out and leaves nothing they wrote on this device. Every way of signing out uses it.
export function useSignOut(): () => Promise<void> {
  const router = usePendingRouter();

  return async () => {
    await userSignOut();
    clearQuickSaveDrafts();
    router.push(LOGIN_ROUTE);
  };
}
