import React, { useState, useRef, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { Clock, LogOut, ChevronDown, UserCheck, LogIn, UserPlus, Power, Save, Loader2, Calendar } from 'lucide-react';
import { getTodayDateStr, formatDateDDMMYYYY } from '../../utils/dateUtils';

export default function Header() {
  const {
    selectedDate,
    setSelectedDate,
    activeWorkingDate = selectedDate,
    setActiveWorkingDate = setSelectedDate,
    activeShift,
    setActiveShift,
    stationProfile,
    hasUnsavedChanges,
    commitAllChanges,
    requestProtectedLogout
  } = useApp();

  const { currentUser, isAuthenticated } = useAuth();
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [isSavingHeader, setIsSavingHeader] = useState(false);
  const menuRef = useRef(null);

  const todayStr = getTodayDateStr();

  const handleDateChange = (val) => {
    if (!val) return;
    if (val > todayStr) {
      setActiveWorkingDate(todayStr);
    } else {
      setActiveWorkingDate(val);
    }
  };

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setShowProfileMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Single source of truth: stationProfile (reactive — updates immediately on Save Station Profile)
  const stationName = stationProfile?.fuelStationName?.trim() || currentUser?.fuelStationName?.trim() || 'SHITAL PETROL PUMP';
  const ownerName = stationProfile?.ownerName?.trim() || currentUser?.ownerName?.trim() || 'Owner';
  const userInitial = ownerName.charAt(0).toUpperCase();

  return (
    <header className="h-14 bg-[#BAE6FD] border-b border-sky-300/80 text-[#0B192C] px-4 md:px-5 flex items-center justify-between sticky top-0 z-20 select-none shadow-sm transition-colors duration-200 gap-3">
      {/* Station Title */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="w-2.5 h-2.5 rounded-full bg-[#0284C7] animate-pulse" />
        <h2 className="text-[14px] font-bold text-[#0B192C] tracking-wide uppercase">
          {stationName}
        </h2>
      </div>

      {/* Clean Header Controls */}
      <div className="flex items-center gap-2.5">
        {/* Global Master Working Date Pill (Synced with Rojmel) */}
        <div className="relative flex items-center gap-1.5 bg-white border border-sky-300 rounded-xl px-2.5 py-1 shadow-2xs">
          <Calendar className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
          <input
            type="date"
            value={activeWorkingDate}
            max={todayStr}
            data-ignore-dirty="true"
            onChange={(e) => handleDateChange(e.target.value)}
            className="bg-transparent text-[#0B192C] font-semibold text-xs font-mono outline-none cursor-pointer"
            title="Active Register Date (Synced with Rojmel)"
          />
          <span className="hidden lg:inline text-[11px] font-mono font-bold text-[#0369A1] bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded-md">
            {formatDateDDMMYYYY(activeWorkingDate)}
          </span>
          {activeWorkingDate !== todayStr && (
            <span className="hidden md:inline text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
              Backdated
            </span>
          )}
        </div>

        {/* Deep Marine Navy Shift Selector */}
        <div className="flex items-center gap-1.5 bg-[#0B2545] border border-[#163A63] rounded-xl px-2.5 py-1.5 text-xs text-white font-semibold shrink-0 shadow-xs">
          <Clock className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
          <select
            value={activeShift}
            onChange={(e) => setActiveShift(e.target.value)}
            className="bg-[#0B2545] text-white font-semibold outline-none cursor-pointer text-xs border-none"
          >
            <option value="Day Shift (Morning 6am - 6pm)" className="bg-[#0B2545] text-white font-medium">Day Shift (6:00 AM – 6:00 PM)</option>
            <option value="Night Shift (Evening 6pm - 6am)" className="bg-[#0B2545] text-white font-medium">Night Shift (6:00 PM – 6:00 AM)</option>
          </select>
        </div>

        {/* Unsaved Changes Indicator Pill & Global Save (Ctrl+S) */}
        {isAuthenticated && (
          <div className="flex items-center gap-2 shrink-0">
            {hasUnsavedChanges && (
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 border border-sky-400 text-[#0369A1] text-[11px] font-bold animate-fadeIn"
                title="You have unsaved edits. Press Ctrl+S or click Save."
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#0284C7] animate-pulse" />
                <span>Unsaved Changes •</span>
              </span>
            )}
            <button
              type="button"
              disabled={isSavingHeader}
              onClick={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (isSavingHeader) return;
                setIsSavingHeader(true);
                try {
                  await commitAllChanges();
                } finally {
                  setIsSavingHeader(false);
                }
              }}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-sm bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white disabled:opacity-60"
              title="Save All Changes (Ctrl+S)"
            >
              {isSavingHeader ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">{isSavingHeader ? 'Saving...' : 'Save (Ctrl+S)'}</span>
            </button>
          </div>
        )}

        {/* Direct Action Buttons: Login & Sign Up (Shown only when logged out) */}
        {!isAuthenticated && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="bg-[#0B2545] hover:bg-[#10325C] text-white border border-[#163A63] font-semibold text-xs px-3 py-1.5 rounded-xl shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
              title="Open Login Screen"
            >
              <LogIn className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>Login</span>
            </button>

            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white font-semibold text-xs px-3 py-1.5 rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
              title="Open Sign Up / Petrol Pump Registration Screen"
            >
              <UserPlus className="w-3.5 h-3.5 text-white" />
              <span>Sign Up</span>
            </button>
          </div>
        )}

        {/* Deep Marine Navy Profile / Account Menu Widget */}
        <div className="relative" ref={menuRef}>
          {isAuthenticated && (
            <div className="flex items-center gap-2">
              <button type="button"
                onClick={() => setShowProfileMenu(!showProfileMenu)}
                className="flex items-center gap-2 bg-[#0B2545] hover:bg-[#10325C] border border-[#163A63] rounded-xl px-2.5 py-1 transition-all cursor-pointer shadow-xs"
              >
                <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-[#0284C7] to-[#38BDF8] text-white font-bold text-xs flex items-center justify-center shrink-0 shadow-2xs">
                  {userInitial}
                </div>
                <span className="text-xs font-semibold text-white hidden sm:inline truncate max-w-[120px]">
                  {ownerName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#7DD3FC]" />
              </button>
            </div>
          )}

          {/* Profile Dropdown Menu */}
          {showProfileMenu && (
            <div className="absolute right-0 mt-2 w-72 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 p-3 space-y-2 animate-fadeIn select-text">
              <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                <div className="font-extrabold text-xs text-slate-900 truncate">
                  {stationName}
                </div>
                <div className="text-[11px] text-slate-600 truncate">
                  {currentUser?.email}
                </div>
                {currentUser?.gstin && (
                  <div className="text-[10px] font-mono text-slate-500">
                    GSTIN: {currentUser.gstin}
                  </div>
                )}
                <div className="text-[11px] text-slate-600 font-semibold flex items-center gap-1 pt-1.5 border-t border-slate-200">
                  <UserCheck className="w-3.5 h-3.5 text-blue-600" />
                  <span>Owner: {ownerName}</span>
                </div>
              </div>

              <div className="space-y-1">
                <button type="button"
                  onClick={async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowProfileMenu(false);
                    await requestProtectedLogout('signin');
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <LogIn className="w-3.5 h-3.5 text-blue-600" />
                  <span>Switch Account / Sign In</span>
                </button>

                <button type="button"
                  onClick={async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowProfileMenu(false);
                    await requestProtectedLogout('signup');
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-orange-700 hover:bg-orange-50 flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5 text-orange-600" />
                  <span>Register Another Station</span>
                </button>

                <button type="button"
                  onClick={async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowProfileMenu(false);
                    await requestProtectedLogout('signin');
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>

                {typeof window !== 'undefined' && window.electronAPI?.closeWindow && (
                  <button type="button"
                    onClick={() => { setShowProfileMenu(false); window.electronAPI.closeWindow(); }}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50/50 hover:bg-rose-100/70 border-t border-rose-100 flex items-center gap-2 cursor-pointer transition-colors"
                    title="Close MY PUMP Desktop Software"
                  >
                    <Power className="w-3.5 h-3.5 text-rose-600" />
                    <span>Exit Software (Quit)</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

      </div>
    </header>
  );
}
