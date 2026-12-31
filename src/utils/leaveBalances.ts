import { setYear, isBefore, isSunday } from 'date-fns';
import { type ShiftException } from '../db/db';
import { isOfficialHoliday } from './holidays';

function parseLocalYMD(dateStr: string): Date {
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
      return new Date(y, m - 1, d, 0, 0, 0, 0);
    }
  }
  return new Date(dateStr);
}

export function getCurrentAnniversaryYear(
  employmentStartDateStr: string | null,
  referenceYear?: number
): { start: Date; end: Date } | null {
  if (!employmentStartDateStr) return null;
  const startObj = parseLocalYMD(employmentStartDateStr);
  if (isNaN(startObj.getTime())) return null;

  const now = new Date();
  const refNow =
    referenceYear !== undefined && referenceYear !== now.getFullYear()
      ? new Date(referenceYear, startObj.getMonth(), startObj.getDate(), 12, 0, 0, 0)
      : now;

  // Future employment start date: return the first hire year period
  if (isBefore(refNow, startObj)) {
    const nextAnniversary = setYear(startObj, startObj.getFullYear() + 1);
    return {
      start: startObj,
      end: new Date(
        nextAnniversary.getFullYear(),
        nextAnniversary.getMonth(),
        nextAnniversary.getDate() - 1,
        23, 59, 59, 999
      ),
    };
  }

  // Calculate reference year's anniversary at local midnight
  const anniversaryThisYear = setYear(startObj, refNow.getFullYear());

  let currentPeriodStart: Date;
  let currentPeriodEnd: Date;

  if (isBefore(refNow, anniversaryThisYear)) {
    // We haven't reached the anniversary this year yet
    currentPeriodStart = setYear(startObj, refNow.getFullYear() - 1);
    currentPeriodEnd = new Date(
      anniversaryThisYear.getFullYear(),
      anniversaryThisYear.getMonth(),
      anniversaryThisYear.getDate() - 1,
      23, 59, 59, 999
    );
  } else {
    // We have passed the anniversary this year
    currentPeriodStart = anniversaryThisYear;
    const nextAnniversary = setYear(startObj, refNow.getFullYear() + 1);
    currentPeriodEnd = new Date(
      nextAnniversary.getFullYear(),
      nextAnniversary.getMonth(),
      nextAnniversary.getDate() - 1,
      23, 59, 59, 999
    );
  }

  return { start: currentPeriodStart, end: currentPeriodEnd };
}

export function calculateLeaveBalances(
  exceptions: ShiftException[],
  employmentStartDateStr: string | null,
  annualLeaveEntitlement: number,
  targetYear?: number
) {
  const period = getCurrentAnniversaryYear(employmentStartDateStr, targetYear);
  const fallbackYear = targetYear ?? new Date().getFullYear();
  const startObj = period ? period.start : new Date(fallbackYear, 0, 1, 0, 0, 0, 0);
  const endObj = period ? period.end : new Date(fallbackYear, 11, 31, 23, 59, 59, 999);

  // Deduplicate by date+type (keeping last entry) so duplicate rows never double-deduct
  // while allowing a VACATION and EXCUSE record to coexist on the same date.
  const dedupedExceptions = new Map<string, ShiftException>();
  for (const ex of exceptions) {
    dedupedExceptions.set(`${ex.date}::${ex.type}`, ex);
  }

  let usedVacation = 0;
  let usedExcuse = 0;
  const EXCUSE_QUOTA = 7;

  dedupedExceptions.forEach((ex) => {
    const exDate = parseLocalYMD(ex.date);
    if (exDate >= startObj && exDate <= endObj) {
      if (ex.type === 'VACATION') {
        // Pazar günleri ve resmi tatiller kanunen yıllık izin hakkından düşülmez
        if (isSunday(exDate) || isOfficialHoliday(exDate)) return;
        usedVacation += ex.weight || 1;
      }
      if (ex.type === 'EXCUSE') usedExcuse += ex.weight || 1;
    }
  });

  return {
    usedVacation,
    usedExcuse,
    remainingVacation: annualLeaveEntitlement - usedVacation,
    remainingExcuse: EXCUSE_QUOTA - usedExcuse,
    periodStart: startObj,
    periodEnd: endObj,
    hasEmploymentDate: Boolean(period),
  };
}
