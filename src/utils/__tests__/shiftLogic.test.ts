import { describe, it, expect } from 'vitest';
import { getShiftForDate, resolveShiftDayWithTypes } from '../shiftLogic';
import {
  createTeamPattern,
  DEFAULT_PATTERN_START_DATE,
  DEFAULT_PATTERNS,
  type ShiftPattern,
} from '../../db/db';

describe('shiftLogic - getShiftForDate', () => {
  const samplePattern: ShiftPattern = {
    id: 'test-pattern-4d',
    name: '2 Gündüz 2 Off',
    cycleLength: 4,
    days: [
      { dayIndex: 1, type: 'WORK', name: 'Gündüz 1', color: '#3b82f6' },
      { dayIndex: 2, type: 'WORK', name: 'Gündüz 2', color: '#3b82f6' },
      { dayIndex: 3, type: 'REST', name: 'Off 1', color: '#10b981' },
      { dayIndex: 4, type: 'REST', name: 'Off 2', color: '#10b981' },
    ],
  };

  const patternStartDate = '2026-01-12'; // Pazartesi

  it('should return the first day on the exact pattern start date', () => {
    const targetDate = new Date(2026, 0, 12); // 2026-01-12
    const shift = getShiftForDate(targetDate, samplePattern, patternStartDate);
    expect(shift).toBeDefined();
    expect(shift?.dayIndex).toBe(1);
    expect(shift?.type).toBe('WORK');
    expect(shift?.name).toBe('Gündüz 1');
  });

  it('should return subsequent days correctly within the first cycle', () => {
    // Day 2
    const day2 = getShiftForDate(new Date(2026, 0, 13), samplePattern, patternStartDate);
    expect(day2?.dayIndex).toBe(2);
    expect(day2?.type).toBe('WORK');

    // Day 3 (Rest)
    const day3 = getShiftForDate(new Date(2026, 0, 14), samplePattern, patternStartDate);
    expect(day3?.dayIndex).toBe(3);
    expect(day3?.type).toBe('REST');

    // Day 4 (Rest)
    const day4 = getShiftForDate(new Date(2026, 0, 15), samplePattern, patternStartDate);
    expect(day4?.dayIndex).toBe(4);
    expect(day4?.type).toBe('REST');
  });

  it('should wrap around correctly after a full cycle (diffDays = 4)', () => {
    const nextCycleDay1 = getShiftForDate(new Date(2026, 0, 16), samplePattern, patternStartDate);
    expect(nextCycleDay1?.dayIndex).toBe(1);
    expect(nextCycleDay1?.name).toBe('Gündüz 1');
  });

  it('should handle dates prior to pattern start date using euclidean modulo', () => {
    // 1 day before start date (2026-01-11) -> should be day 4 (Off 2)
    const dayBefore = getShiftForDate(new Date(2026, 0, 11), samplePattern, patternStartDate);
    expect(dayBefore?.dayIndex).toBe(4);
    expect(dayBefore?.type).toBe('REST');

    // 4 days before start date (2026-01-08) -> exactly 1 cycle before -> day 1
    const oneCycleBefore = getShiftForDate(new Date(2026, 0, 8), samplePattern, patternStartDate);
    expect(oneCycleBefore?.dayIndex).toBe(1);
    expect(oneCycleBefore?.name).toBe('Gündüz 1');
  });

  it('should accurately calculate shifts for official 48-day Dengeli Off and 8-day X team patterns', () => {
    expect(DEFAULT_PATTERNS).toHaveLength(28);
    expect(DEFAULT_PATTERN_START_DATE).toBe('2026-12-28');

    const standardPatterns = DEFAULT_PATTERNS.filter((p) => !/x$/i.test(p.id));
    const xPatterns = DEFAULT_PATTERNS.filter((p) => /x$/i.test(p.id));
    expect(standardPatterns).toHaveLength(24);
    expect(xPatterns).toHaveLength(4);

    // Every team in the 48-day Dengeli Off cycle must have 11 Sabah, 12 Öğle, 11 Gece, 14 Off
    for (const pattern of standardPatterns) {
      expect(pattern.cycleLength).toBe(48);
      expect(pattern.days).toHaveLength(48);
      const counts = { Sabah: 0, Öğle: 0, Gece: 0, Off: 0 };
      for (const d of pattern.days) {
        counts[d.name as keyof typeof counts] += 1;
      }
      expect(counts).toEqual({ Sabah: 11, Öğle: 12, Gece: 11, Off: 14 });
    }

    // Every X team uses the pure 8-day rotation with never 3 consecutive Off days
    for (const pattern of xPatterns) {
      expect(pattern.cycleLength).toBe(8);
      expect(pattern.days).toHaveLength(8);
      const counts = { Sabah: 0, Öğle: 0, Gece: 0, Off: 0 };
      for (const d of pattern.days) {
        counts[d.name as keyof typeof counts] += 1;
      }
      expect(counts).toEqual({ Sabah: 2, Öğle: 2, Gece: 2, Off: 2 });
      const doubled = [...pattern.days, ...pattern.days];
      let streak = 0;
      for (const d of doubled) {
        streak = d.type === 'REST' ? streak + 1 : 0;
        expect(streak).toBeLessThanOrEqual(2);
      }
    }

    // Spot-check exact dates from Dengeli Off.xlsx (anchor: 2026-12-28)
    const check = (team: string, y: number, m: number, d: number, expectedName: string) => {
      const p = createTeamPattern(team);
      const shift = getShiftForDate(new Date(y, m - 1, d), p, DEFAULT_PATTERN_START_DATE);
      expect(shift?.name, `${team} on ${y}-${m}-${d}`).toBe(expectedName);
    };

    // Day 1 (2026-12-28): A=Off, B1..B5=Sabah, B6=Off (48-day periodic), C=Öğle, D=Gece
    check('A1', 2026, 12, 28, 'Off');
    check('B1', 2026, 12, 28, 'Sabah');
    check('C1', 2026, 12, 28, 'Öğle');
    check('D1', 2026, 12, 28, 'Gece');

    // Extra OFF days directly from Dengeli Off.xlsx rows 4..68
    check('D4', 2026, 12, 29, 'Off'); // Row 4: D4 dropped 2nd night
    check('A1', 2026, 12, 30, 'Off'); // Row 5: A1 dropped 1st morning
    check('A2', 2026, 12, 30, 'Sabah');
    check('C6', 2026, 12, 31, 'Off'); // Row 6: C6 dropped 2nd night
    check('D1', 2027, 1, 1, 'Off');   // Row 7: D1 dropped 1st morning
    check('B4', 2027, 1, 2, 'Off');   // Row 8: B4 dropped 2nd night
    check('C3', 2027, 1, 3, 'Off');   // Row 9: C3 dropped 1st morning
    check('A5', 2027, 1, 4, 'Off');   // Row 10: A5 dropped 2nd night
    check('B1', 2027, 1, 5, 'Off');   // Row 11: B1 dropped 1st morning
    check('A1', 2027, 1, 20, 'Off');  // Row 26: A1 dropped 2nd night
    check('D1', 2027, 1, 22, 'Off');  // Row 28: D1 dropped 2nd night
    check('C1', 2027, 2, 4, 'Off');   // Row 41: C1 dropped 1st morning
    check('B6', 2027, 2, 14, 'Off');  // Row 51 (Day 49): B6 dropped 1st morning
    check('A1', 2027, 2, 16, 'Off');  // Row 53 (Day 51): A1 repeats after 48 days
    check('D6', 2027, 3, 3, 'Off');   // Row 68 (Day 66): D6 dropped 2nd night

    // 48 days later: 2027-02-14 repeats day 1
    const d1Pattern = createTeamPattern('D1');
    const day49 = getShiftForDate(new Date(2027, 1, 14), d1Pattern, DEFAULT_PATTERN_START_DATE);
    expect(day49?.dayIndex).toBe(1);
  });

  it('should return null gracefully for empty or invalid pattern', () => {
    const emptyPattern: ShiftPattern = {
      id: 'empty',
      name: 'Empty',
      cycleLength: 0,
      days: [],
    };
    const shift = getShiftForDate(new Date(2026, 0, 12), emptyPattern, patternStartDate);
    expect(shift).toBeNull();
  });

  it('should return null for empty or invalid startDate and accept ISO timestamps', () => {
    expect(getShiftForDate(new Date(2026, 0, 12), samplePattern, '')).toBeNull();
    expect(getShiftForDate(new Date(2026, 0, 12), samplePattern, 'not-a-date')).toBeNull();

    const fromIso = getShiftForDate(new Date(2026, 0, 13), samplePattern, '2026-01-12T00:00:00.000Z');
    expect(fromIso?.dayIndex).toBe(2);
  });

  it('should compute exact day diffs across DST boundaries', () => {
    // 2026-03-29 and 2026-10-25 are DST transition dates in EU/US-like zones
    const marchStart = '2026-03-28';
    expect(getShiftForDate(new Date(2026, 2, 29), samplePattern, marchStart)?.dayIndex).toBe(2);
    expect(getShiftForDate(new Date(2026, 2, 30), samplePattern, marchStart)?.dayIndex).toBe(3);

    const octStart = '2026-10-24';
    expect(getShiftForDate(new Date(2026, 9, 25), samplePattern, octStart)?.dayIndex).toBe(2);
    expect(getShiftForDate(new Date(2026, 9, 26), samplePattern, octStart)?.dayIndex).toBe(3);
  });
});

