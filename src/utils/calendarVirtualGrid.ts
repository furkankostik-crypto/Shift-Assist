export const MS_PER_DAY = 86_400_000;
export const MS_PER_WEEK = 604_800_000;

/**
 * Exact integer top pixel offset for a week row inside a virtualized 6-row viewport.
 * Telescoping math ensures zero cumulative rounding drift across hundreds of weeks.
 */
export function getRowTop(weekIndex: number, containerHeight: number): number {
  return Math.round((weekIndex * containerHeight) / 6);
}

/**
 * Exact integer pixel height for a week row, guaranteed to sum to exact containerHeight
 * across any 6 consecutive rows for integer containerHeight values.
 */
export function getRowHeight(weekIndex: number, containerHeight: number): number {
  return getRowTop(weekIndex + 1, containerHeight) - getRowTop(weekIndex, containerHeight);
}

const dateUtcCache = new Map<string, number>();

/**
 * Parses YYYY-MM-DD (or leading 10 chars of an ISO string) into UTC midnight ms.
 * Returns null if malformed or not a valid calendar date.
 */
export function parseDateStrUtcMs(dateStr: string): number | null {
  if (!dateStr || dateStr.length < 10) return null;
  const key = dateStr.length === 10 ? dateStr : dateStr.slice(0, 10);
  const cached = dateUtcCache.get(key);
  if (cached !== undefined) return cached;

  if (key.charCodeAt(4) !== 45 || key.charCodeAt(7) !== 45) return null;
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  const utcMs = Date.UTC(year, month - 1, day);
  // Reject overflowed calendar dates such as 2026-02-30
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  dateUtcCache.set(key, utcMs);
  return utcMs;
}

/**
 * DST-safe mapping from YYYY-MM-DD to week index using UTC midnight timestamps.
 * Returns -1 when malformed or outside [0, totalWeeks - 1].
 */
export function dateStrToWeekIdx(
  dateStr: string,
  rangeStartUtcMs: number,
  totalWeeks: number
): number {
  if (totalWeeks <= 0 || !Number.isFinite(rangeStartUtcMs)) return -1;
  const targetUtcMs = parseDateStrUtcMs(dateStr);
  if (targetUtcMs === null) return -1;

  const weekIdx = Math.floor((targetUtcMs - rangeStartUtcMs) / MS_PER_WEEK);
  if (weekIdx < 0 || weekIdx >= totalWeeks) return -1;
  return weekIdx;
}

/**
 * Computes inclusive [start, end] week indices for the mounted virtual window.
 */
export function computeVirtualWindow(
  topWeek: number,
  totalWeeks: number,
  visibleRows = 6,
  overscan = 8
): { start: number; end: number } {
  if (totalWeeks <= 0) return { start: 0, end: -1 };
  const safeTop = Math.max(0, Math.min(totalWeeks - 1, Math.floor(topWeek)));
  const start = Math.max(0, safeTop - overscan);
  const end = Math.min(totalWeeks - 1, safeTop + visibleRows - 1 + overscan);
  return { start, end };
}
