'use client';

import React, { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { RoleGuard } from '../../components/auth/role-guard';
import { AppLayout } from '../../components/layout/app-layout';
import { CourierClientHistoryTrigger } from '../../components/operations/courier-client-history-modal';
import { CourierFollowUpPopup } from '../../components/operations/courier-followup-popup';
import { useAuth } from '../../context/auth-context';
import { COURIER_TRACKING_ALLOWED_ROUTES, hasExtraRouteAccess } from '../../lib/permissions';

function CourierTrackingScopeGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const cleanPath = (pathname || '').split('?')[0].replace(/\/+$/, '') || '/';
  const matchesDefaultCourierRoute = COURIER_TRACKING_ALLOWED_ROUTES.some((allowed) =>
    allowed === '/management'
      ? cleanPath === '/management'
      : cleanPath === allowed || cleanPath.startsWith(`${allowed}/`),
  );
  const isCourierTrackingAllowed =
    !user ||
    user.role !== 'MANAGEMENT' ||
    matchesDefaultCourierRoute ||
    hasExtraRouteAccess(user.extraPermissions, cleanPath);

  useEffect(() => {
    if (!isCourierTrackingAllowed) {
      router.replace('/management');
    }
  }, [isCourierTrackingAllowed, router]);

  if (!isCourierTrackingAllowed) {
    return null;
  }

  return <>{children}</>;
}

export default function ManagementLayout({ children }: { children: React.ReactNode }) {
  return (
    <RoleGuard allowedRoles={['SUPER_ADMIN', 'MANAGEMENT']}>
      <CourierTrackingScopeGuard>
        <AppLayout
          title="Panel 05: Courier Tracking"
          headerAction={<CourierClientHistoryTrigger />}
        >
          <CourierFollowUpPopup />
          {children}
        </AppLayout>
      </CourierTrackingScopeGuard>
    </RoleGuard>
  );
}
