import { describe, it, expect } from 'vitest';
import { computeAlarmTime, buildSingleAlarmIcs } from '../shiftAlarm';

describe('computeAlarmTime', () => {
  it('subtracts normal lead times within the same day', () => {
    expect(computeAlarmTime('06:30', 60)).toEqual({ hour: 5, minute: 30, formatted: '05:30' });
    expect(computeAlarmTime('14:30', 45)).toEqual({ hour: 13, minute: 45, formatted: '13:45' });
    expect(computeAlarmTime('08:00', 0)).toEqual({ hour: 8, minute: 0, formatted: '08:00' });
  });

  it('wraps around midnight cleanly', () => {
    expect(computeAlarmTime('00:30', 60)).toEqual({ hour: 23, minute: 30, formatted: '23:30' });
    expect(computeAlarmTime('00:00', 15)).toEqual({ hour: 23, minute: 45, formatted: '23:45' });
    expect(computeAlarmTime('01:00', 1500)).toEqual({ hour: 0, minute: 0, formatted: '00:00' });
  });

  it('returns null for invalid inputs', () => {
    expect(computeAlarmTime('', 30)).toBeNull();
    expect(computeAlarmTime('24:00', 30)).toBeNull();
    expect(computeAlarmTime('12:60', 30)).toBeNull();
    expect(computeAlarmTime('abc', 30)).toBeNull();
    expect(computeAlarmTime('08:00', -10)).toBeNull();
    expect(computeAlarmTime('08:00', Number.NaN)).toBeNull();
    expect(computeAlarmTime('08:00', Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('buildSingleAlarmIcs', () => {
  it('creates a valid RFC 5545 event with VALARM and TRIGGER:-PT60M', () => {
    const ics = buildSingleAlarmIcs({
      dateStr: '2026-10-15',
      shiftName: 'Sabah',
      startTime: '06:30',
      endTime: '15:00',
      leadMinutes: 60,
    });

    expect(ics).toContain('\r\n');
    expect(ics).not.toMatch(/[^\r]\n/);
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('BEGIN:VALARM\r\n');
    expect(ics).toContain('ACTION:DISPLAY\r\n');
    expect(ics).toContain('TRIGGER:-PT60M\r\n');
    expect(ics).toContain('DTSTART:20261015T063000\r\n');
    expect(ics).toContain('DTEND:20261015T150000\r\n');
    expect(ics).toContain('END:VALARM\r\n');
    expect(ics).toContain('END:VCALENDAR\r\n');
  });

  it('handles overnight shift end times across midnight and month end', () => {
    const ics = buildSingleAlarmIcs({
      dateStr: '2026-10-31',
      shiftName: 'Gece',
      startTime: '22:30',
      endTime: '07:00',
      leadMinutes: 45,
    });

    expect(ics).toContain('DTSTART:20261031T223000\r\n');
    expect(ics).toContain('DTEND:20261101T070000\r\n');
    expect(ics).toContain('TRIGGER:-PT45M\r\n');
  });

  it('defaults duration to 8 hours when endTime is omitted', () => {
    const ics = buildSingleAlarmIcs({
      dateStr: '2026-10-10',
      shiftName: 'Gece',
      startTime: '22:00',
      leadMinutes: 30,
    });

    expect(ics).toContain('DTSTART:20261010T220000\r\n');
    expect(ics).toContain('DTEND:20261011T060000\r\n');
  });

  it('zero-pads UID hours/minutes and rejects invalid calendar dates', () => {
    const ics = buildSingleAlarmIcs({
      dateStr: '2026-10-10',
      shiftName: 'Sabah',
      startTime: '01:05',
      leadMinutes: 30,
    });
    expect(ics).toContain('UID:alarm-2026-10-10-0105@shift-assist\r\n');

    expect(() =>
      buildSingleAlarmIcs({
        dateStr: '2026-02-31',
        shiftName: 'Sabah',
        startTime: '06:30',
        leadMinutes: 30,
      })
    ).toThrow();
  });
});
