import React, { Suspense, useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import { useShallow } from 'zustand/react/shallow';
import {
  format,
  addMonths,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  isSameMonth,
  parseISO,
  isSunday,
} from 'date-fns';
import { tr, enUS } from 'date-fns/locale';
import {
  Clock,
  Coffee,
  Briefcase,
  HeartPulse,
  Sparkles,
  Palette,
  X,
  CheckCircle2,
  Trash2,
  CalendarDays,
  CalendarCheck,
  Calendar as CalendarIcon,
  CalendarHeart,
  School,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Users,
  Share2,
  AlarmClock,
  ArrowLeftRight,
  Plane,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAppStore, type HolidayHighlight } from '../store/useAppStore';
import {
  hapticTap,
  hapticSelection,
  hapticSuccess,
  hapticWarning,
} from '../utils/haptics';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, putExceptionByDate, type ShiftException, type ShiftDay, type ShiftType } from '../db/db';
import { resolvePatternCycle, getShiftForUtcDay } from '../utils/shiftLogic';
import {
  getHolidayDetailByDateStr,
  getHolidayBadgeColors,
  formatToFullDateFast,
  type HolidayDetail,
  type HolidayBadgeColors,
} from '../utils/holidays';
import {
  getRowTop,
  getRowHeight,
  dateStrToWeekIdx,
  computeVirtualWindow,
  parseDateStrUtcMs,
  MS_PER_DAY,
  MS_PER_WEEK,
} from '../utils/calendarVirtualGrid';
import {
  applyLeaveOpportunityToCalendar,
  groupVacationBlocks,
  isOfficialHoliday,
  findPrecedingOffDays,
  findSucceedingOffDays,
  isFlightDutyException,
} from '../utils/leavePlanner';
import { getShiftIconComponent, ShiftIcon } from '../utils/shiftIcons';
import { type CalendarThemeId, type ShiftDisplayMode } from '../utils/calendarThemes';
import { useModalKeyboard } from '../utils/backButton';
import { computeAlarmTime, triggerShiftAlarm } from '../utils/shiftAlarm';
import { generateMonthlySchedulePng, type ShareMonthCell } from '../utils/shareSchedule';
import { shareOrDownloadFile } from '../services/nativeBridge';
import { triggerAutoSync } from '../services/syncService';

const CalendarThemeModal = React.lazy(() =>
  import('../components/CalendarThemeModal').then((m) => ({ default: m.CalendarThemeModal }))
);
const QuickTeamSelectorSheet = React.lazy(() =>
  import('../components/QuickTeamSelectorSheet').then((m) => ({ default: m.QuickTeamSelectorSheet }))
);

export type LeaveDayRole =
  | 'LEAVE'
  | 'SUNDAY'
  | 'HOLIDAY'
  | 'PRECEDING_OFF'
  | 'SUCCEEDING_OFF'
  | 'IN_BETWEEN_OFF';

export interface LeaveRangeVisualInfo {
  type: 'PREVIEW' | 'SAVED';
  role: LeaveDayRole;
  isVacationStart: boolean; // First day of entire vacation span
  isVacationEnd: boolean;   // Last day of entire vacation span
  isFormalStart: boolean;   // First day of formal annual leave
  isFormalEnd: boolean;     // Last day of formal annual leave
  isRowStart: boolean;      // Monday or vacation start
  isRowEnd: boolean;        // Sunday or vacation end
  dayIndex?: number;
  totalDays?: number;
  formalDaysCount?: number;
  title?: string;
  startDateStr: string;
  endDateStr: string;
  formalStartDateStr: string;
  formalEndDateStr: string;
}

// Helper to determine the best matching visual icon for a shift or exception
function getShiftVisualProps(
  shiftName?: string,
  shiftType?: 'WORK' | 'REST',
  exceptionType?: string,
  shiftIcon?: string,
  customVacationIcon?: string,
  customSickIcon?: string
) {
  if (exceptionType === 'VACATION') {
    return {
      icon: getShiftIconComponent(customVacationIcon || 'Palmtree', 'REST', 'Yıllık İzin'),
      isRest: true,
      label: 'Yıllık İzin',
    };
  }
  if (exceptionType === 'SICK') {
    return {
      icon: getShiftIconComponent(customSickIcon || 'HeartPulse', 'REST', 'Rapor'),
      isRest: true,
      label: 'Rapor',
    };
  }
  if (exceptionType === 'DUTY') {
    if (shiftIcon === 'Plane' || shiftName?.toLowerCase().includes('uçuş')) {
      return { icon: Plane, isRest: false, label: shiftName || 'Uçuş Görevi' };
    }
    return { icon: Briefcase, isRest: false, label: 'Görev' };
  }
  if (exceptionType === 'OTHER') {
    return { icon: Sparkles, isRest: false, label: 'Özel' };
  }

  const iconComp = getShiftIconComponent(shiftIcon, shiftType, shiftName);
  return {
    icon: iconComp,
    isRest: shiftType === 'REST',
    label: shiftName || (shiftType === 'REST' ? 'Off' : 'Vardiya'),
  };
}

// ---------------------------------------------------------------------------
// LeaveFrameOverlay: Outer border / frame component for seamless & other themes
// ---------------------------------------------------------------------------
const LeaveFrameOverlay: React.FC<{
  visual: LeaveRangeVisualInfo;
  vacationColor: string;
}> = ({ visual, vacationColor }) => {
  const isPreview = visual.type === 'PREVIEW';

  return (
    <div
      style={{
        borderColor: vacationColor,
        boxShadow: isPreview
          ? `inset 0 0 8px ${vacationColor}55`
          : `inset 0 0 4px ${vacationColor}35`,
      }}
      className={`absolute inset-0 pointer-events-none z-20 border-2 ${
        visual.isRowStart ? 'border-l-3 sm:border-l-4 rounded-l-xs' : 'border-l-0'
      } ${
        visual.isRowEnd ? 'border-r-3 sm:border-r-4 rounded-r-xs' : 'border-r-0'
      } border-t-2 border-b-2`}
    />
  );
};

// ---------------------------------------------------------------------------
// DayCell Component: Ultra-fast individual day renderer with leave frame
// ---------------------------------------------------------------------------
interface DayCellProps {
  dayStr: string;
  dayNumber: string;
  isSelected: boolean;
  isToday: boolean;
  isCurrentMonth: boolean;
  calendarTheme: CalendarThemeId;
  shiftDisplayMode: ShiftDisplayMode;
  shiftDay: ShiftDay | null;
  exception: ShiftException | undefined;
  holidayDetail: HolidayDetail | null;
  holidayColors: HolidayBadgeColors | null;
  leaveVisual: LeaveRangeVisualInfo | null;
  isHolidayHighlighted?: boolean;
  isHolidayPrimary?: boolean;
  isHolidaySchool?: boolean;
  isHolidayRange?: boolean;
  customVacationColor: string;
  customVacationIcon: string;
  customVacationName: string;
  customHolidayColor: string;
  customHolidayIcon: string;
  customHolidayName: string;
  isLoading?: boolean;
}

const areDayCellPropsEqual = (prev: DayCellProps, next: DayCellProps): boolean => {
  return (
    prev.isLoading === next.isLoading &&
    prev.isSelected === next.isSelected &&
    prev.isHolidayHighlighted === next.isHolidayHighlighted &&
    prev.isHolidayPrimary === next.isHolidayPrimary &&
    prev.isHolidaySchool === next.isHolidaySchool &&
    prev.isHolidayRange === next.isHolidayRange &&
    prev.isToday === next.isToday &&
    prev.isCurrentMonth === next.isCurrentMonth &&
    prev.dayStr === next.dayStr &&
    prev.dayNumber === next.dayNumber &&
    prev.calendarTheme === next.calendarTheme &&
    prev.shiftDisplayMode === next.shiftDisplayMode &&
    prev.shiftDay === next.shiftDay &&
    prev.exception === next.exception &&
    prev.holidayDetail === next.holidayDetail &&
    prev.holidayColors === next.holidayColors &&
    prev.customVacationColor === next.customVacationColor &&
    prev.customVacationIcon === next.customVacationIcon &&
    prev.customVacationName === next.customVacationName &&
    prev.customHolidayColor === next.customHolidayColor &&
    prev.customHolidayIcon === next.customHolidayIcon &&
    prev.customHolidayName === next.customHolidayName &&
    prev.leaveVisual?.type === next.leaveVisual?.type &&
    prev.leaveVisual?.role === next.leaveVisual?.role &&
    prev.leaveVisual?.isVacationStart === next.leaveVisual?.isVacationStart &&
    prev.leaveVisual?.isVacationEnd === next.leaveVisual?.isVacationEnd &&
    prev.leaveVisual?.isFormalStart === next.leaveVisual?.isFormalStart &&
    prev.leaveVisual?.isFormalEnd === next.leaveVisual?.isFormalEnd &&
    prev.leaveVisual?.isRowStart === next.leaveVisual?.isRowStart &&
    prev.leaveVisual?.isRowEnd === next.leaveVisual?.isRowEnd
  );
};

