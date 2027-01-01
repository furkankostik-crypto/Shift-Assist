import {
  format,
  addDays,
  subDays,
  startOfYear,
  endOfYear,
  eachDayOfInterval,
  isSunday,
  startOfDay,
} from 'date-fns';
import { tr } from 'date-fns/locale';
import { db, type ShiftPattern, type ShiftDay, type ShiftException } from '../db/db';
import { getShiftForDate } from './shiftLogic';
import { getHolidayDetail, formatToFullDateFast, type HolidayDetail } from './holidays';
import { triggerAutoSync } from '../services/syncService';

export type LeavePeriod = 'WINTER_1' | 'SUMMER' | 'WINTER_2';

export interface LeavePeriodInfo {
  key: LeavePeriod;
  title: string;
  shortTitle: string;
  monthsRange: string;
  shiftRule: string;
  allowedShifts: (1 | 2)[];
  icon: string;
}

export const LEAVE_PERIODS_INFO: Record<LeavePeriod, LeavePeriodInfo> = {
  WINTER_1: {
    key: 'WINTER_1',
    title: '1. Kış İzni',
    shortTitle: '1. Kış',
    monthsRange: 'Ocak - Mayıs',
    shiftRule: '1 veya 2 Shift',
    allowedShifts: [1, 2],
    icon: '❄️',
  },
  SUMMER: {
    key: 'SUMMER',
    title: 'Yaz İzni',
    shortTitle: 'Yaz',
    monthsRange: 'Haziran - Ağustos',
    shiftRule: '1 Shift',
    allowedShifts: [1],
    icon: '☀️',
  },
  WINTER_2: {
    key: 'WINTER_2',
    title: '2. Kış İzni',
    shortTitle: '2. Kış',
    monthsRange: 'Eylül - Aralık',
    shiftRule: '1 veya 2 Shift',
    allowedShifts: [1, 2],
    icon: '❄️',
  },
};

export interface DayBreakdown {
  date: Date;
  dateStr: string;
  dayOfWeek: number; // 0: Sunday, 1: Monday, ..., 6: Saturday
  isSunday: boolean;
  holidayDetail: HolidayDetail | null;
  isOfficialHoliday: boolean;
  shiftDay: ShiftDay | null;
  isShiftWork: boolean;
  isShiftRest: boolean;
  isLeaveDeductible: boolean; // Does this day consume annual leave?
  dayRole: 'LEAVE' | 'SHIFT_OFF' | 'OFFICIAL_HOLIDAY' | 'SUNDAY_OFF' | 'WEEKEND_OFF';
}

export interface LeaveOpportunity {
  id: string;
  title: string;
  category: 'HOLIDAY_BRIDGE' | 'SHIFT_BLOCK' | 'EXTENDED_COMBO';
  period: LeavePeriod; // WINTER_1 | SUMMER | WINTER_2
  shiftCount: 1 | 2; // 1 shift (1 blok) or 2 shifts (2 blok)
  isSummerSeason: boolean; // June, July, August
  isPriority: boolean; // True for non-summer 2-shift and summer 1-shift opportunities
  seasonTag: string; // e.g. "❄️ 1. Kış İzni (2 Shift)", "☀️ Yaz İzni (1 Shift)", "❄️ 2. Kış İzni"
  // Formal leave dates (Resmi dilekçeye / sisteme yazılan başlangıç ve bitiş)
  formalStartDate: Date;
  formalEndDate: Date;
  formalStartDateStr: string;
  formalEndDateStr: string;
  // Actual uninterrupted vacation dates (Öncesi ve sonrası offlar ile kesintisiz tatil süresi)
  vacationStartDate: Date;
  vacationEndDate: Date;
  vacationStartDateStr: string;
  vacationEndDateStr: string;
  // Stats
  leaveDaysSpent: number; // Harcanan senelik izin günü
  totalVacationDays: number; // Kazanılan kesintisiz tatil günü
  efficiencyMultiplier: number; // totalVacationDays / leaveDaysSpent
  savedFreeDays: number; // İzin hakkından düşmeyen toplam gün sayısı (Off + Bayram + Pazar)
  holidayNames: string[];
  breakdown: DayBreakdown[];
  isAppliedToCalendar?: boolean;
  hasConflict?: boolean;
}

export interface CustomLeaveAnalysis {
  isValid: boolean;
  period: LeavePeriod;
  periodMismatch?: boolean;
  periodInfoMessage?: string;
  warningMessage?: string;
  summerWarning?: string;
  hasBoundaryAdjustment?: boolean;
  shiftCount: number;
  formalStartDate: Date;
  formalEndDate: Date;
  formalStartDateStr: string;
  formalEndDateStr: string;
  suggestedStartDate?: Date;
  suggestedEndDate?: Date;
  suggestedStartDateStr?: string;
  suggestedEndDateStr?: string;
  vacationStartDate: Date;
  vacationEndDate: Date;
  vacationStartDateStr: string;
  vacationEndDateStr: string;
  leaveDaysSpent: number;
  totalVacationDays: number;
  efficiencyMultiplier: number;
  breakdown: DayBreakdown[];
}

/**
 * Returns which leave period a date belongs to:
 * - Jan to May (0-4): WINTER_1 (1. Kış İzni)
 * - Jun to Aug (5-7): SUMMER (Yaz İzni)
 * - Sep to Dec (8-11): WINTER_2 (2. Kış İzni)
 */
