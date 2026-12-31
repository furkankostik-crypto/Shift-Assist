import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Trash2 } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useModalKeyboard } from '../utils/backButton';

export const ConfirmDialog: React.FC = () => {
  const confirmDialog = useAppStore((s) => s.confirmDialog);
  const resolveConfirm = useAppStore((s) => s.resolveConfirm);

  useModalKeyboard(Boolean(confirmDialog), () => resolveConfirm(false));

  const isDanger = (confirmDialog?.variant ?? 'danger') === 'danger';

  return (
    <AnimatePresence>
      {confirmDialog && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-3 sm:p-4 pb-[calc(0.75rem+var(--sab))] pt-[calc(0.75rem+var(--sat))]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => resolveConfirm(false)}
            className="fixed inset-0 bg-slate-950/65 dark:bg-black/75 backdrop-blur-xs"
            aria-hidden="true"
          />

          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            aria-describedby="confirm-dialog-desc"
            initial={{ opacity: 0, y: 28, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.96 }}
            transition={{ type: 'spring', damping: 26, stiffness: 360 }}
            className="relative z-10 w-full max-w-sm bg-card dark:bg-slate-900 border border-slate-200 dark:border-slate-700/85 rounded-3xl p-4 sm:p-5 shadow-2xl text-foreground"
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3.5 sm:hidden" />

            <div className="flex items-center gap-3 mb-3">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                  isDanger
                    ? 'bg-rose-500/15 border-rose-500/30 text-rose-600 dark:text-rose-400'
                    : 'bg-primary-500/15 border-primary-500/30 text-primary-600 dark:text-primary-400'
                }`}
              >
                {isDanger ? <Trash2 className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <h2
                  id="confirm-dialog-title"
                  className="text-base sm:text-[17px] font-black text-slate-900 dark:text-slate-100 leading-tight"
                >
                  {confirmDialog.title}
                </h2>
                {confirmDialog.subtitle && (
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {confirmDialog.subtitle}
                  </p>
                )}
              </div>
            </div>

            <div
              id="confirm-dialog-desc"
              className="rounded-2xl bg-slate-50 dark:bg-slate-800/75 border border-slate-200/80 dark:border-slate-700/80 px-3.5 py-3 text-xs sm:text-[13px] font-medium text-slate-700 dark:text-slate-200 leading-relaxed mb-4 whitespace-pre-line"
            >
              {confirmDialog.message}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => resolveConfirm(false)}
                className="min-h-[46px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-extrabold text-sm transition-colors cursor-pointer active:scale-[0.98]"
              >
                {confirmDialog.cancelLabel || 'Vazgeç'}
              </button>
              <button
                type="button"
                onClick={() => resolveConfirm(true)}
                className={`min-h-[46px] px-4 rounded-2xl text-white font-extrabold text-sm transition-colors cursor-pointer active:scale-[0.98] shadow-md ${
                  isDanger
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/25'
                    : 'bg-primary-600 hover:bg-primary-700 shadow-primary-600/25'
                }`}
              >
                {confirmDialog.confirmLabel || 'Onayla'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default ConfirmDialog;
