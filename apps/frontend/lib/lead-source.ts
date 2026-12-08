export interface LeadSourceOption {
  id:
    | 'FACEBOOK_ADS'
    | 'RTO'
    | 'REFERENCE'
    | 'WHATSAPP'
    | 'INCOMING'
    | 'RESELL'
    | 'OTHER';
  label: string;
  icon: string;
  color: string;
}

export const CREATE_LEAD_SOURCE_OPTIONS: LeadSourceOption[] = [
  {
    id: 'FACEBOOK_ADS',
    label: 'Facebook Ads',
    icon: '📘',
    color: 'border-blue-500 bg-blue-50/50 text-blue-900',
  },
  {
    id: 'RTO',
    label: 'RTO',
    icon: '↩️',
    color: 'border-rose-500 bg-rose-50/50 text-rose-900',
  },
  {
    id: 'REFERENCE',
    label: 'Reference',
    icon: '🤝',
    color: 'border-amber-500 bg-amber-50/50 text-amber-900',
  },
  {
    id: 'WHATSAPP',
    label: 'WhatsApp',
    icon: '💬',
    color: 'border-emerald-500 bg-emerald-50/50 text-emerald-900',
  },
  {
    id: 'INCOMING',
    label: 'Incoming',
    icon: '📥',
    color: 'border-purple-500 bg-purple-50/50 text-purple-900',
  },
  {
    id: 'RESELL',
    label: 'Resell',
    icon: '🔄',
    color: 'border-teal-500 bg-teal-50/50 text-teal-900',
  },
  {
    id: 'OTHER',
    label: 'Other',
    icon: '✍️',
    color: 'border-slate-500 bg-slate-50 text-slate-900',
  },
];

export const LEAD_SOURCE_ENUM_LABELS: Record<string, string> = {
  FACEBOOK_ADS: 'Facebook Ads',
  INSTAGRAM_ADS: 'Instagram Ads',
  GOOGLE_ADS: 'Google Ads',
  WEBSITE: 'Website',
  WHATSAPP: 'WhatsApp',
  WHATSAPP_BUSINESS: 'WhatsApp',
  RTO: 'RTO',
  REFERENCE: 'Reference',
  RESELL: 'Resell',
  INCOMING: 'Incoming',
  MANUAL: 'Direct / Manual',
  OTHER: 'Other',
};

/**
 * Formats a lead's source cleanly for UI displays, Pending Sheet, and Excel exports.
 * When `sourceType === 'OTHER'` and `customSourceName` is present, surfaces the manual entry.
 */
export function formatLeadSourceLabel(
  sourceType?: string | null,
  customSourceName?: string | null,
  sourceName?: string | null,
  options?: { fallback?: string; prefixOther?: boolean },
): string {
  const fallback = options?.fallback ?? 'Direct / Manual';
  const cleanCustom = customSourceName?.trim();
  const upperType = sourceType ? String(sourceType).trim().toUpperCase() : '';

  if (upperType === 'OTHER' || (!upperType && cleanCustom)) {
    if (cleanCustom) {
      return options?.prefixOther ? `Other (${cleanCustom})` : cleanCustom;
    }
    return 'Other';
  }

  if (upperType && LEAD_SOURCE_ENUM_LABELS[upperType]) {
    return LEAD_SOURCE_ENUM_LABELS[upperType];
  }

  if (sourceName && sourceName.trim()) {
    const upperName = sourceName.trim().toUpperCase();
    if (LEAD_SOURCE_ENUM_LABELS[upperName]) {
      return LEAD_SOURCE_ENUM_LABELS[upperName];
    }
    return sourceName.trim();
  }

  if (upperType) {
    return upperType.replace(/_/g, ' ');
  }

  return fallback;
}
