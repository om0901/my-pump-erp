import React from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import {
  Layers,
  LayoutDashboard,
  Fuel,
  FileSpreadsheet,
  Droplet,
  BarChart3,
  Users,
  Receipt,
  FileText,
  Landmark,
  UserCheck,
  Building2,
  Settings,
  ChevronRight,
  LogIn,
  UserPlus,
  Archive,
  FlaskConical
} from 'lucide-react';

export default function Sidebar({ width = 260 }) {
  const { activeTab, setActiveTab } = useApp();
  const { isAuthenticated, openAuthModal } = useAuth();
  const isCompact = width < 140;

  const menuItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, isPrimary: true },
    { id: 'master-sheet', label: 'Rojmel', icon: Layers },
    { id: 'shift-archive', label: 'Historical Data', icon: Archive },
    { id: 'stock', label: 'Stock Patrak', icon: FileSpreadsheet },
    { id: 'lubricants', label: 'Lubricants', icon: Droplet },
    { id: 'sell-patrak', label: 'Sell Patrak', icon: BarChart3 },
    { id: 'expenses', label: 'Other Accounts', icon: Receipt },
    { id: 'accounts', label: 'Debit - Credit Ledger', icon: Users },
    { id: 'banking', label: 'Bank Hisab', icon: Building2 },
    { id: 'invoice', label: 'Invoice Maker', icon: FileText },
    { id: 'tax', label: 'Tax', icon: Landmark },
    { id: 'staff', label: 'Staff Attendance', icon: UserCheck },
    { id: 'dsr-density', label: 'DSR & Density', icon: FlaskConical },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <aside
      style={{ width: `${width}px` }}
      className="relative bg-[#07090E] text-white border-r border-[#141923] flex flex-col h-screen sticky top-0 z-20 transition-all duration-75 overflow-hidden shadow-xl pt-3 px-0 pb-0"
    >
      {/* Brand Header */}
      <div className={`pb-3 mx-3 border-b border-[#141923] flex items-center ${isCompact ? 'justify-center' : 'gap-2.5 px-1'}`}>
        <div
          style={{ background: 'linear-gradient(135deg, #F59E0B 0%, #EA580C 100%)' }}
          className="relative w-8 h-8 rounded-lg flex items-center justify-center text-white shadow-md shadow-sky-500/20 shrink-0"
        >
          <Fuel className="w-4 h-4 text-white" />
          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#38BDF8] border border-[#07090E] animate-pulse" />
        </div>

        {!isCompact && (
          <div className="overflow-hidden whitespace-nowrap">
            <h1 className="text-[14px] font-bold text-white tracking-tight">
              MY PUMP
            </h1>
            <p className="text-[10px] text-[#94A3B8] font-medium tracking-wider uppercase">
              Fuel Station ERP
            </p>
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto space-y-1 py-2.5 px-3 relative z-10">
        {menuItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              type="button"
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              title={isCompact ? item.label : undefined}
              className={`w-full flex items-center ${isCompact ? 'justify-center px-0 py-2' : 'justify-between px-3 py-2'
                } text-xs transition-all duration-150 group cursor-pointer rounded-xl ${isActive
                  ? 'bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#38BDF8] text-white font-semibold shadow-md shadow-sky-500/25'
                  : 'text-[#CBD5E1] hover:text-white hover:bg-[#111622] font-medium'
                }`}
            >
              <div className={`flex items-center ${isCompact ? 'justify-center' : 'gap-2.5'} shrink-0`}>
                <Icon
                  className={`w-4 h-4 transition-transform duration-150 group-hover:scale-105 ${isActive
                      ? 'text-white'
                      : 'text-[#CBD5E1] group-hover:text-[#38BDF8]'
                    }`}
                />
                {!isCompact && <span className="truncate">{item.label}</span>}
              </div>

              {!isCompact && isActive && (
                <ChevronRight className="w-3.5 h-3.5 text-white shrink-0" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Footer + Full-Width Flush Edge-to-Edge Sky-Blue Decorative Wave */}
      <div className="relative w-full left-0 right-0 bottom-0 m-0 p-0 pt-10 pb-3 border-t border-[#141923]">
        {/* Edge-to-edge SVG Wave Accent */}
        <svg
          aria-hidden="true"
          viewBox="0 0 260 90"
          preserveAspectRatio="none"
          className="pointer-events-none absolute left-0 right-0 bottom-0 w-full h-24 block"
        >
          <defs>
            <linearGradient id="sidebarSkyWave" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#0284C7" />
            </linearGradient>
          </defs>
          <path
            d="M0,26 C62,4 115,62 182,52 C218,46 242,58 260,74 L260,90 L0,90 Z"
            fill="url(#sidebarSkyWave)"
            opacity="0.35"
          />
          <path
            d="M0,42 C58,18 108,72 178,68 C215,66 240,76 260,90 L0,90 Z"
            fill="url(#sidebarSkyWave)"
            opacity="0.92"
          />
        </svg>

        {!isAuthenticated ? (
          !isCompact ? (
            <div className="grid grid-cols-2 gap-1.5 relative z-10 px-3 mb-2">
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="px-2 py-1.5 rounded-lg bg-[#0B2545] hover:bg-[#10325C] text-white border border-[#163A63] font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                <LogIn className="w-3 h-3 text-[#38BDF8]" />
                <span>Login</span>
              </button>

              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                className="px-2 py-1.5 rounded-lg bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer shadow-xs"
              >
                <UserPlus className="w-3 h-3" />
                <span>Sign Up</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 relative z-10 px-2 mb-2">
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="p-1.5 rounded-lg bg-[#0B2545] text-[#38BDF8] hover:bg-[#10325C]"
                title="Login"
              >
                <LogIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                className="p-1.5 rounded-lg bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] text-white"
                title="Sign Up"
              >
                <UserPlus className="w-4 h-4" />
              </button>
            </div>
          )
        ) : null}

        {!isCompact ? (
          <p className="relative z-10 text-xs font-medium leading-relaxed tracking-tight text-white pt-1 text-center px-3 drop-shadow-xs">
            Developed By <span className="text-white font-semibold">OM Raval</span>
          </p>
        ) : (
          <div className="relative z-10 text-center text-[9px] font-bold text-white pt-1">
            MY PUMP
          </div>
        )}
      </div>
    </aside>
  );
}
