import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useShallow } from 'zustand/react/shallow';
import { db, type ShiftException } from '../db/db';
import { useAppStore } from '../store/useAppStore';
import { calculateLeaveBalances } from '../utils/leaveBalances';
import { CalendarCheck, Palmtree, Info } from 'lucide-react';
import { format } from 'date-fns';
import { tr } from 'date-fns/locale';
import { Link } from 'react-router-dom';

const EMPTY_EXCEPTIONS: ShiftException[] = [];

interface LeaveBalancesSummaryProps {
  targetYear?: number;
  exceptions?: ShiftException[];
}

export function LeaveBalancesSummary({
  targetYear,
  exceptions: propExceptions,
}: LeaveBalancesSummaryProps = {}) {
  const hasPropExceptions = propExceptions !== undefined;
  const liveExceptions = useLiveQuery(
    () => (hasPropExceptions ? EMPTY_EXCEPTIONS : db.exceptions.toArray()),
    [hasPropExceptions]
  );
  const exceptions = propExceptions ?? liveExceptions ?? EMPTY_EXCEPTIONS;
  const { employmentStartDate, annualLeaveEntitlement } = useAppStore(
    useShallow((s) => ({
      employmentStartDate: s.employmentStartDate,
      annualLeaveEntitlement: s.annualLeaveEntitlement,
    }))
  );

  const balances = useMemo(
    () =>
      calculateLeaveBalances(
        exceptions,
        employmentStartDate,
        annualLeaveEntitlement,
        targetYear
      ),
    [exceptions, employmentStartDate, annualLeaveEntitlement, targetYear]
  );

  return (
    <div className="bg-card border border-slate-200/80 dark:border-slate-800 rounded-xl px-2.5 py-1.5 mb-2.5 shadow-2xs flex flex-col gap-1 text-xs animate-in fade-in">
      {/* Balances */}
      <div className="grid grid-cols-2 gap-2 flex-1 min-w-0">
        {/* Mazeret */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center gap-x-1 gap-y-0.5 min-w-0 pr-1 border-r border-slate-200 dark:border-slate-700/60">
          <div className="flex items-center gap-1">
            <div className="w-5 h-5 rounded-md bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <CalendarCheck className="w-3 h-3" />
            </div>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Mazeret</span>
          </div>
          <div className="flex items-baseline gap-1 pl-6 sm:pl-0">
            <span className="text-xs font-black text-slate-900 dark:text-slate-100 leading-none">{balances.remainingExcuse}</span>
            <span className="text-[10px] font-semibold text-slate-400 leading-none">/7 Hak</span>
            <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">({balances.usedExcuse} kul.)</span>
          </div>
        </div>

        {/* Senelik */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center gap-x-1 gap-y-0.5 min-w-0">
          <div className="flex items-center gap-1">
            <div className="w-5 h-5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Palmtree className="w-3 h-3" />
            </div>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Senelik</span>
          </div>
          <div className="flex items-baseline gap-1 pl-6 sm:pl-0">
            <span className="text-xs font-black text-slate-900 dark:text-slate-100 leading-none">{balances.remainingVacation}</span>
            <span className="text-[10px] font-semibold text-slate-400 leading-none">/{annualLeaveEntitlement} Gün</span>
            <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">({balances.usedVacation} kul.)</span>
          </div>
        </div>
      </div>

      {/* Period Info (Centered) */}
      <div className="text-[10px] text-slate-400 dark:text-slate-500 font-medium flex items-center justify-center gap-1 pt-1 border-t border-slate-100 dark:border-slate-800/60 w-full text-center">
        {!balances.hasEmploymentDate ? (
          <Link
            to="/settings"
            className="text-amber-600 hover:text-amber-700 dark:text-amber-500 dark:hover:text-amber-400 font-semibold flex items-center gap-1 hover:underline transition-colors cursor-pointer"
            title="İşe giriş tarihinizi Ayarlar sayfasından belirleyin"
          >
            <Info className="w-3 h-3 shrink-0" />
            <span>İşe giriş tarihi girin →</span>
          </Link>
        ) : (
          <span>{format(balances.periodStart, 'd MMM yy', {locale: tr})} - {format(balances.periodEnd, 'd MMM yy', {locale: tr})}</span>
        )}
      </div>
    </div>
  );
}

