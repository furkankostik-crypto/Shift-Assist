import { describe, it, expect } from 'vitest';
import {
  getRowTop,
  getRowHeight,
  dateStrToWeekIdx,
  computeVirtualWindow,
  parseDateStrUtcMs,
  MS_PER_WEEK,
} from '../calendarVirtualGrid';

describe('calendarVirtualGrid', () => {
  const TOTAL_WEEKS = 422;

  describe('getRowTop & getRowHeight', () => {
    const testHeights = [617, 743, 811, 900, 503, 1025];

    it('sums every 6 consecutive row heights to exact containerHeight', () => {
      for (const h of testHeights) {
        for (let w = 0; w <= TOTAL_WEEKS - 6; w++) {
          let sixRowSum = 0;
          for (let i = 0; i < 6; i++) {
            sixRowSum += getRowHeight(w + i, h);
          }
          expect(sixRowSum).toBe(h);
        }
      }
    });

    it('telescopes with zero cumulative drift across 422 weeks (including fractional heights)', () => {
      for (const h of [...testHeights, 617.3, 743.7]) {
        let total = 0;
        for (let w = 0; w < TOTAL_WEEKS; w++) {
          total += getRowHeight(w, h);
        }
        expect(total).toBe(getRowTop(TOTAL_WEEKS, h));
      }
    });

    it('is strictly monotonic with positive integer row heights when containerHeight >= 6', () => {
      for (const h of testHeights) {
        let prevTop = -1;
        for (let w = 0; w < TOTAL_WEEKS; w++) {
          const top = getRowTop(w, h);
          const height = getRowHeight(w, h);
          expect(Number.isInteger(top)).toBe(true);
          expect(Number.isInteger(height)).toBe(true);
          expect(top).toBeGreaterThan(prevTop);
          expect(height).toBeGreaterThan(0);
          prevTop = top;
        }
      }
    });

    it('returns 0 gracefully when containerHeight is 0', () => {
      expect(getRowTop(0, 0)).toBe(0);
      expect(getRowTop(100, 0)).toBe(0);
      expect(getRowHeight(50, 0)).toBe(0);
    });
  });

  describe('dateStrToWeekIdx (DST-safe)', () => {
    // Monday 2026-01-05 UTC
    const startUtcMs = Date.UTC(2026, 0, 5);

    it('maps Monday and Sunday of the same week to the same index', () => {
      expect(dateStrToWeekIdx('2026-01-05', startUtcMs, 60)).toBe(0);
      expect(dateStrToWeekIdx('2026-01-11', startUtcMs, 60)).toBe(0);
      expect(dateStrToWeekIdx('2026-01-12', startUtcMs, 60)).toBe(1);
    });

    it('is DST-safe across EU and US spring/autumn transitions and leap day', () => {
      // EU DST spring forward: 2026-03-29 (Sunday) -> 11 weeks + 6 days from 2026-01-05
      expect(dateStrToWeekIdx('2026-03-29', startUtcMs, 60)).toBe(11);
      expect(dateStrToWeekIdx('2026-03-30', startUtcMs, 60)).toBe(12);

      // US DST spring forward: 2026-03-08 (Sunday) -> 8 weeks + 6 days
      expect(dateStrToWeekIdx('2026-03-08', startUtcMs, 60)).toBe(8);
      expect(dateStrToWeekIdx('2026-03-09', startUtcMs, 60)).toBe(9);

      // EU DST fall back: 2026-10-25 (Sunday)
      const oct25Idx = Math.floor((Date.UTC(2026, 9, 25) - startUtcMs) / MS_PER_WEEK);
      expect(dateStrToWeekIdx('2026-10-25', startUtcMs, 60)).toBe(oct25Idx);
      expect(dateStrToWeekIdx('2026-10-26', startUtcMs, 60)).toBe(oct25Idx + 1);

      // US DST fall back: 2026-11-01 (Sunday)
      expect(dateStrToWeekIdx('2026-11-01', startUtcMs, 60)).toBe(oct25Idx + 1);
      expect(dateStrToWeekIdx('2026-11-02', startUtcMs, 60)).toBe(oct25Idx + 2);

      // Leap day 2028-02-29
      const leapIdx = Math.floor((Date.UTC(2028, 1, 29) - startUtcMs) / MS_PER_WEEK);
      expect(dateStrToWeekIdx('2028-02-29', startUtcMs, 200)).toBe(leapIdx);
    });

    it('returns -1 for out-of-range, empty, or malformed dates', () => {
      expect(dateStrToWeekIdx('2026-01-04', startUtcMs, 60)).toBe(-1); // before range
      expect(dateStrToWeekIdx('2030-01-01', startUtcMs, 60)).toBe(-1); // after range
      expect(dateStrToWeekIdx('', startUtcMs, 60)).toBe(-1);
      expect(dateStrToWeekIdx('not-a-date', startUtcMs, 60)).toBe(-1);
      expect(dateStrToWeekIdx('2026-02-30', startUtcMs, 60)).toBe(-1); // invalid calendar date
      expect(dateStrToWeekIdx('2026-13-01', startUtcMs, 60)).toBe(-1);
      expect(dateStrToWeekIdx('2026-01-05', startUtcMs, 0)).toBe(-1);
      expect(parseDateStrUtcMs('2026-03-29T12:00:00Z')).toBe(Date.UTC(2026, 2, 29));
    });
  });

  describe('computeVirtualWindow', () => {
    it('clamps at start, middle, end, and handles empty or small ranges', () => {
      expect(computeVirtualWindow(0, TOTAL_WEEKS, 6, 8)).toEqual({ start: 0, end: 13 });
      expect(computeVirtualWindow(-5, TOTAL_WEEKS, 6, 8)).toEqual({ start: 0, end: 13 });

      const mid = computeVirtualWindow(100, TOTAL_WEEKS, 6, 8);
      expect(mid).toEqual({ start: 92, end: 113 });
      expect(mid.end - mid.start + 1).toBe(22);

      expect(computeVirtualWindow(416, TOTAL_WEEKS, 6, 8)).toEqual({ start: 408, end: 421 });
      expect(computeVirtualWindow(500, TOTAL_WEEKS, 6, 8)).toEqual({ start: 413, end: 421 });

      expect(computeVirtualWindow(0, 0, 6, 8)).toEqual({ start: 0, end: -1 });
      expect(computeVirtualWindow(2, 4, 6, 8)).toEqual({ start: 0, end: 3 });
    });
  });
});
