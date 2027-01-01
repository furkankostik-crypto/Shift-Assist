import { registerPlugin } from '@capacitor/core';
import {
  db,
  BUILT_IN_TEAM_PATTERN_REGEX,
  DEFAULT_PATTERN_START_DATE,
  type ShiftException,
  type ShiftPattern,
  type ShiftType,
} from '../db/db';
import { isNativeAndroid } from '../utils/platform';
import { resolveShiftDayWithTypes } from '../utils/shiftLogic';
import { formatToFullDateFast, getHolidayDetail } from '../utils/holidays';
import { onLocalDataChanged } from './syncService';

export interface ShiftNativePlugin {
  setShiftAlarm(opts: {
    hour: number;
    minute: number;
    message?: string;
    skipUi?: boolean;
  }): Promise<{ success: boolean }>;
  syncWidgetSnapshot(opts: { jsonSchedule: string }): Promise<{ synced: boolean }>;
  openCalendarInsert(opts: {
    title: string;
    description?: string;
    beginMs: number;
    endMs: number;
    allDay?: boolean;
  }): Promise<void>;
  shareFile(opts: {
    filename: string;
    mimeType: string;
    data: string;
    isBase64?: boolean;
    title?: string;
  }): Promise<void>;
  setSystemBars(opts: { isDark: boolean }): Promise<void>;
}

export const ShiftNative = registerPlugin<ShiftNativePlugin>('ShiftNative');

interface WidgetSnapshotDay {
  name: string;
  short: string;
  time: string;
  color: string;
  isRest: boolean;
  isHoliday: boolean;
}

interface WidgetSnapshotPayload {
  teamName: string;
  updatedAt: string;
  days: Record<string, WidgetSnapshotDay>;
}

export function shortenShiftLabel(name: string): string {
  const cleaned = (name || '').trim();
  if (!cleaned) return '-';

  const lower = cleaned.toLocaleLowerCase('tr-TR');
  if (lower.includes('sabah') || lower.includes('morning')) return 'Sabah';
  if (lower.includes('öğle') || lower.includes('ogle') || lower.includes('afternoon')) return 'Öğle';
  if (lower.includes('gece') || lower.includes('night')) return 'Gece';
  if (
    lower === 'off' ||
    lower.includes('istirahat') ||
    lower.includes('izinli') ||
    lower.includes('dinlenme') ||
    lower.includes('rest')
  ) {
    return 'Off';
  }
  if (
    lower.includes('yıllık') ||
    lower.includes('yillik') ||
    lower.includes('senelik') ||
    lower.includes('vacation') ||
    lower.includes('izin')
  ) {
    return 'İzin';
  }
  if (lower.includes('rapor') || lower.includes('sick') || lower.includes('sağlık')) return 'Rapor';
  if (lower.includes('mazeret') || lower.includes('excuse')) return 'Mazeret';
  if (lower.includes('mesai') || lower.includes('overtime')) return 'Mesai';
  if (lower.includes('görev') || lower.includes('gorev') || lower.includes('duty')) return 'Görev';
  if (lower.includes('resmi tatil') || lower.includes('bayram') || lower.includes('holiday')) {
    return 'Tatil';
  }

  if (cleaned.length <= 8) return cleaned;
  const firstWord = cleaned.split(/\s+/)[0];
  return firstWord.slice(0, 8);
}

function formatTeamName(pattern: ShiftPattern): string {
  let raw = (pattern.name || '').trim().replace(/\s*\(HAT\)\s*$/i, '').trim();
  raw = raw.replace(/\s+(ekibi)(\s+\1)+$/i, ' $1');
  if (BUILT_IN_TEAM_PATTERN_REGEX.test(pattern.id)) {
    if (!/\bekibi\b/i.test(raw)) {
      const code = pattern.id.replace(/^pattern-/i, '').toUpperCase();
      raw = raw ? `${raw} Ekibi` : `${code} Ekibi`;
    }
  }
  return raw || 'Vardiya';
}

function formatTimeRange(startTime?: string, endTime?: string): string {
  if (startTime && endTime) return `${startTime}-${endTime}`;
  return startTime || '';
}

function findSystemType(
  shiftTypesMap: Map<string, ShiftType>,
  shiftTypes: ShiftType[],
  id: string,
  systemCategory?: 'VACATION' | 'HOLIDAY'
): ShiftType | undefined {
  const direct = shiftTypesMap.get(id);
  if (direct) return direct;
  if (systemCategory) {
    return shiftTypes.find((st) => st.systemCategory === systemCategory);
  }
  return undefined;
}

