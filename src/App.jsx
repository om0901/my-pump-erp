import React, { useState, useEffect, useRef } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import AuthPortal from './components/auth/AuthPortal';
import Sidebar from './components/layout/Sidebar';
import Header from './components/layout/Header';

import MasterDailySheet from './components/master/MasterDailySheet';
import Dashboard from './components/dashboard/Dashboard';
import DailyNozzleSheet from './components/nozzles/DailyNozzleSheet';
import StockManagement from './components/stock/StockManagement';
import LubricantsStock from './components/stock/LubricantsStock';
import SellPatrak from './components/stock/SellPatrak';
import CustomerLedger from './components/accounts/CustomerLedger';
import ExpenseTracker from './components/accounts/ExpenseTracker';
import InvoiceMaker from './components/invoice/InvoiceMaker';
import TaxManagement from './components/tax/TaxManagement';
import StaffAttendance from './components/staff/StaffAttendance';
import BankHisab from './components/banking/BankHisab';
import BackupSettings from './components/settings/BackupSettings';
import ShiftArchive from './components/archive/ShiftArchive';
import OnboardingModal from './components/onboarding/OnboardingModal';
import UnsavedChangesModal from './components/common/UnsavedChangesModal';

import { CheckCircle2, AlertCircle, ChevronLeft, ChevronRight, Fuel, Loader2 } from 'lucide-react';
import { useExcelNavigation } from './hooks/useExcelNavigation';

