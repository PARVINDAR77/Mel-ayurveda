'use client';

import React, { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../../context/auth-context';
import { RoleGuard } from '../../components/auth/role-guard';
import { AppLayout } from '../../components/layout/app-layout';
import { SalesFollowUpPopup } from '../../components/sales/sales-followup-popup';

function SalesScopeGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const cleanPath = (pathname || '').split('?')[0];
  // Block SALESPERSON from Resell Team Desk & Calling Workspace unless explicitly granted FOLLOWUP_CARE extra right.
  // Note: /sales/customer-care/history (Client History) remains accessible to SALESPERSON.
  const isBlockedResellDesk =
    user?.role === 'SALESPERSON' &&
    (cleanPath === '/sales/customer-care' || cleanPath === '/sales/customer-care/calling') &&
    !(Array.isArray(user.extraPermissions) && user.extraPermissions.includes('FOLLOWUP_CARE'));

  useEffect(() => {
    if (isBlockedResellDesk) {
      router.replace('/sales');
    }
  }, [isBlockedResellDesk, router]);

  if (isBlockedResellDesk) {
    return null;
  }

  return <>{children}</>;
}

export default function SalesLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const title =
    user?.role === 'FOLLOWUP_EXECUTIVE'
      ? 'Panel 06: Resell Team Desk'
      : 'Panel 02: Salesperson Workspace & Calling Queue';

  return (
    <RoleGuard allowedRoles={['SUPER_ADMIN', 'SALESPERSON', 'FOLLOWUP_EXECUTIVE']}>
      <SalesScopeGuard>
        <AppLayout title={title}>
          <SalesFollowUpPopup />
          {children}
        </AppLayout>
      </SalesScopeGuard>
    </RoleGuard>
  );
}
