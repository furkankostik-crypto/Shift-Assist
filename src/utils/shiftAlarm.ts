import { ShiftNative, shareOrDownloadFile } from '../services/nativeBridge';
import { isNativeAndroid } from './platform';
import {
  escapeIcsText,
  formatIcsDateTime,
  formatIcsUtcTimestamp,
  parseClockTime,
} from './icsExport';

export interface ComputedAlarmTime {
  hour: number;
  minute: number;
  formatted: string;
}

const MINUTES_PER_DAY = 1440;

export function computeAlarmTime(
  shiftStartTime: string,
  leadMinutes: number
): ComputedAlarmTime | null {
  const parsed = parseClockTime(shiftStartTime);
  if (!parsed) return null;
  if (typeof leadMinutes !== 'number' || !Number.isFinite(leadMinutes) || leadMinutes < 0) {
    return null;
  }

  const startTotal = parsed.hour * 60 + parsed.minute;
  const wrapped =
    (((startTotal - Math.round(leadMinutes)) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
    MINUTES_PER_DAY;
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return {
    hour,
    minute,
    formatted: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

export function buildSingleAlarmIcs(opts: {
  dateStr: string;
  shiftName: string;
  startTime: string;
  endTime?: string;
  leadMinutes: number;
}): string {
  const dateParts = opts.dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateParts) {
    throw new Error('Geçersiz tarih formatı.');
  }
  const startClock = parseClockTime(opts.startTime);
  if (!startClock) {
    throw new Error('Geçersiz vardiya başlangıç saati.');
  }
  if (
    typeof opts.leadMinutes !== 'number' ||
    !Number.isFinite(opts.leadMinutes) ||
    opts.leadMinutes < 0
  ) {
    throw new Error('Geçersiz alarm süresi.');
  }

  const year = Number(dateParts[1]);
  const month = Number(dateParts[2]);
  const day = Number(dateParts[3]);
  const startDate = new Date(year, month - 1, day);
  if (
    startDate.getFullYear() !== year ||
    startDate.getMonth() !== month - 1 ||
    startDate.getDate() !== day
  ) {
    throw new Error('Geçersiz takvim tarihi.');
  }
  const startTotal = startClock.hour * 60 + startClock.minute;

  const parsedEnd = parseClockTime(opts.endTime);
  let endDate: Date;
  let endHour: number;
  let endMinute: number;

  if (parsedEnd) {
    const endTotal = parsedEnd.hour * 60 + parsedEnd.minute;
    endDate =
      endTotal <= startTotal ? new Date(year, month - 1, day + 1) : new Date(year, month - 1, day);
    endHour = parsedEnd.hour;
    endMinute = parsedEnd.minute;
  } else {
    const defaultEnd = new Date(year, month - 1, day, startClock.hour + 8, startClock.minute);
    endDate = new Date(defaultEnd.getFullYear(), defaultEnd.getMonth(), defaultEnd.getDate());
    endHour = defaultEnd.getHours();
    endMinute = defaultEnd.getMinutes();
  }

  const leadRounded = Math.round(opts.leadMinutes);
  const summary = `${opts.shiftName} Vardiyası`;
  const description = `${opts.shiftName} (${opts.startTime}${opts.endTime ? ` - ${opts.endTime}` : ''}) vardiya hatırlatıcısı`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Shift Assist//Vardiya Alarmi//TR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:alarm-${opts.dateStr}-${String(startClock.hour).padStart(2, '0')}${String(startClock.minute).padStart(2, '0')}@shift-assist`,
    `DTSTAMP:${formatIcsUtcTimestamp()}`,
    `DTSTART:${formatIcsDateTime(startDate, startClock.hour, startClock.minute)}`,
    `DTEND:${formatIcsDateTime(endDate, endHour, endMinute)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `TRIGGER:-PT${leadRounded}M`,
    `DESCRIPTION:${escapeIcsText(`${summary} başlamak üzere (${opts.startTime})`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return lines.join('\r\n') + '\r\n';
}

export async function triggerShiftAlarm(opts: {
  dateStr: string;
  shiftName: string;
  startTime: string;
  endTime?: string;
  leadMinutes: number;
}): Promise<{
  mode: 'native-clock' | 'ics-reminder';
  alarmTimeFormatted: string;
  isFutureBeyond24h: boolean;
}> {
  const alarm = computeAlarmTime(opts.startTime, opts.leadMinutes);
  if (!alarm) {
    throw new Error('Geçersiz vardiya başlangıç saati veya alarm süresi.');
  }

  let isFutureBeyond24h = false;
  let isPast = false;
  const dateParts = opts.dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const startClock = parseClockTime(opts.startTime);
  if (dateParts && startClock) {
    const year = Number(dateParts[1]);
    const month = Number(dateParts[2]);
    const day = Number(dateParts[3]);
    const shiftStart = new Date(year, month - 1, day, startClock.hour, startClock.minute);
    const alarmTargetMs = shiftStart.getTime() - Math.round(opts.leadMinutes) * 60_000;
    const diffMs = alarmTargetMs - Date.now();
    isPast = diffMs < 0;
    isFutureBeyond24h = diffMs > 24 * 60 * 60 * 1000;
  }

  if (isPast && !isNativeAndroid()) {
    throw new Error('Geçmiş bir vardiya saati için alarm kurulamaz.');
  }

  if (isNativeAndroid()) {
    await ShiftNative.setShiftAlarm({
      hour: alarm.hour,
      minute: alarm.minute,
      message: `${opts.shiftName} Vardiyası (${opts.startTime})`,
      skipUi: false,
    });
    return {
      mode: 'native-clock',
      alarmTimeFormatted: alarm.formatted,
      isFutureBeyond24h,
    };
  }

  const ics = buildSingleAlarmIcs(opts);
  await shareOrDownloadFile({
    filename: `vardiya-alarm-${opts.dateStr}.ics`,
    mimeType: 'text/calendar;charset=utf-8',
    content: ics,
    title: `${opts.shiftName} Vardiyası Alarmı`,
    preferShareSheet: false,
  });

  return {
    mode: 'ics-reminder',
    alarmTimeFormatted: alarm.formatted,
    isFutureBeyond24h,
  };
}