const DayCell = React.memo(
  ({
    dayStr,
    dayNumber,
    isSelected,
    isToday,
    isCurrentMonth,
    calendarTheme,
    shiftDisplayMode,
    shiftDay,
    exception,
    holidayDetail,
    holidayColors,
    leaveVisual,
    isHolidayHighlighted = false,
    isHolidayPrimary = false,
    isHolidaySchool = false,
    isHolidayRange = false,
    customVacationColor,
    customVacationIcon,
    customVacationName,
    customHolidayColor,
    customHolidayIcon,
    customHolidayName,
    isLoading = false,
  }: DayCellProps) => {
    const isHoliday = Boolean(holidayDetail);
    const isDirectVacation = exception?.type === 'VACATION';

    // All days inside the uninterrupted vacation span (preceding off, leave, sunday, holiday, succeeding off)
    // are displayed with the unified Annual Leave / Vacation visual style!
    const isVacation = isDirectVacation || Boolean(leaveVisual);
    const isLeavePreview = leaveVisual?.type === 'PREVIEW';
    const hasLeaveVisual = Boolean(leaveVisual);

    // Color resolution with custom system types support
    const baseDisplayColor = isVacation
      ? customVacationColor
      : exception
      ? exception.color
      : shiftDay?.color || undefined;

    const isRestShift =
      isVacation || exception?.type === 'SICK' || shiftDay?.type === 'REST';
    const shiftColor = baseDisplayColor || (isRestShift ? '#10b981' : undefined);

    const highlightColor = isHolidaySchool ? '#0284c7' : '#e11d48';
    const effectiveHolidayColor =
      holidayDetail?.isOfficial === false
        ? holidayColors?.accentColor || '#9333ea'
        : customHolidayColor || holidayColors?.accentColor || '#e11d48';
    const hasShift = Boolean(shiftColor) || hasLeaveVisual;
    const cellBg = isVacation
      ? customVacationColor
      : shiftColor || (isHoliday ? effectiveHolidayColor : undefined);

    const shiftIconName = isVacation
      ? customVacationIcon
      : exception?.type === 'SICK'
      ? 'HeartPulse'
      : exception?.type === 'EXCUSE'
      ? 'CalendarCheck'
      : exception?.type === 'DUTY'
      ? isFlightDutyException(exception)
        ? 'Plane'
        : shiftDay?.icon || 'Briefcase'
      : exception?.type === 'OTHER'
      ? 'Sparkles'
      : shiftDay?.icon;

    const activeShiftName = isVacation
      ? leaveVisual?.role === 'PRECEDING_OFF' || leaveVisual?.role === 'SUCCEEDING_OFF'
        ? 'Off'
        : leaveVisual?.role === 'SUNDAY'
        ? 'Pazar'
        : leaveVisual?.role === 'HOLIDAY'
        ? 'Tatil'
        : isLeavePreview
        ? 'İzin'
        : customVacationName
      : exception?.name || shiftDay?.name;

    const holidayTooltip = holidayDetail
      ? `${holidayDetail.name} • ${
          holidayDetail.isHalfDay
            ? 'Yarım Gün Tatil'
            : holidayDetail.isOfficial
            ? customHolidayName || 'Resmi Tatil'
            : 'Özel Gün'
        }`
      : undefined;

    // Universal bottom micro-pill for holidays/special days (and user exceptions when text is hidden)
    const bottomSpecialLabel = !isLoading
      ? holidayDetail?.shortName ||
        (!isVacation && exception && (shiftDisplayMode === 'none' || shiftDisplayMode === 'icon')
          ? exception.name
          : null)
      : null;
    const bottomSpecialColor = isHoliday
      ? effectiveHolidayColor
      : exception?.color || effectiveHolidayColor;
    const hasBottomStrip = Boolean(bottomSpecialLabel && hasShift);

    const renderTopRightBadges = (isSeamlessTheme: boolean, showShiftDotFallback = false) => {
      if (isLoading) return null;

      const hasAnySpecialBadge = isHoliday || isVacation || Boolean(exception);
      if (!hasAnySpecialBadge) {
        if (showShiftDotFallback && hasShift) {
          return (
            <div
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: shiftColor }}
            />
          );
        }
        return null;
      }

      return (
        <div className="flex items-center gap-0.5 shrink-0">
          {isHoliday && (
            <span
              className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0 ${
                isSeamlessTheme
                  ? hasShift
                    ? 'bg-black/35 text-white ring-1 ring-white/40'
                    : 'bg-white text-rose-600 ring-1 ring-black/10'
                  : 'text-white'
              }`}
              style={!isSeamlessTheme ? { backgroundColor: effectiveHolidayColor } : undefined}
              title={holidayTooltip}
            >
              <ShiftIcon icon={customHolidayIcon} className="w-2 h-2 shrink-0" />
            </span>
          )}
          {isVacation ? (
            <span
              className={`w-3 h-3 rounded-full flex items-center justify-center shrink-0 ${
                isSeamlessTheme ? 'bg-white/90 text-amber-600' : 'text-white'
              }`}
              style={!isSeamlessTheme ? { backgroundColor: customVacationColor } : undefined}
              title={isLeavePreview ? 'İzin Önizleme' : customVacationName}
            >
              <ShiftIcon icon={customVacationIcon} className="w-2 h-2 shrink-0" />
            </span>
          ) : exception ? (
            <span
              className={`w-3 h-3 rounded-full flex items-center justify-center shrink-0 ${
                isSeamlessTheme ? 'bg-black/35 text-white ring-1 ring-white/40' : 'text-white'
              }`}
              style={!isSeamlessTheme ? { backgroundColor: exception.color } : undefined}
              title={exception.name}
            >
              <ShiftIcon icon={shiftIconName} className="w-2 h-2 shrink-0" />
            </span>
          ) : null}
        </div>
      );
    };

    const renderBottomSpecialStrip = (isSeamlessTheme: boolean, isCompactBar = false) => {
      if (!hasBottomStrip || !bottomSpecialLabel) return null;

      return (
        <div
          className={`absolute bottom-1 ${
            isCompactBar ? 'left-1.5 right-0.5' : 'left-0.5 right-0.5'
          } z-10 pointer-events-none flex justify-center`}
        >
          {isSeamlessTheme ? (
            <span
              className="px-1 py-[1.5px] rounded-[4px] bg-black/55 text-white ring-1 ring-white/30 font-extrabold text-[8.5px] sm:text-[9.5px] leading-tight truncate max-w-full"
              title={holidayTooltip || exception?.name}
            >
              {bottomSpecialLabel}
            </span>
          ) : (
            <span
              style={{
                backgroundColor: bottomSpecialColor,
                color: '#ffffff',
              }}
              className="px-1 py-[1.5px] rounded-[4px] shadow-2xs font-extrabold text-[8.5px] sm:text-[9.5px] leading-tight truncate max-w-full"
              title={holidayTooltip || exception?.name}
            >
              {bottomSpecialLabel}
            </span>
          )}
        </div>
      );
    };

    const cellAriaLabel = `${dayStr}${shiftDay?.name ? ' - ' + shiftDay.name : ''}${holidayDetail ? ' - ' + holidayDetail.name : ''}`;

    // THEME 1: SEAMLESS (Bitişik / Blok)
    if (calendarTheme === 'seamless') {
      return (
        <div
          role="button"
          tabIndex={isSelected ? 0 : -1}
          data-date={dayStr}
          aria-label={cellAriaLabel}
          style={{
            backgroundColor: !isLoading && (hasShift || isHoliday) ? cellBg : undefined,
          }}
          className={`
            relative p-1 border-r border-b border-slate-200/60 dark:border-slate-800/60 flex flex-col items-center justify-center cursor-pointer overflow-hidden select-none touch-manipulation
            ${
              isLoading || (!hasShift && !isHoliday)
                ? !isCurrentMonth
                  ? 'bg-card/40 opacity-35 hover:opacity-70'
                  : 'bg-card opacity-100 hover:bg-slate-100/60 dark:hover:bg-slate-800/60'
                : !isCurrentMonth
                ? 'opacity-40 hover:opacity-75'
                : 'opacity-100 active:scale-[0.98]'
            }
            ${
              isHolidayHighlighted
                ? `ring-3 ring-inset ${isHolidaySchool ? 'ring-sky-400' : 'ring-rose-500'} z-30 shadow-lg !opacity-100 ${isHolidayPrimary ? 'brightness-110' : ''}`
                : isSelected
                ? !isLoading && (hasShift || isHoliday)
                  ? 'ring-2.5 ring-inset ring-white z-30 shadow-md !opacity-100'
                  : 'ring-2.5 ring-inset ring-primary-500 dark:ring-primary-400 z-30 shadow-md !opacity-100'
                : ''
            }
          `}
        >
          {/* Today Frame Overlay */}
          {isToday && (
            <div className="absolute inset-0 border-[3px] border-slate-900 dark:border-white pointer-events-none z-0" />
          )}

          {/* Leave Outer Frame Overlay */}
          {hasLeaveVisual && leaveVisual && (
            <LeaveFrameOverlay visual={leaveVisual} vacationColor={customVacationColor} />
          )}

          {/* Holiday Highlight Indicator & Range Overlay */}
          {isHolidayHighlighted && (
            <>
              <div
                style={{ backgroundColor: `${highlightColor}${isHolidayRange ? '20' : '25'}` }}
                className="absolute inset-0 pointer-events-none z-10"
              />
              <span
                style={{ backgroundColor: highlightColor }}
                className={`absolute top-0.5 right-0.5 rounded-full ${isHolidayPrimary ? 'w-2.5 h-2.5 ring-2 ring-white shadow-sm' : 'w-2 h-2 opacity-90 shadow-xs'} pointer-events-none z-20`}
              />
            </>
          )}

          {/* Top Row */}
          <div className={`absolute w-full flex items-center justify-between z-10 leading-none ${isToday ? 'top-[5px] px-[5px]' : 'top-0.5 px-0.5'}`}>
            <span
              className={
                isToday
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 w-5 h-5 sm:w-5.5 sm:h-5.5 rounded-full flex items-center justify-center shadow-md text-[10px] sm:text-xs font-black ring-2 ring-white/50 dark:ring-black/50'
                  : !isLoading && (hasShift || isHoliday)
                  ? 'text-white font-black text-[13px] sm:text-sm [text-shadow:0_1px_2px_rgba(0,0,0,0.28)]'
                  : !isCurrentMonth
                  ? 'text-slate-400 dark:text-slate-600 font-bold text-[13px] sm:text-sm'
                  : 'text-slate-800 dark:text-slate-100 font-black text-[13px] sm:text-sm'
              }
            >
              {dayNumber}
            </span>

            {renderTopRightBadges(true)}
          </div>

          {/* Middle Row */}
          <div className={`w-full text-center px-0.5 z-10 ${hasBottomStrip ? '-mt-1.5 sm:-mt-1' : 'mt-1.5 sm:mt-0'}`}>
            {isLoading ? (
              <div className="w-6 sm:w-8 h-1.5 sm:h-2 bg-slate-300/40 dark:bg-slate-700/50 rounded-full mx-auto" />
            ) : hasShift ? (
              shiftDisplayMode === 'both' ? (
                <div className="font-black text-[10.5px] sm:text-[11px] text-white leading-tight [text-shadow:0_1px_2px_rgba(0,0,0,0.28)] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 max-w-full">
                  <ShiftIcon
                    icon={shiftIconName}
                    type={shiftDay?.type}
                    name={activeShiftName}
                    className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
                  />
                  <span className="truncate max-w-full">{activeShiftName}</span>
                </div>
              ) : shiftDisplayMode === 'text' ? (
                <div className="font-black text-[11px] sm:text-xs text-white truncate leading-tight [text-shadow:0_1px_2px_rgba(0,0,0,0.28)]">
                  {activeShiftName}
                </div>
              ) : shiftDisplayMode === 'icon' ? (
                <div className="flex items-center justify-center text-white opacity-100">
                  <ShiftIcon
                    icon={shiftIconName}
                    type={shiftDay?.type}
                    name={activeShiftName}
                    className="w-4.5 h-4.5 sm:w-5.5 sm:h-5.5"
                  />
                </div>
              ) : (
                <div className="w-2 h-2 rounded-full bg-white/70 mx-auto" />
              )
            ) : isHoliday ? (
              <div className="font-black text-[10.5px] sm:text-[11px] text-white leading-tight line-clamp-2 [text-shadow:0_1px_2px_rgba(0,0,0,0.28)] px-0.5">
                {holidayDetail?.shortName}
              </div>
            ) : null}
          </div>

          {renderBottomSpecialStrip(true)}
        </div>
      );
    }

    // THEME 2: MODERN ROUNDED (Oval Modern Kartlar) - High Contrast & Continuous Border
    if (calendarTheme === 'modern-rounded') {
      const cardBorderColor = isVacation
        ? customVacationColor
        : hasShift
        ? `${shiftColor}60`
        : isHoliday
        ? `${effectiveHolidayColor}60`
        : undefined;

      const cardBgColor = isVacation
        ? `${customVacationColor}28` // High-contrast rich tint
        : hasShift
        ? `${shiftColor}20`
        : isHoliday
        ? `${effectiveHolidayColor}20`
        : undefined;

      return (
        <div
          role="button"
          tabIndex={isSelected ? 0 : -1}
          data-date={dayStr}
          aria-label={cellAriaLabel}
          style={{
            backgroundColor: !isLoading ? cardBgColor : undefined,
            borderColor: !isLoading ? cardBorderColor : undefined,
          }}
          className={`
            relative p-1 sm:p-1.5 border flex flex-col items-center justify-center cursor-pointer overflow-hidden select-none touch-manipulation
            ${hasLeaveVisual && leaveVisual?.isRowStart ? 'rounded-l-2xl' : 'rounded-l-lg sm:rounded-l-xl'}
            ${hasLeaveVisual && leaveVisual?.isRowEnd ? 'rounded-r-2xl' : 'rounded-r-lg sm:rounded-r-xl'}
            ${
              isVacation
                ? 'border-2 ring-2 shadow-md'
                : ''
            }
            ${
              isLoading || (!hasShift && !isHoliday)
                ? !isCurrentMonth
                  ? 'bg-card/40 border-slate-200/40 dark:border-slate-800/40 opacity-35 hover:opacity-70'
                  : 'bg-card border-slate-200/80 dark:border-slate-800 opacity-100 hover:bg-slate-100/60 dark:hover:bg-slate-800/60'
                : !isCurrentMonth
                ? 'opacity-40 hover:opacity-75'
                : 'opacity-100 active:scale-[0.97]'
            }
            ${
              isHolidayHighlighted
                ? `ring-3 ${isHolidaySchool ? 'ring-sky-500 shadow-sky-500/40' : 'ring-rose-500 shadow-rose-500/40'} ring-offset-2 dark:ring-offset-slate-950 z-30 shadow-lg scale-[0.98] !opacity-100`
                : isSelected
                ? 'ring-2 ring-primary-500 dark:ring-primary-400 ring-offset-1 dark:ring-offset-slate-950 z-30 shadow-md scale-[0.98] !opacity-100'
                : ''
            }
          `}
        >
          {/* Today Frame Overlay */}
          {isToday && (
            <div className={`absolute inset-0 border-[3px] border-slate-900 dark:border-white pointer-events-none z-0 ${hasLeaveVisual && leaveVisual?.isRowStart ? 'rounded-l-2xl' : 'rounded-l-lg sm:rounded-l-xl'} ${hasLeaveVisual && leaveVisual?.isRowEnd ? 'rounded-r-2xl' : 'rounded-r-lg sm:rounded-r-xl'}`} />
          )}

          {/* Holiday Highlight Overlays */}
          {isHolidayHighlighted && (
            <div
              style={{ backgroundColor: `${highlightColor}20` }}
              className="absolute inset-0 pointer-events-none z-0"
            />
          )}
          {isHolidayPrimary && (
            <span
              style={{ backgroundColor: highlightColor }}
              className="absolute top-0.5 right-0.5 px-1 py-0.2 rounded-xs text-white font-black text-[6.5px] uppercase z-20 pointer-events-none"
            >
              Seçili
            </span>
          )}

          {/* Top Row */}
          <div className="absolute top-1 w-full flex items-center justify-between px-0.5 z-10 leading-none">
            <span
              className={
                isToday
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 w-5 h-5 sm:w-5.5 sm:h-5.5 rounded-full flex items-center justify-center shadow-xs text-[10px] sm:text-xs font-black ring-2 ring-white/50 dark:ring-black/50'
                  : !isLoading && isHoliday && !hasShift
                  ? 'font-black text-[13px] sm:text-sm'
                  : !isCurrentMonth
                  ? 'text-slate-400 dark:text-slate-600 font-bold text-[13px] sm:text-sm'
                  : 'text-slate-800 dark:text-slate-100 font-black text-[13px] sm:text-sm'
              }
              style={{
                color: !isLoading && isHoliday && !hasShift && !isToday ? effectiveHolidayColor : undefined,
              }}
            >
              {dayNumber}
            </span>

            {renderTopRightBadges(false)}
          </div>

          {/* Middle Row */}
          <div className={`w-full text-center px-0.5 z-10 ${hasBottomStrip ? '-mt-1.5 sm:-mt-1' : 'mt-1.5 sm:mt-0'}`}>
            {isLoading ? (
              <div className="w-6 sm:w-8 h-1.5 sm:h-2 bg-slate-300/40 dark:bg-slate-700/50 rounded-full mx-auto" />
            ) : hasShift ? (
              shiftDisplayMode === 'both' ? (
                <div
                  style={{ color: shiftColor }}
                  className="font-extrabold text-[10.5px] sm:text-[11px] leading-tight flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 max-w-full"
                >
                  <ShiftIcon
                    icon={shiftIconName}
                    type={shiftDay?.type}
                    name={activeShiftName}
                    className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
                  />
                  <span className="truncate max-w-full">{activeShiftName}</span>
                </div>
              ) : shiftDisplayMode === 'text' ? (
                <div
                  style={{ color: shiftColor }}
                  className="font-extrabold text-[11px] sm:text-xs truncate leading-tight"
                >
                  {activeShiftName}
                </div>
              ) : shiftDisplayMode === 'icon' ? (
                <div style={{ color: shiftColor }} className="flex items-center justify-center">
                  <ShiftIcon
                    icon={shiftIconName}
                    type={shiftDay?.type}
                    name={activeShiftName}
                    className="w-4.5 h-4.5 sm:w-5.5 sm:h-5.5"
                  />
                </div>
              ) : (
                <div
                  style={{ backgroundColor: shiftColor }}
                  className="w-2 h-2 rounded-full mx-auto opacity-80"
                />
              )
            ) : isHoliday ? (
              <div
                style={{ color: effectiveHolidayColor }}
                className="font-extrabold text-[10.5px] sm:text-[11px] leading-tight line-clamp-2 px-0.5"
              >
                {holidayDetail?.shortName}
              </div>
            ) : null}
          </div>

          {renderBottomSpecialStrip(false)}
        </div>
      );
    }

    // THEME 4: GLASS GLOW (Neon Cam)
    if (calendarTheme === 'glass-glow') {
      const neonBorder = isVacation
        ? customVacationColor
        : !isLoading && hasShift
        ? `${shiftColor}75`
        : isHoliday
        ? effectiveHolidayColor
        : undefined;

      const neonBg = isVacation
        ? `${customVacationColor}25`
        : !isLoading && hasShift
        ? `${shiftColor}14`
        : isHoliday
        ? `${effectiveHolidayColor}14`
        : undefined;

      const neonGlow = isHolidayHighlighted
        ? `0 0 16px ${highlightColor}90`
        : isVacation
        ? `0 0 14px ${customVacationColor}80`
        : isHoliday
        ? `0 0 12px ${effectiveHolidayColor}60`
        : undefined;

      return (
        <div
          role="button"
          tabIndex={isSelected ? 0 : -1}
          data-date={dayStr}
          aria-label={cellAriaLabel}
          style={{
            borderColor: !isLoading ? neonBorder : undefined,
            backgroundColor: !isLoading ? neonBg : undefined,
            boxShadow: !isLoading ? neonGlow : undefined,
          }}
          className={`
            relative p-1 sm:p-1.5 rounded-xl sm:rounded-2xl border flex flex-col items-center justify-center cursor-pointer overflow-hidden select-none touch-manipulation
            ${hasLeaveVisual && leaveVisual?.isRowStart ? 'border-l-3' : ''}
            ${hasLeaveVisual && leaveVisual?.isRowEnd ? 'border-r-3' : ''}
            ${
              isLoading || (!hasShift && !isHoliday)
                ? !isCurrentMonth
                  ? 'bg-card/40 border-slate-200/40 dark:border-slate-800/40 opacity-35 hover:opacity-70'
                  : 'bg-card border-slate-200/80 dark:border-slate-800 opacity-100 hover:bg-slate-100/60 dark:hover:bg-slate-800/60'
                : !isCurrentMonth
                ? 'opacity-40 hover:opacity-75'
                : 'opacity-100 active:scale-[0.97]'
            }
            ${
              isSelected
                ? 'ring-2 ring-primary-500 dark:ring-primary-400 ring-offset-1 dark:ring-offset-slate-950 z-30 shadow-md scale-[0.98] !opacity-100'
                : ''
            }
          `}
        >
          {/* Today Frame Overlay */}
          {isToday && (
            <div className="absolute inset-0 border-[3px] border-slate-900 dark:border-white pointer-events-none z-0 rounded-xl sm:rounded-2xl" />
          )}

          {/* Top Row */}
          <div className="absolute top-1 w-full flex items-center justify-between px-0.5 z-10 leading-none">
            <span
              className={
                isToday
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 w-5 h-5 sm:w-5.5 sm:h-5.5 rounded-full flex items-center justify-center shadow-xs text-[10px] sm:text-xs font-black ring-2 ring-white/50 dark:ring-black/50'
                  : !isCurrentMonth
                  ? 'text-slate-400 dark:text-slate-600 font-bold text-[13px] sm:text-sm'
                  : 'text-slate-800 dark:text-slate-100 font-black text-[13px] sm:text-sm'
              }
            >
              {dayNumber}
            </span>

            {renderTopRightBadges(false)}
          </div>

          {/* Middle Row */}
          <div className={`w-full text-center px-0.5 z-10 ${hasBottomStrip ? '-mt-1.5 sm:-mt-1' : 'mt-1.5 sm:mt-0'}`}>
            {isLoading ? (
              <div className="w-6 sm:w-8 h-1.5 sm:h-2 bg-slate-300/40 dark:bg-slate-700/50 rounded-full mx-auto" />
            ) : hasShift ? (
              shiftDisplayMode === 'both' ? (
                <div
                  style={{ color: shiftColor }}
                  className="font-black text-[10.5px] sm:text-[11px] leading-tight flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 max-w-full"
                >
                  <ShiftIcon
                    icon={shiftIconName}
                    type={shiftDay?.type}
                    name={activeShiftName}
                    className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
                  />
                  <span className="truncate max-w-full">{activeShiftName}</span>
                </div>
              ) : shiftDisplayMode === 'text' ? (
                <div
                  style={{ color: shiftColor }}
                  className="font-black text-[11px] sm:text-xs truncate leading-tight"
                >
                  {activeShiftName}
                </div>
              ) : shiftDisplayMode === 'icon' ? (
                <div style={{ color: shiftColor }} className="flex items-center justify-center">
                  <ShiftIcon
                    icon={shiftIconName}
                    type={shiftDay?.type}
                    name={activeShiftName}
                    className="w-4.5 h-4.5 sm:w-5.5 sm:h-5.5"
                  />
                </div>
              ) : (
                <div
                  style={{ backgroundColor: shiftColor }}
                  className="w-4 h-1 rounded-full opacity-80 mx-auto"
                />
              )
            ) : isHoliday ? (
              <div
                style={{ color: effectiveHolidayColor }}
                className="font-extrabold text-[10.5px] sm:text-[11px] leading-tight line-clamp-2 px-0.5"
              >
                {holidayDetail?.shortName}
              </div>
            ) : null}
          </div>

          {renderBottomSpecialStrip(false)}
        </div>
      );
    }

    // THEME 5: COMPACT BAR (Sol Çizgili / Vurgulu)
    if (calendarTheme === 'compact-bar') {
      return (
        <div
          role="button"
          tabIndex={isSelected ? 0 : -1}
          data-date={dayStr}
          aria-label={cellAriaLabel}
          style={{
            borderColor: isVacation ? customVacationColor : undefined,
          }}
          className={`
            relative p-1 sm:p-1.5 pl-2 sm:pl-2.5 rounded-xl border bg-card flex flex-col items-center justify-center cursor-pointer overflow-hidden select-none touch-manipulation
            ${
              isVacation
                ? 'border-y-2 bg-amber-500/10'
                : ''
            }
            ${hasLeaveVisual && leaveVisual?.isRowEnd ? 'border-r-2' : ''}
            ${
              !isLoading && isHoliday && !hasShift
                ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/20 dark:bg-rose-950/20'
                : !isCurrentMonth
                ? 'opacity-35 border-slate-200/40 dark:border-slate-800/40 hover:opacity-70'
                : 'opacity-100 border-slate-200 dark:border-slate-800 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 active:scale-[0.97]'
            }
            ${
              isSelected
                ? 'ring-2 ring-primary-500 dark:ring-primary-400 ring-offset-1 dark:ring-offset-slate-950 z-30 shadow-md !opacity-100'
                : ''
            }
          `}
        >
          {/* Today Frame Overlay */}
          {isToday && (
            <div className="absolute inset-0 border-[3px] border-slate-900 dark:border-white pointer-events-none z-0 rounded-xl" />
          )}

          {/* Left Vertical Accent Bar */}
          {!isLoading && (isHolidayHighlighted || hasShift || hasLeaveVisual) && (
            <div
              className="absolute left-0 top-0 bottom-0 w-1 sm:w-1.5 rounded-l-xs z-20"
              style={{
                backgroundColor: isHolidayHighlighted
                  ? highlightColor
                  : isVacation
                  ? customVacationColor
                  : shiftColor,
              }}
            />
          )}

          {/* Top Row */}
          <div className="absolute top-1 w-full flex items-center justify-between px-0.5 pl-1.5 leading-none z-10">
            <span
              className={
                isToday
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 w-5 h-5 rounded-full flex items-center justify-center shadow-xs text-[10px] sm:text-xs font-black ring-2 ring-white/50 dark:ring-black/50'
                  : !isCurrentMonth
                  ? 'text-slate-400 dark:text-slate-600 font-bold text-[13px] sm:text-sm'
                  : 'text-slate-800 dark:text-slate-200 font-black text-[13px] sm:text-sm'
              }
            >
              {dayNumber}
            </span>

            {renderTopRightBadges(false)}
          </div>

          {/* Middle Row */}
          <div className={`w-full pl-1.5 px-0.5 z-10 text-center ${hasBottomStrip ? '-mt-1.5 sm:-mt-1' : 'mt-1.5 sm:mt-0'}`}>
            {isLoading ? (
              <div className="w-6 sm:w-8 h-1.5 sm:h-2 bg-slate-300/40 dark:bg-slate-700/50 rounded-full mx-auto" />
            ) : hasShift ? (
              shiftDisplayMode === 'both' ? (
                <div
                  style={{ color: shiftColor }}
                  className="font-extrabold text-[10.5px] sm:text-[11px] leading-tight flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1"
                >
                  <ShiftIcon
                    icon={shiftIconName}
                    type={shiftDay?.type}
                    name={activeShiftName}
                    className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 opacity-90"
                  />
                  <span className="truncate max-w-full">{activeShiftName}</span>
                </div>
              ) : shiftDisplayMode === 'text' ? (
                <div
                  style={{ color: shiftColor }}
                  className="font-extrabold text-[10.5px] sm:text-[11px] truncate leading-tight"
                >
                  {activeShiftName}
                </div>
              ) : shiftDisplayMode === 'icon' ? (
                <div style={{ color: shiftColor }} className="flex items-center justify-center">
                  <ShiftIcon
                    icon={shiftIconName}
                    type={shiftDay?.type}
                    name={activeShiftName}
                    className="w-4 h-4 sm:w-4.5 sm:h-4.5 shrink-0"
                  />
                </div>
              ) : (
                <div
                  style={{ backgroundColor: shiftColor }}
                  className="w-3.5 h-1 rounded-full mx-auto opacity-80"
                />
              )
            ) : isHoliday ? (
              <div
                style={{ color: effectiveHolidayColor }}
                className="font-extrabold text-[10px] sm:text-[10.5px] leading-tight line-clamp-2 px-0.5"
              >
                {holidayDetail?.shortName}
              </div>
            ) : null}
          </div>

          {renderBottomSpecialStrip(false, true)}
        </div>
      );
    }

    // THEME 3: MINIMAL CAPSULE (Kapsül & Minimal) - Default Fallback
    return (
      <div
        role="button"
        tabIndex={isSelected ? 0 : -1}
        data-date={dayStr}
        aria-label={cellAriaLabel}
        style={{
          borderColor: isVacation ? customVacationColor : undefined,
        }}
        className={`
          relative p-1 sm:p-1.5 rounded-xl sm:rounded-2xl bg-card border flex flex-col items-center justify-center cursor-pointer overflow-hidden select-none touch-manipulation
          ${
            isVacation
              ? isLeavePreview
                ? 'border-2 ring-2 shadow-sm'
                : 'border-2'
              : ''
          }
          ${hasLeaveVisual && leaveVisual?.isRowStart ? 'rounded-l-2xl' : ''}
          ${hasLeaveVisual && leaveVisual?.isRowEnd ? 'rounded-r-2xl' : ''}
          ${
            !isLoading && isHoliday && !hasShift
              ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/20 dark:bg-rose-950/20'
              : !isCurrentMonth
              ? 'opacity-35 border-slate-200/40 dark:border-slate-800/40 hover:opacity-70'
              : 'opacity-100 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 active:scale-[0.97]'
          }
          ${
            isSelected
              ? 'ring-2 ring-primary-500 dark:ring-primary-400 ring-offset-1 dark:ring-offset-slate-950 z-30 shadow-md !opacity-100'
              : ''
          }
        `}
      >
        {/* Holiday Highlight Overlay */}
        {isHolidayHighlighted && (
          <div
            style={{ backgroundColor: `${highlightColor}18` }}
            className="absolute inset-0 pointer-events-none z-0"
          />
        )}
        {isHolidayPrimary && (
          <span
            style={{ backgroundColor: highlightColor }}
            className="absolute top-0.5 right-0.5 px-1 py-0.2 rounded-xs text-white font-black text-[6.5px] uppercase z-20 pointer-events-none"
          >
            Tatil
          </span>
        )}

        {/* Top Row */}
        <div className="absolute top-1 w-full flex items-center justify-between px-0.5 leading-none z-10">
          <span
            className={
              isToday
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 w-5 h-5 rounded-full flex items-center justify-center shadow-xs text-[10px] sm:text-xs font-black ring-2 ring-white/50 dark:ring-black/50'
                : !isCurrentMonth
                ? 'text-slate-400 dark:text-slate-600 font-bold text-[13px] sm:text-sm'
                : 'text-slate-800 dark:text-slate-200 font-black text-[13px] sm:text-sm'
            }
            style={{
              color: !isLoading && isHoliday && !hasShift && !isToday ? effectiveHolidayColor : undefined,
            }}
          >
            {dayNumber}
          </span>

          {renderTopRightBadges(false, true)}
        </div>

        {/* Middle Row */}
        <div className={`w-full px-0.5 z-10 ${hasBottomStrip ? '-mt-1.5 sm:-mt-1' : 'mt-1.5 sm:mt-0'}`}>
          {isLoading ? (
            <div className="w-6 sm:w-8 h-1.5 sm:h-2 bg-slate-300/40 dark:bg-slate-700/50 rounded-full mx-auto" />
          ) : hasShift ? (
            shiftDisplayMode === 'both' ? (
              <div
                style={{ backgroundColor: shiftColor }}
                className="py-0.5 px-1 rounded-lg sm:rounded-full text-white font-extrabold text-[10.5px] sm:text-[11px] text-center truncate flex items-center justify-center gap-0.5 max-w-full"
              >
                <ShiftIcon
                  icon={shiftIconName}
                  type={shiftDay?.type}
                  name={activeShiftName}
                  className="hidden sm:block w-2.5 h-2.5 shrink-0 opacity-90"
                />
                <span className="truncate">{activeShiftName}</span>
              </div>
            ) : shiftDisplayMode === 'text' ? (
              <div
                style={{ backgroundColor: shiftColor }}
                className="py-0.5 px-1 rounded-full text-white font-extrabold text-[10px] sm:text-[10.5px] text-center truncate"
              >
                {activeShiftName}
              </div>
            ) : shiftDisplayMode === 'icon' ? (
              <div
                style={{ backgroundColor: shiftColor }}
                className="py-0.5 px-1.5 rounded-full text-white flex items-center justify-center mx-auto w-fit"
              >
                <ShiftIcon
                  icon={shiftIconName}
                  type={shiftDay?.type}
                  name={activeShiftName}
                  className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
                />
              </div>
            ) : (
              <div
                style={{ backgroundColor: shiftColor }}
                className="w-5 sm:w-6 h-1 sm:h-1.5 rounded-full mx-auto opacity-85"
              />
            )
          ) : isHoliday ? (
            <div
              style={{ backgroundColor: effectiveHolidayColor }}
              className="py-0.5 px-1.5 rounded-full text-white font-extrabold text-[7.5px] sm:text-[8.5px] text-center truncate flex items-center justify-center gap-0.5"
            >
              <ShiftIcon icon={customHolidayIcon} className="w-2 h-2 text-white shrink-0" />
              <span className="truncate">{holidayDetail?.shortName}</span>
            </div>
          ) : null}
        </div>

        {renderBottomSpecialStrip(false)}
      </div>
    );
  },
  areDayCellPropsEqual
);
DayCell.displayName = 'DayCell';

// ---------------------------------------------------------------------------
// WeekRow Component: Highly optimized 7-day row with CSS containment
// ---------------------------------------------------------------------------
export interface WeekDayItem {
  dayStr: string;
  dayNumber: string;
  monthKey: number;
  exception: ShiftException | undefined;
  shiftDay: ShiftDay | null;
  holidayDetail: HolidayDetail | null;
  holidayColors: HolidayBadgeColors | null;
  leaveVisual: LeaveRangeVisualInfo | null;
}

interface WeekRowProps {
  week: WeekDayItem[];
  top: number;
  height: number;
  isPositioned: boolean;
  gapClass: string;
  selectedDateStr: string;
  todayStr: string;
  currentMonthKey: number;
  calendarTheme: CalendarThemeId;
  shiftDisplayMode: ShiftDisplayMode;
  customVacationColor: string;
  customVacationIcon: string;
  customVacationName: string;
  customHolidayColor: string;
  customHolidayIcon: string;
  customHolidayName: string;
  isLoadingData: boolean;
  holidayHighlightSet: Set<string> | null;
  holidayHighlightDateStr?: string;
  holidayHighlightType?: string;
  holidayHighlightIsRange: boolean;
}

const areWeekRowPropsEqual = (prev: WeekRowProps, next: WeekRowProps): boolean => {
  if (
    prev.top !== next.top ||
    prev.height !== next.height ||
    prev.isPositioned !== next.isPositioned ||
    prev.gapClass !== next.gapClass ||
    prev.calendarTheme !== next.calendarTheme ||
    prev.shiftDisplayMode !== next.shiftDisplayMode ||
    prev.isLoadingData !== next.isLoadingData ||
    prev.customVacationColor !== next.customVacationColor ||
    prev.customVacationIcon !== next.customVacationIcon ||
    prev.customVacationName !== next.customVacationName ||
    prev.customHolidayColor !== next.customHolidayColor ||
    prev.customHolidayIcon !== next.customHolidayIcon ||
    prev.customHolidayName !== next.customHolidayName ||
    prev.todayStr !== next.todayStr ||
    prev.week !== next.week
  ) {
    return false;
  }

  // Check if selected date is relevant to this week in either prev or next render
  const prevContainsSelected = prev.week.some((d) => d.dayStr === prev.selectedDateStr);
  const nextContainsSelected = next.week.some((d) => d.dayStr === next.selectedDateStr);
  if (prevContainsSelected || nextContainsSelected) {
    if (prev.selectedDateStr !== next.selectedDateStr) {
      return false;
    }
  }

  if (
    prev.holidayHighlightSet !== next.holidayHighlightSet ||
    prev.holidayHighlightDateStr !== next.holidayHighlightDateStr ||
    prev.holidayHighlightType !== next.holidayHighlightType ||
    prev.holidayHighlightIsRange !== next.holidayHighlightIsRange
  ) {
    const prevMatches = prev.holidayHighlightSet
      ? prev.week.some((d) => prev.holidayHighlightSet!.has(d.dayStr))
      : false;
    const nextMatches = next.holidayHighlightSet
      ? next.week.some((d) => next.holidayHighlightSet!.has(d.dayStr))
      : false;
    if (prevMatches || nextMatches) {
      return false;
    }
  }

  // Check if currentMonthKey change alters `isCurrentMonth` for any day in this week
  if (prev.currentMonthKey !== next.currentMonthKey) {
    for (let i = 0; i < prev.week.length; i++) {
      const mk = prev.week[i].monthKey;
      if ((mk === prev.currentMonthKey) !== (mk === next.currentMonthKey)) {
        return false;
      }
    }
  }

  return true;
};

const WeekRow = React.memo(
  ({
    week,
    top,
    height,
    isPositioned,
    gapClass,
    selectedDateStr,
    todayStr,
    currentMonthKey,
    calendarTheme,
    shiftDisplayMode,
    customVacationColor,
    customVacationIcon,
    customVacationName,
    customHolidayColor,
    customHolidayIcon,
    customHolidayName,
    isLoadingData,
    holidayHighlightSet,
    holidayHighlightDateStr,
    holidayHighlightType,
    holidayHighlightIsRange,
  }: WeekRowProps) => {
    const isHolidaySchool = holidayHighlightType === 'school';

    return (
      <div
        style={
          isPositioned
            ? { position: 'absolute', left: 0, right: 0, top, height, contain: 'strict' }
            : undefined
        }
        className={`grid grid-cols-7 ${gapClass} min-h-0 overflow-hidden${
          isPositioned ? ' contain-week-row' : ''
        }`}
      >
        {week.map((item) => {
          const isHolidayHighlighted = Boolean(holidayHighlightSet?.has(item.dayStr));
          const isHolidayPrimary = holidayHighlightDateStr === item.dayStr;

          return (
            <DayCell
              key={item.dayStr}
              dayStr={item.dayStr}
              dayNumber={item.dayNumber}
              isSelected={item.dayStr === selectedDateStr}
              isHolidayHighlighted={isHolidayHighlighted}
              isHolidayPrimary={isHolidayPrimary}
              isHolidaySchool={isHolidaySchool}
              isHolidayRange={holidayHighlightIsRange}
              isToday={item.dayStr === todayStr}
              isCurrentMonth={item.monthKey === currentMonthKey}
              calendarTheme={calendarTheme}
              shiftDisplayMode={shiftDisplayMode}
              shiftDay={item.shiftDay}
              exception={item.exception}
              holidayDetail={item.holidayDetail}
              holidayColors={item.holidayColors}
              leaveVisual={item.leaveVisual}
              customVacationColor={customVacationColor}
              customVacationIcon={customVacationIcon}
              customVacationName={customVacationName}
              customHolidayColor={customHolidayColor}
              customHolidayIcon={customHolidayIcon}
              customHolidayName={customHolidayName}
              isLoading={isLoadingData}
            />
          );
        })}
      </div>
    );
  },
  areWeekRowPropsEqual
);
WeekRow.displayName = 'WeekRow';

interface SelectedDayDetailCardProps {
  selectedDate: Date;
  selectedDateStr: string;
  todayStr: string;
  selectedShift: ShiftDay | null;
  selectedException: ShiftException | undefined;
  selectedHolidayDetail: HolidayDetail | null;
  selectedVisualProps: ReturnType<typeof getShiftVisualProps> | null;
  isSelectedRest: boolean;
  leaveVisual: LeaveRangeVisualInfo | null;
  customVacationColor: string;
  customVacationIcon: string;
  customVacationName: string;
  customHolidayColor: string;
  customHolidayIcon: string;
  customSickIcon?: string;
  customExcuseIcon?: string;
  workShiftTypes: ShiftType[];
  alarmLeadMinutes: number;
  holidayHighlight?: HolidayHighlight | null;
  onReturnToHolidays?: () => void;
  isOpen: boolean;
  variant?: 'overlay' | 'sidebar';
  dateLocale: any;
  t: any;
  onClose: () => void;
  onGoToToday?: () => void;
  onAddQuickException: (
    type: 'VACATION' | 'SICK' | 'OTHER' | 'EXCUSE' | 'DUTY',
    weight?: number,
    options?: { name?: string; shiftType?: ShiftType }
  ) => void;
  onRemoveQuickException: () => void;
  onRemoveVacationBlock?: (formalStartDateStr: string, formalEndDateStr: string) => void;
  onSetShiftAlarm?: (shiftName: string, startTime: string, endTime?: string) => void;
  onOpenFlightDuty?: (dateStr: string) => void;
}

const SelectedDayDetailCard = React.memo(
  ({
    selectedDate,
    selectedDateStr,
    todayStr,
    selectedShift,
    selectedException,
    selectedHolidayDetail,
    selectedVisualProps,
    isSelectedRest,
    leaveVisual,
    customVacationColor,
    customVacationIcon,
    customVacationName,
    customHolidayColor,
    customHolidayIcon,
    customSickIcon,
    customExcuseIcon,
    workShiftTypes,
    alarmLeadMinutes,
    holidayHighlight,
    onReturnToHolidays,
    isOpen,
    variant = 'overlay',
    dateLocale,
    t,
    onClose,
    onGoToToday,
    onAddQuickException,
    onRemoveQuickException,
    onRemoveVacationBlock,
    onSetShiftAlarm,
    onOpenFlightDuty,
  }: SelectedDayDetailCardProps) => {
    const isSidebar = variant === 'sidebar';
    const isToday = selectedDateStr === todayStr;
    const holidayColors = selectedHolidayDetail
      ? getHolidayBadgeColors(selectedHolidayDetail.type)
      : null;

    const [showExcuseOptions, setShowExcuseOptions] = React.useState(false);
    const [showSpecialInput, setShowSpecialInput] = React.useState(false);
    const [specialDayText, setSpecialDayText] = React.useState('');
    const [showDutyOptions, setShowDutyOptions] = React.useState(false);

    // Reset inline sub-panels when modal closes or date changes
    React.useEffect(() => {
      if (!isOpen && !isSidebar) {
        setShowExcuseOptions(false);
        setShowSpecialInput(false);
        setSpecialDayText('');
        setShowDutyOptions(false);
      } else if (isSidebar) {
        setShowExcuseOptions(false);
        setShowSpecialInput(false);
        setSpecialDayText('');
        setShowDutyOptions(false);
      }
    }, [isOpen, isSidebar, selectedDate]);

    const activeWorkShiftForAlarm = React.useMemo(() => {
      if (selectedException && selectedException.type !== 'DUTY' && selectedException.type !== 'OTHER') {
        return null;
      }
      if (isFlightDutyException(selectedException)) {
        return null;
      }
      // Do not fall back to base shift hours if a DUTY exception references a deleted shift type
      if (selectedException?.type === 'DUTY' && selectedException.shiftTypeId && !selectedShift?.shiftTypeId) {
        return null;
      }
      if (selectedShift?.type === 'WORK' && selectedShift.startTime) {
        return {
          name: selectedException?.type === 'DUTY' ? selectedException.name : selectedShift.name,
          startTime: selectedShift.startTime,
          endTime: selectedShift.endTime,
        };
      }
      return null;
    }, [selectedException, selectedShift]);

    const computedAlarm = React.useMemo(() => {
      if (!activeWorkShiftForAlarm) return null;
      return computeAlarmTime(activeWorkShiftForAlarm.startTime, alarmLeadMinutes);
    }, [activeWorkShiftForAlarm, alarmLeadMinutes]);

    const handleSaveSpecialDay = () => {
      const trimmed = specialDayText.trim();
      if (!trimmed) return;
      onAddQuickException('OTHER', 1, { name: trimmed });
      setShowSpecialInput(false);
      setSpecialDayText('');
    };

    const cardTouchStartY = React.useRef<number | null>(null);

    const handleCardTouchStart = (e: React.TouchEvent) => {
      cardTouchStartY.current = e.touches[0].clientY;
    };

    const handleCardTouchEnd = (e: React.TouchEvent) => {
      if (cardTouchStartY.current === null) return;
      const deltaY = e.changedTouches[0].clientY - cardTouchStartY.current;
      cardTouchStartY.current = null;
      if (deltaY > 45) {
        hapticTap();
        onClose();
      }
    };

    const handleCardTouchCancel = () => {
      cardTouchStartY.current = null;
    };

    const cardInner = (
                <div
                  onTouchStart={isSidebar ? undefined : handleCardTouchStart}
                  onTouchEnd={isSidebar ? undefined : handleCardTouchEnd}
                  onTouchCancel={isSidebar ? undefined : handleCardTouchCancel}
                  className={
                    isSidebar
                      ? 'bg-card dark:bg-slate-900 rounded-3xl p-4 border border-slate-200/90 dark:border-slate-800 shadow-sm'
                      : 'mt-2.5 bg-card dark:bg-slate-900 rounded-3xl p-3.5 sm:p-4 border border-slate-200 dark:border-slate-700/85 ring-1 ring-black/5 dark:ring-white/10 shadow-[0_16px_44px_-10px_rgba(15,23,42,0.28)] dark:shadow-[0_20px_52px_-10px_rgba(0,0,0,0.72)] pointer-events-auto max-h-[calc(100dvh-var(--sat)-var(--sab)-4.5rem)] overflow-y-auto'
                  }
                >
              {/* Drag Handle for Mobile Touch Devices */}
              {!isSidebar && (
                <div className="w-full pb-2 flex items-center justify-center cursor-grab active:cursor-grabbing sm:hidden">
                  <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
                </div>
              )}

              {/* Header Row: Title & Action/Close Buttons */}
              <div className="flex justify-between items-center mb-2.5 gap-2">
                <h3 className={`font-extrabold text-slate-900 dark:text-slate-100 truncate ${isSidebar ? 'text-base' : 'text-base sm:text-lg'}`}>
                  {format(selectedDate, 'd MMMM yyyy, EEEE', { locale: dateLocale })}
                </h3>

                <div className="flex items-center space-x-1.5 shrink-0">
                  {holidayHighlight && onReturnToHolidays && (
                    <button
                      type="button"
                      onClick={onReturnToHolidays}
                      className="bg-primary-600 hover:bg-primary-500 text-white text-[10.5px] font-black px-2.5 py-1 rounded-full flex items-center space-x-1 transition-all active:scale-95 cursor-pointer touch-manipulation shadow-xs"
                      title="Tatiller Listesine Dön"
                    >
                      <ChevronLeft className="w-3.5 h-3.5 -ml-0.5" />
                      <span>Tatillere Dön</span>
                    </button>
                  )}
                  {isToday ? (
                    <span className="bg-primary-100 text-primary-700 dark:bg-primary-950/60 dark:text-primary-400 text-[10px] px-2.5 py-1 rounded-full font-extrabold uppercase">
                      Bugün
                    </span>
                  ) : onGoToToday ? (
                    <button
                      type="button"
                      onClick={onGoToToday}
                      className="bg-primary-500/10 hover:bg-primary-500/20 text-primary-600 dark:text-primary-400 text-[10.5px] font-black px-2.5 py-1 rounded-full flex items-center space-x-1 transition-all active:scale-95 cursor-pointer touch-manipulation"
                      title={t('go_to_today', 'Bugüne Git')}
                    >
                      <CalendarDays className="w-3 h-3 shrink-0" />
                      <span>{t('go_to_today', 'Bugüne Git')}</span>
                    </button>
                  ) : null}
                  {!isSidebar && (
                    <button
                      onClick={onClose}
                      title="Kapat"
                      className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors active:scale-90 cursor-pointer touch-manipulation"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Vacation / Leave Info Banner if selected day is inside a continuous vacation block */}
              {leaveVisual && (
                <div
                  style={{
                    borderColor: `${customVacationColor}80`,
                    background: `linear-gradient(to right, ${customVacationColor}25, ${customVacationColor}10, transparent)`,
                  }}
                  className="my-2 p-3 rounded-2xl border flex items-center justify-between gap-2.5 shadow-2xs"
                >
                  <div className="flex items-center space-x-2.5 min-w-0 flex-1">
                    <div
                      style={{ backgroundColor: customVacationColor }}
                      className="w-9 h-9 rounded-2xl text-white flex items-center justify-center shadow-xs shrink-0"
                    >
                      <ShiftIcon icon={customVacationIcon} className="w-5 h-5 text-white" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4
                        style={{ color: customVacationColor }}
                        className="text-xs sm:text-sm font-black truncate"
                      >
                        {leaveVisual.role === 'PRECEDING_OFF'
                          ? '☕ Tatil Öncesi İstirahat (Off)'
                          : leaveVisual.role === 'SUCCEEDING_OFF'
                          ? '☕ Tatil Sonrası İstirahat (Off)'
                          : leaveVisual.role === 'SUNDAY'
                          ? '🌴 Pazar Tatili (Yıllık İzin Kapsamında)'
                          : leaveVisual.role === 'HOLIDAY'
                          ? '🌴 Resmi Tatil (İzin Kapsamında)'
                          : `🌴 ${customVacationName} (Dilekçe İzni)`}
                      </h4>
                      <p className="text-[10.5px] sm:text-[11px] font-semibold text-slate-600 dark:text-slate-400 truncate mt-0.5">
                        {leaveVisual.totalDays
                          ? `Toplam ${leaveVisual.totalDays} Günlük Kesintisiz Tatil Bloğunun Parçasıdır`
                          : 'Planlanmış Yıllık İzin'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span
                      style={{
                        backgroundColor: `${customVacationColor}20`,
                        color: customVacationColor,
                        borderColor: `${customVacationColor}60`,
                      }}
                      className="text-[10px] sm:text-[11px] font-black px-2.5 py-1 rounded-full border shadow-2xs whitespace-nowrap"
                    >
                      🌴 Tatil Bloğu
                    </span>
                    {leaveVisual.type === 'SAVED' && !selectedException && onRemoveVacationBlock && (
                      <button
                        type="button"
                        onClick={() =>
                          onRemoveVacationBlock(
                            leaveVisual.formalStartDateStr,
                            leaveVisual.formalEndDateStr
                          )
                        }
                        className="text-[10px] font-extrabold text-rose-600 dark:text-rose-400 hover:underline flex items-center gap-0.5 cursor-pointer touch-manipulation"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>İzin Bloğunu Kaldır</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Holiday Banner */}
              {selectedHolidayDetail && holidayColors && (
                <div
                  style={{
                    borderColor: `${customHolidayColor}60`,
                    background: `linear-gradient(to right, ${customHolidayColor}20, ${customHolidayColor}08, transparent)`,
                  }}
                  className="my-2.5 p-3 sm:p-3.5 rounded-2xl border flex items-center justify-between gap-2.5 shadow-2xs"
                >
                  <div className="flex items-center space-x-2.5 sm:space-x-3 min-w-0 flex-1">
                    <div
                      style={{ backgroundColor: customHolidayColor }}
                      className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl text-white flex items-center justify-center shadow-xs shrink-0"
                    >
                      <ShiftIcon icon={customHolidayIcon} className="w-5 h-5 text-white" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4
                        style={{ color: customHolidayColor }}
                        className="text-xs sm:text-sm font-black truncate"
                      >
                        {selectedHolidayDetail.name}
                      </h4>
                      <p className="text-[10.5px] sm:text-[11px] font-semibold text-slate-600 dark:text-slate-400 truncate mt-0.5">
                        {selectedHolidayDetail.description ||
                          (selectedHolidayDetail.isHalfDay
                            ? 'Arife Günü • Yarım Gün Tatil (13:00 Sonrası)'
                            : selectedHolidayDetail.type === 'religious'
                            ? 'Dini Bayram • Resmi Tatil'
                            : selectedHolidayDetail.type === 'national'
                            ? 'Milli Bayram • Resmi Tatil'
                            : 'Özel Gün / Anma')}
                      </p>
                    </div>
                  </div>
                  {selectedShift?.type === 'WORK' ? (
                    <div className="flex flex-col items-end shrink-0 pl-1">
                      <span className="text-[10px] sm:text-[11px] font-black px-2.5 py-1 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 shadow-2xs whitespace-nowrap">
                        🔴 Tatil Mesaisi
                      </span>
                      <span className="text-[9px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                        Çalışma
                      </span>
                    </div>
                  ) : isSelectedRest || !selectedShift ? (
                    <div className="flex flex-col items-end shrink-0 pl-1">
                      <span className="text-[10px] sm:text-[11px] font-black px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 shadow-2xs whitespace-nowrap">
                        🟢 Tatil İstirahatı
                      </span>
                      <span className="text-[9px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                        İzin / Tatil
                      </span>
                    </div>
                  ) : null}
                </div>
              )}

              {/* Shift or Exception details */}
              <div className="space-y-3">
                {selectedException ? (
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2.5">
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <div
                        className="w-8 h-8 rounded-xl text-white flex items-center justify-center shadow-xs shrink-0"
                        style={{ backgroundColor: selectedException.color }}
                      >
                        {selectedException.type === 'VACATION' ? (
                          <ShiftIcon icon={customVacationIcon} className="w-4 h-4 text-white" />
                        ) : selectedException.type === 'SICK' ? (
                          <ShiftIcon icon={customSickIcon || 'HeartPulse'} className="w-4 h-4 text-white" />
                        ) : selectedException.type === 'EXCUSE' ? (
                          <ShiftIcon icon={customExcuseIcon || 'CalendarCheck'} className="w-4 h-4 text-white" />
                        ) : selectedException.type === 'DUTY' ? (
                          <ShiftIcon
                            icon={isFlightDutyException(selectedException) ? 'Plane' : (selectedShift?.icon || 'Briefcase')}
                            className="w-4 h-4 text-white"
                          />
                        ) : (
                          <Sparkles className="w-4 h-4" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center space-x-1.5">
                          <h4 className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100">
                            {selectedException.name}
                          </h4>
                          <span
                            className="text-[9.5px] px-2 py-0.2 rounded-full font-extrabold"
                            style={{
                              backgroundColor: `${selectedException.color}20`,
                              color: selectedException.color,
                            }}
                          >
                            Özel Kayıt
                          </span>
                        </div>
                        <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                          Bu gün için özel durum/izin kaydınız tanımlıdır.
                        </p>
                      </div>
                    </div>

                    <button
                      onClick={onRemoveQuickException}
                      className="p-2 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors shrink-0 flex items-center space-x-1 text-xs font-bold cursor-pointer touch-manipulation active:scale-95"
                      title="İstisnayı Kaldır"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span className="hidden sm:inline">Kaldır</span>
                    </button>
                  </div>
                ) : selectedShift ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center space-x-2">
                        <div
                          className="w-3.5 h-3.5 rounded-full shadow-xs shrink-0"
                          style={{ backgroundColor: selectedShift.color }}
                        />
                        <span
                          className="font-extrabold text-sm sm:text-base truncate"
                          style={{ color: selectedShift.color }}
                        >
                          {selectedShift.name}
                        </span>
                        <span
                          className="text-[10px] px-2.5 py-0.5 rounded-full font-extrabold uppercase tracking-wider flex items-center gap-1 shrink-0"
                          style={{
                            backgroundColor: `${selectedShift.color}18`,
                            color: selectedShift.color,
                          }}
                        >
                          {selectedVisualProps?.icon && (
                            <selectedVisualProps.icon className="w-3 h-3 shrink-0" />
                          )}
                          <span>
                            {selectedShift.type === 'WORK'
                              ? t('work', 'Çalışma')
                              : t('rest', 'İstirahat')}
                          </span>
                        </span>
                      </div>

                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {selectedShift.type === 'WORK' && selectedShift.startTime ? (
                          <span className="flex items-center space-x-1 font-semibold text-slate-700 dark:text-slate-300">
                            <Clock className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                            <span>
                              {selectedShift.startTime} - {selectedShift.endTime}
                            </span>
                          </span>
                        ) : (
                          <span className="flex items-center space-x-1 font-semibold text-emerald-600 dark:text-emerald-400">
                            <Coffee className="w-3.5 h-3.5 shrink-0" />
                            <span>İstirahat Günü</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-xs text-slate-400 dark:text-slate-500">
                    <span className="italic">{t('no_shift_defined', 'Vardiya tanımlı değil')}</span>
                  </div>
                )}

                {/* 1-Tap Shift Alarm Button */}
                {activeWorkShiftForAlarm && computedAlarm && onSetShiftAlarm && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onSetShiftAlarm(
                          activeWorkShiftForAlarm.name,
                          activeWorkShiftForAlarm.startTime,
                          activeWorkShiftForAlarm.endTime
                        )
                      }
                      className="w-full py-2 px-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200/80 dark:border-indigo-800/70 text-indigo-700 dark:text-indigo-300 text-xs font-extrabold flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer touch-manipulation"
                    >
                      <AlarmClock className="w-4 h-4 shrink-0" />
                      <span>
                        Alarm Kur • {computedAlarm.formatted} ({alarmLeadMinutes} dk önce)
                      </span>
                    </button>
                  </div>
                )}

                {/* Global Action Buttons for Days without Exceptions */}
                {!selectedException && (
                  <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => onAddQuickException('VACATION')}
                        style={{
                          backgroundColor: `${customVacationColor}15`,
                          color: customVacationColor,
                          borderColor: `${customVacationColor}40`,
                        }}
                        className="w-full py-2.5 px-2.5 rounded-xl border text-xs font-extrabold transition-transform active:scale-95 flex items-center justify-center space-x-1.5 cursor-pointer touch-manipulation"
                        title="Bu güne senelik izin ekle"
                      >
                        <ShiftIcon icon={customVacationIcon} className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">İzin</span>
                      </button>

                      <button
                        onClick={() => onAddQuickException('SICK')}
                        className="w-full py-2.5 px-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 border border-rose-200/80 dark:border-rose-800 text-xs font-extrabold transition-transform active:scale-95 flex items-center justify-center space-x-1.5 cursor-pointer touch-manipulation"
                        title="Bu güne rapor ekle"
                      >
                        <HeartPulse className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Rapor</span>
                      </button>

                      <button
                        onClick={() => {
                          setShowExcuseOptions((v) => !v);
                          setShowSpecialInput(false);
                          setShowDutyOptions(false);
                        }}
                        className={`w-full py-2.5 px-2.5 rounded-xl border text-xs font-extrabold transition-transform active:scale-95 flex items-center justify-center space-x-1.5 cursor-pointer touch-manipulation ${
                          showExcuseOptions
                            ? 'bg-cyan-600 text-white border-cyan-600'
                            : 'bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 border-cyan-200/80 dark:border-cyan-800'
                        }`}
                        title="Bu güne mazeret izni ekle"
                      >
                        <CalendarCheck className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Mazeret</span>
                      </button>

                      <button
                        onClick={() => {
                          setShowSpecialInput((v) => !v);
                          setShowDutyOptions(false);
                          setShowExcuseOptions(false);
                        }}
                        className={`w-full py-2.5 px-2.5 rounded-xl border text-xs font-extrabold transition-transform active:scale-95 flex items-center justify-center space-x-1.5 cursor-pointer touch-manipulation ${
                          showSpecialInput
                            ? 'bg-purple-600 text-white border-purple-600'
                            : 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 hover:bg-purple-100 border-purple-200/80 dark:border-purple-800'
                        }`}
                        title="Bu güne özel gün / yıldönümü ekle"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Özel Gün</span>
                      </button>

                      {onOpenFlightDuty && (
                        <button
                          onClick={() => {
                            onOpenFlightDuty(selectedDateStr);
                            onClose();
                          }}
                          className={`w-full py-2.5 px-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 border border-sky-200/80 dark:border-sky-800 text-xs font-extrabold transition-transform active:scale-95 flex items-center justify-center space-x-1.5 cursor-pointer touch-manipulation ${
                            workShiftTypes.length === 0 ? 'col-span-2' : ''
                          }`}
                          title="Bu günden başlayan uçuş görevi ekle"
                        >
                          <Plane className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Uçuş Görevi</span>
                        </button>
                      )}

                      {workShiftTypes.length > 0 && (
                        <button
                          onClick={() => {
                            setShowDutyOptions((v) => !v);
                            setShowSpecialInput(false);
                            setShowExcuseOptions(false);
                          }}
                          className={`w-full py-2.5 px-2.5 rounded-xl border text-xs font-extrabold transition-transform active:scale-95 flex items-center justify-center space-x-1.5 cursor-pointer touch-manipulation ${
                            showDutyOptions
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 border-blue-200/80 dark:border-blue-800'
                          }`}
                          title="Tek günlük vardiya değişimi veya ek mesai ekle"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Mesai / Değiştir</span>
                        </button>
                      )}
                    </div>

                    {/* Inline Excuse Duration Picker */}
                    {showExcuseOptions && (
                      <div className="grid grid-cols-3 gap-1.5 bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200/80 dark:border-cyan-800 rounded-xl p-1 animate-in fade-in">
                        <button
                          onClick={() => { onAddQuickException('EXCUSE', 1); setShowExcuseOptions(false); }}
                          className="py-1.5 px-2 rounded-lg hover:bg-cyan-100 dark:hover:bg-cyan-900/60 text-cyan-700 dark:text-cyan-300 text-xs font-bold transition-colors cursor-pointer touch-manipulation"
                        >
                          Tam Gün
                        </button>
                        <button
                          onClick={() => { onAddQuickException('EXCUSE', 0.5); setShowExcuseOptions(false); }}
                          className="py-1.5 px-2 rounded-lg hover:bg-cyan-100 dark:hover:bg-cyan-900/60 text-cyan-700 dark:text-cyan-300 text-xs font-bold transition-colors cursor-pointer touch-manipulation"
                        >
                          Yarım Gün
                        </button>
                        <button
                          onClick={() => { onAddQuickException('EXCUSE', 0.25); setShowExcuseOptions(false); }}
                          className="py-1.5 px-2 rounded-lg hover:bg-cyan-100 dark:hover:bg-cyan-900/60 text-cyan-700 dark:text-cyan-300 text-xs font-bold transition-colors cursor-pointer touch-manipulation"
                        >
                          Saatlik
                        </button>
                      </div>
                    )}

                    {/* Inline Special Day / Note Input (replaces blocking window.prompt) */}
                    {showSpecialInput && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSaveSpecialDay();
                        }}
                        className="flex items-center gap-1.5 pt-1 animate-in fade-in"
                      >
                        <input
                          type="text"
                          value={specialDayText}
                          onChange={(e) => setSpecialDayText(e.target.value)}
                          placeholder="Özel gün adı (ör. Yıldönümü)"
                          autoFocus
                          maxLength={40}
                          className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-purple-300 dark:border-purple-700 text-xs font-semibold text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-purple-500"
                        />
                        <button
                          type="submit"
                          disabled={!specialDayText.trim()}
                          className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-40 text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          Kaydet
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowSpecialInput(false);
                            setSpecialDayText('');
                          }}
                          className="px-2 py-1.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold cursor-pointer shrink-0"
                        >
                          İptal
                        </button>
                      </form>
                    )}

                    {/* Shift Swap / Overtime Quick Selector */}
                    {showDutyOptions && workShiftTypes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 animate-in fade-in">
                        {workShiftTypes.map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => {
                              onAddQuickException('DUTY', 1, { shiftType: st });
                              setShowDutyOptions(false);
                            }}
                            style={{
                              backgroundColor: `${st.color}18`,
                              color: st.color,
                              borderColor: `${st.color}55`,
                            }}
                            className="px-2.5 py-1.5 rounded-xl border text-[11px] font-extrabold flex items-center gap-1 cursor-pointer active:scale-95 transition-transform touch-manipulation"
                          >
                            <ShiftIcon icon={st.icon || 'Briefcase'} className="w-3 h-3" />
                            <span>{st.name}</span>
                            {st.startTime && <span className="opacity-75">{st.startTime}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
    );

    if (isSidebar) {
      return cardInner;
    }

    return (
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="selected-day-detail-card"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="absolute bottom-0 left-0 right-0 z-40 px-2.5 sm:px-3 pb-[calc(0.85rem+var(--sab))] pointer-events-none"
          >
            <div className="overflow-visible min-h-0 max-w-lg mx-auto">
              <div>{cardInner}</div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);
SelectedDayDetailCard.displayName = 'SelectedDayDetailCard';

// ---------------------------------------------------------------------------
// CalendarPage Main Component: Continuous Stream of Unique Weeks
// ---------------------------------------------------------------------------
const PAST_MONTHS = 36;
const FUTURE_MONTHS = 60;

export const CalendarPage = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    calendarTheme,
    shiftDisplayMode,
    selectedDate,
    setSelectedDate,
    leavePreview,
    clearLeavePreview,
    isDayDetailOpen,
    setIsDayDetailOpen,
    isLeavePlanningOpen,
    isLeavePlanningMinimized,
    restoreLeavePlanning,
    closeLeavePlanning,
    holidayHighlight,
    clearHolidayHighlight,
    alarmLeadMinutes,
    theme,
    openFlightDutyModal,
  } = useAppStore(
    useShallow((state) => ({
      calendarTheme: state.calendarTheme,
      shiftDisplayMode: state.shiftDisplayMode,
      selectedDate: state.selectedDate,
      setSelectedDate: state.setSelectedDate,
      leavePreview: state.leavePreview,
      clearLeavePreview: state.clearLeavePreview,
      isDayDetailOpen: state.isDayDetailOpen,
      setIsDayDetailOpen: state.setIsDayDetailOpen,
      isLeavePlanningOpen: state.isLeavePlanningOpen,
      isLeavePlanningMinimized: state.isLeavePlanningMinimized,
      restoreLeavePlanning: state.restoreLeavePlanning,
      closeLeavePlanning: state.closeLeavePlanning,
      holidayHighlight: state.holidayHighlight,
      clearHolidayHighlight: state.clearHolidayHighlight,
      alarmLeadMinutes: state.alarmLeadMinutes,
      theme: state.theme,
      openFlightDutyModal: state.openFlightDutyModal,
    }))
  );

  const [todayStr, setTodayStr] = useState(() => formatToFullDateFast(new Date()));
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const nowStr = formatToFullDateFast(new Date());
        setTodayStr((prev) => (prev === nowStr ? prev : nowStr));
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  const todayDate = useMemo(() => parseISO(todayStr), [todayStr]);
  const todayMonthKey = todayDate.getFullYear() * 12 + todayDate.getMonth();

  const [currentMonthIndex, setCurrentMonthIndex] = useState(() => {
    const now = new Date();
    const targetDate = holidayHighlight ? parseISO(holidayHighlight.dateStr) : selectedDate;
    const diff =
      (targetDate.getFullYear() - now.getFullYear()) * 12 +
      (targetDate.getMonth() - now.getMonth());
    const idx = PAST_MONTHS + diff;
    return idx >= 0 && idx <= PAST_MONTHS + FUTURE_MONTHS ? idx : PAST_MONTHS;
  });
  const [isThemeModalOpen, setIsThemeModalOpen] = useState(false);
  const [isTeamSelectorOpen, setIsTeamSelectorOpen] = useState(false);
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);
  const handleCloseMonthPicker = useCallback(() => setIsMonthPickerOpen(false), []);
  useModalKeyboard(isMonthPickerOpen, handleCloseMonthPicker);
  const [pickerYear, setPickerYear] = useState(() => new Date().getFullYear());
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [containerHeight, setContainerHeight] = useState(0);

  const dateLocale = i18n.language.startsWith('tr') ? tr : enUS;
  const containerRef = useRef<HTMLDivElement>(null);
  const containerHeightRef = useRef(0);
  const currentMonthIndexRef = useRef(currentMonthIndex);
  currentMonthIndexRef.current = currentMonthIndex;

  const isProgrammaticScroll = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const snapRestoreRafRef = useRef<number | null>(null);
  const programmaticResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Generate continuous list of months around base month
  const baseMonth = useMemo(() => startOfMonth(todayDate), [todayDate]);
  const months = useMemo(() => {
    const list: Date[] = [];
    for (let i = -PAST_MONTHS; i <= FUTURE_MONTHS; i++) {
      list.push(addMonths(baseMonth, i));
    }
    return list;
  }, [baseMonth]);

  const currentVisibleMonth = months[currentMonthIndex] || baseMonth;
  const currentMonthKey =
    currentVisibleMonth.getFullYear() * 12 + currentVisibleMonth.getMonth();

  // Dynamically compute available years based on the continuous month stream
  const availableYears = useMemo(() => {
    const set = new Set<number>();
    months.forEach((m) => set.add(m.getFullYear()));
    return Array.from(set).sort((a, b) => a - b);
  }, [months]);

  // Localized month names (Ocak/January..Aralık/December) for month picker
  const monthPickerNames = useMemo(() => {
    return Array.from({ length: 12 }, (_, i) =>
      format(new Date(2026, i, 1), 'MMMM', { locale: dateLocale })
    );
  }, [dateLocale]);

  // Lazy static week descriptor generator + sorted month anchor list for O(log N) lookup
  const { totalWeeks, rangeStartUtcMs, monthWeekIndexMap, monthWeekAnchors, getStaticWeek } =
    useMemo(() => {
      const firstMonth = months[0];
      const lastMonth = months[months.length - 1];

      const rangeStart = startOfWeek(startOfMonth(firstMonth), { weekStartsOn: 1 });
      const rangeEnd = endOfWeek(endOfMonth(lastMonth), { weekStartsOn: 1 });

      const startUtc = Date.UTC(
        rangeStart.getFullYear(),
        rangeStart.getMonth(),
        rangeStart.getDate()
      );
      const endUtc = Date.UTC(rangeEnd.getFullYear(), rangeEnd.getMonth(), rangeEnd.getDate());
      const numWeeks = Math.round((endUtc - startUtc) / MS_PER_WEEK) + 1;

      const mWeekMap = new Map<number, number>();
      const anchors: { monthIdx: number; weekIdx: number }[] = [];

      months.forEach((m, mIdx) => {
        const mStart = startOfMonth(m);
        const mStartWeek = startOfWeek(mStart, { weekStartsOn: 1 });
        const mStartWeekUtc = Date.UTC(
          mStartWeek.getFullYear(),
          mStartWeek.getMonth(),
          mStartWeek.getDate()
        );
        const wIdx = Math.round((mStartWeekUtc - startUtc) / MS_PER_WEEK);
        if (wIdx >= 0 && wIdx < numWeeks) {
          mWeekMap.set(mIdx, wIdx);
          anchors.push({ monthIdx: mIdx, weekIdx: wIdx });
        }
      });

      const staticWeekCache = new Map<
        number,
        { utcMs: number; dayStr: string; dayNumber: string; monthKey: number }[]
      >();
      const resolveStaticWeek = (wIdx: number) => {
        const cached = staticWeekCache.get(wIdx);
        if (cached) return cached;
        const weekStartUtc = startUtc + wIdx * MS_PER_WEEK;
        const days: { utcMs: number; dayStr: string; dayNumber: string; monthKey: number }[] =
          new Array(7);
        for (let d = 0; d < 7; d++) {
          const utcMs = weekStartUtc + d * MS_PER_DAY;
          const utcDate = new Date(utcMs);
          const y = utcDate.getUTCFullYear();
          const m = utcDate.getUTCMonth();
          const dayNum = utcDate.getUTCDate();
          const dayStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
          days[d] = {
            utcMs,
            dayStr,
            dayNumber: String(dayNum),
            monthKey: y * 12 + m,
          };
        }
        staticWeekCache.set(wIdx, days);
        return days;
      };

      return {
        totalWeeks: numWeeks,
        rangeStartUtcMs: startUtc,
        monthWeekIndexMap: mWeekMap,
        monthWeekAnchors: anchors,
        getStaticWeek: resolveStaticWeek,
      };
    }, [months]);

  const [virtualRange, setVirtualRange] = useState<{ start: number; end: number }>(() =>
    computeVirtualWindow(monthWeekIndexMap.get(currentMonthIndex) ?? 0, totalWeeks, 6, 8)
  );
  const virtualRangeRef = useRef(virtualRange);
  virtualRangeRef.current = virtualRange;

  // Split live queries so exception edits never re-read patterns/shiftTypes
  const scheduleMeta = useLiveQuery(async () => {
    const [activePatterns, shiftTypes] = await Promise.all([
      db.activePatterns.toArray(),
      db.shiftTypes.toArray(),
    ]);
    const activePatternObj = activePatterns[0];
    const activeId = activePatternObj?.patternId;
    const currentPattern = activeId ? await db.patterns.get(activeId) : undefined;
    return { activePatternObj, currentPattern, shiftTypes };
  }, []);

  const exceptions = useLiveQuery(() => db.exceptions.toArray(), []);

  const isLoadingData = scheduleMeta === undefined || exceptions === undefined;
  const activePatternObj = scheduleMeta?.activePatternObj;
  const currentPattern = scheduleMeta?.currentPattern;
  const shiftTypes = scheduleMeta?.shiftTypes;

  // O(1) Lookup Map for all user-customized Shift Types
  const shiftTypesMap = useMemo(() => {
    const map = new Map<string, ShiftType>();
    if (shiftTypes) {
      for (const st of shiftTypes) {
        map.set(st.id, st);
      }
    }
    return map;
  }, [shiftTypes]);

  // User-customized Vacation & Holiday System Types
  const vacationShiftType = useMemo(
    () =>
      shiftTypes?.find(
        (st) => st.systemCategory === 'VACATION' || st.id === 'st-vacation' || st.id === 'st-leave'
      ),
    [shiftTypes]
  );

  const holidayShiftType = useMemo(
    () =>
      shiftTypes?.find(
        (st) => st.systemCategory === 'HOLIDAY' || st.id === 'st-holiday'
      ),
    [shiftTypes]
  );

  const sickShiftType = useMemo(
    () =>
      shiftTypes?.find(
        (st) => st.id === 'st-sick' || st.name.toLowerCase().includes('rapor')
      ),
    [shiftTypes]
  );

  const excuseShiftType = useMemo(
    () =>
      shiftTypes?.find(
        (st) => st.id === 'st-excuse' || st.name.toLowerCase().includes('mazeret')
      ),
    [shiftTypes]
  );

  const customVacationColor = vacationShiftType?.color || '#f59e0b';
  const customVacationIcon = vacationShiftType?.icon || 'Palmtree';
  const customVacationName = vacationShiftType?.name || 'Yıllık İzin';

  const customHolidayColor = holidayShiftType?.color || '#e11d48';
  const customHolidayIcon = holidayShiftType?.icon || 'CalendarHeart';
  const customHolidayName = holidayShiftType?.name || 'Resmi Tatil';

  const customSickColor = sickShiftType?.color || '#ef4444';
  const customSickIcon = sickShiftType?.icon || 'HeartPulse';
  const customSickName = sickShiftType?.name || 'Rapor';

  const customExcuseColor = excuseShiftType?.color || '#06b6d4';
  const customExcuseIcon = excuseShiftType?.icon || 'CalendarCheck';
  const customExcuseName = excuseShiftType?.name || 'Mazeret';

  const workShiftTypes = useMemo(
    () => (shiftTypes || []).filter((st) => st.type === 'WORK' && !st.systemCategory),
    [shiftTypes]
  );

  const resolvedCycle = useMemo(
    () => resolvePatternCycle(currentPattern, shiftTypesMap),
    [currentPattern, shiftTypesMap]
  );

  const activeStartUtcMs = useMemo(
    () => (activePatternObj?.startDate ? parseDateStrUtcMs(activePatternObj.startDate) : null),
    [activePatternObj?.startDate]
  );

  const holidayHighlightSet = useMemo(() => {
    if (!holidayHighlight?.dates || holidayHighlight.dates.length === 0) return null;
    return new Set(holidayHighlight.dates);
  }, [holidayHighlight]);
  const holidayHighlightDateStr = holidayHighlight?.dateStr;
  const holidayHighlightType = holidayHighlight?.type;
  const holidayHighlightIsRange = (holidayHighlight?.dates?.length || 0) > 1;

  // Key vacation dates so non-vacation exception edits never re-run groupVacationBlocks
  const vacationDatesKey = useMemo(() => {
    if (!exceptions) return '';
    const dates: string[] = [];
    for (let i = 0; i < exceptions.length; i++) {
      if (exceptions[i].type === 'VACATION') {
        dates.push(exceptions[i].date);
      }
    }
    return dates.sort().join(',');
  }, [exceptions]);

  const vacationExceptions = useMemo<ShiftException[]>(() => {
    if (!vacationDatesKey) return [];
    return vacationDatesKey.split(',').map((date) => ({
      id: `vac-${date}`,
      date,
      type: 'VACATION',
      name: '',
      color: '',
    }));
  }, [vacationDatesKey]);

  const exceptionsMap = useMemo(() => {
    const map = new Map<string, ShiftException>();
    if (exceptions) {
      for (const ex of exceptions) {
        if (ex.type === 'SICK') {
          map.set(ex.date, { ...ex, color: customSickColor, name: customSickName });
        } else if (ex.type === 'EXCUSE') {
          map.set(ex.date, {
            ...ex,
            color: customExcuseColor,
            name:
              ex.weight === 0.5
                ? `Yarım Gün ${customExcuseName}`
                : ex.weight === 0.25
                ? `Saatlik ${customExcuseName}`
                : customExcuseName,
          });
        } else if (ex.type === 'DUTY' && ex.shiftTypeId) {
          const matchedType = shiftTypesMap.get(ex.shiftTypeId);
          map.set(
            ex.date,
            matchedType
              ? { ...ex, color: matchedType.color, name: matchedType.name }
              : ex
          );
        } else {
          map.set(ex.date, ex);
        }
      }
    }
    return map;
  }, [exceptions, customSickColor, customSickName, customExcuseColor, customExcuseName, shiftTypesMap]);

  // Contiguous saved vacations mapping (shared groupVacationBlocks helper, bridges Sundays & Official Holidays)
  const savedVacationsMap = useMemo(() => {
    const map = new Map<string, LeaveRangeVisualInfo>();
    if (vacationExceptions.length === 0) return map;

    const blocks = groupVacationBlocks(vacationExceptions);
    if (blocks.length === 0) return map;

    const groups = blocks.map((b) => ({
      formalStartDateStr: b.startDate,
      formalEndDateStr: b.endDate,
      exceptionDates: b.dates,
    }));

    // 2. For each formal group, extend with Preceding & Succeeding Offs and populate all days
    for (const grp of groups) {
      const formalStart = parseISO(grp.formalStartDateStr);
      const formalEnd = parseISO(grp.formalEndDateStr);

      const precedingOffs =
        currentPattern && activePatternObj
          ? findPrecedingOffDays(formalStart, currentPattern as any, activePatternObj.startDate)
          : [];
      const succeedingOffs =
        currentPattern && activePatternObj
          ? findSucceedingOffDays(formalEnd, currentPattern as any, activePatternObj.startDate)
          : [];

      const vacationStart = precedingOffs.length > 0 ? precedingOffs[0] : formalStart;
      const vacationEnd =
        succeedingOffs.length > 0 ? succeedingOffs[succeedingOffs.length - 1] : formalEnd;

      const vacationStartDateStr = formatToFullDateFast(vacationStart);
      const vacationEndDateStr = formatToFullDateFast(vacationEnd);

      const allDaysInBlock = eachDayOfInterval({ start: vacationStart, end: vacationEnd });
      const totalDays = allDaysInBlock.length;

      allDaysInBlock.forEach((d, idx) => {
        const dStr = formatToFullDateFast(d);
        const dayOfWeek = d.getDay(); // 0 is Sunday, 1 is Monday

        let role: LeaveDayRole;
        if (d < formalStart) {
          role = 'PRECEDING_OFF';
        } else if (d > formalEnd) {
          role = 'SUCCEEDING_OFF';
        } else if (isSunday(d)) {
          role = 'SUNDAY';
        } else if (isOfficialHoliday(d)) {
          role = 'HOLIDAY';
        } else {
          role = 'LEAVE';
        }

        map.set(dStr, {
          type: 'SAVED',
          role,
          isVacationStart: dStr === vacationStartDateStr,
          isVacationEnd: dStr === vacationEndDateStr,
          isFormalStart: dStr === grp.formalStartDateStr,
          isFormalEnd: dStr === grp.formalEndDateStr,
          isRowStart: dayOfWeek === 1 || dStr === vacationStartDateStr,
          isRowEnd: dayOfWeek === 0 || dStr === vacationEndDateStr,
          dayIndex: idx + 1,
          totalDays,
          formalDaysCount: grp.exceptionDates.length,
          title: customVacationName,
          startDateStr: vacationStartDateStr,
          endDateStr: vacationEndDateStr,
          formalStartDateStr: grp.formalStartDateStr,
          formalEndDateStr: grp.formalEndDateStr,
        });
      });
    }

    return map;
  }, [vacationExceptions, currentPattern, activePatternObj, customVacationName]);

  // Preview days mapping (when leavePreview is active)
  const previewDaysMap = useMemo(() => {
    const map = new Map<string, LeaveRangeVisualInfo>();
    if (!leavePreview) return map;

    try {
      const vacationStart = parseISO(leavePreview.startDateStr);
      const vacationEnd = parseISO(leavePreview.endDateStr);
      const formalStart = parseISO(leavePreview.formalStartDateStr);
      const formalEnd = parseISO(leavePreview.formalEndDateStr);

      if (
        isNaN(vacationStart.getTime()) ||
        isNaN(vacationEnd.getTime()) ||
        vacationStart > vacationEnd
      ) {
        return map;
      }

      const allDaysInBlock = eachDayOfInterval({ start: vacationStart, end: vacationEnd });
      const totalDays = allDaysInBlock.length;

      allDaysInBlock.forEach((d, idx) => {
        const dStr = formatToFullDateFast(d);
        const dayOfWeek = d.getDay();

        let role: LeaveDayRole;
        if (d < formalStart) {
          role = 'PRECEDING_OFF';
        } else if (d > formalEnd) {
          role = 'SUCCEEDING_OFF';
        } else if (isSunday(d)) {
          role = 'SUNDAY';
        } else if (isOfficialHoliday(d)) {
          role = 'HOLIDAY';
        } else {
          role = 'LEAVE';
        }

        map.set(dStr, {
          type: 'PREVIEW',
          role,
          isVacationStart: dStr === leavePreview.startDateStr,
          isVacationEnd: dStr === leavePreview.endDateStr,
          isFormalStart: dStr === leavePreview.formalStartDateStr,
          isFormalEnd: dStr === leavePreview.formalEndDateStr,
          isRowStart: dayOfWeek === 1 || dStr === leavePreview.startDateStr,
          isRowEnd: dayOfWeek === 0 || dStr === leavePreview.endDateStr,
          dayIndex: idx + 1,
          totalDays,
          formalDaysCount: leavePreview.leaveDaysSpent,
          title: leavePreview.title || customVacationName,
          startDateStr: leavePreview.startDateStr,
          endDateStr: leavePreview.endDateStr,
          formalStartDateStr: leavePreview.formalStartDateStr,
          formalEndDateStr: leavePreview.formalEndDateStr,
        });
      });
    } catch (err) {
      console.error(err);
    }

    return map;
  }, [leavePreview, customVacationName]);

  // Lazily compute shift, holiday, and leave data ONLY for the mounted virtual window
  const visibleWeeksData = useMemo(() => {
    if (totalWeeks <= 0 || virtualRange.end < virtualRange.start) return [];
    const start = Math.max(0, virtualRange.start);
    const end = Math.min(totalWeeks - 1, virtualRange.end);
    const rows: { wIdx: number; key: string; days: WeekDayItem[] }[] = [];

    for (let wIdx = start; wIdx <= end; wIdx++) {
      const staticDays = getStaticWeek(wIdx);
      const days: WeekDayItem[] = new Array(7);

      for (let d = 0; d < 7; d++) {
        const sd = staticDays[d];
        const exception = exceptionsMap.get(sd.dayStr);
        const baseShiftDay =
          activeStartUtcMs !== null && resolvedCycle.length > 0
            ? getShiftForUtcDay(sd.utcMs, resolvedCycle, activeStartUtcMs)
            : null;
        const dutyShiftType =
          exception?.type === 'DUTY' && exception.shiftTypeId
            ? shiftTypesMap.get(exception.shiftTypeId)
            : undefined;
        const shiftDay: ShiftDay | null = dutyShiftType
          ? {
              dayIndex: baseShiftDay?.dayIndex ?? 1,
              type: dutyShiftType.type,
              name: dutyShiftType.name,
              color: dutyShiftType.color,
              startTime: dutyShiftType.startTime,
              endTime: dutyShiftType.endTime,
              icon: dutyShiftType.icon,
              shiftTypeId: dutyShiftType.id,
            }
          : baseShiftDay;
        const holidayDetail = getHolidayDetailByDateStr(sd.dayStr);
        const holidayColors = holidayDetail ? getHolidayBadgeColors(holidayDetail.type) : null;
        const leaveVisual =
          previewDaysMap.get(sd.dayStr) || savedVacationsMap.get(sd.dayStr) || null;

        days[d] = {
          dayStr: sd.dayStr,
          dayNumber: sd.dayNumber,
          monthKey: sd.monthKey,
          exception,
          shiftDay,
          holidayDetail,
          holidayColors,
          leaveVisual,
        };
      }

      rows.push({ wIdx, key: staticDays[0].dayStr, days });
    }

    return rows;
  }, [
    totalWeeks,
    virtualRange.start,
    virtualRange.end,
    getStaticWeek,
    exceptionsMap,
    activeStartUtcMs,
    resolvedCycle,
    shiftTypesMap,
    previewDaysMap,
    savedVacationsMap,
  ]);

  const selectedDateStr = useMemo(() => formatToFullDateFast(selectedDate), [selectedDate]);
  const selectedUtcMs = useMemo(
    () => Date.UTC(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate()),
    [selectedDate]
  );

  const scheduleSnapRestore = useCallback((el: HTMLDivElement) => {
    if (snapRestoreRafRef.current !== null) {
      cancelAnimationFrame(snapRestoreRafRef.current);
    }
    snapRestoreRafRef.current = requestAnimationFrame(() => {
      snapRestoreRafRef.current = null;
      if (containerRef.current === el) {
        el.style.scrollSnapType = 'y mandatory';
      }
      isProgrammaticScroll.current = false;
    });
  }, []);

  const recenterWindowOnWeek = useCallback(
    (topWeek: number, forceSync = false) => {
      const next = computeVirtualWindow(topWeek, totalWeeks, 6, 8);
      const current = virtualRangeRef.current;
      if (next.start === current.start && next.end === current.end) return;

      if (forceSync) {
        virtualRangeRef.current = next;
        setVirtualRange(next);
      } else {
        virtualRangeRef.current = next;
        React.startTransition(() => {
          setVirtualRange(next);
        });
      }
    },
    [totalWeeks]
  );

  const updateVirtualWindowForWeek = useCallback(
    (topWeek: number, forceSync = false) => {
      const current = virtualRangeRef.current;
      const clampedTop = Math.max(0, Math.min(Math.max(0, totalWeeks - 1), Math.floor(topWeek)));
      const needsUpdate =
        (clampedTop < current.start + 3 && current.start > 0) ||
        (clampedTop + 6 > current.end - 3 && current.end < totalWeeks - 1) ||
        current.end >= totalWeeks;

      if (!needsUpdate) return;

      const next = computeVirtualWindow(clampedTop, totalWeeks, 6, 8);
      if (next.start === current.start && next.end === current.end) return;

      const overlaps = next.start <= current.end && next.end >= current.start;
      if (forceSync || !overlaps) {
        virtualRangeRef.current = next;
        setVirtualRange(next);
      } else {
        virtualRangeRef.current = next;
        React.startTransition(() => {
          setVirtualRange(next);
        });
      }
    },
    [totalWeeks]
  );

  const getCurrentTopWeek = useCallback(() => {
    const container = containerRef.current;
    const h = containerHeightRef.current || container?.clientHeight || 0;
    if (!container || h <= 0) return monthWeekIndexMap.get(currentMonthIndexRef.current) ?? 0;
    return Math.round((container.scrollTop * 6) / h);
  }, [monthWeekIndexMap]);

  // O(log N) binary search over sorted month anchors to compute active month from scroll position
  const updateActiveMonthFromScroll = useCallback(() => {
    const container = containerRef.current;
    const h = containerHeightRef.current || container?.clientHeight || 0;
    if (!container || h <= 0 || monthWeekAnchors.length === 0) return;

    const currentWeekIdx = Math.round((container.scrollTop * 6) / h);

    let lo = 0;
    let hi = monthWeekAnchors.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (monthWeekAnchors[mid].weekIdx < currentWeekIdx) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    let bestAnchor = monthWeekAnchors[lo];
    if (lo > 0) {
      const prevAnchor = monthWeekAnchors[lo - 1];
      if (
        Math.abs(prevAnchor.weekIdx - currentWeekIdx) <=
        Math.abs(bestAnchor.weekIdx - currentWeekIdx)
      ) {
        bestAnchor = prevAnchor;
      }
    }

    if (bestAnchor.monthIdx !== currentMonthIndexRef.current) {
      currentMonthIndexRef.current = bestAnchor.monthIdx;
      setCurrentMonthIndex(bestAnchor.monthIdx);
    }
  }, [monthWeekAnchors]);

  // Synchronous initial measurement + ResizeObserver (re-renders only on > 1px delta)
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const syncHeight = (h: number) => {
      const rounded = Math.round(h);
      if (rounded > 0 && Math.abs(rounded - containerHeightRef.current) > 1) {
        containerHeightRef.current = rounded;
        setContainerHeight(rounded);
      }
    };

    syncHeight(container.clientHeight);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        syncHeight(entry.contentRect.height);
      }
    });

    ro.observe(container);
    return () => ro.disconnect();
  }, []);

  // Re-anchor scrollTop AFTER React commits updated totalScrollHeight & sentinel positions
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || containerHeight <= 0) return;

    const targetWeekIdx = monthWeekIndexMap.get(currentMonthIndexRef.current);
    if (targetWeekIdx === undefined) return;

    isProgrammaticScroll.current = true;
    container.style.scrollSnapType = 'none';
    container.scrollTop = getRowTop(targetWeekIdx, containerHeight);
    scheduleSnapRestore(container);
  }, [containerHeight, monthWeekIndexMap, scheduleSnapRestore]);

  // Cleanup pending timers / rAFs on unmount
  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
      if (snapRestoreRafRef.current !== null) cancelAnimationFrame(snapRestoreRafRef.current);
      if (programmaticResetTimerRef.current !== null) {
        clearTimeout(programmaticResetTimerRef.current);
      }
    };
  }, []);

  // Automatic smart scrolling when leavePreview is set (O(1) DST-safe week lookup)
  useEffect(() => {
    if (!leavePreview) return;
    const container = containerRef.current;
    if (!container) return;

    const targetWeekIdx = dateStrToWeekIdx(leavePreview.startDateStr, rangeStartUtcMs, totalWeeks);
    if (targetWeekIdx === -1) return;

    const timer = setTimeout(() => {
      const h = containerHeightRef.current || container.clientHeight;
      if (h <= 0) {
        recenterWindowOnWeek(targetWeekIdx, true);
        return;
      }

      const topWeek = Math.round((container.scrollTop * 6) / h);
      const targetTop = getRowTop(targetWeekIdx, h);
      isProgrammaticScroll.current = true;

      if (Math.abs(targetWeekIdx - topWeek) > 12) {
        recenterWindowOnWeek(targetWeekIdx, true);
        container.style.scrollSnapType = 'none';
        container.scrollTop = targetTop;
        scheduleSnapRestore(container);
        updateActiveMonthFromScroll();
      } else {
        container.scrollTo({ top: targetTop, behavior: 'smooth' });
        if (programmaticResetTimerRef.current !== null) {
          clearTimeout(programmaticResetTimerRef.current);
        }
        programmaticResetTimerRef.current = setTimeout(() => {
          programmaticResetTimerRef.current = null;
          isProgrammaticScroll.current = false;
          updateActiveMonthFromScroll();
          recenterWindowOnWeek(getCurrentTopWeek(), false);
        }, 450);
      }
    }, 60);

    return () => clearTimeout(timer);
  }, [
    leavePreview,
    rangeStartUtcMs,
    totalWeeks,
    recenterWindowOnWeek,
    scheduleSnapRestore,
    updateActiveMonthFromScroll,
    getCurrentTopWeek,
  ]);

  // Handle active month synchronization & hysteresis windowing on scroll
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleScroll = () => {
      if (isProgrammaticScroll.current) return;
      if (scrollRafRef.current !== null) return;

      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        if (isProgrammaticScroll.current) return;
        updateActiveMonthFromScroll();
        updateVirtualWindowForWeek(getCurrentTopWeek());
      });
    };

    const handleScrollEnd = () => {
      if (programmaticResetTimerRef.current !== null) {
        clearTimeout(programmaticResetTimerRef.current);
        programmaticResetTimerRef.current = null;
      }
      isProgrammaticScroll.current = false;
      updateActiveMonthFromScroll();
      recenterWindowOnWeek(getCurrentTopWeek(), false);
    };

    const handleInteraction = () => {
      if (programmaticResetTimerRef.current !== null) {
        clearTimeout(programmaticResetTimerRef.current);
        programmaticResetTimerRef.current = null;
      }
      if (snapRestoreRafRef.current !== null) {
        cancelAnimationFrame(snapRestoreRafRef.current);
        snapRestoreRafRef.current = null;
      }
      if (containerRef.current && containerRef.current.style.scrollSnapType === 'none') {
        containerRef.current.style.scrollSnapType = 'y mandatory';
      }
      isProgrammaticScroll.current = false;
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    container.addEventListener('scrollend', handleScrollEnd, { passive: true });
    container.addEventListener('touchstart', handleInteraction, { passive: true });
    container.addEventListener('wheel', handleInteraction, { passive: true });

    return () => {
      container.removeEventListener('scroll', handleScroll);
      container.removeEventListener('scrollend', handleScrollEnd);
      container.removeEventListener('touchstart', handleInteraction);
      container.removeEventListener('wheel', handleInteraction);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [updateActiveMonthFromScroll, updateVirtualWindowForWeek, recenterWindowOnWeek, getCurrentTopWeek]);

  // Distance-aware scrollToMonth: native compositor smooth scroll for <=2 months, instant jump for >2
  const scrollToMonth = useCallback(
    (index: number, smooth: boolean = true) => {
      if (index < 0 || index >= months.length) return;
      const container = containerRef.current;
      if (!container) return;

      const targetWeekIdx = monthWeekIndexMap.get(index);
      if (targetWeekIdx === undefined) return;

      if (programmaticResetTimerRef.current !== null) {
        clearTimeout(programmaticResetTimerRef.current);
        programmaticResetTimerRef.current = null;
      }
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      if (snapRestoreRafRef.current !== null) {
        cancelAnimationFrame(snapRestoreRafRef.current);
        snapRestoreRafRef.current = null;
      }

      const monthDistance = Math.abs(index - currentMonthIndexRef.current);
      currentMonthIndexRef.current = index;
      setCurrentMonthIndex(index);

      const h = containerHeightRef.current || container.clientHeight;
      if (h <= 0) {
        recenterWindowOnWeek(targetWeekIdx, true);
        isProgrammaticScroll.current = false;
        return;
      }

      const targetScrollTop = getRowTop(targetWeekIdx, h);
      isProgrammaticScroll.current = true;

      if (smooth && monthDistance <= 2) {
        if (Math.abs(container.scrollTop - targetScrollTop) < 2) {
          isProgrammaticScroll.current = false;
          recenterWindowOnWeek(targetWeekIdx, false);
          return;
        }
        if (container.style.scrollSnapType === 'none') {
          container.style.scrollSnapType = 'y mandatory';
        }
        container.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
        programmaticResetTimerRef.current = setTimeout(() => {
          programmaticResetTimerRef.current = null;
          isProgrammaticScroll.current = false;
          recenterWindowOnWeek(targetWeekIdx, false);
        }, 450);
        return;
      }

      recenterWindowOnWeek(targetWeekIdx, true);
      container.style.scrollSnapType = 'none';
      container.scrollTop = targetScrollTop;
      scheduleSnapRestore(container);
    },
    [months.length, monthWeekIndexMap, recenterWindowOnWeek, scheduleSnapRestore]
  );

  // Auto-scroll to month when holidayHighlight changes while already mounted
  const prevHighlightDateRef = useRef<string | null>(holidayHighlight?.dateStr || null);
  useEffect(() => {
    if (!holidayHighlight) {
      prevHighlightDateRef.current = null;
      return;
    }
    if (prevHighlightDateRef.current === holidayHighlight.dateStr) {
      return;
    }
    prevHighlightDateRef.current = holidayHighlight.dateStr;

    const targetDate = parseISO(holidayHighlight.dateStr);
    const targetIdx =
      PAST_MONTHS +
      (targetDate.getFullYear() - baseMonth.getFullYear()) * 12 +
      (targetDate.getMonth() - baseMonth.getMonth());
    if (targetIdx >= 0 && targetIdx < months.length && targetIdx !== currentMonthIndexRef.current) {
      scrollToMonth(targetIdx, false);
    }
  }, [holidayHighlight, baseMonth, months.length, scrollToMonth]);

  const handleOpenDetail = useCallback(() => {
    setIsDayDetailOpen(true);
  }, [setIsDayDetailOpen]);

  const handleCloseDetail = useCallback(() => {
    setIsDayDetailOpen(false);
  }, [setIsDayDetailOpen]);

  const goToToday = useCallback(() => {
    hapticSelection();
    const today = new Date();
    setSelectedDate(today);
    isProgrammaticScroll.current = true;
    handleOpenDetail();
    requestAnimationFrame(() => {
      scrollToMonth(PAST_MONTHS, true);
    });
  }, [handleOpenDetail, scrollToMonth, setSelectedDate]);

  const goToPreviousMonth = useCallback(() => {
    if (currentMonthIndex > 0) {
      hapticSelection();
      scrollToMonth(currentMonthIndex - 1, true);
    }
  }, [currentMonthIndex, scrollToMonth]);

  const goToNextMonth = useCallback(() => {
    if (currentMonthIndex < months.length - 1) {
      hapticSelection();
      scrollToMonth(currentMonthIndex + 1, true);
    }
  }, [currentMonthIndex, months.length, scrollToMonth]);

  // Horizontal Touch Swipe Handling for Month Navigation
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const touchStartTimeRef = useRef<number>(0);

  const handleCalendarTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) {
      touchStartXRef.current = null;
      touchStartYRef.current = null;
      return;
    }
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
    touchStartTimeRef.current = Date.now();
  };

  const handleCalendarTouchCancel = () => {
    touchStartXRef.current = null;
    touchStartYRef.current = null;
  };

  const handleCalendarTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || touchStartYRef.current === null) return;
    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;
    const deltaX = touchEndX - touchStartXRef.current;
    const deltaY = touchEndY - touchStartYRef.current;
    const elapsedTime = Date.now() - touchStartTimeRef.current;

    touchStartXRef.current = null;
    touchStartYRef.current = null;

    if (
      elapsedTime < 500 &&
      Math.abs(deltaX) > 60 &&
      Math.abs(deltaX) > Math.abs(deltaY) * 1.4
    ) {
      if (deltaX < 0) {
        goToNextMonth();
      } else {
        goToPreviousMonth();
      }
    }
  };

  const isDayDetailOpenRef = useRef(isDayDetailOpen);
  isDayDetailOpenRef.current = isDayDetailOpen;
  const selectedDateStrRef = useRef(selectedDateStr);
  selectedDateStrRef.current = selectedDateStr;

  const handleSelectDateStr = useCallback(
    (clickedDateStr: string) => {
      hapticTap();
      if (isDayDetailOpenRef.current && clickedDateStr === selectedDateStrRef.current) {
        handleCloseDetail();
        return;
      }

      const date = parseISO(clickedDateStr);
      if (isNaN(date.getTime())) return;

      setSelectedDate(date);
      handleOpenDetail();

      const targetMonthKey = date.getFullYear() * 12 + date.getMonth();
      const currentMonth = months[currentMonthIndexRef.current] || baseMonth;
      const activeKey = currentMonth.getFullYear() * 12 + currentMonth.getMonth();

      if (targetMonthKey !== activeKey) {
        const targetIdx =
          PAST_MONTHS +
          (date.getFullYear() - baseMonth.getFullYear()) * 12 +
          (date.getMonth() - baseMonth.getMonth());
        if (targetIdx >= 0 && targetIdx < months.length) {
          requestAnimationFrame(() => {
            scrollToMonth(targetIdx, true);
          });
        }
      }
    },
    [baseMonth, handleCloseDetail, handleOpenDetail, months, scrollToMonth, setSelectedDate]
  );

  const handleGridClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-date]');
      const dateStr = target?.dataset.date;
      if (dateStr) {
        handleSelectDateStr(dateStr);
      }
    },
    [handleSelectDateStr]
  );

  const handleGridKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-date]');
      const dateStr = target?.dataset.date;
      if (dateStr) {
        e.preventDefault();
        handleSelectDateStr(dateStr);
      }
    },
    [handleSelectDateStr]
  );

  const handleSelectMonthFromPicker = useCallback(
    (targetIdx: number) => {
      if (targetIdx < 0 || targetIdx >= months.length) return;
      hapticSelection();
      setIsDayDetailOpen(false);
      setIsMonthPickerOpen(false);
      isProgrammaticScroll.current = true;
      requestAnimationFrame(() => {
        scrollToMonth(targetIdx, true);
      });
    },
    [months.length, scrollToMonth, setIsDayDetailOpen]
  );

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Memoized selected date details
  const selectedException = useMemo(
    () => exceptionsMap.get(selectedDateStr),
    [exceptionsMap, selectedDateStr]
  );

  const selectedShift = useMemo<ShiftDay | null>(() => {
    const baseSelectedShift =
      activeStartUtcMs !== null && resolvedCycle.length > 0
        ? getShiftForUtcDay(selectedUtcMs, resolvedCycle, activeStartUtcMs)
        : null;
    const selectedDutyShiftType =
      selectedException?.type === 'DUTY' && selectedException.shiftTypeId
        ? shiftTypesMap.get(selectedException.shiftTypeId)
        : undefined;
    return selectedDutyShiftType
      ? {
          dayIndex: baseSelectedShift?.dayIndex ?? 1,
          type: selectedDutyShiftType.type,
          name: selectedDutyShiftType.name,
          color: selectedDutyShiftType.color,
          startTime: selectedDutyShiftType.startTime,
          endTime: selectedDutyShiftType.endTime,
          icon: selectedDutyShiftType.icon,
          shiftTypeId: selectedDutyShiftType.id,
        }
      : baseSelectedShift;
  }, [activeStartUtcMs, resolvedCycle, selectedUtcMs, selectedException, shiftTypesMap]);

  const selectedHolidayDetail = useMemo(
    () => getHolidayDetailByDateStr(selectedDateStr),
    [selectedDateStr]
  );

  const selectedLeaveVisual = useMemo(
    () => previewDaysMap.get(selectedDateStr) || savedVacationsMap.get(selectedDateStr) || null,
    [previewDaysMap, savedVacationsMap, selectedDateStr]
  );

  const isSelectedRest =
    selectedException?.type === 'VACATION' ||
    Boolean(selectedLeaveVisual) ||
    selectedException?.type === 'SICK' ||
    selectedShift?.type === 'REST';

  const selectedVisualProps = useMemo(
    () =>
      selectedShift || selectedException || selectedLeaveVisual
        ? getShiftVisualProps(
            selectedException?.name || selectedShift?.name,
            selectedShift?.type,
            selectedException?.type || (selectedLeaveVisual ? 'VACATION' : undefined),
            isFlightDutyException(selectedException) ? 'Plane' : selectedShift?.icon,
            customVacationIcon,
            customSickIcon
          )
        : null,
    [selectedShift, selectedException, selectedLeaveVisual, customVacationIcon, customSickIcon]
  );

  const handleCloseThemeModal = useCallback(() => setIsThemeModalOpen(false), []);
  const handleCloseTeamSelector = useCallback(() => setIsTeamSelectorOpen(false), []);
  const handlePatternChanged = useCallback(
    (name: string) => {
      showToast(`${name} takvime uygulandı! 🎉`);
    },
    [showToast]
  );
  const handleReturnToHolidays = useCallback(() => {
    hapticTap();
    navigate('/holidays');
  }, [navigate]);

  // Quick action: Add/Remove single-day vacation, sick leave, excuse, special day, or shift swap/overtime
  const handleAddQuickException = useCallback(
    async (
      type: 'VACATION' | 'SICK' | 'OTHER' | 'EXCUSE' | 'DUTY',
      weight?: number,
      options?: { name?: string; shiftType?: ShiftType }
    ) => {
      try {
        let exName = customExcuseName || 'Mazeret İzni';
        let exColor = customExcuseColor;
        let shiftTypeId: string | undefined;

        if (type === 'VACATION') {
          exName = customVacationName;
          exColor = customVacationColor;
        } else if (type === 'SICK') {
          exName = customSickName;
          exColor = customSickColor;
        } else if (type === 'OTHER') {
          exName = (options?.name || '').trim() || 'Özel Gün';
          exColor = '#a855f7';
        } else if (type === 'DUTY' && options?.shiftType) {
          exName = options.shiftType.name;
          exColor = options.shiftType.color;
          shiftTypeId = options.shiftType.id;
        } else if (type === 'EXCUSE') {
          if (weight === 0.5) exName = `Yarım Gün ${customExcuseName || 'Mazeret'}`;
          else if (weight === 0.25) exName = `Saatlik ${customExcuseName || 'Mazeret'}`;
        }

        await putExceptionByDate({
          id: `ex-${selectedDateStr}`,
          date: selectedDateStr,
          type,
          name: exName,
          color: exColor,
          weight: weight || 1,
          ...(shiftTypeId ? { shiftTypeId } : {}),
        });
        triggerAutoSync();
        hapticSuccess();
        showToast(`${exName} takvime kaydedildi.`);
      } catch (err) {
        console.error(err);
      }
    },
    [
      customExcuseName,
      customExcuseColor,
      customVacationName,
      customVacationColor,
      customSickName,
      customSickColor,
      selectedDateStr,
      showToast,
    ]
  );

  const handleRemoveQuickException = useCallback(async () => {
    try {
      await db.exceptions.where('date').equals(selectedDateStr).delete();
      triggerAutoSync();
      hapticWarning();
      showToast('İstisna / İzin kaydı kaldırıldı.');
    } catch (err) {
      console.error(err);
    }
  }, [selectedDateStr, showToast]);

  const handleRemoveVacationBlock = useCallback(
    async (formalStartDateStr: string, formalEndDateStr: string) => {
      try {
        const interval = eachDayOfInterval({
          start: parseISO(formalStartDateStr),
          end: parseISO(formalEndDateStr),
        });
        await db.transaction('rw', db.exceptions, async () => {
          for (const d of interval) {
            await db.exceptions
              .where('date')
              .equals(formatToFullDateFast(d))
              .filter((e) => e.type === 'VACATION')
              .delete();
          }
        });
        triggerAutoSync();
        hapticWarning();
        showToast('İzin bloğu takvimden kaldırıldı.');
      } catch (err) {
        console.error(err);
      }
    },
    [showToast]
  );

  const handleSetShiftAlarm = useCallback(
    async (shiftName: string, startTime: string, endTime?: string) => {
      try {
        const result = await triggerShiftAlarm({
          dateStr: selectedDateStr,
          shiftName,
          startTime,
          endTime,
          leadMinutes: alarmLeadMinutes,
        });
        hapticSuccess();
        if (result.mode === 'native-clock') {
          showToast(
            result.isFutureBeyond24h
              ? `Saat uygulaması açıldı (${result.alarmTimeFormatted}); ileri tarih için günü onaylayın.`
              : `Saat uygulaması ${result.alarmTimeFormatted} için açıldı.`
          );
        } else {
          showToast(`Alarm hatırlatıcısı (${result.alarmTimeFormatted}) .ics olarak indirildi.`);
        }
      } catch (err: any) {
        console.error(err);
        showToast(err?.message || 'Alarm kurulamadı.');
      }
    },
    [selectedDateStr, alarmLeadMinutes, showToast]
  );

  const handleShareMonthSchedule = async () => {
    try {
      hapticTap();
      const monthStart = startOfMonth(currentVisibleMonth);
      const monthEnd = endOfMonth(currentVisibleMonth);
      const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
      const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
      const days = eachDayOfInterval({ start: gridStart, end: gridEnd });

      let workDays = 0;
      let restDays = 0;
      let leaveDays = 0;
      let holidayDays = 0;

      const cells: ShareMonthCell[] = days.map((d) => {
        const dStr = formatToFullDateFast(d);
        const inMonth = isSameMonth(d, currentVisibleMonth);
        const ex = exceptionsMap.get(dStr);
        const dayUtcMs = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
        const resolved =
          activeStartUtcMs !== null && resolvedCycle.length > 0
            ? getShiftForUtcDay(dayUtcMs, resolvedCycle, activeStartUtcMs)
            : null;
        const dutyType = ex?.type === 'DUTY' && ex.shiftTypeId ? shiftTypesMap.get(ex.shiftTypeId) : undefined;
        const holiday = getHolidayDetailByDateStr(dStr);
        const leaveVis = savedVacationsMap.get(dStr);
        const isVac = ex?.type === 'VACATION' || Boolean(leaveVis);
        const isHol = Boolean(holiday?.isOfficial);

        if (inMonth) {
          if (isHol) holidayDays++;
          if (ex?.type === 'VACATION' || ex?.type === 'SICK' || ex?.type === 'EXCUSE') {
            leaveDays++;
          } else if (
            ex?.type === 'DUTY' ||
            (ex?.type === 'OTHER' && resolved?.type === 'WORK') ||
            (!ex && resolved?.type === 'WORK')
          ) {
            workDays++;
          } else {
            restDays++;
          }
        }

        const label = isVac
          ? leaveVis?.role === 'PRECEDING_OFF' || leaveVis?.role === 'SUCCEEDING_OFF'
            ? 'Off'
            : leaveVis?.role === 'SUNDAY'
            ? 'Pazar'
            : 'İzin'
          : ex?.name || dutyType?.name || resolved?.name || (isHol ? 'Tatil' : '');

        const color = isVac
          ? customVacationColor
          : ex?.color || dutyType?.color || resolved?.color || (isHol ? customHolidayColor : '#64748b');

        const isRestCell =
          isVac ||
          ex?.type === 'SICK' ||
          ex?.type === 'EXCUSE' ||
          (ex?.type === 'DUTY'
            ? dutyType?.type === 'REST'
            : resolved?.type === 'REST');

        return {
          dateStr: dStr,
          dayNumber: d.getDate(),
          isCurrentMonth: inMonth,
          isToday: dStr === todayStr,
          label,
          color,
          isRest: isRestCell,
          isHoliday: isHol,
          isVacation: isVac,
        };
      });

      const title = format(currentVisibleMonth, 'LLLL yyyy', { locale: dateLocale });
      const teamLabel = currentPattern
        ? currentPattern.name.replace(/\s*\(HAT\)/gi, '').trim()
        : 'Vardiya Planı';
      const isDarkMode =
        theme === 'dark' ||
        (theme === 'system' &&
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-color-scheme: dark)').matches);

      const png = await generateMonthlySchedulePng({
        monthTitle: title,
        teamName: teamLabel,
        isDark: isDarkMode,
        cells,
        summary: { workDays, restDays, leaveDays, holidayDays },
      });

      await shareOrDownloadFile({
        filename: png.filename,
        mimeType: 'image/png',
        content: png.base64,
        isBase64: true,
        title: `${title} Vardiya Takvimi`,
      });
      showToast('Aylık vardiya kartı paylaşıma hazır.');
    } catch (err) {
      console.error(err);
      showToast('Vardiya kartı oluşturulamadı.');
    }
  };

  // Apply previewed leave opportunity or custom leave plan to Dexie DB
  const handleApplyPreviewLeave = async () => {
    if (!leavePreview) return;
    try {
      if (leavePreview.opportunity) {
        await applyLeaveOpportunityToCalendar(leavePreview.opportunity);
      } else {
        const sDate = parseISO(leavePreview.formalStartDateStr);
        const eDate = parseISO(leavePreview.formalEndDateStr);
        const interval = eachDayOfInterval({ start: sDate, end: eDate });

        await db.transaction('rw', db.exceptions, async () => {
          for (const d of interval) {
            const dStr = formatToFullDateFast(d);
            if (!isSunday(d) && !isOfficialHoliday(d)) {
              await db.exceptions.where('date').equals(dStr).delete();
              await db.exceptions.add({
                id: crypto.randomUUID(),
                date: dStr,
                type: 'VACATION',
                name: customVacationName,
                color: customVacationColor,
              });
            }
          }
        });
        triggerAutoSync();
      }

      clearLeavePreview();
      closeLeavePlanning();
      showToast(t('leave_applied_toast', 'İzin günleri takviminize işlendi! 🎉'));
    } catch (err) {
      console.error('Failed to apply leave preview:', err);
    }
  };

  const monthName = format(currentVisibleMonth, 'LLLL', { locale: dateLocale });
  const yearNumber = format(currentVisibleMonth, 'yyyy', { locale: dateLocale });
  const isThisCurrentMonth = currentMonthKey === todayMonthKey;
  const totalScrollHeight = containerHeight > 0 ? getRowTop(totalWeeks, containerHeight) : 0;

  const monthlySummary = useMemo(() => {
    const start = startOfMonth(currentVisibleMonth);
    const end = endOfMonth(currentVisibleMonth);
    const monthDays = eachDayOfInterval({ start, end });

    let workDays = 0;
    let restDays = 0;
    let leaveDays = 0;
    const holidays: { dateStr: string; label: string; isHalfDay?: boolean }[] = [];

    for (const d of monthDays) {
      const dStr = formatToFullDateFast(d);
      const ex = exceptionsMap.get(dStr);
      const dayUtcMs = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
      const resolved =
        activeStartUtcMs !== null && resolvedCycle.length > 0
          ? getShiftForUtcDay(dayUtcMs, resolvedCycle, activeStartUtcMs)
          : null;
      const dutyType =
        ex?.type === 'DUTY' && ex.shiftTypeId ? shiftTypesMap.get(ex.shiftTypeId) : undefined;
      const holiday = getHolidayDetailByDateStr(dStr);

      if (holiday?.isOfficial) {
        holidays.push({
          dateStr: dStr,
          label: `${format(d, 'd MMM', { locale: dateLocale })} • ${holiday.name}`,
          isHalfDay: holiday.isHalfDay,
        });
      }

      if (ex?.type === 'VACATION' || ex?.type === 'SICK' || ex?.type === 'EXCUSE') {
        leaveDays++;
      } else if (
        ex?.type === 'DUTY'
          ? dutyType?.type === 'WORK'
          : (ex?.type === 'OTHER' && resolved?.type === 'WORK') || (!ex && resolved?.type === 'WORK')
      ) {
        workDays++;
      } else {
        restDays++;
      }
    }

    return { workDays, restDays, leaveDays, holidays };
  }, [
    currentVisibleMonth,
    exceptionsMap,
    activeStartUtcMs,
    resolvedCycle,
    shiftTypesMap,
    dateLocale,
  ]);

  const gapClass =
    calendarTheme === 'seamless'
      ? 'gap-0 px-0 py-0'
      : calendarTheme === 'compact-bar'
      ? 'gap-1 px-1 pt-0.5 pb-1'
      : 'gap-1 sm:gap-1.5 px-1.5 pt-0.5 pb-1 sm:pb-1.5';

  return (
    <div className="pt-1.5 h-full flex flex-col lg:flex-row lg:gap-5 lg:px-4 lg:pt-2.5 select-none overflow-hidden relative pb-[var(--sab)]">
      {/* Left Column: Full Calendar Stream */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-[calc(0.75rem+var(--sat))] left-1/2 -translate-x-1/2 z-[70] bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 rounded-2xl shadow-xl border border-slate-800 dark:border-slate-200 flex items-center space-x-2 text-xs sm:text-sm font-bold animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Calendar Header with Navigation Controls (Left) & Action Group (Right) */}
      <div className="flex justify-between items-center mb-2 px-1.5 sm:px-3 shrink-0 gap-1">
        {/* Left Side: Month / Year Navigation */}
        <div className="flex items-center space-x-0.5 sm:space-x-1 min-w-0 flex-1">
          <button
            onClick={goToPreviousMonth}
            disabled={currentMonthIndex <= 0}
            className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-card/80 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-20 cursor-pointer touch-manipulation active:scale-90 transition-all shrink-0"
            aria-label="Önceki Ay"
            title="Önceki Ay"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setPickerYear(currentVisibleMonth.getFullYear());
              setIsMonthPickerOpen(true);
            }}
            className="flex items-baseline space-x-0.5 sm:space-x-1 px-0.5 sm:px-2 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer group select-none text-left touch-manipulation min-w-0"
            title="Hızlı Ay ve Yıl Seç"
            aria-label="Hızlı Ay ve Yıl Seç"
          >
            <h2 className="text-[15px] sm:text-2xl font-black capitalize tracking-tight text-slate-900 dark:text-slate-100 group-hover:text-primary-600 dark:group-hover:text-primary-400 truncate">
              {monthName}
            </h2>
            <span className="text-[10.5px] sm:text-base font-bold text-slate-400 dark:text-slate-500 group-hover:text-primary-500 shrink-0">
              {yearNumber}
            </span>
            <ChevronDown className="hidden min-[390px]:block w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 group-hover:text-primary-500 transition-transform opacity-70 shrink-0" />
          </button>

          <button
            onClick={goToNextMonth}
            disabled={currentMonthIndex >= months.length - 1}
            className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-card/80 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-20 cursor-pointer touch-manipulation active:scale-90 transition-all shrink-0"
            aria-label="Sonraki Ay"
            title="Sonraki Ay"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          {!isThisCurrentMonth && (
            <button
              type="button"
              onClick={goToToday}
              className="hidden sm:inline-flex ml-0.5 min-h-[38px] items-center px-2.5 py-1 rounded-xl bg-primary-500/12 hover:bg-primary-500/20 text-primary-600 dark:text-primary-400 border border-primary-500/25 text-[11px] font-black transition-all active:scale-95 cursor-pointer touch-manipulation shrink-0"
              title={t('go_to_today', 'Bugüne Git')}
            >
              Bugün
            </button>
          )}
        </div>

        {/* Right Side: Team / Pattern Selector & View Style Switcher */}
        <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0">
          {currentPattern ? (
            <button
              onClick={() => setIsTeamSelectorOpen(true)}
              className="min-h-[36px] sm:min-h-[40px] text-[11px] sm:text-xs font-black px-1.5 sm:px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-primary-50 dark:bg-slate-800 dark:hover:bg-primary-950/40 text-slate-700 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400 border border-slate-200/80 dark:border-slate-700/80 hover:border-primary-300 dark:hover:border-primary-700 transition-all flex items-center space-x-1 sm:space-x-1.5 shadow-2xs shrink-0 cursor-pointer active:scale-95 touch-manipulation"
              title="Aktif Ekip / Düzen Değiştir"
              aria-label="Aktif Ekip / Düzen Değiştir"
            >
              <Users className="w-3.5 h-3.5 text-primary-500 shrink-0" />
              <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-emerald-500 ring-2 sm:ring-[3px] ring-emerald-500/25 shrink-0" />
              <span className="max-w-[44px] sm:max-w-[120px] truncate">
                {currentPattern.name
                  .replace(/\s*\(HAT\)/gi, '')
                  .replace(/\s*ekibi/gi, '')
                  .replace(/\s*ekib[iİ]/gi, '')
                  .trim() || currentPattern.name}
              </span>
              <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
            </button>
          ) : (
            <button
              onClick={() => setIsTeamSelectorOpen(true)}
              className="min-h-[36px] sm:min-h-[40px] text-[11px] sm:text-xs font-black px-2 sm:px-2.5 py-1 rounded-xl bg-primary-600 hover:bg-primary-500 text-white border border-primary-500 shadow-sm shadow-primary-600/25 transition-all flex items-center space-x-1 shrink-0 cursor-pointer active:scale-95 touch-manipulation"
              title="Ekip / Düzen Seç"
              aria-label="Ekip / Düzen Seç"
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Ekip Seç</span>
            </button>
          )}

          {/* Share Monthly Schedule Card Button */}
          <button
            type="button"
            onClick={handleShareMonthSchedule}
            title="Aylık Vardiya Kartını Paylaş"
            aria-label="Aylık Vardiya Kartını Paylaş"
            className="min-w-[36px] min-h-[36px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center p-1.5 rounded-xl bg-card border border-slate-200/80 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-600 text-slate-700 dark:text-slate-200 hover:text-emerald-600 dark:hover:text-emerald-400 shadow-xs transition-all active:scale-95 cursor-pointer touch-manipulation shrink-0"
          >
            <Share2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </button>

          {/* UI Theme / View Style Switcher Button */}
          <button
            onClick={() => setIsThemeModalOpen(true)}
            title={t('calendar_view_options', 'Görünüm Seçenekleri')}
            className="min-w-[36px] min-h-[36px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center space-x-1.5 px-1.5 sm:px-2.5 py-1.5 rounded-xl bg-card border border-slate-200/80 dark:border-slate-800 hover:border-primary-400 dark:hover:border-primary-600 text-slate-700 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400 shadow-xs transition-all active:scale-95 text-xs font-extrabold group cursor-pointer touch-manipulation shrink-0"
          >
            <Palette className="w-4 h-4 text-primary-500 group-hover:rotate-12 transition-transform shrink-0" />
            <span className="hidden sm:inline">{t('calendar_view_button', 'Görünüm')}</span>
          </button>
        </div>
      </div>

      {/* Floating Leave Preview & Confirmation Dock */}
      {leavePreview && (
        <div
          style={{
            borderColor: customVacationColor,
            background: `linear-gradient(to right, ${customVacationColor}20, ${customVacationColor}10, ${customVacationColor}05)`,
            boxShadow: `0 10px 25px -5px ${customVacationColor}25`,
          }}
          className="mx-3 mb-2 p-2.5 sm:p-3 rounded-2xl border-2 shadow-lg flex flex-col sm:flex-row items-center justify-between gap-2.5 shrink-0 animate-in fade-in slide-in-from-top-2 duration-200"
        >
          <div className="flex items-center space-x-2.5 min-w-0 w-full sm:w-auto">
            <div
              style={{ backgroundColor: customVacationColor }}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl text-white flex items-center justify-center font-black shadow-xs shrink-0 text-sm sm:text-base"
            >
              <ShiftIcon icon={customVacationIcon} className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center space-x-2">
                <span
                  style={{ color: customVacationColor }}
                  className="text-[10.5px] sm:text-xs font-black uppercase tracking-wider truncate"
                >
                  {leavePreview.title || customVacationName}
                </span>
                <span
                  style={{
                    backgroundColor: `${customVacationColor}25`,
                    color: customVacationColor,
                  }}
                  className="text-[10px] font-black px-2 py-0.2 rounded-full whitespace-nowrap"
                >
                  {leavePreview.totalVacationDays} Gün Tatil • {leavePreview.leaveDaysSpent} Gün İzin
                </span>
              </div>
              <div className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                {format(parseISO(leavePreview.startDateStr), 'd MMMM', { locale: dateLocale })} -{' '}
                {format(parseISO(leavePreview.endDateStr), 'd MMMM yyyy', { locale: dateLocale })}
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-2 w-full sm:w-auto justify-end shrink-0">
            {isLeavePlanningOpen && (
              <button
                onClick={restoreLeavePlanning}
                className="flex-1 sm:flex-initial px-3.5 py-1.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-black shadow-md shadow-primary-600/20 active:scale-95 transition-all flex items-center justify-center space-x-1.5 cursor-pointer touch-manipulation"
              >
                <ChevronLeft className="w-4 h-4 -ml-0.5" />
                <span>Listeye Dön</span>
              </button>
            )}

            <button
              onClick={handleApplyPreviewLeave}
              className="flex-1 sm:flex-initial px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-md shadow-emerald-500/20 active:scale-95 transition-all flex items-center justify-center space-x-1.5 cursor-pointer touch-manipulation"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Takvime Kaydet</span>
            </button>

            <button
              onClick={() => {
                clearLeavePreview();
                if (isLeavePlanningOpen) {
                  closeLeavePlanning();
                }
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold transition-all active:scale-95 cursor-pointer touch-manipulation flex items-center justify-center space-x-1"
              title="Planlamayı İptal Et"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">İptal</span>
            </button>
          </div>
        </div>
      )}

      {/* Floating Holiday Highlight Dock with Back Button */}
      {holidayHighlight && !leavePreview && (
        <div
          style={{
            borderColor: holidayHighlight.type === 'school' ? '#0284c7' : '#e11d48',
            background:
              holidayHighlight.type === 'school'
                ? 'linear-gradient(to right, rgba(2, 132, 199, 0.16), rgba(2, 132, 199, 0.05), transparent)'
                : 'linear-gradient(to right, rgba(225, 29, 72, 0.16), rgba(225, 29, 72, 0.05), transparent)',
            boxShadow:
              holidayHighlight.type === 'school'
                ? '0 10px 25px -5px rgba(2, 132, 199, 0.25)'
                : '0 10px 25px -5px rgba(225, 29, 72, 0.25)',
          }}
          className="mx-3 mb-2 p-2.5 sm:p-3 rounded-2xl border-2 shadow-lg flex items-center justify-between gap-2.5 shrink-0 animate-in fade-in slide-in-from-top-2 duration-200"
        >
          <div
            className="flex items-center space-x-2.5 min-w-0 flex-1 cursor-pointer"
            onClick={() => {
              setSelectedDate(parseISO(holidayHighlight.dateStr));
              setIsDayDetailOpen(true);
            }}
          >
            <div
              style={{
                backgroundColor: holidayHighlight.type === 'school' ? '#0284c7' : '#e11d48',
              }}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl text-white flex items-center justify-center font-black shadow-xs shrink-0 text-sm"
            >
              {holidayHighlight.type === 'school' ? (
                <School className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
              ) : (
                <CalendarHeart className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center space-x-1.5 flex-wrap">
                <span
                  style={{
                    color: holidayHighlight.type === 'school' ? '#0284c7' : '#e11d48',
                  }}
                  className="text-[10.5px] sm:text-xs font-black uppercase tracking-wider truncate"
                >
                  {holidayHighlight.name}
                </span>
                {holidayHighlight.daysCount && holidayHighlight.daysCount > 1 ? (
                  <span className="text-[9.5px] font-black px-1.5 py-0.2 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    {holidayHighlight.daysCount} Gün
                  </span>
                ) : holidayHighlight.isHalfDay ? (
                  <span className="text-[9.5px] font-black px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300">
                    Yarım Gün
                  </span>
                ) : null}
              </div>
              <div className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                {holidayHighlight.dates.length > 1 && holidayHighlight.endDateStr
                  ? `${format(parseISO(holidayHighlight.dateStr), 'd MMMM', { locale: dateLocale })} - ${format(
                      parseISO(holidayHighlight.endDateStr),
                      'd MMMM yyyy',
                      { locale: dateLocale }
                    )}`
                  : holidayHighlight.dates.length > 1
                  ? `${format(parseISO(holidayHighlight.dates[0]), 'd MMMM', { locale: dateLocale })} - ${format(
                      parseISO(holidayHighlight.dates[holidayHighlight.dates.length - 1]),
                      'd MMMM yyyy',
                      { locale: dateLocale }
                    )}`
                  : format(parseISO(holidayHighlight.dateStr), 'd MMMM yyyy, EEEE', { locale: dateLocale })}
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 shrink-0">
            <button
              onClick={() => {
                hapticTap();
                navigate('/holidays');
              }}
              className="px-3 sm:px-3.5 py-1.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-black shadow-md shadow-primary-600/20 active:scale-95 transition-all flex items-center space-x-1 cursor-pointer touch-manipulation"
            >
              <ChevronLeft className="w-4 h-4 -ml-0.5" />
              <span>Tatillere Dön</span>
            </button>
            <button
              onClick={() => {
                hapticTap();
                clearHolidayHighlight();
              }}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-all cursor-pointer"
              title="Vurgulamayı Kaldır"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Continuing Leave Planning Session Banner (when minimized without active preview) */}
      {!leavePreview && isLeavePlanningOpen && isLeavePlanningMinimized && (
        <div className="mx-3 mb-2 p-2.5 sm:p-3 rounded-2xl bg-amber-500/15 border-2 border-amber-500/40 shadow-md flex items-center justify-between gap-2.5 shrink-0 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-black shrink-0 text-xs">
              🌴
            </div>
            <div className="min-w-0">
              <span className="text-xs font-black text-slate-900 dark:text-white block truncate">
                İzin Planlaması Devam Ediyor
              </span>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block truncate">
                Kaldığınız yerden devam etmek için listeye dönün
              </span>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 shrink-0">
            <button
              onClick={restoreLeavePlanning}
              className="px-3.5 py-1.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-black shadow-md shadow-primary-500/20 active:scale-95 transition-all flex items-center space-x-1 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Listeye Dön</span>
            </button>
            <button
              onClick={closeLeavePlanning}
              className="p-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-all cursor-pointer"
              title="Planlamayı İptal Et"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Informational Banner if No Active Pattern is Selected */}
      {!isLoadingData && !currentPattern && (
        <div className="mx-3 mb-2 px-3.5 py-2 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2.5 shadow-2xs shrink-0 animate-in fade-in slide-in-from-top-1 duration-200">
          <div className="flex items-center space-x-2.5 min-w-0">
            <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="text-[11.5px] font-bold text-amber-900 dark:text-amber-200 truncate">
              Vardiyaları görmek için bir düzen seçin
            </span>
          </div>
          <Link
            to="/patterns"
            className="text-xs font-black px-3 py-1 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white shadow-xs transition-all shrink-0 touch-manipulation"
          >
            Düzen Seç →
          </Link>
        </div>
      )}

      {/* Weekday Labels (Fixed Header) */}
      <div
        className={`grid grid-cols-7 border-y border-slate-200/80 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/50 shrink-0 ${
          calendarTheme === 'seamless'
            ? 'gap-0 px-0'
            : calendarTheme === 'compact-bar'
            ? 'gap-1 px-1 py-0.5'
            : 'gap-1 sm:gap-1.5 px-1.5 py-0.5'
        } touch-none`}
      >
        {(i18n.language.startsWith('tr')
          ? ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']
          : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
        ).map((day, i) => (
          <div
            key={i}
            className={`text-center text-[11px] uppercase font-bold py-1.5 ${
              calendarTheme === 'seamless'
                ? 'border-r last:border-r-0 border-slate-200/60 dark:border-slate-800/60'
                : ''
            } ${
              i >= 5
                ? 'text-slate-400 dark:text-slate-500'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {day}
          </div>
        ))}
      </div>

      {/* Fixed-Grid Virtualized Week Stream (97 permanent snap sentinels + ~22 mounted rows) */}
      <div
        ref={containerRef}
        onClick={handleGridClick}
        onKeyDown={handleGridKeyDown}
        onTouchStart={handleCalendarTouchStart}
        onTouchEnd={handleCalendarTouchEnd}
        onTouchCancel={handleCalendarTouchCancel}
        className={`relative flex-1 min-h-[280px] overflow-y-auto snap-y snap-mandatory overscroll-y-none touch-pan-y gpu-scroll-container ${
          calendarTheme === 'seamless'
            ? 'border-b border-l border-slate-200/70 dark:border-slate-800/70'
            : 'border-b border-slate-200/70 dark:border-slate-800/70'
        }`}
        style={{
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
          overscrollBehaviorY: 'none',
        }}
      >
        <div
          className="relative w-full shrink-0"
          style={containerHeight > 0 ? { height: totalScrollHeight } : undefined}
        >
          {containerHeight > 0 &&
            monthWeekAnchors.map(({ monthIdx, weekIdx }) => (
              <div
                key={`anchor-${monthIdx}`}
                data-month-anchor={monthIdx}
                aria-hidden="true"
                className="absolute left-0 right-0 pointer-events-none snap-start snap-always"
                style={{ top: getRowTop(weekIdx, containerHeight), height: 1 }}
              />
            ))}

          {containerHeight > 0 &&
            visibleWeeksData.map(({ wIdx, key, days }) => (
            <WeekRow
              key={key}
              week={days}
              top={getRowTop(wIdx, containerHeight)}
              height={getRowHeight(wIdx, containerHeight)}
              isPositioned={true}
              gapClass={gapClass}
              selectedDateStr={selectedDateStr}
              todayStr={todayStr}
              currentMonthKey={currentMonthKey}
              calendarTheme={calendarTheme}
              shiftDisplayMode={shiftDisplayMode}
              customVacationColor={customVacationColor}
              customVacationIcon={customVacationIcon}
              customVacationName={customVacationName}
              customHolidayColor={customHolidayColor}
              customHolidayIcon={customHolidayIcon}
              customHolidayName={customHolidayName}
              isLoadingData={isLoadingData}
              holidayHighlightSet={holidayHighlightSet}
              holidayHighlightDateStr={holidayHighlightDateStr}
              holidayHighlightType={holidayHighlightType}
              holidayHighlightIsRange={holidayHighlightIsRange}
            />
          ))}
        </div>
      </div>

      {/* Bottom Detail Card: Selected Day Shift & Holiday Detail (Mobile/Tablet Overlay) */}
      <div className="lg:hidden">
        <SelectedDayDetailCard
          selectedDate={selectedDate}
          selectedDateStr={selectedDateStr}
          todayStr={todayStr}
          selectedShift={selectedShift}
          selectedException={selectedException}
          selectedHolidayDetail={selectedHolidayDetail}
          selectedVisualProps={selectedVisualProps}
          isSelectedRest={isSelectedRest}
          leaveVisual={selectedLeaveVisual}
          customVacationColor={customVacationColor}
          customVacationIcon={customVacationIcon}
          customVacationName={customVacationName}
          customHolidayColor={customHolidayColor}
          customHolidayIcon={customHolidayIcon}
          customSickIcon={customSickIcon}
          customExcuseIcon={customExcuseIcon}
          workShiftTypes={workShiftTypes}
          alarmLeadMinutes={alarmLeadMinutes}
          isOpen={isDayDetailOpen}
          variant="overlay"
          dateLocale={dateLocale}
          t={t}
          holidayHighlight={holidayHighlight}
          onReturnToHolidays={handleReturnToHolidays}
          onClose={handleCloseDetail}
          onGoToToday={goToToday}
          onAddQuickException={handleAddQuickException}
          onRemoveQuickException={handleRemoveQuickException}
          onRemoveVacationBlock={handleRemoveVacationBlock}
          onSetShiftAlarm={handleSetShiftAlarm}
          onOpenFlightDuty={openFlightDutyModal}
        />
      </div>

      {/* Floating Jump-To-Today Action Pill */}
      <AnimatePresence>
        {!isThisCurrentMonth && (
          <motion.button
            key="floating-today-btn"
            initial={{ opacity: 0, y: 24, scale: 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.88 }}
            transition={{ type: 'spring', damping: 25, stiffness: 350 }}
            whileTap={{ scale: 0.94 }}
            onClick={goToToday}
            className={`${
              isDayDetailOpen ? 'hidden lg:flex' : 'flex'
            } fixed bottom-[calc(0.85rem+var(--sab))] left-3.5 sm:left-1/2 sm:-translate-x-1/2 lg:absolute lg:bottom-4 z-35 min-h-[46px] items-center space-x-2 px-4 py-2 rounded-full bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xl shadow-slate-950/30 dark:shadow-black/50 border border-white/15 dark:border-slate-300 cursor-pointer touch-manipulation select-none active:scale-95 hover:bg-slate-800 dark:hover:bg-white transition-all group`}
            title={t('return_to_today', 'Bugüne Dön')}
            aria-label={t('return_to_today', 'Bugüne Dön')}
          >
            <div className="w-5 h-5 rounded-full bg-primary-500/20 dark:bg-primary-500/25 flex items-center justify-center text-primary-400 dark:text-primary-600 group-hover:scale-110 transition-transform">
              <CalendarDays className="w-3.5 h-3.5" />
            </div>
            <span className="text-xs font-black tracking-wide whitespace-nowrap">
              {t('return_to_today', 'Bugüne Dön')}
            </span>
          </motion.button>
        )}
      </AnimatePresence>
      </div>

      {/* Right Column: Desktop Pinned Day Detail & Monthly Summary */}
      <aside className="hidden lg:flex lg:w-[340px] xl:w-[360px] shrink-0 flex-col gap-3.5 overflow-y-auto pb-3">
        <SelectedDayDetailCard
          selectedDate={selectedDate}
          selectedDateStr={selectedDateStr}
          todayStr={todayStr}
          selectedShift={selectedShift}
          selectedException={selectedException}
          selectedHolidayDetail={selectedHolidayDetail}
          selectedVisualProps={selectedVisualProps}
          isSelectedRest={isSelectedRest}
          leaveVisual={selectedLeaveVisual}
          customVacationColor={customVacationColor}
          customVacationIcon={customVacationIcon}
          customVacationName={customVacationName}
          customHolidayColor={customHolidayColor}
          customHolidayIcon={customHolidayIcon}
          customSickIcon={customSickIcon}
          customExcuseIcon={customExcuseIcon}
          workShiftTypes={workShiftTypes}
          alarmLeadMinutes={alarmLeadMinutes}
          isOpen={true}
          variant="sidebar"
          dateLocale={dateLocale}
          t={t}
          holidayHighlight={holidayHighlight}
          onReturnToHolidays={handleReturnToHolidays}
          onClose={handleCloseDetail}
          onGoToToday={goToToday}
          onAddQuickException={handleAddQuickException}
          onRemoveQuickException={handleRemoveQuickException}
          onRemoveVacationBlock={handleRemoveVacationBlock}
          onSetShiftAlarm={handleSetShiftAlarm}
          onOpenFlightDuty={openFlightDutyModal}
        />

        <div className="bg-card dark:bg-slate-900 rounded-3xl p-4 border border-slate-200/90 dark:border-slate-800 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 capitalize">
              {monthName} {yearNumber} Özeti
            </h3>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              {monthlySummary.workDays + monthlySummary.restDays + monthlySummary.leaveDays} Gün
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl p-2.5 bg-blue-500/10 border border-blue-500/20 text-center">
              <div className="text-lg font-black text-blue-600 dark:text-blue-400 leading-tight">
                {monthlySummary.workDays}
              </div>
              <div className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                Çalışma
              </div>
            </div>
            <div className="rounded-2xl p-2.5 bg-emerald-500/10 border border-emerald-500/20 text-center">
              <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 leading-tight">
                {monthlySummary.restDays}
              </div>
              <div className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                Off
              </div>
            </div>
            <div className="rounded-2xl p-2.5 bg-amber-500/10 border border-amber-500/20 text-center">
              <div className="text-lg font-black text-amber-600 dark:text-amber-400 leading-tight">
                {monthlySummary.leaveDays}
              </div>
              <div className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                İzin/Rapor
              </div>
            </div>
          </div>

          {monthlySummary.holidays.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="text-[10.5px] font-black uppercase tracking-wider text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                <CalendarHeart className="w-3.5 h-3.5" />
                <span>Bu Ayki Resmi Tatiller</span>
              </div>
              <ul className="space-y-1">
                {monthlySummary.holidays.map((h) => (
                  <li
                    key={h.dateStr}
                    className="text-xs font-semibold text-slate-700 dark:text-slate-300 bg-rose-500/8 dark:bg-rose-500/10 border border-rose-500/20 rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{h.label}</span>
                    {h.isHalfDay && (
                      <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 shrink-0">
                        Yarım
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </aside>

      {/* Quick Month & Year Picker Modal */}
      {isMonthPickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center pt-[calc(var(--sat)+1rem)] pb-[calc(var(--sab)+1rem)] px-3 bg-slate-950/65 dark:bg-black/75 animate-in fade-in duration-150 overflow-y-auto">
          <div
            className="fixed inset-0"
            onClick={handleCloseMonthPicker}
            aria-hidden="true"
          />
          <div
            className="relative bg-card dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700/85 dark:ring-1 dark:ring-white/8 rounded-3xl p-4 sm:p-5 w-full max-w-sm shadow-2xl z-10 space-y-3.5 my-auto"
            role="dialog"
            aria-modal="true"
            aria-label="Ay ve Yıl Seçimi"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center space-x-2">
                <CalendarIcon className="w-4 h-4 text-primary-500" />
                <span className="font-extrabold text-sm text-slate-900 dark:text-slate-100">
                  Ay ve Yıl Seçimi
                </span>
              </div>
              <div className="flex items-center space-x-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsMonthPickerOpen(false);
                    goToToday();
                  }}
                  className="px-2.5 py-1 rounded-xl text-xs font-black bg-primary-500/10 text-primary-600 dark:text-primary-400 hover:bg-primary-500/20 active:scale-95 transition-all cursor-pointer touch-manipulation"
                >
                  {t('go_to_today', 'Bugün')}
                </button>
                <button
                  type="button"
                  onClick={() => setIsMonthPickerOpen(false)}
                  className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  aria-label="Kapat"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Year Selector */}
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500 block mb-1.5 px-0.5">
                Yıl
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {availableYears.map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => {
                      hapticTap();
                      setPickerYear(yr);
                    }}
                    className={`py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                      pickerYear === yr
                        ? 'bg-primary-600 text-white shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {yr}
                  </button>
                ))}
              </div>
            </div>

            {/* Month Grid (12 Months) */}
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500 block mb-1.5 px-0.5">
                Ay ({pickerYear})
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {monthPickerNames.map((name, idx) => {
                  const targetIdx = months.findIndex(
                    (m) => m.getFullYear() === pickerYear && m.getMonth() === idx
                  );
                  const isAvailable = targetIdx !== -1;
                  const isCurrent =
                    currentVisibleMonth.getFullYear() === pickerYear &&
                    currentVisibleMonth.getMonth() === idx;

                  return (
                    <button
                      key={name}
                      type="button"
                      disabled={!isAvailable}
                      onClick={() => handleSelectMonthFromPicker(targetIdx)}
                      className={`py-2 px-1 rounded-xl text-xs font-bold transition-all text-center capitalize ${
                        !isAvailable
                          ? 'opacity-25 cursor-not-allowed bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-600'
                          : isCurrent
                          ? 'bg-primary-600 text-white font-black shadow-xs ring-2 ring-primary-400/40 cursor-pointer'
                          : 'bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-900 cursor-pointer'
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Calendar Theme Customizer Modal (lazy-mounted) */}
      {isThemeModalOpen && (
        <Suspense fallback={null}>
          <CalendarThemeModal
            isOpen={isThemeModalOpen}
            onClose={handleCloseThemeModal}
          />
        </Suspense>
      )}

      {isTeamSelectorOpen && (
        <Suspense fallback={null}>
          <QuickTeamSelectorSheet
            isOpen={isTeamSelectorOpen}
            onClose={handleCloseTeamSelector}
            onPatternChanged={handlePatternChanged}
          />
        </Suspense>
      )}
    </div>
  );
};

export default CalendarPage;



