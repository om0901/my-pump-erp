import React, { useEffect, useState } from 'react';
import { AlertTriangle, Save, Trash2, X, Loader2 } from 'lucide-react';

export default function UnsavedChangesModal({
  isOpen,
  onSaveAndProceed,
  onDiscardAndProceed,
  onCancel
}) {
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setIsSaving(false);
      return;
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isSaving) {
        e.preventDefault();
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, onCancel]);

  if (!isOpen) return null;

  const handleSaveClick = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      await onSaveAndProceed();
    } finally {
      setIsSaving(false);
    }
  };

  const handleDiscardClick = async () => {
    if (isSaving) return;
    await onDiscardAndProceed();
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-modal-title"
    >
      <div className="bg-white border border-amber-200 rounded-2xl shadow-2xl max-w-md w-full overflow-hidden text-slate-900">
        {/* Top Warm Amber Header Strip */}
        <div className="bg-gradient-to-r from-amber-50 via-orange-50 to-white px-5 py-4 border-b border-amber-200/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-300 text-orange-600 flex items-center justify-center shrink-0 shadow-2xs">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 id="unsaved-modal-title" className="text-sm font-extrabold text-slate-900 tracking-tight">
                Save Changes to MY PUMP?
              </h3>
              <p className="text-[11px] font-semibold text-amber-700">
                Unsaved station register edits detected
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-amber-100/60 transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Cancel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Message Body */}
        <div className="px-5 py-4 space-y-2">
          <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed font-medium">
            You have unsaved changes in your station register. Do you want to save them before leaving?
          </p>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Choose <strong className="text-slate-700">Yes</strong> to sync your edits to your account,{' '}
            <strong className="text-rose-700">No</strong> to discard changes and revert to the last saved state, or{' '}
            <strong className="text-slate-700">Cancel</strong> to stay here.
          </p>
        </div>

        {/* Action Buttons Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold text-xs transition-all cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={handleDiscardClick}
            className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>No (Don&apos;t Save)</span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={handleSaveClick}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-extrabold text-xs shadow-md shadow-orange-500/20 flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-60"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" />
                <span>Yes (Save Changes)</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
