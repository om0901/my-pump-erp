import React, { useState, useEffect, useRef } from 'react';
import {
  Database,
  Plus,
  Trash2,
  X,
  Save,
  Building2,
  Fuel,
  Loader2,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import {
  TANK_COMPANY_OPTIONS,
  COMPANY_TANK_SIZES,
  TANK_FUEL_PRODUCTS,
  normalizeTankConfigs,
  parseCapacityKL
} from '../../utils/tankConfig';

export default function TanksSetupModal({ isOpen, onClose, tankConfigs = [], onSave, showToast }) {
  const [rows, setRows] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState(null);
  const closeTimerRef = useRef(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setRows(normalizeTankConfigs(tankConfigs));
      setIsSaving(false);
      setSaveFeedback(null);
    }
    wasOpenRef.current = isOpen;
    if (!isOpen && closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, [isOpen, tankConfigs]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  if (!isOpen) return null;

  const clearFeedback = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (saveFeedback) setSaveFeedback(null);
  };

  const handleAddTank = () => {
    clearFeedback();
    setRows(prev => {
      const nextNum = prev.length + 1;
      const defaultCompany = 'HPCL';
      const defaultSize = COMPANY_TANK_SIZES[defaultCompany][0]; // '9KL'
      const defaultFuel =
        nextNum === 1 ? 'MS (Petrol)' :
        nextNum === 2 ? 'HSD (Diesel)' :
        nextNum === 3 ? 'XP (Speed)' :
        'HSD (Diesel)';

      return normalizeTankConfigs([
        ...prev,
        {
          id: `tank-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          company: defaultCompany,
          size: defaultSize,
          customKL: '',
          capacityKL: parseCapacityKL(defaultSize),
          fuelProduct: defaultFuel
        }
      ]);
    });
  };

  const handleCompanyChange = (idx, newCompany) => {
    clearFeedback();
    setRows(prev => {
      const next = [...prev];
      const current = { ...next[idx] };
      current.company = newCompany;

      if (newCompany === 'Custom') {
        current.size = '';
        current.customKL = '';
        current.capacityKL = 0;
        current.capacityLitres = 0;
      } else {
        const firstValidSize = COMPANY_TANK_SIZES[newCompany]?.[0] || '';
        current.size = firstValidSize;
        current.customKL = '';
        current.capacityKL = parseCapacityKL(firstValidSize);
        current.capacityLitres = Math.round(current.capacityKL * 1000);
      }

      next[idx] = current;
      return normalizeTankConfigs(next);
    });
  };

  const handleSizeChange = (idx, newSize) => {
    clearFeedback();
    setRows(prev => {
      const next = [...prev];
      const current = { ...next[idx] };
      current.size = newSize;
      current.capacityKL = parseCapacityKL(newSize);
      current.capacityLitres = Math.round(current.capacityKL * 1000);
      next[idx] = current;
      return next;
    });
  };

  const handleCustomKLChange = (idx, rawVal) => {
    clearFeedback();
    setRows(prev => {
      const next = [...prev];
      const current = { ...next[idx] };
      current.customKL = rawVal;
      const kl = parseCapacityKL(rawVal);
      current.capacityKL = kl;
      current.capacityLitres = Math.round(kl * 1000);
      current.size = kl > 0 ? `${kl}KL` : '';
      next[idx] = current;
      return next;
    });
  };

  const handleProductChange = (idx, newProduct) => {
    clearFeedback();
    setRows(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], fuelProduct: newProduct };
      return next;
    });
  };

  const handleDeleteRow = (idx) => {
    clearFeedback();
    setRows(prev => normalizeTankConfigs(prev.filter((_, i) => i !== idx)));
  };

  const handleSave = async () => {
    if (isSaving) return;
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    const invalidCustom = rows.find(r => r.company === 'Custom' && parseCapacityKL(r.customKL || r.capacityKL) <= 0);
    if (invalidCustom) {
      const msg = `Please enter a valid KL capacity for ${invalidCustom.label}.`;
      setSaveFeedback({ type: 'error', message: msg });
      if (showToast) {
        showToast(msg, 'error');
      }
      return;
    }

    setIsSaving(true);
    setSaveFeedback(null);
    try {
      const cleaned = normalizeTankConfigs(rows);
      await onSave(cleaned);
      setSaveFeedback({ type: 'success', message: 'Tanks saved successfully' });
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        onClose();
      }, 1100);
    } catch (err) {
      const errMsg = err?.message || 'Failed to save tanks. Please try again.';
      setSaveFeedback({ type: 'error', message: errMsg });
      if (showToast) {
        showToast(errMsg, 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      data-ignore-dirty="true"
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn font-sans select-text"
    >
      <div className="bg-white border border-sky-200 rounded-2xl overflow-hidden w-full max-w-3xl shadow-2xl flex flex-col max-h-[90vh]">
        {/* Modal Header (#0B2545 Deep Marine Navy) */}
        <div className="bg-[#0B2545] px-5 py-4 flex items-center justify-between border-b border-[#163A63] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#0284C7]/25 border border-sky-400/30 text-[#38BDF8] flex items-center justify-center shrink-0">
              <Database className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white tracking-wide">
                Tanks Set Up
              </h3>
              <p className="text-[11px] text-[#BAE6FD]">
                Configure your station&apos;s underground tanks, oil company &amp; KL capacity
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-sky-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Top Action Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs font-semibold text-slate-700">
            Configured Tanks:{' '}
            <span className="font-mono font-bold text-[#0284C7]">{rows.length}</span>
          </div>

          <button
            type="button"
            onClick={handleAddTank}
            className="bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold text-xs rounded-xl px-4 py-2 shadow-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>+ Add Tank</span>
          </button>
        </div>

        {/* Tank Rows List */}
        <div className="p-5 overflow-y-auto space-y-2.5 flex-1 bg-white">
          {rows.length === 0 ? (
            <div className="border border-dashed border-sky-300 bg-[#F0F9FF] rounded-2xl p-8 text-center space-y-2">
              <Database className="w-8 h-8 text-[#0284C7] mx-auto" />
              <p className="text-sm font-bold text-slate-900">No Underground Tanks Configured</p>
              <p className="text-xs text-slate-600">
                Click <strong>&quot;+ Add Tank&quot;</strong> above to add Tank 1, Tank 2, and configure company capacity.
              </p>
            </div>
          ) : (
            rows.map((tank, idx) => {
              const companySizes = COMPANY_TANK_SIZES[tank.company] || [];
              const isCustom = tank.company === 'Custom';

              return (
                <div
                  key={tank.id || idx}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2 shadow-2xs"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg bg-[#0B2545] text-white font-bold text-[11px] tracking-wide">
                        Tank {idx + 1}
                      </span>
                      <span className="text-[11px] font-mono font-semibold text-slate-600">
                        Capacity: {(tank.capacityLitres || 0).toLocaleString('en-IN')} L
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    {/* Column 1: Company Dropdown */}
                    <div className="sm:col-span-4">
                      <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1 mb-1">
                        <Building2 className="w-3 h-3 text-[#0284C7]" />
                        <span>Oil Company</span>
                      </label>
                      <select
                        value={tank.company}
                        onChange={(e) => handleCompanyChange(idx, e.target.value)}
                        className="w-full bg-white border border-slate-300 focus:border-[#0284C7] rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-900 outline-none cursor-pointer"
                      >
                        {TANK_COMPANY_OPTIONS.map((comp) => (
                          <option key={comp} value={comp} className="bg-white text-slate-900">
                            {comp}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Column 2: Dependent Tank Size Dropdown OR Custom Input */}
                    <div className="sm:col-span-4">
                      <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                        Tank Size (KL)
                      </label>
                      {isCustom ? (
                        <div className="relative flex items-center">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={tank.customKL ?? ''}
                            onChange={(e) => handleCustomKLChange(idx, e.target.value)}
                            placeholder="Enter KL (e.g. 25)"
                            className="w-full bg-white border border-slate-300 focus:border-[#0284C7] rounded-lg px-2.5 py-1.5 pr-9 text-xs font-mono font-bold text-slate-900 outline-none"
                          />
                          <span className="absolute right-2.5 text-[10px] font-bold text-[#0284C7] bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded pointer-events-none">
                            KL
                          </span>
                        </div>
                      ) : (
                        <select
                          value={tank.size}
                          onChange={(e) => handleSizeChange(idx, e.target.value)}
                          className="w-full bg-white border border-slate-300 focus:border-[#0284C7] rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 outline-none cursor-pointer"
                        >
                          {companySizes.map((sz) => (
                            <option key={sz} value={sz} className="bg-white text-slate-900">
                              {sz} ({(parseCapacityKL(sz) * 1000).toLocaleString('en-IN')} L)
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    {/* Column 3: Fuel Product Selector */}
                    <div className="sm:col-span-3">
                      <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1 mb-1">
                        <Fuel className="w-3 h-3 text-[#0284C7]" />
                        <span>Fuel Product</span>
                      </label>
                      <select
                        value={tank.fuelProduct}
                        onChange={(e) => handleProductChange(idx, e.target.value)}
                        className="w-full bg-white border border-slate-300 focus:border-[#0284C7] rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-900 outline-none cursor-pointer"
                      >
                        {TANK_FUEL_PRODUCTS.map((prod) => (
                          <option key={prod} value={prod} className="bg-white text-slate-900">
                            {prod}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Column 4: Delete Action */}
                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(idx)}
                        className="p-2 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 transition-colors cursor-pointer"
                        title={`Remove Tank ${idx + 1}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Buttons */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex-1 min-w-[200px]">
            {saveFeedback && (
              <div
                role="status"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold ${
                  saveFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-rose-50 border-rose-300 text-rose-800'
                }`}
              >
                {saveFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                )}
                <span>{saveFeedback.message}</span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-semibold text-xs transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold text-xs shadow-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{isSaving ? 'Saving...' : 'Save Tanks'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
