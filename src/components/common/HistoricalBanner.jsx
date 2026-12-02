import React from 'react';
import { FolderArchive, Calendar, Clock, Lock, ArrowLeft, AlertCircle } from 'lucide-react';

/**
 * HistoricalBanner Component
 * Displayed when viewing a past archived shift.
 * Shows status, date, shift name, and a quick button to return to today's active shift.
 */
export default function HistoricalBanner({ date, shiftType, savedAt, onReturnToToday }) {
  const formatDateDisplay = (dateStr) => {
    if (!dateStr) return '';
    try {
      const [year, month, day] = dateStr.split('-');
      return `${day}/${month}/${year}`;
    } catch {
      return dateStr;
    }
  };

  const formattedSavedAt = savedAt
    ? new Date(savedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 sm:p-3.5 mb-3 text-slate-900 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 shadow-sm animate-fadeIn">
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-lg bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700 shrink-0">
          <FolderArchive className="w-5 h-5" />
        </div>
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="font-bold text-xs sm:text-sm text-amber-900 flex items-center gap-1.5">
              <span>Viewing Historical Closed Archive:</span>
              <span className="font-mono text-slate-900 underline decoration-amber-500">
                {formatDateDisplay(date)}
              </span>
              <span className="text-slate-700 font-semibold">({shiftType || 'Day Shift'})</span>
            </h4>
            <span className="inline-flex items-center gap-1 bg-amber-100 border border-amber-300 text-amber-800 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">
              <Lock className="w-2.5 h-2.5" /> Read-Only Mode
            </span>
          </div>
          <p className="text-[11px] text-slate-700 mt-0.5 flex items-center gap-2 flex-wrap font-medium">
            <span>All nozzle meter readings, creditor collections, debits & expenses are permanently locked.</span>
            {formattedSavedAt && (
              <span className="text-slate-600 font-mono">
                (Saved at {formattedSavedAt})
              </span>
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 w-full md:w-auto justify-end shrink-0">
        <button
          type="button"
          onClick={onReturnToToday}
          className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white font-semibold text-xs px-3.5 py-1.5 rounded-xl shadow-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Return to Today's Active Shift</span>
        </button>
      </div>
    </div>
  );
}
