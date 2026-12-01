import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { Fuel, IndianRupee, ArrowRight, Building2, Wallet, Loader2, Sparkles, X } from 'lucide-react';

export default function OnboardingModal({ onClose }) {
  const { stationProfile, updateStationProfile, setStationProfile, showToast } = useApp();
  const { currentUser } = useAuth();

  const [isOpen, setIsOpen] = useState(true);
  const [openingSilak, setOpeningSilak] = useState('');
  const [stationName, setStationName] = useState(
    stationProfile?.fuelStationName || currentUser?.fuelStationName || ''
  );
  const [submitting, setSubmitting] = useState(false);

  const handleClose = () => {
    setIsOpen(false);
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  const handleSubmit = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    setSubmitting(true);

    const parsedSilak = parseFloat(openingSilak) || 0;
    const cleanName = (stationName || '').trim() || 'MY PETROL PUMP';

    // 1. IMMEDIATELY close the modal & mark onboarded in memory so it disappears instantly
    setIsOpen(false);
    if (typeof onClose === 'function') {
      onClose();
    }

    const updatedProfile = {
      ...(stationProfile || {}),
      fuelStationName: cleanName,
      stationName: cleanName,
      openingShreeSilak: parsedSilak,
      openingSilak: parsedSilak,
      isOnboarded: true
    };

    // Update in-memory station profile state
    if (typeof setStationProfile === 'function') {
      setStationProfile(updatedProfile);
    }

    // 2. Immediately persist flag in user-scoped localStorage so any reload/effect sees true
    try {
      if (currentUser?.id) {
        localStorage.setItem(`mypump_${currentUser.id}_onboarded`, 'true');
        localStorage.setItem(`mypump_${currentUser.id}_station_profile`, JSON.stringify(updatedProfile));
      }
      localStorage.setItem('mypump_onboarded', 'true');
      localStorage.setItem('station_profile', JSON.stringify(updatedProfile));
    } catch (e) {}

    // 3. Sync to Supabase in background (do NOT await before closing modal)
    try {
      if (typeof updateStationProfile === 'function') {
        updateStationProfile(updatedProfile);
      }
    } catch (err) {
      console.warn('[OnboardingModal] Background sync error:', err);
    }

    showToast('Station initialized successfully! Welcome to MY PUMP.', 'success');
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-4 sm:p-6 animate-fadeIn select-none font-sans">
      <div className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden transform animate-scaleUp">
        
        {/* Top Obsidian Charcoal Header with Golden-Amber Accent */}
        <div className="bg-[#1E1E24] p-6 text-white relative overflow-hidden border-b border-[#2E2E36]">
          <div className="absolute -right-8 -bottom-8 w-36 h-36 rounded-full opacity-20 blur-xl pointer-events-none" style={{ background: 'linear-gradient(135deg, #F59E0B 0%, #EA580C 100%)' }} />
          
          <button
            type="button"
            onClick={handleClose}
            className="absolute top-4 right-4 p-1.5 rounded-full bg-[#27272F] hover:bg-[#32323C] text-[#A1A1AA] hover:text-white transition-colors cursor-pointer"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-3 relative z-10">
            <div
              style={{ background: 'linear-gradient(135deg, #F59E0B 0%, #EA580C 100%)' }}
              className="w-12 h-12 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-orange-500/25"
            >
              <Fuel className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-widest text-[#F59E0B] bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 rounded-full inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  First-Time Setup
                </span>
              </div>
              <h2 className="text-xl font-black tracking-tight text-white mt-1">
                Welcome to MY PUMP!
              </h2>
            </div>
          </div>

          <p className="text-xs text-[#A1A1AA] leading-relaxed mt-2.5 relative z-10">
            Set your station's starting balance to immediately open today's ledger and daily balance sheet.
          </p>
        </div>

        {/* Modal Form Content */}
        <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5 bg-white text-slate-900">
          
          {/* Fuel Station Name */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-[#F59E0B]" />
              <span>Fuel Station Name</span>
            </label>
            <input
              type="text"
              value={stationName}
              onChange={(e) => setStationName(e.target.value)}
              placeholder="e.g. SHREE RAM PETROL PUMP"
              className="w-full bg-white border border-slate-300 focus:border-[#F59E0B] focus:ring-2 focus:ring-amber-100 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 font-semibold outline-none transition-all shadow-2xs placeholder:text-slate-400"
            />
            <p className="text-[11px] text-slate-500">Can be changed anytime from Station Settings.</p>
          </div>

          {/* Opening Shree Silak (Primary Input) */}
          <div className="space-y-1.5 p-4 rounded-2xl bg-amber-50/70 border border-amber-200">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-extrabold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                <Wallet className="w-4 h-4 text-[#EA580C]" />
                <span>Opening Shree Silak (Prev Cash) (₹)</span>
              </label>
              <span className="text-[10px] font-bold text-amber-800 bg-amber-200/70 px-2 py-0.5 rounded-full">
                Drawer Cash
              </span>
            </div>

            <div className="relative mt-2">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 flex items-center pointer-events-none text-[#EA580C] font-black text-sm">
                <IndianRupee className="w-4 h-4" />
              </div>
              <input
                type="number"
                step="any"
                min="0"
                required
                autoFocus
                value={openingSilak}
                onChange={(e) => setOpeningSilak(e.target.value)}
                placeholder="0.00"
                className="w-full bg-white border border-slate-300 focus:border-[#F59E0B] focus:ring-2 focus:ring-amber-200 rounded-xl pl-9 pr-3.5 py-3 text-base text-slate-900 font-mono font-bold outline-none transition-all shadow-2xs text-left"
              />
            </div>
            <p className="text-[11px] text-amber-900/80 leading-relaxed pt-1">
              This cash balance will automatically populate <strong>Section I (Final Shree Silak &rarr; 1. Opening Shree Silak)</strong> in your Rojmel Balance Sheet.
            </p>
          </div>

          {/* Primary Submit Button */}
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#D97706] hover:to-[#C2410C] active:scale-95 disabled:opacity-50 text-white font-semibold text-sm shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer mt-2"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>Initializing Station Ledger...</span>
              </>
            ) : (
              <>
                <span>Start My Station Ledger</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

      </div>
    </div>
  );
}
