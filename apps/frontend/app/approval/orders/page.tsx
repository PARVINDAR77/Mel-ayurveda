'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * The legacy Panel 03 "Formulation Orders" route has been retired.
 * Confirmation Team now works strictly across Pending Sheet (/approval)
 * and Confirm Sheet (/approval/follow-ups). Redirect bookmarks safely.
 */
export default function ApprovalOrdersRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/approval');
  }, [router]);

  return (
    <div className="flex min-h-[240px] items-center justify-center text-xs font-medium text-slate-500">
      Redirecting to Pending Sheet...
    </div>
  );
}
