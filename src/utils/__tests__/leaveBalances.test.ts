import { describe, it, expect } from 'vitest';
import { getCurrentAnniversaryYear, calculateLeaveBalances } from '../leaveBalances';
import { type ShiftException } from '../../db/db';

describe('leaveBalances - Annual & Excuse Leave Balances', () => {
  describe('getCurrentAnniversaryYear', () => {
    it('should return null if employment start date is null or invalid', () => {
      expect(getCurrentAnniversaryYear(null)).toBeNull();
      expect(getCurrentAnniversaryYear('invalid-date')).toBeNull();
    });

    it('should calculate the current anniversary period properly', () => {
      const result = getCurrentAnniversaryYear('2020-06-15');
      expect(result).toBeDefined();
      expect(result?.start).toBeInstanceOf(Date);
      expect(result?.end).toBeInstanceOf(Date);
      expect(result?.start.getMonth()).toBe(5); // June
      expect(result?.start.getDate()).toBe(15);
      expect(result?.end.getTime()).toBeGreaterThan(result?.start.getTime() || 0);
    });
  });

  describe('calculateLeaveBalances', () => {
    it('should calculate balances for calendar year when no employment start date is given', () => {
      const thisYear = new Date().getFullYear();
      const exceptions: ShiftException[] = [
        // 2026-02-10 is a Tuesday (not Sunday, not holiday)
        { id: 'ex-1', date: `${thisYear}-02-10`, type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b' },
        { id: 'ex-2', date: `${thisYear}-02-11`, type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b' },
        { id: 'ex-3', date: `${thisYear}-02-12`, type: 'EXCUSE', name: 'Mazeret', color: '#06b6d4' },
      ];

      const balances = calculateLeaveBalances(exceptions, null, 14);
      expect(balances.hasEmploymentDate).toBe(false);
      expect(balances.usedVacation).toBe(2);
      expect(balances.remainingVacation).toBe(12);
      expect(balances.usedExcuse).toBe(1);
      expect(balances.remainingExcuse).toBe(6); // 7 - 1
    });

    it('should NOT deduct vacation quota for Sundays or Official Holidays', () => {
      const thisYear = new Date().getFullYear();
      // 2026-04-23 is Thursday (Ulusal Egemenlik Bayramı - Official Holiday)
      // 2026-02-15 is Sunday
      const exceptions: ShiftException[] = [
        { id: 'ex-sunday', date: `${thisYear}-02-15`, type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b' },
        { id: 'ex-holiday', date: `2026-04-23`, type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b' },
        { id: 'ex-workday', date: `2026-04-24`, type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b' },
      ];

      const balances = calculateLeaveBalances(exceptions, null, 14);
      // Only the work day should be counted, Sunday and 23 Nisan must NOT consume leave quota
      expect(balances.usedVacation).toBe(1);
      expect(balances.remainingVacation).toBe(13);
    });

    it('should respect fractional weights (e.g. 0.5 day leave)', () => {
      const thisYear = new Date().getFullYear();
      const exceptions: ShiftException[] = [
        { id: 'ex-half', date: `${thisYear}-02-10`, type: 'VACATION', name: 'Yarım Gün İzin', color: '#f59e0b', weight: 0.5 },
      ];

      const balances = calculateLeaveBalances(exceptions, null, 14);
      expect(balances.usedVacation).toBe(0.5);
      expect(balances.remainingVacation).toBe(13.5);
    });

    it('should accurately include leaves on December 31st without timezone exclusion', () => {
      const thisYear = new Date().getFullYear();
      const dec31 = new Date(thisYear, 11, 31);
      // Only test if Dec 31 is not a Sunday
      if (dec31.getDay() !== 0) {
        const exceptions: ShiftException[] = [
          { id: 'ex-dec31', date: `${thisYear}-12-31`, type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b' },
          { id: 'ex-dec31-excuse', date: `${thisYear}-12-31`, type: 'EXCUSE', name: 'Mazeret', color: '#06b6d4' },
        ];
        const balances = calculateLeaveBalances(exceptions, null, 14);
        expect(balances.usedVacation).toBe(1);
        expect(balances.usedExcuse).toBe(1);
      }
    });

    it('should return the first hire period for a future employment start date', () => {
      const futureYear = new Date().getFullYear() + 2;
      const period = getCurrentAnniversaryYear(`${futureYear}-06-15`);
      expect(period).not.toBeNull();
      expect(period?.start.getFullYear()).toBe(futureYear);
      expect(period?.start.getMonth()).toBe(5);
      expect(period?.start.getDate()).toBe(15);
      expect(period?.end.getFullYear()).toBe(futureYear + 1);
      expect(period?.end.getMonth()).toBe(5);
      expect(period?.end.getDate()).toBe(14);
    });

    it('should calculate balances for an explicit targetYear when no employment start date is given', () => {
      const exceptions: ShiftException[] = [
        { id: 'ex-2027-1', date: '2027-02-10', type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b' },
        { id: 'ex-2026-1', date: '2026-02-10', type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b' },
      ];
      const balances = calculateLeaveBalances(exceptions, null, 14, 2027);
      expect(balances.periodStart.getFullYear()).toBe(2027);
      expect(balances.periodEnd.getFullYear()).toBe(2027);
      expect(balances.usedVacation).toBe(1);
      expect(balances.remainingVacation).toBe(13);
    });

    it('should deduplicate duplicate exception rows on the same date and type (preserving last)', () => {
      const exceptions: ShiftException[] = [
        { id: 'ex-dup-1', date: '2026-02-10', type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b', weight: 1 },
        { id: 'ex-dup-2', date: '2026-02-10', type: 'VACATION', name: 'Yıllık İzin', color: '#f59e0b', weight: 0.5 },
        { id: 'ex-exc-1', date: '2026-02-11', type: 'EXCUSE', name: 'Mazeret', color: '#06b6d4', weight: 1 },
        { id: 'ex-exc-2', date: '2026-02-11', type: 'EXCUSE', name: 'Mazeret', color: '#06b6d4', weight: 1 },
      ];
      const balances = calculateLeaveBalances(exceptions, null, 14, 2026);
      expect(balances.usedVacation).toBe(0.5);
      expect(balances.remainingVacation).toBe(13.5);
      expect(balances.usedExcuse).toBe(1);
    });
  });
});