let lastWidgetSnapshotFingerprint: string | null = null;

export async function syncAndroidWidgetSnapshot(): Promise<boolean> {
  if (!isNativeAndroid()) return false;

  try {
    const now = new Date();
    const baseYear = now.getFullYear();
    const baseMonth = now.getMonth();
    const baseDay = now.getDate();
    const rangeStartStr = formatToFullDateFast(new Date(baseYear, baseMonth, baseDay - 1));
    const rangeEndStr = formatToFullDateFast(new Date(baseYear, baseMonth, baseDay + 120));

    const [activePatterns, shiftTypes, exceptions] = await Promise.all([
      db.activePatterns.toArray(),
      db.shiftTypes.toArray(),
      db.exceptions.where('date').between(rangeStartStr, rangeEndStr, true, true).toArray(),
    ]);

    const activeMatch = activePatterns[0];
    const activeId = activeMatch?.patternId;
    const activePattern = activeId
      ? (await db.patterns.get(activeId)) ?? (await db.patterns.toCollection().first())
      : await db.patterns.toCollection().first();

    if (!activePattern) return false;

    const startDate =
      activeMatch?.startDate || activePattern.startDate || DEFAULT_PATTERN_START_DATE;

    const shiftTypesMap = new Map<string, ShiftType>();
    for (const st of shiftTypes) shiftTypesMap.set(st.id, st);

    const exceptionByDate = new Map<string, ShiftException>();
    for (const ex of exceptions) {
      if (ex && ex.date) {
        exceptionByDate.set(ex.date, ex);
      }
    }

    const vacationType = findSystemType(shiftTypesMap, shiftTypes, 'st-vacation', 'VACATION');
    const sickType = shiftTypesMap.get('st-sick');
    const excuseType = shiftTypesMap.get('st-excuse');
    const holidayType = findSystemType(shiftTypesMap, shiftTypes, 'st-holiday', 'HOLIDAY');

    // Pre-resolve normalized pattern cycle days once for O(1) lookup across the 122-day window
    const rawCycleDays = activePattern.days || [];
    const cycleLength = activePattern.cycleLength || rawCycleDays.length;
    const resolvedCycleDays =
      cycleLength > 0
        ? Array.from({ length: cycleLength }, (_, i) => {
            const targetDayIndex = i + 1;
            const found =
              rawCycleDays.find((d) => d.dayIndex === targetDayIndex) ||
              rawCycleDays[i] ||
              rawCycleDays[0];
            return resolveShiftDayWithTypes(found, shiftTypesMap);
          })
        : [];

    const startParts = startDate.slice(0, 10).split('-');
    const startUtcMs =
      startParts.length === 3
        ? Date.UTC(
            parseInt(startParts[0], 10),
            parseInt(startParts[1], 10) - 1,
            parseInt(startParts[2], 10)
          )
        : NaN;
    const hasValidCycle = cycleLength > 0 && !isNaN(startUtcMs);

    const days: Record<string, WidgetSnapshotDay> = {};

    for (let offset = -1; offset <= 120; offset++) {
      const target = new Date(baseYear, baseMonth, baseDay + offset);
      const dateStr = formatToFullDateFast(target);
      const holiday = getHolidayDetail(target);
      let isHoliday = Boolean(holiday?.isOfficial);

      let resolvedBase = null;
      if (hasValidCycle) {
        const targetUtcMs = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
        const diffDays = Math.round((targetUtcMs - startUtcMs) / 86400000);
        const cycleIndex = ((diffDays % cycleLength) + cycleLength) % cycleLength;
        resolvedBase = resolvedCycleDays[cycleIndex] || null;
      }

      let name = resolvedBase?.name || 'Off';
      let time =
        resolvedBase?.type === 'REST'
          ? ''
          : formatTimeRange(resolvedBase?.startTime, resolvedBase?.endTime);
      let color = resolvedBase?.color || '#10b981';
      let isRest = resolvedBase ? resolvedBase.type === 'REST' : true;

      const ex = exceptionByDate.get(dateStr);
      if (ex) {
        if (ex.type === 'DUTY') {
          const dutyType = ex.shiftTypeId ? shiftTypesMap.get(ex.shiftTypeId) : undefined;
          if (dutyType) {
            name = ex.name || dutyType.name;
            color = ex.color || dutyType.color;
            isRest = dutyType.type === 'REST';
            time = isRest ? '' : formatTimeRange(dutyType.startTime, dutyType.endTime);
          } else {
            name = ex.name || 'Görev';
            color = ex.color || '#3b82f6';
            time = '';
            isRest = false;
          }
        } else if (ex.type === 'VACATION') {
          name = ex.name || vacationType?.name || 'Senelik İzin';
          color = ex.color || vacationType?.color || '#f59e0b';
          time = '';
          isRest = true;
        } else if (ex.type === 'SICK') {
          name = ex.name || sickType?.name || 'Rapor';
          color = ex.color || sickType?.color || '#ef4444';
          time = '';
          isRest = true;
        } else if (ex.type === 'EXCUSE') {
          name = ex.name || excuseType?.name || 'Mazeret';
          color = ex.color || excuseType?.color || '#06b6d4';
          time = '';
          isRest = true;
        } else if (ex.type === 'HOLIDAY') {
          name = ex.name || holidayType?.name || holiday?.shortName || 'Resmi Tatil';
          color = ex.color || holidayType?.color || '#e11d48';
          time = '';
          isRest = true;
          isHoliday = true;
        } else {
          const otherType = ex.shiftTypeId ? shiftTypesMap.get(ex.shiftTypeId) : undefined;
          if (otherType) {
            name = ex.name || otherType.name;
            color = ex.color || otherType.color;
            isRest = otherType.type === 'REST';
            time = isRest ? '' : formatTimeRange(otherType.startTime, otherType.endTime);
          } else {
            name = ex.name || 'Diğer';
            color = ex.color || '#64748b';
            time = '';
          }
        }
      }

      days[dateStr] = {
        name,
        short: shortenShiftLabel(name),
        time,
        color,
        isRest,
        isHoliday,
      };
    }

    const teamName = formatTeamName(activePattern);
    const fingerprint = JSON.stringify({ teamName, days });
    if (fingerprint === lastWidgetSnapshotFingerprint) {
      return true;
    }

    const payload: WidgetSnapshotPayload = {
      teamName,
      updatedAt: new Date().toISOString(),
      days,
    };

    await ShiftNative.syncWidgetSnapshot({ jsonSchedule: JSON.stringify(payload) });
    lastWidgetSnapshotFingerprint = fingerprint;
    return true;
  } catch (err) {
    console.warn('Widget snapshot sync failed:', err);
    return false;
  }
}

let widgetSyncTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleNativeWidgetSync(delayMs = 400): void {
  if (widgetSyncTimer) {
    clearTimeout(widgetSyncTimer);
    widgetSyncTimer = null;
  }
  if (!isNativeAndroid()) return;
  widgetSyncTimer = setTimeout(() => {
    widgetSyncTimer = null;
    void syncAndroidWidgetSnapshot();
  }, delayMs);
}

export function initNativeWidgetSyncListener(): () => void {
  const unsubscribe = onLocalDataChanged(() => {
    scheduleNativeWidgetSync();
  });

  if (isNativeAndroid()) {
    scheduleNativeWidgetSync(2000);
  }

  return () => {
    unsubscribe();
    if (widgetSyncTimer) {
      clearTimeout(widgetSyncTimer);
      widgetSyncTimer = null;
    }
  };
}

export async function setNativeSystemBars(isDark: boolean): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ShiftNative.setSystemBars({ isDark });
  } catch {
    // Non-fatal on older native builds without this method
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function shareOrDownloadFile(opts: {
  filename: string;
  mimeType: string;
  content: string;
  isBase64?: boolean;
  title?: string;
  preferShareSheet?: boolean;
}): Promise<'native' | 'share' | 'download'> {
  if (isNativeAndroid()) {
    await ShiftNative.shareFile({
      filename: opts.filename,
      mimeType: opts.mimeType,
      data: opts.content,
      isBase64: opts.isBase64,
      title: opts.title,
    });
    return 'native';
  }

  const blob = opts.isBase64
    ? base64ToBlob(opts.content, opts.mimeType)
    : new Blob([opts.content], { type: opts.mimeType });

  if (
    opts.preferShareSheet !== false &&
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function' &&
    typeof File !== 'undefined'
  ) {
    try {
      const file = new File([blob], opts.filename, { type: opts.mimeType });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: opts.title,
        });
        return 'share';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'share';
      }
      if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
        return 'share';
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = opts.filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'download';
}
