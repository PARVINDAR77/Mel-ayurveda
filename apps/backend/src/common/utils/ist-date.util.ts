/**
 * India Standard Time (IST = UTC+05:30) date-boundary utilities.
 * Ensures analytics and billing "Today" / "Yesterday" / "This Month" boundaries
 * are always accurate on UTC Linux/Docker production servers.
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getIstDateKey(reference: Date = new Date()): string {
  const ist = new Date(reference.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getIstDayBounds(dateOrKey?: string | Date): { start: Date; end: Date } {
  const key =
    typeof dateOrKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateOrKey.trim())
      ? dateOrKey.trim()
      : dateOrKey instanceof Date
      ? getIstDateKey(dateOrKey)
      : getIstDateKey();
  const start = new Date(`${key}T00:00:00.000+05:30`);
  const end = new Date(`${key}T23:59:59.999+05:30`);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    const fallbackKey = getIstDateKey();
    return {
      start: new Date(`${fallbackKey}T00:00:00.000+05:30`),
      end: new Date(`${fallbackKey}T23:59:59.999+05:30`),
    };
  }
  return { start, end };
}

export function getIstMonthStart(reference: Date = new Date()): Date {
  const key = getIstDateKey(reference);
  const [y, m] = key.split('-');
  return new Date(`${y}-${m}-01T00:00:00.000+05:30`);
}

/**
 * Parses Delhivery timestamps cleanly: naive timestamps without timezone offset
 * (e.g. "2026-12-04T12:30:13.272") are IST (+05:30), NOT UTC!
 */
export function parseIstTimestamp(raw?: string | Date | null): Date {
  if (!raw) return new Date();
  if (raw instanceof Date) return isNaN(raw.getTime()) ? new Date() : raw;
  const str = String(raw).trim();
  if (!str) return new Date();

  // Already has explicit timezone suffix (Z or +HH:MM / -HH:MM)
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
    const dt = new Date(str);
    return isNaN(dt.getTime()) ? new Date() : dt;
  }

  // ISO-like without TZ: "2026-12-04T12:30:13.272" or "2026-12-04 12:30:13"
  const normalized = str.replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(normalized)) {
    const dt = new Date(`${normalized}+05:30`);
    if (!isNaN(dt.getTime())) return dt;
  }

  const fallback = new Date(str);
  return isNaN(fallback.getTime()) ? new Date() : fallback;
}