export function getLeavePeriod(date: Date): LeavePeriod {
  const m = date.getMonth();
  if (m <= 4) return 'WINTER_1';
  if (m <= 7) return 'SUMMER';
  return 'WINTER_2';
}

/**
 * Checks if a date falls in summer months (June = 5, July = 6, August = 7 in 0-indexed JS)
 */
export function isSummerDate(date: Date): boolean {
  const m = date.getMonth();
  return m === 5 || m === 6 || m === 7;
}

/**
 * Checks if a date interval touches summer months
 */
export function isIntervalInSummer(start: Date, end: Date): boolean {
  const s = startOfDay(start);
  const e = startOfDay(end);
  if (s > e) return isSummerDate(s) || isSummerDate(e);
  let curr = s;
  while (curr <= e) {
    if (isSummerDate(curr)) return true;
    curr = addDays(curr, 1);
  }
  return false;
}

/**
 * Checks if a specific day is an official holiday (religious or national official day)
 */
export function isOfficialHoliday(date: Date): boolean {
  const detail = getHolidayDetail(date);
  return Boolean(detail && detail.isOfficial);
}

export function isValidLeaveBoundary(
  date: Date,
  _pattern?: ShiftPattern | null,
  _patternStartDate?: string
): boolean {
  // Senelik izin Pazar gününde veya resmi tatilde başlatılamaz ve bitirilemez
  if (isOfficialHoliday(date)) return false;
  if (isSunday(date)) return false;
  return true;
}

/**
 * Determines whether taking leave on this day consumes 1 day of annual leave quota.
 * RULE (Turkish Labor Law & HR Regulations):
 * 1. Official holidays (religious, national, eve days) do NOT consume leave quota.
 * 2. Sundays (weekly rest day / hafta tatili) do NOT consume leave quota under ANY circumstance.
 * 3. ALL OTHER DAYS within the formal leave range (both work shifts and shift off/rest days) consume leave quota!
 */
export function isDayLeaveDeductible(date: Date, _shiftDay?: ShiftDay | null): boolean {
  // Resmi tatiller (bayramlar, arife günleri) izin hakkından düşülmez
  if (isOfficialHoliday(date)) return false;
  // Pazar günleri (hafta tatili) izin hakkından düşülmez
  if (isSunday(date)) return false;
  // İzin aralığına giren tüm diğer günler (çalışma günleri ve vardiya off günleri) izin hakkını tüketir
  return true;
}

/**
 * Classifies a single day within a vacation period.
 */
export function analyzeDay(
  date: Date,
  pattern: ShiftPattern | null,
  patternStartDate: string,
  isWithinFormalLeave: boolean = false
): DayBreakdown {
  const dateStr = formatToFullDateFast(date);
  const sunday = isSunday(date);
  const holiday = getHolidayDetail(date);
  const officialHol = Boolean(holiday && holiday.isOfficial);
  const shift = pattern ? getShiftForDate(date, pattern, patternStartDate) : null;
  const isWork = shift ? shift.type === 'WORK' : (!sunday && !officialHol);
  const isRest = shift ? shift.type === 'REST' : (sunday || officialHol);

  let role: DayBreakdown['dayRole'] = 'SHIFT_OFF';
  let deductible = false;

  // 1. Resmi Tatil (Resmi bayram ve arife günleri harcanan izinden eksilmez)
  if (officialHol) {
    role = 'OFFICIAL_HOLIDAY';
    deductible = false;
  }
  // 2. Pazar Günü (Hafta tatili, kanunen harcanan izinden eksilmez)
  else if (sunday) {
    role = 'SUNDAY_OFF';
    deductible = false;
  }
  // 3. İzin Aralığındaki Günler (Çalışma günleri ve aralığa giren tüm Off günleri izin hakkından düşer!)
  else if (isWithinFormalLeave) {
    role = 'LEAVE';
    deductible = true;
  }
  // 4. İzin Dışındaki Normal Günler (Öncesi ve sonrasındaki bağlı off'lar)
  else {
    role = isRest ? 'SHIFT_OFF' : 'LEAVE';
    deductible = false;
  }

  return {
    date,
    dateStr,
    dayOfWeek: date.getDay(),
    isSunday: sunday,
    holidayDetail: holiday,
    isOfficialHoliday: officialHol,
    shiftDay: shift,
    isShiftWork: isWork,
    isShiftRest: isRest,
    isLeaveDeductible: deductible,
    dayRole: role,
  };
}

/**
 * Finds the closest valid boundary before a given date (searching backwards)
 */
export function findPrecedingValidBoundary(date: Date, maxLookback: number = 30): Date {
  let curr = subDays(date, 1);
  for (let i = 0; i < maxLookback; i++) {
    if (isValidLeaveBoundary(curr)) {
      return curr;
    }
    curr = subDays(curr, 1);
  }
  return subDays(date, 1);
}

/**
 * Finds the closest valid boundary after a given date (searching forward)
 */
export function findSucceedingValidBoundary(date: Date, maxLookforward: number = 30): Date {
  let curr = addDays(date, 1);
  for (let i = 0; i < maxLookforward; i++) {
    if (isValidLeaveBoundary(curr)) {
      return curr;
    }
    curr = addDays(curr, 1);
  }
  return addDays(date, 1);
}

