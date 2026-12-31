import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  db,
  ensureDefaultShiftTypes,
  ensureDefaultPatterns,
  getFixedShiftInfo,
  isFixedShiftType,
  putExceptionByDate,
  FIXED_SHIFT_IDS,
  DEFAULT_SHIFT_TYPES,
  DEFAULT_PATTERNS,
  DEFAULT_PATTERN_START_DATE,
  LEGACY_PATTERN_START_DATE,
} from '../db';

describe('db - Dexie IndexedDB & Seeds', () => {
  beforeEach(async () => {
    localStorage.clear();
    await db.shiftTypes.clear();
    await db.patterns.clear();
    await db.activePatterns.clear();
    await db.exceptions.clear();
  });

  it('should seed default shift types when empty', async () => {
    await ensureDefaultShiftTypes();
    const count = await db.shiftTypes.count();
    expect(count).toBeGreaterThanOrEqual(DEFAULT_SHIFT_TYPES.length);

    const morning = await db.shiftTypes.get('st-morning');
    expect(morning).toBeDefined();
    expect(morning?.name).toBe('Sabah');
    expect(morning?.type).toBe('WORK');
    expect(morning?.startTime).toBe('06:30');
    expect(morning?.endTime).toBe('15:00');

    const vacation = await db.shiftTypes.get('st-vacation');
    expect(vacation).toBeDefined();
    expect(vacation?.systemCategory).toBe('VACATION');
  });

  it('should seed default team patterns and activate D1 by default', async () => {
    await ensureDefaultPatterns();
    const patternsCount = await db.patterns.count();
    expect(patternsCount).toBe(24);
    expect(patternsCount).toBe(DEFAULT_PATTERNS.length);

    const activeList = await db.activePatterns.toArray();
    expect(activeList.length).toBe(1);
    expect(activeList[0].patternId).toBe('pattern-d1');
    expect(activeList[0].startDate).toBe(DEFAULT_PATTERN_START_DATE);
  });

  it('should migrate legacy 32-day anchor date to the new 48-day anchor for built-in teams', async () => {
    await ensureDefaultPatterns();
    await db.activePatterns.clear();
    await db.activePatterns.put({
      id: 'default-active-pattern',
      patternId: 'pattern-b2',
      startDate: LEGACY_PATTERN_START_DATE,
    });

    await ensureDefaultPatterns();
    const active = await db.activePatterns.toArray();
    expect(active[0]?.patternId).toBe('pattern-b2');
    expect(active[0]?.startDate).toBe(DEFAULT_PATTERN_START_DATE);
  });

  it('should accurately identify fixed and system shift types', () => {
    expect(isFixedShiftType({ id: 'st-morning', name: 'Sabah' })).toBe(true);
    expect(isFixedShiftType({ id: 'st-night', name: 'Gece' })).toBe(true);
    expect(isFixedShiftType({ id: 'st-custom', name: 'Özel Vardiya' })).toBe(false);

    const fixedInfo = getFixedShiftInfo({ id: 'st-afternoon', name: 'Öğle' });
    expect(fixedInfo?.fixedHours?.startTime).toBe('14:30');
    expect(fixedInfo?.fixedHours?.endTime).toBe('23:00');
  });

  it('should treat st-excuse (Mazeret) as a fixed shift type', async () => {
    expect(FIXED_SHIFT_IDS).toContain('st-excuse');
    expect(isFixedShiftType({ id: 'st-excuse', name: 'Mazeret' })).toBe(true);

    await ensureDefaultShiftTypes();
    const excuse = await db.shiftTypes.get('st-excuse');
    expect(excuse).toBeDefined();
    expect(excuse?.isFixed).toBe(true);
  });

  it('should prevent duplicate exceptions on the same date via putExceptionByDate', async () => {
    await db.exceptions.bulkPut([
      { id: 'ex-dup-1', date: '2026-06-15', type: 'OTHER', name: 'İlk', color: '#111' },
      { id: 'ex-dup-2', date: '2026-06-15', type: 'SICK', name: 'İkinci', color: '#222' },
    ]);

    await putExceptionByDate({
      id: 'ex-final',
      date: '2026-06-15',
      type: 'VACATION',
      name: 'Son İzin',
      color: '#f59e0b',
    });

    const rows = await db.exceptions.where('date').equals('2026-06-15').toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('ex-final');
    expect(rows[0].name).toBe('Son İzin');
  });

  it('should preserve custom D1 start date when vardiya_last_local_modified exists', async () => {
    localStorage.setItem('vardiya_last_local_modified', '2026-05-01T00:00:00Z');
    await ensureDefaultPatterns();
    await db.activePatterns.clear();
    await db.activePatterns.put({
      id: 'default-active-pattern',
      patternId: 'pattern-d1',
      startDate: '2026-02-01',
    });

    await ensureDefaultPatterns();
    const active = await db.activePatterns.toArray();
    expect(active[0]?.startDate).toBe('2026-02-01');
  });

  it('should perform zero IndexedDB writes when ensureDefaultShiftTypes and ensureDefaultPatterns are called again', async () => {
    await ensureDefaultShiftTypes();
    await ensureDefaultPatterns();

    const stPut = vi.spyOn(db.shiftTypes, 'put');
    const stUpdate = vi.spyOn(db.shiftTypes, 'update');
    const stBulkPut = vi.spyOn(db.shiftTypes, 'bulkPut');
    const stDelete = vi.spyOn(db.shiftTypes, 'delete');
    const pPut = vi.spyOn(db.patterns, 'put');
    const pUpdate = vi.spyOn(db.patterns, 'update');
    const pBulkPut = vi.spyOn(db.patterns, 'bulkPut');
    const apPut = vi.spyOn(db.activePatterns, 'put');
    const apUpdate = vi.spyOn(db.activePatterns, 'update');
    const apClear = vi.spyOn(db.activePatterns, 'clear');

    try {
      await ensureDefaultShiftTypes();
      await ensureDefaultPatterns();

      expect(stPut).toHaveBeenCalledTimes(0);
      expect(stUpdate).toHaveBeenCalledTimes(0);
      expect(stBulkPut).toHaveBeenCalledTimes(0);
      expect(stDelete).toHaveBeenCalledTimes(0);
      expect(pPut).toHaveBeenCalledTimes(0);
      expect(pUpdate).toHaveBeenCalledTimes(0);
      expect(pBulkPut).toHaveBeenCalledTimes(0);
      expect(apPut).toHaveBeenCalledTimes(0);
      expect(apUpdate).toHaveBeenCalledTimes(0);
      expect(apClear).toHaveBeenCalledTimes(0);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
