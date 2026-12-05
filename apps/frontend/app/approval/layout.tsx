'use client';

import React from 'react';
import { RoleGuard } from '../../components/auth/role-guard';
import { AppLayout } from '../../components/layout/app-layout';

export default function ApprovalLayout({ children }: { children: React.ReactNode }) {
  return (
    <RoleGuard allowedRoles={['SUPER_ADMIN', 'APPROVAL_OFFICER', 'PENDING_REVIEWER']}>
      <AppLayout title="Panel 03: Confirmation Team">{children}</AppLayout>
    </RoleGuard>
  );
}
