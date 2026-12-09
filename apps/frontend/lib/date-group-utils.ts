export type DateFilterPreset = 'ALL' | 'TODAY' | 'YESTERDAY' | 'LAST_7_DAYS' | 'CUSTOM';

export const IST_TIMEZONE = 'Asia/Kolkata';

export const DEFAULT_OFFICIAL_SHEET_HEADERS: string[] = [
  'Source Of Lead',
  'PAYMENT MODE',
  'DELIVERED / INTRANSIT/RTO/SHIPPED',
  'ORDER ID',
  'DATE',
  'Agent',
  "CUSTOMER'S NAME",
  'MOBILE',
  'AL. MOBILE',
  'ADDRESS',
  'PIN CODE',
  'CITY',
  'STATE',
  'DISEASE',
  'AMOUNT',
  'PRODUCT - 1',
  'QUANITY',
  'PRODUCT - 2',
  'QUANITY',
  'PRODUCT - 3',
  'QUANITY',
  'PRODUCT - 4',
  'QUANITY',
  'PRODUCT - 5',
  'QUANITY',
  'PRODUCT - 6',
  'QUANITY',
];

export interface DateGroupedSection<T> {
  dateKey: string;
  label: string;
  shortDate: string;
  isToday: boolean;
  isYesterday: boolean;
  rows: T[];
  totalAmount: number;
}

/**
 * Converts a Date or ISO timestamp into an IST (Asia/Kolkata) calendar key: "YYYY-MM-DD".
 */
export function getIstDateKey(input?: string | Date | null): string {
  if (!input) return 'UNKNOWN';
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return 'UNKNOWN';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getTodayIstKey(): string {
  return getIstDateKey(new Date());
}

export function getYesterdayIstKey(): string {
  return getIstDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
}

export function getIstDaysAgoKey(daysAgo: number): string {
  return getIstDateKey(new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000));
}

export function formatIstDateBanner(dateKey: string): {
  label: string;
  shortDate: string;
  isToday: boolean;
  isYesterday: boolean;
} {
  if (!dateKey || dateKey === 'UNKNOWN') {
    return {
      label: 'Undated Records',
      shortDate: 'Undated',
      isToday: false,
      isYesterday: false,
    };
  }

  const anchor = new Date(`${dateKey}T12:00:00+05:30`);
  if (Number.isNaN(anchor.getTime())) {
    return {
      label: dateKey,
      shortDate: dateKey,
      isToday: false,
      isYesterday: false,
    };
  }

  const shortDate = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(anchor);

  const weekday = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    weekday: 'short',
  }).format(anchor);

  const todayKey = getTodayIstKey();
  const yesterdayKey = getYesterdayIstKey();

  if (dateKey === todayKey) {
    return {
      label: `Today — ${shortDate}`,
      shortDate,
      isToday: true,
      isYesterday: false,
    };
  }
  if (dateKey === yesterdayKey) {
    return {
      label: `Yesterday — ${shortDate}`,
      shortDate,
      isToday: false,
      isYesterday: true,
    };
  }
  return {
    label: `${shortDate} (${weekday})`,
    shortDate,
    isToday: false,
    isYesterday: false,
  };
}

export function formatIstTime(input?: string | Date | null): string {
  if (!input) return '—';
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatIstDateTime(input?: string | Date | null): string {
  if (!input) return '—';
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function filterRowsByIstDate<T>(
  rows: T[],
  getDate: (row: T) => string | Date | null | undefined,
  preset: DateFilterPreset,
  customDate?: string,
): T[] {
  if (preset === 'ALL') return rows;

  const todayKey = getTodayIstKey();
  const yesterdayKey = getYesterdayIstKey();
  const sevenDaysFloor = getIstDaysAgoKey(6);

  return rows.filter((row) => {
    const key = getIstDateKey(getDate(row));
    if (preset === 'TODAY') return key === todayKey;
    if (preset === 'YESTERDAY') return key === yesterdayKey;
    if (preset === 'LAST_7_DAYS') return key !== 'UNKNOWN' && key >= sevenDaysFloor && key <= todayKey;
    if (preset === 'CUSTOM') {
      if (!customDate) return true;
      return key === customDate;
    }
    return true;
  });
}

export function groupRowsByIstDate<T>(
  rows: T[],
  getDate: (row: T) => string | Date | null | undefined,
  getAmount?: (row: T) => number,
): DateGroupedSection<T>[] {
  const buckets = new Map<string, T[]>();

  for (const row of rows) {
    const key = getIstDateKey(getDate(row));
    const existing = buckets.get(key);
    if (existing) {
      existing.push(row);
    } else {
      buckets.set(key, [row]);
    }
  }

  const sortedKeys = Array.from(buckets.keys()).sort((a, b) => {
    if (a === 'UNKNOWN') return 1;
    if (b === 'UNKNOWN') return -1;
    return b.localeCompare(a);
  });

  return sortedKeys.map((dateKey) => {
    const groupRows = buckets.get(dateKey) || [];
    const banner = formatIstDateBanner(dateKey);
    const totalAmount = getAmount
      ? groupRows.reduce((sum, item) => sum + (Number(getAmount(item)) || 0), 0)
      : 0;

    return {
      dateKey,
      label: banner.label,
      shortDate: banner.shortDate,
      isToday: banner.isToday,
      isYesterday: banner.isYesterday,
      rows: groupRows,
      totalAmount,
    };
  });
}