// Backward-compatible alias exports
export const findPrecedingValidWorkDay = (
  date: Date,
  _pattern?: ShiftPattern | null,
  _patternStartDate?: string,
  maxLookback?: number
) => findPrecedingValidBoundary(date, maxLookback);

export const findSucceedingValidWorkDay = (
  date: Date,
  _pattern?: ShiftPattern | null,
  _patternStartDate?: string,
  maxLookforward?: number
) => findSucceedingValidBoundary(date, maxLookforward);

/**
 * Adjusts formal start and end dates according to Turkish labor law & shift rules:
 * - KURAL 1: Senelik izin Pazar gününde veya resmi tatilde BAŞLAYAMAZ.
 *   Eğer shiftin ilk günü Pazar veya resmi tatil ise, izin mecburen tatil olmayan bir önceki güne uzatılır.
 *   (Örn: Shift Pazar başlıyorsa izin mecburen Cumartesi gününden başlatılır; Cumartesi off olsa dahi izne girer ve 1 gün hak tüketir).
 * - KURAL 2: Senelik izin Pazar gününde veya resmi tatilde BİTEMEZ.
 *   Eğer shiftin son günü Pazar veya resmi tatil ise, izin mecburen tatil olmayan sonraki güne uzatılır.
 *   (Örn: Shift Pazar bitiyorsa izin mecburen Pazartesi gününe uzatılır; Pazartesi off olsa dahi izne girer ve 1 gün hak tüketir).
 */
export function adjustLeaveBoundaries(
  startDate: Date,
  endDate: Date,
  _pattern?: ShiftPattern | null,
  _patternStartDate?: string
): { formalStart: Date; formalEnd: Date; adjusted: boolean } {
  let formalStart = startOfDay(startDate);
  let formalEnd = startOfDay(endDate);
  let adjusted = false;

  // 1. Adjust Start Date: Senelik izin Pazar veya Resmi Tatilde başlatılamaz; önceki güne uzatılır.
  if (!isValidLeaveBoundary(formalStart)) {
    formalStart = findPrecedingValidBoundary(formalStart);
    adjusted = true;
  }

  // 2. Adjust End Date: Senelik izin Pazar veya Resmi Tatilde bitirilemez; sonraki güne uzatılır.
  if (!isValidLeaveBoundary(formalEnd)) {
    formalEnd = findSucceedingValidBoundary(formalEnd);
    adjusted = true;
  }

  return { formalStart, formalEnd, adjusted };
}

/**
 * Finds all contiguous off days immediately preceding a given date
 */
export function findPrecedingOffDays(
  firstWorkDate: Date,
  pattern: ShiftPattern,
  patternStartDate: string,
  maxLookback: number = 14
): Date[] {
  const offDays: Date[] = [];
  let curr = subDays(firstWorkDate, 1);

  for (let i = 0; i < maxLookback; i++) {
    const shift = getShiftForDate(curr, pattern, patternStartDate);
    // Vardiyalı çalışanda izin dışındaki bir günün off sayılabilmesi için
    // personelin o gün vardiyasında dinlenme (REST) olması zorunludur.
    // Eğer vardiyada çalışma (WORK) varsa, o gün resmi tatil veya Pazar olsa dahi
    // personel işe gitmek zorunda kalır; bu yüzden tatil zinciri orada kesilir.
    const isOff = shift ? shift.type === 'REST' : (isSunday(curr) || isOfficialHoliday(curr));

    if (isOff) {
      offDays.unshift(new Date(curr));
      curr = subDays(curr, 1);
    } else {
      break;
    }
  }
  return offDays;
}

/**
 * Finds all contiguous off days immediately following a given date
 */
export function findSucceedingOffDays(
  lastWorkDate: Date,
  pattern: ShiftPattern,
  patternStartDate: string,
  maxLookforward: number = 14
): Date[] {
  const offDays: Date[] = [];
  let curr = addDays(lastWorkDate, 1);

  for (let i = 0; i < maxLookforward; i++) {
    const shift = getShiftForDate(curr, pattern, patternStartDate);
    const isOff = shift ? shift.type === 'REST' : (isSunday(curr) || isOfficialHoliday(curr));

    if (isOff) {
      offDays.push(new Date(curr));
      curr = addDays(curr, 1);
    } else {
      break;
    }
  }
  return offDays;
}

/**
 * Generates all optimized annual leave opportunities for a given shift pattern and year,
 * respecting the 3-part annual leave system:
 * 1. 1. Kış İzni (Ocak - Mayıs): 1 veya 2 shift kullanılabilir.
 * 2. Yaz İzni (Haziran - Ağustos): KESİNLİKLE yalnızca 1 shift kullanılabilir.
 * 3. 2. Kış İzni (Eylül - Aralık): 1 veya 2 shift kullanılabilir.
 */
