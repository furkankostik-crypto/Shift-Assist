import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  type CalendarThemeId,
  DEFAULT_CALENDAR_THEME,
  type ShiftDisplayMode,
  DEFAULT_SHIFT_DISPLAY_MODE,
} from '../utils/calendarThemes';
import { triggerAutoSync } from '../services/syncService';
import i18n from '../i18n';

export const CURRENT_SHIFT_SYSTEM_VERSION = 2;

export interface ConfirmDialogOptions {
  title: string;
  subtitle?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
}

export interface LeavePreview {
  id?: string;
  title: string;
  startDateStr: string; // vacationStartDateStr
  endDateStr: string; // vacationEndDateStr
  formalStartDateStr: string;
  formalEndDateStr: string;
  leaveDaysSpent: number;
  totalVacationDays: number;
  savedFreeDays?: number;
  efficiencyMultiplier?: number;
  holidayNames?: string[];
  opportunity?: any;
  breakdown?: any[];
}

export interface HolidayHighlight {
  id?: string;
  name: string;
  shortName?: string;
  dateStr: string;
  endDateStr?: string;
  dates: string[];
  daysCount?: number;
  type?: string;
  isHalfDay?: boolean;
  isOfficial?: boolean;
  description?: string;
  year?: number;
  filterTab?: string;
}

import type { LeavePeriod } from '../utils/leavePlanner';

export type WizardStep = 'METHOD' | 'PERIOD_SELECT' | 'OPPORTUNITIES' | 'MANUAL_CALENDAR';
export type OpportunityShiftFilter = 'ALL' | 'SINGLE' | 'DOUBLE' | 'BRIDGES' | 'BEST';

interface AppState {
  theme: 'light' | 'dark' | 'system';
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  language: 'tr' | 'en';
  setLanguage: (language: 'tr' | 'en') => void;
  calendarTheme: CalendarThemeId;
  setCalendarTheme: (calendarTheme: CalendarThemeId) => void;
  shiftDisplayMode: ShiftDisplayMode;
  setShiftDisplayMode: (shiftDisplayMode: ShiftDisplayMode) => void;
  employmentStartDate: string | null;
  setEmploymentStartDate: (dateStr: string | null) => void;
  annualLeaveEntitlement: number;
  setAnnualLeaveEntitlement: (days: number) => void;
  alarmLeadMinutes: number;
  setAlarmLeadMinutes: (minutes: number) => void;
  hapticsEnabled: boolean;
  setHapticsEnabled: (enabled: boolean) => void;
  selectedDate: Date;
  setSelectedDate: (date: Date) => void;
  leavePreview: LeavePreview | null;
  setLeavePreview: (preview: LeavePreview | null) => void;
  clearLeavePreview: () => void;
  isDayDetailOpen: boolean;
  setIsDayDetailOpen: (open: boolean) => void;
  hasCompletedSetup: boolean;
  setHasCompletedSetup: (completed: boolean) => void;
  shiftSystemVersion: number;
  setShiftSystemVersion: (version: number) => void;
  isSetupModalOpen: boolean;
  setIsSetupModalOpen: (open: boolean) => void;
  isUpdateModalOpen: boolean;
  setIsUpdateModalOpen: (open: boolean) => void;
  // Leave planning flow state
  isLeavePlanningOpen: boolean;
  isLeavePlanningMinimized: boolean;
  leavePlanningYear: number;
  leavePlanningStep: WizardStep;
  leavePlanningPeriod: LeavePeriod;
  leavePlanningMonth: number | 'ALL';
  leavePlanningShift: OpportunityShiftFilter;
  leavePlanningExpandedCardId: string | null;
  leavePlanningCustomStart: string;
  leavePlanningCustomEnd: string;
  openLeavePlanning: (opts?: { year?: number; period?: LeavePeriod; step?: WizardStep }) => void;
  closeLeavePlanning: () => void;
  minimizeLeavePlanning: () => void;
  restoreLeavePlanning: () => void;
  setLeavePlanningYear: (year: number) => void;
  setLeavePlanningStep: (step: WizardStep) => void;
  setLeavePlanningPeriod: (period: LeavePeriod) => void;
  setLeavePlanningMonth: (month: number | 'ALL') => void;
  setLeavePlanningShift: (shift: OpportunityShiftFilter) => void;
  setLeavePlanningExpandedCardId: (id: string | null) => void;
  setLeavePlanningCustomRange: (start: string, end: string) => void;
  globalToastMessage: string | null;
  showGlobalToast: (msg: string) => void;
  confirmDialog: ConfirmDialogOptions | null;
  requestConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  resolveConfirm: (accepted: boolean) => void;
  // Holiday highlight navigation state
  holidayHighlight: HolidayHighlight | null;
  setHolidayHighlight: (highlight: HolidayHighlight | null) => void;
  clearHolidayHighlight: () => void;
  // Flight duty modal state
  isFlightDutyModalOpen: boolean;
  flightDutyInitialDate: string | null;
  openFlightDutyModal: (initialDateStr?: string) => void;
  closeFlightDutyModal: () => void;
}

