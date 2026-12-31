import type { ShiftException, ShiftPattern, ShiftType } from '../db/db';
import { getShiftForDate, resolveShiftDayWithTypes } from './shiftLogic';
import { formatToFullDateFast, getHolidayDetail } from './holidays';

export type IcsExportRange = 'this-month' | 'next-3-months' | 'planned-leaves';

export interface GenerateIcsOptions {
  range: IcsExportRange;
  referenceDate?: Date;
  onlyWorkShifts?: boolean;
  pattern: ShiftPattern | null;
  patternStartDate: string | null;
  shiftTypes: ShiftType[];
  exceptions: ShiftException[];
  teamName?: string;
}

const CRLF = '\r\n';

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

export function formatIcsDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function formatIcsDateTime(date: Date, hour: number, minute: number): string {
  return `${formatIcsDate(date)}T${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}00`;
}

export function formatIcsUtcTimestamp(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${hh}${mm}${ss}Z`;
}

export function parseClockTime(value?: string): { hour: number; minute: number } | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function parseYmd(dateStr: string): Date | null {
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return null;
  }
  return date;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function defaultExceptionName(type: ShiftException['type']): string {
  switch (type) {
    case 'VACATION':
      return 'Senelik İzin';
    case 'SICK':
      return 'Rapor';
    case 'EXCUSE':
      return 'Mazeret';
    case 'DUTY':
      return 'Görev';
    case 'HOLIDAY':
      return 'Resmi Tatil';
    default:
      return 'Diğer';
  }
}

function pushAllDayEvent(
  lines: string[],
  params: {
    uid: string;
    dtStamp: string;
    date: Date;
    summary: string;
    description?: string;
  }
): void {
  const nextDay = addDays(params.date, 1);
  lines.push('BEGIN:VEVENT');
  lines.push(`UID:${params.uid}`);
  lines.push(`DTSTAMP:${params.dtStamp}`);
  lines.push(`DTSTART;VALUE=DATE:${formatIcsDate(params.date)}`);
  lines.push(`DTEND;VALUE=DATE:${formatIcsDate(nextDay)}`);
  lines.push(`SUMMARY:${escapeIcsText(params.summary)}`);
  if (params.description) {
    lines.push(`DESCRIPTION:${escapeIcsText(params.description)}`);
  }
  lines.push('END:VEVENT');
}

function pushTimedEvent(
  lines: string[],
  params: {
    uid: string;
    dtStamp: string;
    date: Date;
    start: { hour: number; minute: number };
    end: { hour: number; minute: number };
    summary: string;
    description?: string;
  }
): void {
  const startTotal = params.start.hour * 60 + params.start.minute;
  const endTotal = params.end.hour * 60 + params.end.minute;
  const endDate = endTotal <= startTotal ? addDays(params.date, 1) : params.date;

  lines.push('BEGIN:VEVENT');
  lines.push(`UID:${params.uid}`);
  lines.push(`DTSTAMP:${params.dtStamp}`);
  lines.push(`DTSTART:${formatIcsDateTime(params.date, params.start.hour, params.start.minute)}`);
  lines.push(`DTEND:${formatIcsDateTime(endDate, params.end.hour, params.end.minute)}`);
  lines.push(`SUMMARY:${escapeIcsText(params.summary)}`);
  if (params.description) {
    lines.push(`DESCRIPTION:${escapeIcsText(params.description)}`);
  }
  lines.push('END:VEVENT');
}

export function generateScheduleIcs(opts: GenerateIcsOptions): {
  content: string;
  eventCount: number;
  filename: string;
} {
  const ref = opts.referenceDate ?? new Date();
  const dtStamp = formatIcsUtcTimestamp(ref);

  const shiftTypesMap = new Map<string, ShiftType>();
  for (const st of opts.shiftTypes) {
    shiftTypesMap.set(st.id, st);
  }

  // Deduplicate exceptions by date, keeping last entry per date
  const exceptionByDate = new Map<string, ShiftException>();
  for (const ex of opts.exceptions) {
    if (ex && ex.date) {
      exceptionByDate.set(ex.date, ex);
    }
  }

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Shift Assist//Vardiya Takvimi//TR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  if (opts.teamName) {
    lines.push(`X-WR-CALNAME:${escapeIcsText(`Shift Assist - ${opts.teamName}`)}`);
  }

  let eventCount = 0;
  const refYear = ref.getFullYear();
  const refMonth = String(ref.getMonth() + 1).padStart(2, '0');
  let filename = `vardiya-${refYear}-${refMonth}.ics`;

  const buildDescription = (parts: Array<string | undefined>): string =>
    parts.filter((p): p is string => Boolean(p && p.trim())).join('\n');

  if (opts.range === 'planned-leaves') {
    const leaveTypes = new Set<ShiftException['type']>(['VACATION', 'SICK', 'EXCUSE']);
    const leaves = Array.from(exceptionByDate.values())
      .filter((ex) => leaveTypes.has(ex.type))
      .sort((a, b) => a.date.localeCompare(b.date));

    for (const ex of leaves) {
      const date = parseYmd(ex.date);
      if (!date) continue;
      const summary = ex.name || defaultExceptionName(ex.type);
      const holiday = getHolidayDetail(date);
      const description = buildDescription([
        opts.teamName ? `Ekip: ${opts.teamName}` : undefined,
        holiday ? `Özel Gün: ${holiday.name}` : undefined,
      ]);
      pushAllDayEvent(lines, {
        uid: `leave-${ex.date}@shift-assist`,
        dtStamp,
        date,
        summary,
        description,
      });
      eventCount++;
    }

    filename = `vardiya-izinler-${refYear}.ics`;
  } else {
    const start = new Date(ref.getFullYear(), ref.getMonth(), 1);
    const end =
      opts.range === 'next-3-months'
        ? new Date(ref.getFullYear(), ref.getMonth() + 3, 0)
        : new Date(ref.getFullYear(), ref.getMonth() + 1, 0);

    for (
      let curr = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      curr <= end;
      curr = addDays(curr, 1)
    ) {
      const dateStr = formatToFullDateFast(curr);
      const holiday = getHolidayDetail(curr);
      const ex = exceptionByDate.get(dateStr);

      if (ex) {
        const summary = ex.name || defaultExceptionName(ex.type);
        const description = buildDescription([
          opts.teamName ? `Ekip: ${opts.teamName}` : undefined,
          holiday ? `Özel Gün: ${holiday.name}` : undefined,
        ]);

        if (ex.type === 'DUTY') {
          const dutyType = ex.shiftTypeId ? shiftTypesMap.get(ex.shiftTypeId) : undefined;
          const startClock = parseClockTime(dutyType?.startTime);
          const endClock = parseClockTime(dutyType?.endTime);
          if (startClock && endClock) {
            pushTimedEvent(lines, {
              uid: `shift-${dateStr}@shift-assist`,
              dtStamp,
              date: curr,
              start: startClock,
              end: endClock,
              summary: ex.name || dutyType?.name || summary,
              description,
            });
          } else {
            pushAllDayEvent(lines, {
              uid: `shift-${dateStr}@shift-assist`,
              dtStamp,
              date: curr,
              summary: ex.name || dutyType?.name || summary,
              description,
            });
          }
          eventCount++;
          continue;
        }

        if (ex.type === 'VACATION' || ex.type === 'SICK' || ex.type === 'EXCUSE') {
          pushAllDayEvent(lines, {
            uid: `shift-${dateStr}@shift-assist`,
            dtStamp,
            date: curr,
            summary,
            description,
          });
          eventCount++;
          continue;
        }

        // HOLIDAY or OTHER
        const matchedType = ex.shiftTypeId ? shiftTypesMap.get(ex.shiftTypeId) : undefined;
        const startClock = parseClockTime(matchedType?.startTime);
        const endClock = parseClockTime(matchedType?.endTime);
        if (startClock && endClock) {
          pushTimedEvent(lines, {
            uid: `shift-${dateStr}@shift-assist`,
            dtStamp,
            date: curr,
            start: startClock,
            end: endClock,
            summary: ex.name || matchedType?.name || summary,
            description,
          });
        } else {
          pushAllDayEvent(lines, {
            uid: `shift-${dateStr}@shift-assist`,
            dtStamp,
            date: curr,
            summary,
            description,
          });
        }
        eventCount++;
        continue;
      }

      if (!opts.pattern || !opts.patternStartDate) continue;

      const resolved = resolveShiftDayWithTypes(
        getShiftForDate(curr, opts.pattern, opts.patternStartDate),
        shiftTypesMap
      );
      if (!resolved) continue;

      if (resolved.type === 'REST') {
        if (opts.onlyWorkShifts) continue;
        pushAllDayEvent(lines, {
          uid: `shift-${dateStr}@shift-assist`,
          dtStamp,
          date: curr,
          summary: resolved.name || 'Off',
          description: buildDescription([
            opts.teamName ? `Ekip: ${opts.teamName}` : undefined,
            holiday ? `Özel Gün: ${holiday.name}` : undefined,
          ]),
        });
        eventCount++;
        continue;
      }

      const startClock = parseClockTime(resolved.startTime);
      const endClock = parseClockTime(resolved.endTime);
      const description = buildDescription([
        opts.teamName ? `Ekip: ${opts.teamName}` : undefined,
        resolved.startTime && resolved.endTime
          ? `Vardiya: ${resolved.startTime} - ${resolved.endTime}`
          : undefined,
        holiday ? `Özel Gün: ${holiday.name}` : undefined,
      ]);

      if (startClock && endClock) {
        pushTimedEvent(lines, {
          uid: `shift-${dateStr}@shift-assist`,
          dtStamp,
          date: curr,
          start: startClock,
          end: endClock,
          summary: resolved.name || 'Vardiya',
          description,
        });
      } else {
        pushAllDayEvent(lines, {
          uid: `shift-${dateStr}@shift-assist`,
          dtStamp,
          date: curr,
          summary: resolved.name || 'Vardiya',
          description,
        });
      }
      eventCount++;
    }

    filename =
      opts.range === 'next-3-months'
        ? `vardiya-3ay-${refYear}-${refMonth}.ics`
        : `vardiya-${refYear}-${refMonth}.ics`;
  }

  lines.push('END:VCALENDAR');
  return {
    content: lines.join(CRLF) + CRLF,
    eventCount,
    filename,
  };
}