export function generateLeaveOpportunities(
  pattern: ShiftPattern,
  patternStartDate: string,
  year: number,
  existingExceptions: ShiftException[] = []
): LeaveOpportunity[] {
  if (!pattern || !pattern.days || pattern.days.length === 0) return [];

  const yearStart = startOfYear(new Date(year, 0, 1));
  const yearEnd = endOfYear(new Date(year, 11, 31));
  const allDaysInYear = eachDayOfInterval({ start: yearStart, end: yearEnd });

  // Map of existing vacation & non-vacation exceptions (for applied/conflict badges)
  const vacationMap = new Set<string>();
  const nonVacationExceptionDates = new Set<string>();
  for (const ex of existingExceptions) {
    if (ex.type === 'VACATION') {
      vacationMap.add(ex.date);
    } else if (ex.type === 'DUTY' || ex.type === 'SICK' || ex.type === 'EXCUSE') {
      nonVacationExceptionDates.add(ex.date);
    }
  }

  // 1. Identify all consecutive WORK blocks in the year
  interface WorkBlock {
    startDate: Date;
    endDate: Date;
    days: Date[];
    length: number;
  }

  const workBlocks: WorkBlock[] = [];
  let currentBlock: Date[] = [];
  const scanDays = eachDayOfInterval({
    start: subDays(yearStart, 7),
    end: addDays(yearEnd, 7),
  });

  const pushBlockIfInYear = (days: Date[]) => {
    if (days.length === 0) return;
    const blockStart = days[0];
    const blockEnd = days[days.length - 1];
    if (blockStart.getFullYear() === year || blockEnd.getFullYear() === year) {
      workBlocks.push({
        startDate: blockStart,
        endDate: blockEnd,
        days: [...days],
        length: days.length,
      });
    }
  };

  for (const day of scanDays) {
    const shift = getShiftForDate(day, pattern, patternStartDate);
    if (shift && shift.type === 'WORK') {
      currentBlock.push(day);
    } else {
      pushBlockIfInYear(currentBlock);
      currentBlock = [];
    }
  }
  pushBlockIfInYear(currentBlock);

  const opportunities: LeaveOpportunity[] = [];
  const processedKeys = new Set<string>();

  // Helper to build and register an opportunity
  const registerOpportunity = (
    formalStart: Date,
    formalEnd: Date,
    title: string,
    category: LeaveOpportunity['category'],
    shiftCount: 1 | 2,
    period: LeavePeriod,
    isSummerSeason: boolean,
    isPriority: boolean,
    seasonTag: string
  ) => {
    // Boundary enforcement
    const { formalStart: validStart, formalEnd: validEnd } = adjustLeaveBoundaries(
      formalStart,
      formalEnd,
      pattern,
      patternStartDate
    );

    if (validStart > validEnd) return;

    const key = `${formatToFullDateFast(validStart)}_${formatToFullDateFast(validEnd)}`;
    if (processedKeys.has(key)) return;

    // Find preceding and succeeding connected off days
    const precedingOffs = findPrecedingOffDays(validStart, pattern, patternStartDate);
    const succeedingOffs = findSucceedingOffDays(validEnd, pattern, patternStartDate);

    const vacationStart = precedingOffs.length > 0 ? precedingOffs[0] : validStart;
    const vacationEnd = succeedingOffs.length > 0 ? succeedingOffs[succeedingOffs.length - 1] : validEnd;

    // Analyze every day in full vacation span
    const vacationDaysInterval = eachDayOfInterval({ start: vacationStart, end: vacationEnd });
    const breakdown: DayBreakdown[] = [];
    let leaveDaysSpent = 0;
    const holidayNamesSet = new Set<string>();

    for (const day of vacationDaysInterval) {
      const isWithinFormalLeave = day >= validStart && day <= validEnd;
      const bDay = analyzeDay(day, pattern, patternStartDate, isWithinFormalLeave);

      if (isWithinFormalLeave && bDay.isLeaveDeductible) {
        leaveDaysSpent++;
      }

      if (bDay.holidayDetail) {
        holidayNamesSet.add(bDay.holidayDetail.name);
      }

      breakdown.push(bDay);
    }

    if (leaveDaysSpent === 0) return;

    const totalVacationDays = vacationDaysInterval.length;
    const efficiencyMultiplier = Number((totalVacationDays / leaveDaysSpent).toFixed(1));
    const savedFreeDays = totalVacationDays - leaveDaysSpent;

    // Check if fully applied in calendar exceptions or overlaps non-vacation records
    const formalLeaveDays = breakdown.filter((d) => d.dayRole === 'LEAVE');
    const isAppliedToCalendar =
      formalLeaveDays.length > 0 && formalLeaveDays.every((d) => vacationMap.has(d.dateStr));
    const hasConflict = formalLeaveDays.some((d) => nonVacationExceptionDates.has(d.dateStr));

    opportunities.push({
      id: `opp_${key}`,
      title,
      category,
      period,
      shiftCount,
      isSummerSeason,
      isPriority,
      seasonTag,
      formalStartDate: validStart,
      formalEndDate: validEnd,
      formalStartDateStr: formatToFullDateFast(validStart),
      formalEndDateStr: formatToFullDateFast(validEnd),
      vacationStartDate: vacationStart,
      vacationEndDate: vacationEnd,
      vacationStartDateStr: formatToFullDateFast(vacationStart),
      vacationEndDateStr: formatToFullDateFast(vacationEnd),
      leaveDaysSpent,
      totalVacationDays,
      efficiencyMultiplier,
      savedFreeDays,
      holidayNames: Array.from(holidayNamesSet),
      breakdown,
      isAppliedToCalendar,
      hasConflict,
    });

    processedKeys.add(key);
  };

  // 2. Scenario B: Holiday Bridges (1 Shift) registered FIRST so they keep HOLIDAY_BRIDGE category & priority
  for (const day of allDaysInYear) {
    const holiday = getHolidayDetail(day);
    if (!holiday || !holiday.isOfficial) continue;

    const windowStart = subDays(day, 5);
    const windowEnd = addDays(day, 5);

    const relevantBlocks = workBlocks.filter(
      (b) => b.startDate <= windowEnd && b.endDate >= windowStart
    );

    for (const b of relevantBlocks) {
      const period = getLeavePeriod(b.startDate);
      const isSummer = period === 'SUMMER';
      const periodShort = LEAVE_PERIODS_INFO[period].shortTitle;
      const title = isSummer
        ? `☀️ ${holiday.name} Yaz Köprüsü`
        : `🕌 ${holiday.name} • ${periodShort} Köprüsü`;
      registerOpportunity(
        b.startDate,
        b.endDate,
        title,
        'HOLIDAY_BRIDGE',
        1,
        period,
        isSummer,
        true,
        isSummer ? '☀️ Yaz Bayram Köprüsü' : `🕌 ${periodShort} Bayram Köprüsü`
      );
    }
  }

  // 3. Scenario A: Single Shift Block Leaves (1 Shift) for remaining work blocks
  for (const block of workBlocks) {
    const blockMonth = format(block.startDate, 'MMMM', { locale: tr });
    const period = getLeavePeriod(block.startDate);

    if (period === 'SUMMER') {
      // In summer (Jun, Jul, Aug): strictly 1 shift
      const title = `☀️ Yaz İzni • ${blockMonth} (1 Shift)`;
      registerOpportunity(
        block.startDate,
        block.endDate,
        title,
        'SHIFT_BLOCK',
        1,
        'SUMMER',
        true,
        true,
        '☀️ Yaz İzni (1 Shift)'
      );
    } else if (period === 'WINTER_1') {
      // In Winter 1 (Jan-May): 1 shift alternative
      const title = `❄️ 1. Kış İzni • ${blockMonth} (1 Shift)`;
      registerOpportunity(
        block.startDate,
        block.endDate,
        title,
        'SHIFT_BLOCK',
        1,
        'WINTER_1',
        false,
        false,
        '❄️ 1. Kış İzni (1 Shift)'
      );
    } else {
      // In Winter 2 (Sep-Dec): 1 shift alternative
      const title = `❄️ 2. Kış İzni • ${blockMonth} (1 Shift)`;
      registerOpportunity(
        block.startDate,
        block.endDate,
        title,
        'SHIFT_BLOCK',
        1,
        'WINTER_2',
        false,
        false,
        '❄️ 2. Kış İzni (1 Shift)'
      );
    }
  }

  // 4. Scenario C: Extended 2-Shift Combos (2 Ardışık Vardiya Bloğu)
  // RULE: Allowed ONLY in 1. Kış İzni (Ocak-Mayıs) and 2. Kış İzni (Eylül-Aralık).
  // Strictly prohibited in Yaz İzni (Haziran-Ağustos) and prohibited across period boundaries!
  for (let i = 0; i < workBlocks.length - 1; i++) {
    const b1 = workBlocks[i];
    const b2 = workBlocks[i + 1];

    const p1 = getLeavePeriod(b1.startDate);
    const p2 = getLeavePeriod(b2.endDate);

    // If either block touches summer or if it spans across two different periods, skip!
    if (p1 === 'SUMMER' || p2 === 'SUMMER' || p1 !== p2) {
      continue;
    }

    const gapDays = Math.round((b2.startDate.getTime() - b1.endDate.getTime()) / 86400000) - 1;

    // Standard off gap between two blocks
    if (gapDays >= 1 && gapDays <= 5) {
      const formalStart = b1.startDate;
      const formalEnd = b2.endDate;
      const periodName = LEAVE_PERIODS_INFO[p1].title;
      const title = `⭐ ${periodName} • 2 Shift Öncelikli (${format(b1.startDate, 'MMMM', { locale: tr })})`;
      registerOpportunity(
        formalStart,
        formalEnd,
        title,
        'EXTENDED_COMBO',
        2,
        p1,
        false,
        true, // Priority in winter months
        `⭐ ${periodName} (2 Shift)`
      );
    }
  }

  // Sorting & Prioritization:
  // 1. High-priority opportunities (non-summer 2-shifts & summer 1-shifts & bridges) first
  // 2. Efficiency multiplier descending
  // 3. Total vacation days descending
  // 4. Chronological order
  return opportunities.sort((a, b) => {
    if (a.isPriority !== b.isPriority) {
      return a.isPriority ? -1 : 1;
    }
    if (b.efficiencyMultiplier !== a.efficiencyMultiplier) {
      return b.efficiencyMultiplier - a.efficiencyMultiplier;
    }
    if (b.totalVacationDays !== a.totalVacationDays) {
      return b.totalVacationDays - a.totalVacationDays;
    }
    return a.formalStartDate.getTime() - b.formalStartDate.getTime();
  });
}