let globalToastTimer: ReturnType<typeof setTimeout> | null = null;
let confirmResolver: ((accepted: boolean) => void) | null = null;

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      theme: 'system',
      setTheme: (theme) => {
        set({ theme });
        triggerAutoSync(1500, false);
      },
      language: 'tr',
      setLanguage: (language) => {
        set({ language });
        void i18n.changeLanguage(language);
        if (typeof document !== 'undefined') {
          document.documentElement.lang = language;
        }
        triggerAutoSync(1500, false);
      },
      calendarTheme: DEFAULT_CALENDAR_THEME,
      setCalendarTheme: (calendarTheme) => {
        set({ calendarTheme });
        triggerAutoSync(1500, false);
      },
      shiftDisplayMode: DEFAULT_SHIFT_DISPLAY_MODE,
      setShiftDisplayMode: (shiftDisplayMode) => {
        set({ shiftDisplayMode });
        triggerAutoSync(1500, false);
      },
      employmentStartDate: null,
      setEmploymentStartDate: (employmentStartDate) => {
        set({ employmentStartDate });
        triggerAutoSync(1500, false);
      },
      annualLeaveEntitlement: 14, // Default to 14 days (standard minimum in Turkey)
      setAnnualLeaveEntitlement: (annualLeaveEntitlement) => {
        set({ annualLeaveEntitlement });
        triggerAutoSync(1500, false);
      },
      alarmLeadMinutes: 60,
      setAlarmLeadMinutes: (alarmLeadMinutes) => set({ alarmLeadMinutes }),
      hapticsEnabled: true,
      setHapticsEnabled: (hapticsEnabled) => set({ hapticsEnabled }),
      selectedDate: new Date(),
      setSelectedDate: (date) => set({ selectedDate: date }),
      leavePreview: null,
      setLeavePreview: (leavePreview) => set({ leavePreview }),
      clearLeavePreview: () => set({ leavePreview: null }),
      holidayHighlight: null,
      setHolidayHighlight: (holidayHighlight) => set({ holidayHighlight }),
      clearHolidayHighlight: () => set({ holidayHighlight: null }),
      isFlightDutyModalOpen: false,
      flightDutyInitialDate: null,
      openFlightDutyModal: (initialDateStr) =>
        set({
          isFlightDutyModalOpen: true,
          flightDutyInitialDate: initialDateStr ?? null,
        }),
      closeFlightDutyModal: () =>
        set({
          isFlightDutyModalOpen: false,
          flightDutyInitialDate: null,
        }),
      isDayDetailOpen: false,
      setIsDayDetailOpen: (isDayDetailOpen) => set({ isDayDetailOpen }),
      hasCompletedSetup: false,
      setHasCompletedSetup: (hasCompletedSetup) => {
        set({ hasCompletedSetup });
        triggerAutoSync(1500, false);
      },
      shiftSystemVersion: 0,
      setShiftSystemVersion: (shiftSystemVersion) => {
        set({ shiftSystemVersion });
        triggerAutoSync(1500, false);
      },
      isSetupModalOpen: false,
      setIsSetupModalOpen: (isSetupModalOpen) => set({ isSetupModalOpen }),
      isUpdateModalOpen: false,
      setIsUpdateModalOpen: (isUpdateModalOpen) => set({ isUpdateModalOpen }),
      // Leave planning flow state
      isLeavePlanningOpen: false,
      isLeavePlanningMinimized: false,
      leavePlanningYear: new Date().getFullYear(),
      leavePlanningStep: 'METHOD',
      leavePlanningPeriod: 'WINTER_1',
      leavePlanningMonth: 'ALL',
      leavePlanningShift: 'ALL',
      leavePlanningExpandedCardId: null,
      leavePlanningCustomStart: '',
      leavePlanningCustomEnd: '',
      openLeavePlanning: (opts) =>
        set((state) => ({
          isLeavePlanningOpen: true,
          isLeavePlanningMinimized: false,
          leavePlanningYear: opts?.year ?? state.leavePlanningYear,
          leavePlanningPeriod: opts?.period ?? state.leavePlanningPeriod,
          leavePlanningStep: opts?.step ?? (opts?.period ? 'OPPORTUNITIES' : 'METHOD'),
        })),
      closeLeavePlanning: () =>
        set({
          isLeavePlanningOpen: false,
          isLeavePlanningMinimized: false,
          leavePreview: null,
        }),
      minimizeLeavePlanning: () =>
        set({
          isLeavePlanningMinimized: true,
        }),
      restoreLeavePlanning: () =>
        set({
          isLeavePlanningOpen: true,
          isLeavePlanningMinimized: false,
        }),
      setLeavePlanningYear: (leavePlanningYear) => set({ leavePlanningYear }),
      setLeavePlanningStep: (leavePlanningStep) => set({ leavePlanningStep }),
      setLeavePlanningPeriod: (leavePlanningPeriod) => set({ leavePlanningPeriod }),
      setLeavePlanningMonth: (leavePlanningMonth) => set({ leavePlanningMonth }),
      setLeavePlanningShift: (leavePlanningShift) => set({ leavePlanningShift }),
      setLeavePlanningExpandedCardId: (leavePlanningExpandedCardId) =>
        set({ leavePlanningExpandedCardId }),
      setLeavePlanningCustomRange: (leavePlanningCustomStart, leavePlanningCustomEnd) =>
        set({ leavePlanningCustomStart, leavePlanningCustomEnd }),
      globalToastMessage: null,
      showGlobalToast: (msg: string) => {
        if (globalToastTimer) {
          clearTimeout(globalToastTimer);
        }
        set({ globalToastMessage: msg });
        globalToastTimer = setTimeout(() => {
          set({ globalToastMessage: null });
          globalToastTimer = null;
        }, 3500);
      },
      confirmDialog: null,
      requestConfirm: (options: ConfirmDialogOptions) =>
        new Promise<boolean>((resolve) => {
          if (confirmResolver) {
            confirmResolver(false);
          }
          confirmResolver = resolve;
          set({ confirmDialog: options });
        }),
      resolveConfirm: (accepted: boolean) => {
        const resolver = confirmResolver;
        confirmResolver = null;
        set({ confirmDialog: null });
        if (resolver) {
          resolver(accepted);
        }
      },
    }),
    {
      name: 'vardiya-settings',
      partialize: (state) => ({
        theme: state.theme,
        language: state.language,
        calendarTheme: state.calendarTheme,
        shiftDisplayMode: state.shiftDisplayMode,
        employmentStartDate: state.employmentStartDate,
        annualLeaveEntitlement: state.annualLeaveEntitlement,
        alarmLeadMinutes: state.alarmLeadMinutes,
        hapticsEnabled: state.hapticsEnabled,
        hasCompletedSetup: state.hasCompletedSetup,
        shiftSystemVersion: state.shiftSystemVersion,
      }),
      onRehydrateStorage: () => (state) => {
        if (state?.language === 'en' || state?.language === 'tr') {
          void i18n.changeLanguage(state.language);
          if (typeof document !== 'undefined') {
            document.documentElement.lang = state.language;
          }
        }
      },
    }
  )
);



