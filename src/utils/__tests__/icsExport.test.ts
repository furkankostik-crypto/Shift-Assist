import { describe, it, expect } from 'vitest';
import { generateScheduleIcs, escapeIcsText } from '../icsExport';
import type { ShiftException, ShiftPattern, ShiftType } from '../../db/db';

const sampleShiftTypes: ShiftType[] = [
  {
    id: 'st-morning',
    name: 'Sabah',
    startTime: '06:30',
    endTime: '15:00',
    type: 'WORK',
    color: '#3b82f6',
  },
  {
    id: 'st-night',
    name: 'Gece',
    startTime: '22:30',
    endTime: '07:00',
    type: 'WORK',
    color: '#8b5cf6',
  },
  {
    id: 'st-off',
    name: 'Off',
    startTime: '',
    endTime: '',
    type: 'REST',
    color: '#10b981',
  },
];

const samplePattern: ShiftPattern = {
  id: 'pattern-test',
  name: 'Test Ekibi',
  cycleLength: 3,
  days: [
    {
      dayIndex: 1,
      shiftTypeId: 'st-morning',
      type: 'WORK',
      name: 'Sabah',
      startTime: '06:30',
      endTime: '15:00',
      color: '#3b82f6',
    },
    {
      dayIndex: 2,
      shiftTypeId: 'st-night',
      type: 'WORK',
      name: 'Gece',
      startTime: '22:30',
      endTime: '07:00',
      color: '#8b5cf6',
    },
    {
      dayIndex: 3,
      shiftTypeId: 'st-off',
      type: 'REST',
      name: 'Off',
      startTime: '',
      endTime: '',
      color: '#10b981',
    },
  ],
};

describe('escapeIcsText', () => {
  it('escapes backslashes, semicolons, commas, and newlines', () => {
    expect(escapeIcsText('A\\B;C,D\nE\r\nF')).toBe('A\\\\B\\;C\\,D\\nE\\nF');
  });
});