/**
 * Calculates leave metrics for custom user-selected dates with rule validation
 */
export function calculateCustomLeavePlan(
  pattern: ShiftPattern | null,
  patternStartDate: string,
  rawStartDate: Date,
  rawEndDate: Date
): CustomLeaveAnalysis {
  const startDate = startOfDay(rawStartDate);
  const endDate = startOfDay(rawEndDate);
  let warningMessage: string | undefined;
  let summerWarning: string | undefined;
  let periodInfoMessage: string | undefined;
  let suggestedStartDate: Date | undefined;
  let suggestedEndDate: Date | undefined;

  let isValid = true;

  const { formalStart: validStart, formalEnd: validEnd, adjusted } = adjustLeaveBoundaries(
    startDate,
    endDate,
    pattern,
    patternStartDate
  );

  let suggestedStartDateStr: string | undefined;
  let suggestedEndDateStr: string | undefined;

  if (adjusted) {
    suggestedStartDate = validStart;
    suggestedEndDate = validEnd;
    suggestedStartDateStr = formatToFullDateFast(validStart);
    suggestedEndDateStr = formatToFullDateFast(validEnd);
  }

  const isStartSunday = isSunday(startDate);
  const isStartHoliday = isOfficialHoliday(startDate);

  if (isStartHoliday) {
    isValid = false;
    const hol = getHolidayDetail(startDate);
    const holName = hol?.name || 'Resmi Tatil';
    const suggestedStr = suggestedStartDate ? format(suggestedStartDate, 'd MMMM', { locale: tr }) : '';
    warningMessage = `Senelik izin resmi tatil gününde (${holName}) başlatılamaz. Mevzuata uygun olarak izin başlangıcınız önceki geçerli gün olan ${suggestedStr} tarihine uzatılmıştır.`;
  } else if (isStartSunday) {
    isValid = false;
    const suggestedStr = suggestedStartDate ? format(suggestedStartDate, 'd MMMM', { locale: tr }) : '';
    warningMessage = `Senelik izin Pazar gününde (hafta tatili) başlatılamaz. Mevzuata uygun olarak izin başlangıcınız önceki geçerli gün olan ${suggestedStr} tarihine uzatılmıştır.`;
  }

  const isEndSunday = isSunday(endDate);
  const isEndHoliday = isOfficialHoliday(endDate);

  if (isEndHoliday) {
    isValid = false;
    const hol = getHolidayDetail(endDate);
    const holName = hol?.name || 'Resmi Tatil';
    const suggestedStr = suggestedEndDate ? format(suggestedEndDate, 'd MMMM', { locale: tr }) : '';
    const extraMsg = `Senelik izin resmi tatil gününde (${holName}) bitirilemez. Mevzuata uygun olarak izin bitişiniz sonraki geçerli gün olan ${suggestedStr} tarihine uzatılmıştır.`;
    warningMessage = warningMessage ? `${warningMessage} Ayrıca ${extraMsg}` : extraMsg;
  } else if (isEndSunday) {
    isValid = false;
    const suggestedStr = suggestedEndDate ? format(suggestedEndDate, 'd MMMM', { locale: tr }) : '';
    const extraMsg = `Senelik izin Pazar gününde (hafta tatili) bitirilemez. Mevzuata uygun olarak izin bitişiniz sonraki geçerli gün olan ${suggestedStr} tarihine uzatılmıştır.`;
    warningMessage = warningMessage ? `${warningMessage} Ayrıca ${extraMsg}` : extraMsg;
  }

  // Preceding & Succeeding off days search boundaries:
  const effectiveStart = adjusted ? validStart : startDate;
  const effectiveEnd = adjusted ? validEnd : endDate;

  const precedingOffs = pattern
    ? findPrecedingOffDays(effectiveStart, pattern, patternStartDate)
    : [];
  const succeedingOffs = pattern
    ? findSucceedingOffDays(effectiveEnd, pattern, patternStartDate)
    : [];

  const vacationStart = precedingOffs.length > 0 ? precedingOffs[0] : effectiveStart;
  const vacationEnd = succeedingOffs.length > 0 ? succeedingOffs[succeedingOffs.length - 1] : effectiveEnd;

  const vacationDaysInterval = eachDayOfInterval({ start: vacationStart, end: vacationEnd });
  const breakdown: DayBreakdown[] = [];
  let leaveDaysSpent = 0;

  for (const day of vacationDaysInterval) {
    const isWithinSelectedRange = day >= effectiveStart && day <= effectiveEnd;
    const bDay = analyzeDay(day, pattern, patternStartDate, isWithinSelectedRange);

    if (isWithinSelectedRange && bDay.isLeaveDeductible) {
      leaveDaysSpent++;
    }
    breakdown.push(bDay);
  }

  const totalVacationDays = vacationDaysInterval.length;
  const efficiencyMultiplier =
    leaveDaysSpent > 0 ? Number((totalVacationDays / leaveDaysSpent).toFixed(1)) : totalVacationDays;

  // Count distinct contiguous shift work blocks in effective range
  let shiftCount = 1;
  if (pattern) {
    let workBlockCount = 0;
    let inWorkBlock = false;
    for (const bDay of breakdown) {
      if (bDay.date >= effectiveStart && bDay.date <= effectiveEnd) {
        if (bDay.isShiftWork) {
          if (!inWorkBlock) {
            workBlockCount++;
            inWorkBlock = true;
          }
        } else {
          inWorkBlock = false;
        }
      }
    }
    shiftCount = Math.max(1, workBlockCount);
  }

  const startPeriod = getLeavePeriod(startDate);
  const endPeriod = getLeavePeriod(endDate);
  const periodMismatch = startPeriod !== endPeriod;

  if (periodMismatch) {
    periodInfoMessage = `Seçtiğiniz tarih aralığı hem ${LEAVE_PERIODS_INFO[startPeriod].title} hem de ${LEAVE_PERIODS_INFO[endPeriod].title} dönemlerini kapsamaktadır. İzinlerinizi her dönem için ayrı planlamanız tavsiye edilir.`;
  } else {
    if (startPeriod === 'SUMMER') {
      periodInfoMessage = 'Yaz İzni Dönemi (Haziran - Ağustos): Şirket kuralı gereği sadece 1 shift izin kullanılabilir.';
    } else {
      periodInfoMessage = `${LEAVE_PERIODS_INFO[startPeriod].title} Dönemi (${LEAVE_PERIODS_INFO[startPeriod].monthsRange}): 1 veya 2 shift olarak kullanılabilir.`;
    }
  }

  if ((startPeriod === 'SUMMER' || endPeriod === 'SUMMER') && shiftCount >= 2) {
    summerWarning =
      'Yaz sezonunda (Haziran, Temmuz, Ağustos) şirket kuralı gereği yalnızca 1 shift izin kullanılabilir. Seçtiğiniz aralık 2 veya daha fazla shift içermektedir.';
  }

  return {
    isValid,
    period: startPeriod,
    periodMismatch,
    periodInfoMessage,
    warningMessage,
    summerWarning,
    hasBoundaryAdjustment: adjusted,
    shiftCount,
    formalStartDate: effectiveStart,
    formalEndDate: effectiveEnd,
    formalStartDateStr: formatToFullDateFast(effectiveStart),
    formalEndDateStr: formatToFullDateFast(effectiveEnd),
    suggestedStartDate,
    suggestedEndDate,
    suggestedStartDateStr,
    suggestedEndDateStr,
    vacationStartDate: vacationStart,
    vacationEndDate: vacationEnd,
    vacationStartDateStr: formatToFullDateFast(vacationStart),
    vacationEndDateStr: formatToFullDateFast(vacationEnd),
    leaveDaysSpent,
    totalVacationDays,
    efficiencyMultiplier,
    breakdown,
  };
}