describe('shiftLogic - resolveShiftDayWithTypes', () => {
  it('should dynamically overlay customized ShiftType properties onto ShiftDay by shiftTypeId', () => {
    const sampleShiftDay = {
      dayIndex: 1,
      shiftTypeId: 'st-morning',
      name: 'Sabah',
      color: '#3b82f6',
      icon: 'Sun',
      startTime: '06:30',
      endTime: '15:00',
      type: 'WORK' as const,
    };

    const customizedShiftTypesMap = new Map([
      [
        'st-morning',
        {
          id: 'st-morning',
          name: 'Erken Sabah (Özel)',
          color: '#ec4899', // Custom pink
          icon: 'Clock', // Custom icon
          startTime: '06:00',
          endTime: '14:30',
          type: 'WORK' as const,
        },
      ],
    ]);

    const resolved = resolveShiftDayWithTypes(sampleShiftDay, customizedShiftTypesMap);
    expect(resolved).toBeDefined();
    expect(resolved?.name).toBe('Erken Sabah (Özel)');
    expect(resolved?.color).toBe('#ec4899');
    expect(resolved?.icon).toBe('Clock');
    expect(resolved?.startTime).toBe('06:00');
    expect(resolved?.endTime).toBe('14:30');
    expect(resolved?.type).toBe('WORK');
  });

  it('should fall back to matching by name if shiftTypeId is not found', () => {
    const legacyShiftDay = {
      dayIndex: 2,
      name: 'Öğle',
      color: '#f97316',
      icon: 'Sunset',
      type: 'WORK' as const,
    };

    const customizedShiftTypesMap = new Map([
      [
        'st-afternoon',
        {
          id: 'st-afternoon',
          name: 'Öğle',
          startTime: '14:30',
          endTime: '23:00',
          color: '#14b8a6', // Custom teal
          icon: 'Sun',
          type: 'WORK' as const,
        },
      ],
    ]);

    const resolved = resolveShiftDayWithTypes(legacyShiftDay, customizedShiftTypesMap);
    expect(resolved).toBeDefined();
    expect(resolved?.color).toBe('#14b8a6');
    expect(resolved?.icon).toBe('Sun');
  });

  it('should gracefully return original shiftDay if map is empty or shift not found', () => {
    const sampleShiftDay = {
      dayIndex: 3,
      shiftTypeId: 'st-unknown',
      name: 'Bilinmeyen',
      color: '#64748b',
      type: 'WORK' as const,
    };

    const emptyMap = new Map();
    expect(resolveShiftDayWithTypes(sampleShiftDay, emptyMap)).toEqual(sampleShiftDay);
    expect(resolveShiftDayWithTypes(sampleShiftDay, null)).toEqual(sampleShiftDay);
    expect(resolveShiftDayWithTypes(null, emptyMap)).toBeNull();
  });
});