describe('generateScheduleIcs', () => {
  it('uses strict CRLF formatting and adds +1 day to overnight shift DTEND', () => {
    const result = generateScheduleIcs({
      range: 'this-month',
      referenceDate: new Date(2026, 9, 1), // Oct 2026 (31 days)
      pattern: samplePattern,
      patternStartDate: '2026-10-01',
      shiftTypes: sampleShiftTypes,
      exceptions: [],
      teamName: 'Test, Ekip; A',
    });

    expect(result.content).toContain('\r\n');
    expect(result.content).not.toMatch(/[^\r]\n/);
    expect(result.content.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(result.eventCount).toBe(31);
    expect(result.filename).toBe('vardiya-2026-10.ics');
    // Day 2 (2026-10-02) is overnight night shift 22:30 -> 07:00 next day
    expect(result.content).toContain('DTSTART:20261002T223000\r\n');
    expect(result.content).toContain('DTEND:20261003T070000\r\n');
    // Escaped team name
    expect(result.content).toContain('X-WR-CALNAME:Shift Assist - Test\\, Ekip\\; A\r\n');
  });

  it('filters REST days when onlyWorkShifts is true while keeping leave and duty exceptions', () => {
    const exceptions: ShiftException[] = [
      {
        id: 'ex-1',
        date: '2026-10-03', // normally REST
        type: 'VACATION',
        name: 'Yıllık, İzin',
        color: '#f59e0b',
      },
      {
        id: 'ex-2',
        date: '2026-10-06', // normally REST
        type: 'DUTY',
        name: 'Ek Görev',
        color: '#3b82f6',
        shiftTypeId: 'st-morning',
      },
    ];

    const result = generateScheduleIcs({
      range: 'this-month',
      referenceDate: new Date(2026, 9, 1),
      onlyWorkShifts: true,
      pattern: samplePattern,
      patternStartDate: '2026-10-01',
      shiftTypes: sampleShiftTypes,
      exceptions,
    });

    // Oct 2026 has 31 days; cycle [W, W, R] starting Oct 1 -> 10 REST days total.
    // 2 REST days are overridden by VACATION and DUTY, so 8 REST days skipped -> 23 events.
    expect(result.eventCount).toBe(23);
    // All-day vacation has exclusive DTEND = +1 day
    expect(result.content).toContain('DTSTART;VALUE=DATE:20261003\r\n');
    expect(result.content).toContain('DTEND;VALUE=DATE:20261004\r\n');
    expect(result.content).toContain('SUMMARY:Yıllık\\, İzin\r\n');
    // DUTY resolves shift hours from shiftTypeId
    expect(result.content).toContain('DTSTART:20261006T063000\r\n');
    expect(result.content).toContain('DTEND:20261006T150000\r\n');
    expect(result.content).toContain('SUMMARY:Ek Görev\r\n');
    // Normal REST day Oct 9 should be skipped
    expect(result.content).not.toContain('shift-2026-10-09@shift-assist');
  });

  it('deduplicates duplicate-date exceptions keeping the last entry per date', () => {
    const exceptions: ShiftException[] = [
      {
        id: 'ex-old',
        date: '2026-10-05',
        type: 'SICK',
        name: 'Eski Rapor',
        color: '#ef4444',
      },
      {
        id: 'ex-new',
        date: '2026-10-05',
        type: 'VACATION',
        name: 'Güncel İzin',
        color: '#f59e0b',
      },
    ];

    const result = generateScheduleIcs({
      range: 'planned-leaves',
      referenceDate: new Date(2026, 9, 1),
      pattern: samplePattern,
      patternStartDate: '2026-10-01',
      shiftTypes: sampleShiftTypes,
      exceptions,
    });

    expect(result.eventCount).toBe(1);
    expect(result.content).not.toContain('Eski Rapor');
    expect(result.content).toContain('SUMMARY:Güncel İzin\r\n');
    expect(result.content).toContain('DTSTART;VALUE=DATE:20261005\r\n');
    expect(result.content).toContain('DTEND;VALUE=DATE:20261006\r\n');
  });

  it('exports only VACATION, SICK, and EXCUSE in planned-leaves mode sorted by date', () => {
    const exceptions: ShiftException[] = [
      { id: 'e3', date: '2026-12-01', type: 'EXCUSE', name: 'Mazeret; Özel', color: '#06b6d4' },
      { id: 'e2', date: '2026-10-12', type: 'DUTY', name: 'Görev', color: '#3b82f6' },
      { id: 'e1', date: '2026-10-10', type: 'VACATION', name: 'Senelik İzin', color: '#f59e0b' },
      { id: 'e4', date: '2026-11-02', type: 'SICK', name: 'Rapor', color: '#ef4444' },
      { id: 'e5', date: '2026-10-29', type: 'HOLIDAY', name: 'Cumhuriyet Bayramı', color: '#e11d48' },
    ];

    const result = generateScheduleIcs({
      range: 'planned-leaves',
      referenceDate: new Date(2026, 9, 1),
      pattern: null,
      patternStartDate: null,
      shiftTypes: sampleShiftTypes,
      exceptions,
    });

    expect(result.eventCount).toBe(3);
    expect(result.filename).toBe('vardiya-izinler-2026.ics');
    expect(result.content).not.toContain('Görev');
    expect(result.content).not.toContain('Cumhuriyet Bayramı');
    const idxVac = result.content.indexOf('20261010');
    const idxSick = result.content.indexOf('20261102');
    const idxExc = result.content.indexOf('20261201');
    expect(idxVac).toBeGreaterThan(-1);
    expect(idxSick).toBeGreaterThan(idxVac);
    expect(idxExc).toBeGreaterThan(idxSick);
    expect(result.content).toContain('SUMMARY:Mazeret\\; Özel\r\n');
  });

  it('covers 3 full calendar months in next-3-months mode', () => {
    const result = generateScheduleIcs({
      range: 'next-3-months',
      referenceDate: new Date(2026, 9, 15), // Oct (31) + Nov (30) + Dec (31) = 92 days
      pattern: samplePattern,
      patternStartDate: '2026-10-01',
      shiftTypes: sampleShiftTypes,
      exceptions: [],
    });

    expect(result.eventCount).toBe(92);
    expect(result.filename).toBe('vardiya-3ay-2026-10.ics');
    expect(result.content).toContain('shift-2026-10-01@shift-assist');
    expect(result.content).toContain('shift-2026-12-31@shift-assist');
  });
});
