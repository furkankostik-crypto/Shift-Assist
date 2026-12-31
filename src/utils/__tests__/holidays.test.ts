import { describe, it, expect } from 'vitest';
import {
  formatToMonthDayFast,
  formatToFullDateFast,
  getHolidayDetail,
  getHolidayForDate,
  isOfficialHoliday,
  getHolidaysForYear,
  getSchoolHolidaysForYear,
  getSchoolHolidayForDate,
  schoolPeriodToHolidayItem,
  getRelatedHolidayDates,
  SUPPORTED_HOLIDAY_YEARS,
} from '../holidays';

describe('holidays - Official & Religious Holiday Engine', () => {
  it('should format dates fast and correctly', () => {
    const d = new Date(2026, 3, 23); // 23 Nisan 2026
    expect(formatToMonthDayFast(d)).toBe('04-23');
    expect(formatToFullDateFast(d)).toBe('2026-04-23');
  });

  describe('Fixed Turkish National Holidays', () => {
    it('should identify 1 Ocak as official national holiday', () => {
      const d = new Date(2026, 0, 1);
      const detail = getHolidayDetail(d);
      expect(detail).toBeDefined();
      expect(detail?.name).toBe('Yılbaşı');
      expect(detail?.isOfficial).toBe(true);
      expect(isOfficialHoliday(d)).toBe(true);
    });

    it('should identify 23 Nisan as official national holiday', () => {
      const d = new Date(2026, 3, 23);
      expect(getHolidayForDate(d)).toBe('Ulusal Egemenlik ve Çocuk Bayramı');
      expect(isOfficialHoliday(d)).toBe(true);
    });

    it('should identify 1 Mayıs as official national holiday', () => {
      const d = new Date(2026, 4, 1);
      expect(getHolidayForDate(d)).toBe('Emek ve Dayanışma Günü');
      expect(isOfficialHoliday(d)).toBe(true);
    });

    it('should identify 19 Mayıs as official national holiday', () => {
      const d = new Date(2026, 4, 19);
      expect(isOfficialHoliday(d)).toBe(true);
    });

    it('should identify 15 Temmuz as official national holiday', () => {
      const d = new Date(2026, 6, 15);
      expect(isOfficialHoliday(d)).toBe(true);
    });

    it('should identify 30 Ağustos as official national holiday', () => {
      const d = new Date(2026, 7, 30);
      expect(isOfficialHoliday(d)).toBe(true);
    });

    it('should identify 28 Ekim as Arife (half-day official holiday)', () => {
      const d = new Date(2026, 9, 28);
      const detail = getHolidayDetail(d);
      expect(detail?.isHalfDay).toBe(true);
      expect(detail?.isOfficial).toBe(true);
      expect(isOfficialHoliday(d)).toBe(true);
    });

    it('should identify 29 Ekim as official national holiday', () => {
      const d = new Date(2026, 9, 29);
      expect(getHolidayForDate(d)).toBe('Cumhuriyet Bayramı');
      expect(isOfficialHoliday(d)).toBe(true);
    });

    it('should identify commemorative and special non-official days', () => {
      const ataturk = new Date(2026, 10, 10); // 10 Kasım
      const detail = getHolidayDetail(ataturk);
      expect(detail?.name).toContain('10 Kasım');
      expect(detail?.isOfficial).toBe(false);
      expect(isOfficialHoliday(ataturk)).toBe(false); // Anma günü, resmi tatil değil

      const kadinlarGunu = new Date(2026, 2, 8); // 8 Mart
      expect(isOfficialHoliday(kadinlarGunu)).toBe(false);
    });
  });

  describe('Dynamic Religious Holidays (2025 - 2028)', () => {
    it('should identify 2026 Ramazan Bayramı and Arife correctly', () => {
      // 2026-03-19: Ramazan Bayramı Arifesi (half-day, official)
      const arife = new Date(2026, 2, 19);
      const arifeDetail = getHolidayDetail(arife);
      expect(arifeDetail?.isHalfDay).toBe(true);
      expect(arifeDetail?.isOfficial).toBe(true);

      // 2026-03-20: Ramazan Bayramı 1. Gün
      const bayram1 = new Date(2026, 2, 20);
      expect(getHolidayForDate(bayram1)).toBe('Ramazan Bayramı 1. Gün');
      expect(isOfficialHoliday(bayram1)).toBe(true);
    });

    it('should identify 2026 Kurban Bayramı correctly', () => {
      // 2026-05-26: Kurban Bayramı Arifesi
      const arife = new Date(2026, 4, 26);
      expect(isOfficialHoliday(arife)).toBe(true);

      // 2026-05-27 to 2026-05-30: Kurban Bayramı 1-4. Gün
      for (let day = 27; day <= 30; day++) {
        const bayramDay = new Date(2026, 4, day);
        expect(isOfficialHoliday(bayramDay)).toBe(true);
      }
    });

    it('should identify 2027-2029 religious holidays accurately', () => {
      // 2027 Ramazan: Arife 2027-03-08 (collides with 8 Mart Dünya Kadınlar Günü), Days 1-3: 09..11
      expect(getHolidayDetail(new Date(2027, 2, 8))?.name).toContain('Ramazan Bayramı Arifesi');
      expect(getHolidayDetail(new Date(2027, 2, 8))?.isOfficial).toBe(true);
      expect(getHolidayDetail(new Date(2027, 2, 8))?.isHalfDay).toBe(true);
      expect(getHolidayForDate(new Date(2027, 2, 9))).toBe('Ramazan Bayramı 1. Gün');
      expect(getHolidayForDate(new Date(2027, 2, 11))).toBe('Ramazan Bayramı 3. Gün');

      // 2027 Kurban: Arife 2027-05-15, Days 1-4: 16..19
      expect(getHolidayDetail(new Date(2027, 4, 15))?.name).toBe('Kurban Bayramı Arifesi');
      expect(getHolidayForDate(new Date(2027, 4, 16))).toBe('Kurban Bayramı 1. Gün');
      expect(getHolidayForDate(new Date(2027, 4, 18))).toBe('Kurban Bayramı 3. Gün');

      // 2028 Ramazan: Arife 2028-02-25, Days 1-3: 26..28
      expect(getHolidayDetail(new Date(2028, 1, 25))?.name).toBe('Ramazan Bayramı Arifesi');
      expect(getHolidayForDate(new Date(2028, 1, 26))).toBe('Ramazan Bayramı 1. Gün');
      expect(getHolidayForDate(new Date(2028, 1, 28))).toBe('Ramazan Bayramı 3. Gün');

      // 2029 Ramazan: Arife 2029-02-13, Days 1-3: 14..16
      expect(getHolidayDetail(new Date(2029, 1, 13))?.name).toBe('Ramazan Bayramı Arifesi');
      expect(getHolidayForDate(new Date(2029, 1, 14))).toBe('Ramazan Bayramı 1. Gün');
      expect(getHolidayForDate(new Date(2029, 1, 16))).toBe('Ramazan Bayramı 3. Gün');
    });

    it('should merge colliding fixed and dynamic holidays without downgrading full-day official status', () => {
      // 2029-04-23: 23 Nisan (full-day official) + Kurban Bayramı Arifesi (half-day official)
      const col2029 = getHolidayDetail(new Date(2029, 3, 23));
      expect(col2029?.name).toContain('Ulusal Egemenlik ve Çocuk Bayramı');
      expect(col2029?.name).toContain('Kurban Bayramı Arifesi');
      expect(col2029?.isOfficial).toBe(true);
      expect(col2029?.isHalfDay).toBe(false);

      const year2029Matches = getHolidaysForYear(2029).filter((h) => h.dateStr === '2029-04-23');
      expect(year2029Matches.length).toBe(1);
      expect(year2029Matches[0].isOfficial).toBe(true);
      expect(year2029Matches[0].isHalfDay).toBe(false);

      // 2027-05-19: 19 Mayıs + Kurban Bayramı 4. Gün
      const col2027 = getHolidayDetail(new Date(2027, 4, 19));
      expect(col2027?.name).toContain("Atatürk'ü Anma, Gençlik ve Spor Bayramı");
      expect(col2027?.name).toContain('Kurban Bayramı 4. Gün');
      expect(col2027?.isOfficial).toBe(true);
      expect(col2027?.isHalfDay).toBe(false);

      const year2027Matches = getHolidaysForYear(2027).filter((h) => h.dateStr === '2027-05-19');
      expect(year2027Matches.length).toBe(1);
      expect(year2027Matches[0].isOfficial).toBe(true);
      expect(year2027Matches[0].isHalfDay).toBe(false);
    });

    it('should return null for regular working days', () => {
      const regularDay = new Date(2026, 1, 10); // 10 Şubat 2026
      expect(getHolidayDetail(regularDay)).toBeNull();
      expect(isOfficialHoliday(regularDay)).toBe(false);
    });
  });

  describe('getHolidaysForYear & SUPPORTED_HOLIDAY_YEARS', () => {
    it('supports years 2024 through 2030', () => {
      expect(SUPPORTED_HOLIDAY_YEARS).toEqual([2024, 2025, 2026, 2027, 2028, 2029, 2030]);
    });

    it('returns sorted fixed and dynamic holidays for a given year', () => {
      const list2026 = getHolidaysForYear(2026);
      expect(list2026.length).toBeGreaterThan(15);

      // Verify chronological sorting
      for (let i = 1; i < list2026.length; i++) {
        expect(list2026[i].dateStr >= list2026[i - 1].dateStr).toBe(true);
      }

      // First item should be Yılbaşı (2026-01-01)
      expect(list2026[0].dateStr).toBe('2026-01-01');
      expect(list2026[0].name).toBe('Yılbaşı');
      expect(list2026[0].isOfficial).toBe(true);

      // Should include 2026 Ramazan Bayramı 1. Gün
      const ramazan1 = list2026.find((h) => h.dateStr === '2026-03-20');
      expect(ramazan1).toBeDefined();
      expect(ramazan1?.type).toBe('religious');
      expect(ramazan1?.isOfficial).toBe(true);
    });
  });

  describe('School Holidays (MEB Sömestr, Ara Tatil, Yaz Tatili)', () => {
    it('returns 4 MEB school holiday periods for each supported year', () => {
      for (const year of SUPPORTED_HOLIDAY_YEARS) {
        const periods = getSchoolHolidaysForYear(year);
        expect(periods.length).toBe(4);
        expect(periods.some((p) => p.termType === 'semester')).toBe(true);
        expect(periods.some((p) => p.termType === 'midterm2')).toBe(true);
        expect(periods.some((p) => p.termType === 'summer')).toBe(true);
        expect(periods.some((p) => p.termType === 'midterm1')).toBe(true);
      }
    });

    it('identifies 2026 Sömestr dates correctly', () => {
      const periods2026 = getSchoolHolidaysForYear(2026);
      const semester = periods2026.find((p) => p.termType === 'semester');
      expect(semester).toBeDefined();
      expect(semester?.startDateStr).toBe('2026-01-17');
      expect(semester?.endDateStr).toBe('2026-02-01');
      expect(semester?.daysCount).toBe(16);

      const withinBreak = new Date(2026, 0, 25);
      const match = getSchoolHolidayForDate(withinBreak);
      expect(match).toBeDefined();
      expect(match?.name).toContain('Sömestr');
    });

    it('identifies 2026 Yaz Tatili and 2. Ara Tatil dates correctly', () => {
      const periods2026 = getSchoolHolidaysForYear(2026);
      const midterm2 = periods2026.find((p) => p.termType === 'midterm2');
      expect(midterm2?.startDateStr).toBe('2026-03-14');
      expect(midterm2?.endDateStr).toBe('2026-03-22');
      expect(midterm2?.daysCount).toBe(9);

      const summer = periods2026.find((p) => p.termType === 'summer');
      expect(summer).toBeDefined();
      expect(summer?.startDateStr).toBe('2026-06-27');
      expect(summer?.endDateStr).toBe('2026-09-13');
      expect(summer?.daysCount).toBe(79);

      const julyDay = new Date(2026, 6, 15); // 15 Temmuz
      const match = getSchoolHolidayForDate(julyDay);
      expect(match?.termType).toBe('summer');
    });

    it('identifies 2027 Yaz Tatili and 2. Ara Tatil dates correctly', () => {
      const periods2027 = getSchoolHolidaysForYear(2027);
      const midterm2 = periods2027.find((p) => p.termType === 'midterm2');
      expect(midterm2?.startDateStr).toBe('2027-03-06');
      expect(midterm2?.endDateStr).toBe('2027-03-14');
      expect(midterm2?.daysCount).toBe(9);

      const summer = periods2027.find((p) => p.termType === 'summer');
      expect(summer?.startDateStr).toBe('2027-06-26');
      expect(summer?.endDateStr).toBe('2027-09-12');
      expect(summer?.daysCount).toBe(79);
    });
  });

  describe('getRelatedHolidayDates', () => {
    it('returns single date for standard 1-day holiday', () => {
      const holidays = getHolidaysForYear(2026);
      const yilbasi = holidays.find((h) => h.name === 'Yılbaşı')!;
      expect(yilbasi).toBeDefined();
      const dates = getRelatedHolidayDates(yilbasi, 2026);
      expect(dates).toEqual(['2026-01-01']);
    });

    it('returns all 4 days (Arife + 3 days) for Ramazan Bayramı', () => {
      const holidays = getHolidaysForYear(2026);
      const ramazanDay1 = holidays.find((h) => h.name.includes('Ramazan Bayramı 1. Gün'))!;
      expect(ramazanDay1).toBeDefined();
      const dates = getRelatedHolidayDates(ramazanDay1, 2026);
      expect(dates).toEqual(['2026-03-19', '2026-03-20', '2026-03-21', '2026-03-22']);
    });

    it('returns all 5 days (Arife + 4 days) for Kurban Bayramı', () => {
      const holidays = getHolidaysForYear(2026);
      const kurbanDay1 = holidays.find((h) => h.name.includes('Kurban Bayramı 1. Gün'))!;
      expect(kurbanDay1).toBeDefined();
      const dates = getRelatedHolidayDates(kurbanDay1, 2026);
      expect(dates).toEqual(['2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30']);
    });

    it('returns both 28 Oct and 29 Oct for Cumhuriyet Bayramı', () => {
      const holidays = getHolidaysForYear(2026);
      const cumhuriyet = holidays.find((h) => h.name.includes('Cumhuriyet Bayramı'))!;
      expect(cumhuriyet).toBeDefined();
      const dates = getRelatedHolidayDates(cumhuriyet, 2026);
      expect(dates).toEqual(['2026-10-28', '2026-10-29']);
    });

    it('returns all dates in interval for school holiday ranges', () => {
      const schoolPeriods = getSchoolHolidaysForYear(2026);
      const semester = schoolPeriods.find((p) => p.termType === 'semester')!;
      const item = schoolPeriodToHolidayItem(semester);
      const dates = getRelatedHolidayDates(item, 2026);
      expect(dates.length).toBe(16);
      expect(dates[0]).toBe('2026-01-17');
      expect(dates[dates.length - 1]).toBe('2026-02-01');
    });
  });
});