/**
 * Writes deductible annual leave days into Dexie db.exceptions as VACATION
 */
export async function applyLeaveOpportunityToCalendar(
  opportunity: LeaveOpportunity
): Promise<void> {
  const leaveDays = opportunity.breakdown.filter(
    (d) =>
      d.date >= opportunity.formalStartDate &&
      d.date <= opportunity.formalEndDate &&
      d.isLeaveDeductible
  );

  const shiftTypes = await db.shiftTypes.toArray();
  const vacationSt = shiftTypes.find(
    (st) => st.systemCategory === 'VACATION' || st.id === 'st-vacation' || st.id === 'st-leave'
  );
  const exColor = vacationSt?.color || '#f59e0b';
  const exName = vacationSt?.name || 'Yıllık İzin';

  await db.transaction('rw', db.exceptions, async () => {
    for (const d of leaveDays) {
      await db.exceptions.where('date').equals(d.dateStr).delete();
      await db.exceptions.add({
        id: crypto.randomUUID(),
        date: d.dateStr,
        type: 'VACATION',
        name: exName,
        color: exColor,
      });
    }
  });
  triggerAutoSync();
}

/**
 * Removes all annual leave exceptions in the opportunity range from Dexie db.exceptions
 */
export async function removeLeaveOpportunityFromCalendar(
  opportunity: LeaveOpportunity
): Promise<void> {
  const leaveDays = opportunity.breakdown.filter((d) => {
    return d.date >= opportunity.formalStartDate && d.date <= opportunity.formalEndDate;
  });
  const dateStrs = leaveDays.map((d) => d.dateStr);

  await db.transaction('rw', db.exceptions, async () => {
    for (const dateStr of dateStrs) {
      await db.exceptions
        .where('date')
        .equals(dateStr)
        .filter((e) => e.type === 'VACATION')
        .delete();
    }
  });
  triggerAutoSync();
}