function AppContent() {
  const {
    activeTab,
    dbReady,
    toastMessage,
    stationProfile,
    hasUnsavedChanges,
    markDirty,
    commitAllChanges,
    pendingTransition,
    confirmSaveAndProceed,
    discardAndProceed,
    cancelPendingTransition
  } = useApp();
  const { authLoading, isAuthenticated, session, currentUser, authModalMode } = useAuth();

  // Onboarding modal lock: Strictly per authenticated user (cloud stationProfile or scoped flag)
  const isOnboarded = Boolean(
    stationProfile?.isOnboarded ||
    (currentUser?.id && localStorage.getItem(`mypump_${currentUser.id}_onboarded`) === 'true')
  );

  const [showOnboarding, setShowOnboarding] = useState(() => !isOnboarded);

  useEffect(() => {
    setShowOnboarding(!isOnboarded);
  }, [isOnboarded, currentUser?.id]);

  // Attach Universal Excel-style 4-arrow key & Enter keyboard navigation across all modules
  useExcelNavigation();

  // --- DRAG-TO-RESIZE SIDEBAR DIVIDER (GEMINI / VS CODE STYLE) ---
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem('mypump_sidebar_width');
    return saved ? parseInt(saved, 10) : 260;
  });
  const isResizingRef = useRef(false);

  // Strictly block keyboard reload shortcuts (F5, Ctrl+R), intercept Ctrl+S globally,
  // and guard browser tab close / reload when unsaved changes exist.
  useEffect(() => {
    window.onbeforeunload = null;

    const handleKeyDownShortcuts = (e) => {
      if (e.key === 'F5') {
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        if (isAuthenticated && session) {
          commitAllChanges();
        }
      }
    };

    const handleFormSubmitGuard = (e) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDownShortcuts, false);
    document.addEventListener('submit', handleFormSubmitGuard, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDownShortcuts, false);
      document.removeEventListener('submit', handleFormSubmitGuard, true);
    };
  }, [isAuthenticated, session, commitAllChanges]);

  // Browser Tab Close (X) & Refresh Protection (beforeunload)
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (!hasUnsavedChanges) return;
      e.preventDefault();
      e.returnValue = 'You have unsaved changes. Are you sure you want to leave without saving?';
      return e.returnValue;
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // One-time clean-slate migration for zero production state
  useEffect(() => {
    const SYSTEM_SCHEMA_VERSION = 'v2_clean_production_zero_state';
    const currentVersion = localStorage.getItem('pump_erp_schema_version');

    if (currentVersion !== SYSTEM_SCHEMA_VERSION) {
      const keysToClean = [
        'pump_stock_patrak_store',
        'pump_ledger_parties',
        'pump_ledger_transactions',
        'pump_sell_patrak_store',
        'pump_lubricant_monthly_matrix',
        'my_pump_daily_shifts_archive',
        'my_pump_master_parties_list',
        'my_pump_master_bank_accounts',
        'pump_bank_accounts_master',
        'lube_removed_products',
        'sell_patrak_2026-05',
        'sell_patrak_2026-09'
      ];
      keysToClean.forEach(k => localStorage.removeItem(k));

      localStorage.setItem('pump_erp_schema_version', SYSTEM_SCHEMA_VERSION);
    }
  }, []);

  useEffect(() => {
    const handleAutoSelect = (e) => {
      const target = e.target;
      if (target && target.tagName === 'INPUT' && (target.type === 'number' || target.getAttribute('inputmode') === 'numeric')) {
        setTimeout(() => {
          if (document.activeElement === target && typeof target.select === 'function') {
            target.select();
          }
        }, 10);
      }
    };

    document.addEventListener('focusin', handleAutoSelect);
    return () => document.removeEventListener('focusin', handleAutoSelect);
  }, []);

  // Mouse drag handlers for resizer
  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!isResizingRef.current) return;
      let newWidth = e.clientX;
      if (newWidth < 100) newWidth = 70; // Snap to compact icon view
      else if (newWidth > 380) newWidth = 380;
      else if (newWidth < 180) newWidth = 180;

      setSidebarWidth(newWidth);
      localStorage.setItem('mypump_sidebar_width', newWidth.toString());
    };

    const handleMouseUp = () => {
      if (isResizingRef.current) {
        isResizingRef.current = false;
        document.body.style.cursor = 'default';
        document.body.style.userSelect = 'auto';
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  const startResizing = (e) => {
    e.preventDefault();
    isResizingRef.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const toggleCompactSidebar = () => {
    const nextWidth = sidebarWidth < 140 ? 260 : 70;
    setSidebarWidth(nextWidth);
    localStorage.setItem('mypump_sidebar_width', nextWidth.toString());
  };

  if (authLoading || !dbReady) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-900 text-white font-bold text-sm space-y-3">
        <div className="w-10 h-10 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
        <div className="text-slate-200">Connecting to MY PUMP Cloud Station...</div>
      </div>
    );
  }

  const renderActiveModule = () => {
    switch (activeTab) {
      case 'master-sheet':
        return <MasterDailySheet />;
      case 'shift-archive':
        return <ShiftArchive />;
      case 'dashboard':
        return <Dashboard />;
      case 'stock':
        return <StockManagement />;
      case 'lubricants':
        return <LubricantsStock />;
      case 'sell-patrak':
        return <SellPatrak />;
      case 'accounts':
        return <CustomerLedger />;
      case 'expenses':
        return <ExpenseTracker />;
      case 'invoice':
        return <InvoiceMaker />;
      case 'tax':
        return <TaxManagement />;
      case 'staff':
        return <StaffAttendance />;
      case 'banking':
        return <BankHisab />;
      case 'settings':
        return <BackupSettings />;
      default:
        return <MasterDailySheet />;
    }
  };

  // --- AUTHENTICATION GATE & ROUTE PROTECTION ---
  if (authLoading) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-950 text-white gap-3 select-none">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center animate-pulse shadow-xl shadow-blue-500/20">
          <Fuel className="w-6 h-6 text-white" />
        </div>
        <div className="flex items-center gap-2 text-xs font-bold text-slate-300">
          <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
          <span>Connecting to Station Cloud...</span>
        </div>
      </div>
    );
  }

  // Strict route protection: If no authenticated session, render full-screen AuthPortal gate
  if (!isAuthenticated || !session) {
    return <AuthPortal initialMode={authModalMode || 'signin'} />;
  }

  return (
    <div className="flex h-screen bg-[#07090E] text-[#0B192C] overflow-hidden">
      {/* 1. Left Sidebar (Deep Pitch Black #07090E) */}
      <Sidebar width={sidebarWidth} />

      {/* 2. Drag-To-Resize Divider Line */}
      <div
        onMouseDown={startResizing}
        className="relative w-1 bg-[#141923] hover:bg-[#38BDF8] active:bg-[#0284C7] cursor-col-resize z-30 transition-colors group flex items-center justify-center shrink-0"
        title="Drag to resize sidebar width"
      >
        {/* Quick Collapse / Expand Snap Button */}
        <button type="button"
          onClick={toggleCompactSidebar}
          title={sidebarWidth < 140 ? 'Expand Sidebar' : 'Collapse Sidebar'}
          className="absolute top-14 -left-3.5 w-7 h-7 rounded-full bg-[#0B2545] border border-[#163A63] text-white hover:bg-[#0284C7] flex items-center justify-center shadow-lg transition-all z-40 active:scale-95 cursor-pointer"
        >
          {sidebarWidth < 140 ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>

      {/* 3. Right Workspace / Main Content Area (Soft Ice Sky Tint Canvas with Rounded Pure White Container Framing) */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[#BAE6FD]">
        <Header />
        <main
          className="flex-1 overflow-y-auto relative bg-[#E0F2FE] md:rounded-tl-2xl border-t border-l border-sky-300/60 shadow-inner p-1.5 sm:p-2"
          onInputCapture={(e) => {
            if (e.target && !e.target.closest?.('[data-ignore-dirty="true"]')) {
              markDirty();
            }
          }}
          onChangeCapture={(e) => {
            if (e.target && !e.target.closest?.('[data-ignore-dirty="true"]')) {
              markDirty();
            }
          }}
        >
          <div className="min-h-full rounded-2xl bg-[#FFFFFF] border border-sky-200/80 shadow-sm">
            {renderActiveModule()}
          </div>
        </main>
      </div>

      {/* Excel-Style Unsaved Changes Confirmation Modal */}
      <UnsavedChangesModal
        isOpen={Boolean(pendingTransition)}
        onSaveAndProceed={confirmSaveAndProceed}
        onDiscardAndProceed={discardAndProceed}
        onCancel={cancelPendingTransition}
      />

      {/* First-Time User Onboarding Modal (Appears Strictly Once Ever Per User) */}
      {isAuthenticated && session && !isOnboarded && showOnboarding && (
        <OnboardingModal onClose={() => setShowOnboarding(false)} />
      )}

      {/* Toast Notification Banner */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 animate-bounce">
          <div className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl shadow-2xl border text-xs font-bold ${
            toastMessage.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-500'
              : toastMessage.type === 'error'
              ? 'bg-rose-600 text-white border-rose-500'
              : 'bg-slate-900 text-white border-slate-800'
          }`}>
            {toastMessage.type === 'success' ? <CheckCircle2 className="w-4 h-4"/> : <AlertCircle className="w-4 h-4"/>}
            <span>{toastMessage.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('MY PUMP ERP Error Boundary Caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen flex flex-col items-center justify-center bg-[#E0F2FE] p-6 text-center">
          <div className="max-w-md w-full bg-white border border-sky-200 rounded-2xl shadow-xl p-8 flex flex-col items-center space-y-4">
            <div className="p-4 rounded-full bg-rose-50 text-rose-600 border border-rose-200">
              <AlertCircle className="w-10 h-10" />
            </div>
            <h2 className="text-xl font-black tracking-tight text-slate-900">
              MY PUMP Application Error Recovered
            </h2>
            <p className="text-xs font-medium text-slate-700 leading-relaxed">
              {this.state.error?.message || 'A render issue occurred. Click below to reload state.'}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, error: null })}
              className="px-6 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold text-xs shadow-sm transition-all active:scale-95 cursor-pointer"
            >
              Recover Software Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppProvider>
          <AppContent />
        </AppProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
