import React, { useState, useMemo, useEffect } from 'react';
import { format, parseISO, differenceInCalendarDays } from 'date-fns';
import { tr } from 'date-fns/locale';
import { Plane, X, Calendar, CheckCircle2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import {
  applyFlightDutyToCalendar,
  computeFlightDutyEndDate,
  FLIGHT_DUTY_DEFAULT_NAME,
  type FlightDutyDuration,
} from '../utils/leavePlanner';
import { formatToFullDateFast } from '../utils/holidays';
import { useModalKeyboard } from '../utils/backButton';

export const FlightDutyModal: React.FC = () => {
  const {
    isFlightDutyModalOpen,
    flightDutyInitialDate,
    closeFlightDutyModal,
    showGlobalToast,
  } = useAppStore(
    useShallow((s) => ({
      isFlightDutyModalOpen: s.isFlightDutyModalOpen,
      flightDutyInitialDate: s.flightDutyInitialDate,
      closeFlightDutyModal: s.closeFlightDutyModal,
      showGlobalToast: s.showGlobalToast,
    }))
  );

  const [duration, setDuration] = useState<FlightDutyDuration>('15D');
  const [startDateStr, setStartDateStr] = useState<string>(() =>
    formatToFullDateFast(new Date())
  );
  const [endDateStr, setEndDateStr] = useState<string>(() =>
    computeFlightDutyEndDate(formatToFullDateFast(new Date()), '15D')
  );
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isFlightDutyModalOpen) return;
    const baseDate = flightDutyInitialDate || formatToFullDateFast(new Date());
    setDuration('15D');
    setStartDateStr(baseDate);
    setEndDateStr(computeFlightDutyEndDate(baseDate, '15D'));
    setNote('');
    setError(null);
  }, [isFlightDutyModalOpen, flightDutyInitialDate]);

  useModalKeyboard(isFlightDutyModalOpen, closeFlightDutyModal);

  const handleDurationChange = (next: FlightDutyDuration) => {
    setDuration(next);
    setError(null);
    if (next !== 'CUSTOM' && startDateStr) {
      setEndDateStr(computeFlightDutyEndDate(startDateStr, next));
    }
  };

  const handleStartChange = (nextStart: string) => {
    setStartDateStr(nextStart);
    setError(null);
    if (duration !== 'CUSTOM' && nextStart) {
      setEndDateStr(computeFlightDutyEndDate(nextStart, duration));
    } else if (nextStart && endDateStr && endDateStr < nextStart) {
      setEndDateStr(nextStart);
    }
  };

  const handleEndChange = (nextEnd: string) => {
    setEndDateStr(nextEnd);
    setDuration('CUSTOM');
    setError(null);
  };

  const summary = useMemo(() => {
    if (!startDateStr || !endDateStr) return null;
    try {
      const start = parseISO(startDateStr);
      const end = parseISO(endDateStr);
      if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return null;
      const days = differenceInCalendarDays(end, start) + 1;
      return {
        days,
        label: `${format(start, 'd MMM', { locale: tr })} – ${format(end, 'd MMM yyyy', { locale: tr })}`,
      };
    } catch {
      return null;
    }
  }, [startDateStr, endDateStr]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!summary) {
      setError('Lütfen geçerli bir başlangıç ve bitiş tarihi seçin.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const count = await applyFlightDutyToCalendar(
        startDateStr,
        endDateStr,
        note.trim() || FLIGHT_DUTY_DEFAULT_NAME
      );
      showGlobalToast(`Uçuş görevi (${count} gün) takvime eklendi.`);
      closeFlightDutyModal();
    } catch (err) {
      console.error(err);
      setError('Kayıt sırasında bir hata oluştu.');
    } finally {
      setSaving(false);
    }
  };

  if (!isFlightDutyModalOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 dark:bg-black/80 flex items-center justify-center pt-[calc(var(--sat)+0.75rem)] pb-[calc(var(--sab)+0.75rem)] px-3 overflow-y-auto animate-in fade-in duration-200">
      <form
        onSubmit={handleSave}
        role="dialog"
        aria-modal="true"
        aria-labelledby="flight-duty-modal-title"
        className="bg-white dark:bg-slate-950 w-full max-w-md rounded-3xl border-2 border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col my-auto"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Plane className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="flight-duty-modal-title"
                className="text-sm sm:text-base font-black text-slate-900 dark:text-white leading-tight"
              >
                Uçuş Görevi Ekle
              </h2>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                15 gün, 1 ay veya özel tarih aralığı
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeFlightDutyModal}
            className="p-1.5 rounded-xl hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
            aria-label="Kapat"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4">
          {/* Duration Segmented Pills */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Görev Süresi
            </label>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-slate-900 p-1 rounded-2xl border border-slate-200/80 dark:border-slate-800">
              {(
                [
                  { id: '15D', label: '15 Gün' },
                  { id: '1M', label: '1 Ay' },
                  { id: 'CUSTOM', label: 'Özel Aralık' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleDurationChange(opt.id)}
                  className={`py-2 px-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    duration === opt.id
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Date Pickers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="flight-duty-start"
                className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1"
              >
                <Calendar className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>Başlangıç Tarihi</span>
              </label>
              <input
                id="flight-duty-start"
                type="date"
                value={startDateStr}
                onChange={(e) => handleStartChange(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="flight-duty-end"
                className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1"
              >
                <Calendar className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>Bitiş Tarihi</span>
              </label>
              <input
                id="flight-duty-end"
                type="date"
                value={endDateStr}
                min={startDateStr || undefined}
                onChange={(e) => handleEndChange(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          </div>

          {/* Optional Note */}
          <div className="space-y-1">
            <label
              htmlFor="flight-duty-note"
              className="text-xs font-bold text-slate-700 dark:text-slate-300"
            >
              Görev Adı / Not <span className="text-slate-400 font-medium">(opsiyonel)</span>
            </label>
            <input
              id="flight-duty-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={FLIGHT_DUTY_DEFAULT_NAME}
              maxLength={40}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          {/* Summary Box */}
          {summary && (
            <div className="p-3 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-sky-700 dark:text-sky-300">
                  Seçili Aralık
                </p>
                <p className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate">
                  {summary.label}
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-xl bg-sky-600 text-white text-xs font-black shrink-0">
                {summary.days} Gün
              </span>
            </div>
          )}

          {error && (
            <p className="text-xs font-bold text-rose-600 dark:text-rose-400">{error}</p>
          )}

          {/* Actions */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={closeFlightDutyModal}
              className="py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-extrabold transition-colors cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={saving || !summary}
              className="py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold shadow-xs flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{saving ? 'Kaydediliyor...' : 'Takvime Kaydet'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
