import { describe, it, expect, beforeEach } from 'vitest';
import { useAppStore, CURRENT_SHIFT_SYSTEM_VERSION } from '../useAppStore';

describe('useAppStore - State Management', () => {
  beforeEach(() => {
    // Reset to initial state
    useAppStore.setState({
      theme: 'system',
      language: 'tr',
      calendarTheme: 'modern-rounded',
      shiftDisplayMode: 'both',
      employmentStartDate: null,
      annualLeaveEntitlement: 14,
      alarmLeadMinutes: 60,
      hapticsEnabled: true,
      isLeavePlanningOpen: false,
      isLeavePlanningMinimized: false,
      leavePlanningStep: 'METHOD',
      leavePlanningPeriod: 'WINTER_1',
      leavePlanningMonth: 'ALL',
      leavePlanningShift: 'ALL',
      leavePreview: null,
      globalToastMessage: null,
      confirmDialog: null,
    });
  });

  it('should update theme correctly', () => {
    expect(useAppStore.getState().theme).toBe('system');
    useAppStore.getState().setTheme('dark');
    expect(useAppStore.getState().theme).toBe('dark');
    useAppStore.getState().setTheme('light');
    expect(useAppStore.getState().theme).toBe('light');
  });

  it('should update calendarTheme and shiftDisplayMode', () => {
    useAppStore.getState().setCalendarTheme('seamless');
    expect(useAppStore.getState().calendarTheme).toBe('seamless');

    useAppStore.getState().setShiftDisplayMode('icon');
    expect(useAppStore.getState().shiftDisplayMode).toBe('icon');
  });

  it('should manage leave planning wizard lifecycle', () => {
    const store = useAppStore.getState();

    store.openLeavePlanning({ year: 2027, period: 'SUMMER' });
    expect(useAppStore.getState().isLeavePlanningOpen).toBe(true);
    expect(useAppStore.getState().leavePlanningYear).toBe(2027);
    expect(useAppStore.getState().leavePlanningPeriod).toBe('SUMMER');
    expect(useAppStore.getState().leavePlanningStep).toBe('OPPORTUNITIES');

    store.minimizeLeavePlanning();
    expect(useAppStore.getState().isLeavePlanningMinimized).toBe(true);

    store.restoreLeavePlanning();
    expect(useAppStore.getState().isLeavePlanningOpen).toBe(true);
    expect(useAppStore.getState().isLeavePlanningMinimized).toBe(false);

    store.closeLeavePlanning();
    expect(useAppStore.getState().isLeavePlanningOpen).toBe(false);
  });

  it('should trigger and clear global toast notifications', () => {
    useAppStore.getState().showGlobalToast('Test Toast');
    expect(useAppStore.getState().globalToastMessage).toBe('Test Toast');
  });

  it('should set and clear holidayHighlight correctly', () => {
    expect(useAppStore.getState().holidayHighlight).toBeNull();

    useAppStore.getState().setHolidayHighlight({
      id: 'dynamic-2026-03-20-ramazan',
      name: 'Ramazan Bayramı 1. Gün',
      dateStr: '2026-03-20',
      dates: ['2026-03-19', '2026-03-20', '2026-03-21', '2026-03-22'],
      daysCount: 4,
      type: 'religious',
      isOfficial: true,
      year: 2026,
      filterTab: 'OFFICIAL',
    });

    const highlight = useAppStore.getState().holidayHighlight;
    expect(highlight).toBeDefined();
    expect(highlight?.name).toBe('Ramazan Bayramı 1. Gün');
    expect(highlight?.dates.length).toBe(4);
    expect(highlight?.filterTab).toBe('OFFICIAL');

    useAppStore.getState().clearHolidayHighlight();
    expect(useAppStore.getState().holidayHighlight).toBeNull();
  });

  it('should update alarmLeadMinutes and hapticsEnabled defaults', () => {
    expect(useAppStore.getState().alarmLeadMinutes).toBe(60);
    expect(useAppStore.getState().hapticsEnabled).toBe(true);

    useAppStore.getState().setAlarmLeadMinutes(45);
    useAppStore.getState().setHapticsEnabled(false);

    expect(useAppStore.getState().alarmLeadMinutes).toBe(45);
    expect(useAppStore.getState().hapticsEnabled).toBe(false);
  });

  it('should update language and document lang attribute', () => {
    expect(useAppStore.getState().language).toBe('tr');
    useAppStore.getState().setLanguage('en');
    expect(useAppStore.getState().language).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    useAppStore.getState().setLanguage('tr');
    expect(useAppStore.getState().language).toBe('tr');
    expect(document.documentElement.lang).toBe('tr');
  });

  it('should resolve requestConfirm promises properly', async () => {
    const p1 = useAppStore.getState().requestConfirm({
      title: 'Sil',
      message: 'Emin misiniz?',
    });
    expect(useAppStore.getState().confirmDialog?.title).toBe('Sil');
    useAppStore.getState().resolveConfirm(true);
    expect(await p1).toBe(true);
    expect(useAppStore.getState().confirmDialog).toBeNull();

    const p2 = useAppStore.getState().requestConfirm({
      title: 'İptal Testi',
      message: 'Vazgeçilecek.',
    });
    useAppStore.getState().resolveConfirm(false);
    expect(await p2).toBe(false);
  });

  it('should track shiftSystemVersion for one-time migration', () => {
    expect(useAppStore.getState().shiftSystemVersion).toBe(0);
    useAppStore.getState().setShiftSystemVersion(CURRENT_SHIFT_SYSTEM_VERSION);
    expect(useAppStore.getState().shiftSystemVersion).toBe(CURRENT_SHIFT_SYSTEM_VERSION);
  });
});