export interface VacationBlock {
  startDate: string;
  endDate: string;
  dates: string[];
  daysSpent: number;
}

/**
 * Groups VACATION exceptions into contiguous blocks, bridging across Sundays
 * and Official Holidays without merging across regular workdays.
 */
export function groupVacationBlocks(exceptions: ShiftException[]): VacationBlock[] {
  const byDate = new Map<string, ShiftException>();
  for (const ex of exceptions) {
    if (ex.type === 'VACATION') {
      byDate.set(ex.date, ex);
    }
  }
  const sortedDates = Array.from(byDate.keys()).sort();
  if (sortedDates.length === 0) return [];

  const parseYMD = (dateStr: string): Date => {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const isBridgeDay = (date: Date): boolean => isSunday(date) || isOfficialHoliday(date);
  const isOnlyBridgeBetween = (prevStr: string, nextStr: string): boolean => {
    let curr = addDays(parseYMD(prevStr), 1);
    const target = parseYMD(nextStr);
    while (curr < target) {
      if (!isBridgeDay(curr)) return false;
      curr = addDays(curr, 1);
    }
    return true;
  };
  const calcDaysSpent = (dates: string[]): number => {
    let sum = 0;
    for (const ds of dates) {
      if (!isBridgeDay(parseYMD(ds))) {
        sum += byDate.get(ds)?.weight || 1;
      }
    }
    return sum;
  };

  const blocks: VacationBlock[] = [];
  let currentDates: string[] = [sortedDates[0]];

  for (let i = 1; i < sortedDates.length; i++) {
    const prevStr = currentDates[currentDates.length - 1];
    const nextStr = sortedDates[i];
    if (isOnlyBridgeBetween(prevStr, nextStr)) {
      currentDates.push(nextStr);
    } else {
      blocks.push({
        startDate: currentDates[0],
        endDate: currentDates[currentDates.length - 1],
        dates: currentDates,
        daysSpent: calcDaysSpent(currentDates),
      });
      currentDates = [nextStr];
    }
  }

  blocks.push({
    startDate: currentDates[0],
    endDate: currentDates[currentDates.length - 1],
    dates: currentDates,
    daysSpent: calcDaysSpent(currentDates),
  });

  return blocks;
}

export const FLIGHT_DUTY_SHIFT_TYPE_ID = 'st-flight-duty';
export const FLIGHT_DUTY_COLOR = '#0284c7';
export const FLIGHT_DUTY_DEFAULT_NAME = 'Uçuş Görevi';

export type FlightDutyDuration = '15D' | '1M' | 'CUSTOM';

export interface FlightDutyBlock {
  startDate: string;
  endDate: string;
  dates: string[];
  name: string;
  dayCount: number;
}

export function isFlightDutyException(ex?: ShiftException | null): boolean {
  return Boolean(ex && ex.type === 'DUTY' && ex.shiftTypeId === FLIGHT_DUTY_SHIFT_TYPE_ID);
}

export function computeFlightDutyEndDate(
  startDateStr: string,
  duration: '15D' | '1M'
): string {
  const [y, m, d] = startDateStr.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  if (isNaN(start.getTime())) return startDateStr;
  if (duration === '15D') {
    return formatToFullDateFast(addDays(start, 14));
  }
  const nextMonthSameDay = new Date(y, m, d);
  return formatToFullDateFast(subDays(nextMonthSameDay, 1));
}

export async function applyFlightDutyToCalendar(
  startDateStr: string,
  endDateStr: string,
  note?: string
): Promise<number> {
  const [sy, sm, sd] = startDateStr.split('-').map(Number);
  const [ey, em, ed] = endDateStr.split('-').map(Number);
  const start = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
    throw new Error('Geçersiz tarih aralığı');
  }

  const days = eachDayOfInterval({ start, end });
  const name = note?.trim() || FLIGHT_DUTY_DEFAULT_NAME;

  await db.transaction('rw', db.exceptions, async () => {
    for (const day of days) {
      const dateStr = formatToFullDateFast(day);
      await db.exceptions.where('date').equals(dateStr).delete();
      await db.exceptions.add({
        id: `ex-flight-${dateStr}`,
        date: dateStr,
        type: 'DUTY',
        name,
        color: FLIGHT_DUTY_COLOR,
        weight: 1,
        shiftTypeId: FLIGHT_DUTY_SHIFT_TYPE_ID,
      });
    }
  });
  triggerAutoSync();
  return days.length;
}

