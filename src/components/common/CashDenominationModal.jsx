import React, { useState } from 'react';
import {
  Calculator,
  Plus,
  Trash2,
  X,
  CheckCircle2,
  Edit2,
  RotateCcw,
  Layers
} from 'lucide-react';
import NumericInput from './NumericInput';

export default function CashDenominationModal({
  isOpen,
  onClose,
  onApply,
  showToast
}) {
  const [cashCounters, setCashCounters] = useState([
    { id: '1', title: 'Counter 1', notes: { n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, n5: 0, coins: 0 } },
    { id: '2', title: 'Counter 2', notes: { n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, n5: 0, coins: 0 } },
  ]);

  const [activeCounterId, setActiveCounterId] = useState('1');
  const [editingTitleId, setEditingTitleId] = useState(null);

  if (!isOpen) return null;

  const activeCounter = cashCounters.find(c => c.id === activeCounterId) || cashCounters[0];

  const getCounterTotal = (counter) => {
    if (!counter || !counter.notes) return 0;
    const n = counter.notes;
    return (
      (parseFloat(n.n500) || 0) * 500 +
      (parseFloat(n.n200) || 0) * 200 +
      (parseFloat(n.n100) || 0) * 100 +
      (parseFloat(n.n50) || 0) * 50 +
      (parseFloat(n.n20) || 0) * 20 +
      (parseFloat(n.n10) || 0) * 10 +
      (parseFloat(n.n5) || 0) * 5 +
      (parseFloat(n.coins) || 0) * 1
    );
  };

  const grandTotalCash = cashCounters.reduce((acc, c) => acc + getCounterTotal(c), 0);
  const activeCounterTotal = getCounterTotal(activeCounter);

  const handleAddCounter = () => {
    const nextNum = cashCounters.length + 1;
    const newId = `counter_${Date.now()}`;
    const newCounter = {
      id: newId,
      title: `Counter ${nextNum}`,
      notes: { n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, n5: 0, coins: 0 }
    };
    setCashCounters([...cashCounters, newCounter]);
    setActiveCounterId(newId);
    if (showToast) showToast(`Added new cash counter tab: ${newCounter.title}`, 'info');
  };

  const handleDeleteCounter = (id, e) => {
    e.stopPropagation();
    if (cashCounters.length <= 1) {
      if (showToast) showToast('At least one counter tab must remain', 'warning');
      return;
    }
    const updated = cashCounters.filter(c => c.id !== id);
    setCashCounters(updated);
    if (activeCounterId === id) {
      setActiveCounterId(updated[0].id);
    }
  };

  const handleNoteChange = (key, value) => {
    const num = value === '' ? '' : (parseInt(value, 10) || 0);
    setCashCounters(prev => prev.map(c => {
      if (c.id === activeCounterId) {
        return {
          ...c,
          notes: {
            ...c.notes,
            [key]: num
          }
        };
      }
      return c;
    }));
  };

  const handleTitleChange = (id, newTitle) => {
    setCashCounters(prev => prev.map(c => (c.id === id ? { ...c, title: newTitle ?? '' } : c)));
  };

  const handleTitleBlur = (id) => {
    setCashCounters(prev =>
      prev.map((c, idx) => {
        if (c.id !== id) return c;
        const trimmed = String(c.title ?? '').trim();
        return { ...c, title: trimmed || `Counter ${idx + 1}` };
      })
    );
    setEditingTitleId(null);
  };

  const handleResetActive = () => {
    setCashCounters(prev => prev.map(c => {
      if (c.id === activeCounterId) {
        return {
          ...c,
          notes: { n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, n5: 0, coins: 0 }
        };
      }
      return c;
    }));
  };

  const handleResetAll = () => {
    setCashCounters(prev => prev.map(c => ({
      ...c,
      notes: { n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, n5: 0, coins: 0 }
    })));
    if (showToast) showToast('Reset all cash counter tabs', 'info');
  };

  const handleApplyToShift = () => {
    // Sum note counts across ALL counter tabs for main shift settlement
    const aggregatedNotes = {
      n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, n5: 0, coins: 0
    };

    cashCounters.forEach(c => {
      const n = c.notes || {};
      aggregatedNotes.n500 += parseFloat(n.n500) || 0;
      aggregatedNotes.n200 += parseFloat(n.n200) || 0;
      aggregatedNotes.n100 += parseFloat(n.n100) || 0;
      aggregatedNotes.n50 += parseFloat(n.n50) || 0;
      aggregatedNotes.n20 += parseFloat(n.n20) || 0;
      aggregatedNotes.n10 += parseFloat(n.n10) || 0;
      aggregatedNotes.n5 += parseFloat(n.n5) || 0;
      aggregatedNotes.coins += parseFloat(n.coins) || 0;
    });

    setCashCounters(prev =>
      prev.map((c, idx) => ({
        ...c,
        title: String(c.title ?? '').trim() || `Counter ${idx + 1}`
      }))
    );

    if (onApply) {
      onApply(aggregatedNotes, grandTotalCash);
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn font-sans select-text">
      <div className="bg-white border border-sky-200 rounded-2xl overflow-hidden w-full max-w-2xl shadow-2xl">
        {/* Modal Header */}
        <div className="bg-[#0B2545] px-5 py-3.5 flex items-center justify-between border-b border-sky-900/30">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#0284C7]/25 border border-sky-400/30 text-sky-300 flex items-center justify-center">
              <Calculator className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-[13px] font-bold text-white tracking-wide">
                Multi-Counter Cash Calculator (Kupan)
              </h3>
              <p className="text-[11px] text-sky-200 font-mono">
                Count multiple cashier boxes with dynamic aggregation
              </p>
            </div>
          </div>
          <button type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-sky-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          {/* Top Counter Tabs Toolbar */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 select-none">
            {cashCounters.map((counter) => {
              const isActive = counter.id === activeCounterId;
              const cTotal = getCounterTotal(counter);
              const isEditing = editingTitleId === counter.id;

              return (
                <div
                  key={counter.id}
                  onClick={() => setActiveCounterId(counter.id)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs cursor-pointer transition-all duration-150 whitespace-nowrap ${
                    isActive
                      ? 'bg-[#0284C7] text-white font-semibold border border-[#0284C7] shadow-sm'
                      : 'bg-slate-50 hover:bg-sky-50 text-slate-700 border border-slate-200'
                  }`}
                >
                  {isEditing ? (
                    <input
                      type="text"
                      autoFocus
                      value={counter.title ?? ''}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => handleTitleChange(counter.id, e.target.value)}
                      onBlur={() => handleTitleBlur(counter.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleTitleBlur(counter.id);
                        }
                      }}
                      className="bg-white text-slate-900 px-1.5 py-0.5 rounded text-xs font-semibold outline-none w-24 border border-sky-300"
                    />
                  ) : (
                    <span className="flex items-center gap-1.5">
                      <span>{counter.title || 'Counter'}</span>
                      <button type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingTitleId(counter.id);
                        }}
                        className={`p-0.5 rounded hover:bg-black/10 ${isActive ? 'text-sky-100' : 'text-slate-500'}`}
                        title="Rename Tab"
                      >
                        <Edit2 className="w-2.5 h-2.5" />
                      </button>
                    </span>
                  )}

                  <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                    isActive ? 'bg-white/20 text-white font-bold' : 'bg-white border border-slate-200 text-slate-700 font-semibold'
                  }`}>
                    ₹{cTotal.toLocaleString('en-IN')}
                  </span>

                  {cashCounters.length > 1 && (
                    <button type="button"
                      onClick={(e) => handleDeleteCounter(counter.id, e)}
                      className={`p-0.5 rounded hover:bg-rose-600 hover:text-white ${isActive ? 'text-sky-100' : 'text-slate-500'}`}
                      title="Delete Counter Tab"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              );
            })}

            <button type="button"
              onClick={handleAddCounter}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-300 transition-all active:scale-95 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>+ Counter</span>
            </button>
          </div>

          {/* Active Tab Denomination Grid */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#0284C7]" /> {activeCounter?.title} Denomination Counting
              </span>
              <span className="text-xs font-mono font-semibold text-[#0284C7]">
                Subtotal: <strong>₹{activeCounterTotal.toLocaleString('en-IN')}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[300px] overflow-y-auto pr-1">
              {[
                { label: '₹500 Note', key: 'n500', val: 500, pill: 'text-amber-700' },
                { label: '₹200 Note', key: 'n200', val: 200, pill: 'text-orange-700' },
                { label: '₹100 Note', key: 'n100', val: 100, pill: 'text-blue-700' },
                { label: '₹50 Note', key: 'n50', val: 50, pill: 'text-cyan-700' },
                { label: '₹20 Note', key: 'n20', val: 20, pill: 'text-emerald-700' },
                { label: '₹10 Note', key: 'n10', val: 10, pill: 'text-slate-800' },
                { label: 'Coin 5 (₹5)', key: 'n5', val: 5, pill: 'text-teal-700' },
                { label: 'Coins / Loose Mix', key: 'coins', val: 1, pill: 'text-slate-700' },
              ].map((row) => {
                const count = parseFloat(activeCounter?.notes?.[row.key]) || 0;
                const rowTotal = count * row.val;

                return (
                  <div key={row.key} className="p-1.5 rounded-lg bg-white border border-slate-200 flex items-center justify-between gap-2 text-xs shadow-2xs">
                    <span className={`font-bold ${row.pill} min-w-[85px] text-[11px]`}>{row.label}</span>
                    <div className="flex items-center gap-1">
                      <span className="text-slate-500 font-mono text-[11px]">×</span>
                      <NumericInput
                        placeholder="0"
                        value={activeCounter?.notes?.[row.key] || ''}
                        onChange={(v) => handleNoteChange(row.key, v)}
                        className="w-16 bg-slate-50 border border-slate-300 focus:border-[#0284C7] focus:bg-white rounded px-1.5 py-0.5 text-right font-mono text-xs text-slate-900 font-semibold outline-none tabular-nums"
                      />
                    </div>
                    <span className="w-20 text-right font-mono font-bold text-xs text-slate-900 tabular-nums">
                      ₹{rowTotal.toLocaleString('en-IN')}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs font-mono">
              <span className="text-slate-700 font-medium text-[11px]">{activeCounter?.title} Subtotal:</span>
              <span className="font-mono text-xs font-bold text-[#0284C7] tabular-nums">
                ₹ {activeCounterTotal.toLocaleString('en-IN')}
              </span>
            </div>
          </div>

          {/* Modal Footer Summary & Grand Total */}
          <div className="pt-2 border-t border-slate-200 space-y-2.5">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2 bg-[#F0F9FF] border border-sky-200 p-3 rounded-xl font-mono">
              <div>
                <div className="text-[11px] font-bold uppercase text-slate-800 tracking-wider">
                  Grand Total Physical Cash ({cashCounters.length} Counters):
                </div>
                <div className="text-[10px] text-emerald-700 font-semibold">
                  Live calculated aggregate across tabs
                </div>
              </div>
              <div className="text-xl font-bold font-mono text-emerald-700 tabular-nums">
                ₹ {grandTotalCash.toLocaleString('en-IN')}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetActive}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-semibold text-xs transition-all active:scale-95 cursor-pointer"
                >
                  Reset Tab
                </button>

                <button
                  type="button"
                  onClick={handleResetAll}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-semibold text-xs transition-all active:scale-95 cursor-pointer"
                >
                  Reset All
                </button>
              </div>

              <button
                type="button"
                onClick={handleApplyToShift}
                className="px-4 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold text-xs shadow-sm transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Apply to Shift Cash</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
