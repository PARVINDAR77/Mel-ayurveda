'use client';

import React, { Suspense } from 'react';
import { TeamMessenger } from '../../../components/messages/team-messenger';

export default function SalesMessagesPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-500">Loading messages...</div>}>
      <TeamMessenger panelContext="SALES" basePath="/sales/messages" />
    </Suspense>
  );
}