export async function removeFlightDutyBlock(dates: string[]): Promise<void> {
  await db.transaction('rw', db.exceptions, async () => {
    for (const dateStr of dates) {
      await db.exceptions
        .where('date')
        .equals(dateStr)
        .filter((e) => isFlightDutyException(e))
        .delete();
    }
  });
  triggerAutoSync();
}

export function groupFlightDutyBlocks(exceptions: ShiftException[]): FlightDutyBlock[] {
  const byDate = new Map<string, ShiftException>();
  for (const ex of exceptions) {
    if (isFlightDutyException(ex)) {
      byDate.set(ex.date, ex);
    }
  }
  const sortedDates = Array.from(byDate.keys()).sort();
  if (sortedDates.length === 0) return [];

  const toUtcDay = (ds: string) => {
    const [y, m, d] = ds.split('-').map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
  };

  const blocks: FlightDutyBlock[] = [];
  let currentDates: string[] = [sortedDates[0]];
  let currentName = byDate.get(sortedDates[0])?.name || FLIGHT_DUTY_DEFAULT_NAME;

  for (let i = 1; i < sortedDates.length; i++) {
    const prevStr = currentDates[currentDates.length - 1];
    const nextStr = sortedDates[i];
    const nextName = byDate.get(nextStr)?.name || FLIGHT_DUTY_DEFAULT_NAME;
    if (toUtcDay(nextStr) - toUtcDay(prevStr) === 1 && nextName === currentName) {
      currentDates.push(nextStr);
    } else {
      blocks.push({
        startDate: currentDates[0],
        endDate: currentDates[currentDates.length - 1],
        dates: currentDates,
        name: currentName,
        dayCount: currentDates.length,
      });
      currentDates = [nextStr];
      currentName = nextName;
    }
  }

  blocks.push({
    startDate: currentDates[0],
    endDate: currentDates[currentDates.length - 1],
    dates: currentDates,
    name: currentName,
    dayCount: currentDates.length,
  });

  return blocks;
}
