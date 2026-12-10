'use client';

import React, { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../../context/auth-context';
import { RoleGuard } from '../../components/auth/role-guard';
import { AppLayout } from '../../components/layout/app-layout';
import { SalesFollowUpPopup } from '../../components/sales/sales-followup-popup';
import { hasExtraRouteAccess } from '../../lib/permissions';

function SalesScopeGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const cleanPath = (pathname || '').split('?')[0].replace(/\/+$/, '') || '/';
  const extraPerms = Array.isArray(user?.extraPermissions) ? user.extraPermissions : [];

  // 1. Block SALESPERSON from Resell Team Desk & Calling Workspace unless granted FOLLOWUP_CARE.
  // Note: /sales/customer-care/history (Client History) remains accessible to SALESPERSON.
  const isBlockedResellDesk =
    user?.role === 'SALESPERSON' &&
    (cleanPath === '/sales/customer-care' || cleanPath === '/sales/customer-care/calling') &&
    !extraPerms.includes('FOLLOWUP_CARE');

  // 2. Block FOLLOWUP_EXECUTIVE from sales-only routes unless explicitly granted via extraPermissions.
  const isCustomerCareRoute =
    cleanPath === '/sales/customer-care' ||
    cleanPath.startsWith('/sales/customer-care/') ||
    cleanPath === '/sales/messages';
  const isBlockedSalesDesk =
    user?.role === 'FOLLOWUP_EXECUTIVE' &&
    !isCustomerCareRoute &&
    !hasExtraRouteAccess(extraPerms, cleanPath);

  useEffect(() => {
    if (isBlockedResellDesk) {
      router.replace('/sales');
    } else if (isBlockedSalesDesk) {
      router.replace('/sales/customer-care');
    }
  }, [isBlockedResellDesk, isBlockedSalesDesk, router]);

  if (isBlockedResellDesk || isBlockedSalesDesk) {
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
