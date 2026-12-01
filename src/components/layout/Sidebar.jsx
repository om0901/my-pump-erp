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
  UserPlus
} from 'lucide-react';

export default function Sidebar({ width = 260 }) {
  const { activeTab, setActiveTab } = useApp();
  const { isAuthenticated, openAuthModal } = useAuth();
  const isCompact = width < 140;

  const menuItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, isPrimary: true },
    { id: 'master-sheet', label: 'Rojmel', icon: Layers },
    { id: 'stock', label: 'Stock Patrak', icon: FileSpreadsheet },
    { id: 'lubricants', label: 'Lubricants', icon: Droplet },
    { id: 'sell-patrak', label: 'Sell Patrak', icon: BarChart3 },
    { id: 'expenses', label: 'Other Accounts', icon: Receipt },
    { id: 'accounts', label: 'Debit - Credit Ledger', icon: Users },
    { id: 'banking', label: 'Bank Hisab', icon: Building2 },
    { id: 'invoice', label: 'Invoice Maker', icon: FileText },
    { id: 'tax', label: 'Tax', icon: Landmark },
    { id: 'staff', label: 'Staff Attendance', icon: UserCheck },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <aside
      style={{ width: `${width}px` }}
      className="relative bg-[#0E3A2C] text-white border-r border-[#1B5C47] flex flex-col h-screen sticky top-0 z-20 transition-all duration-150 overflow-hidden shadow-xl p-3 space-y-1.5"
    >
      {/* Brand Header */}
      <div className={`pb-3 border-b border-[#1B5C47] flex items-center ${isCompact ? 'justify-center' : 'gap-2.5 px-1'}`}>
        <div
          style={{ background: 'linear-gradient(135deg, #10B981 0%, #059669 100%)' }}
          className="relative w-8 h-8 rounded-lg flex items-center justify-center text-white shadow-md shadow-emerald-500/25 shrink-0"
        >
          <Fuel className="w-4 h-4 text-white" />
          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-300 border border-[#0E3A2C] animate-pulse" />
        </div>

        {!isCompact && (
          <div className="overflow-hidden whitespace-nowrap">
            <h1 className="text-[14px] font-bold text-white tracking-tight">
              MY PUMP
            </h1>
            <p className="text-[10px] text-[#A7C4B8] font-medium tracking-wider uppercase">
              Fuel Station ERP
            </p>
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto space-y-1 py-1.5 relative z-10">
        {menuItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              type="button"
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              title={isCompact ? item.label : undefined}
              className={`w-full flex items-center ${
                isCompact ? 'justify-center px-0 py-2' : 'justify-between px-3 py-2'
              } text-xs transition-all duration-200 group cursor-pointer rounded-xl ${
                isActive
                  ? 'bg-emerald-500/20 border-l-4 border-emerald-400 text-white font-semibold shadow-xs'
                  : 'text-[#A7C4B8] hover:text-white hover:bg-[#144D3B] font-medium'
              }`}
            >
              <div className={`flex items-center ${isCompact ? 'justify-center' : 'gap-2.5'} shrink-0`}>
                <Icon
                  className={`w-4 h-4 transition-transform duration-200 group-hover:scale-105 ${
                    isActive
                      ? 'text-emerald-300'
                      : 'text-[#A7C4B8] group-hover:text-emerald-300'
                  }`}
                />
                {!isCompact && <span className="truncate">{item.label}</span>}
              </div>

              {!isCompact && isActive && (
                <ChevronRight className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Footer + Curved Emerald Mint Decorative Wave */}
      <div className="relative pt-10 pb-2 border-t border-[#1B5C47] space-y-1.5 px-1 overflow-hidden">
        <svg
          aria-hidden="true"
          viewBox="0 0 260 90"
          preserveAspectRatio="none"
          className="pointer-events-none absolute -bottom-2 -left-3 w-[112%] h-24 opacity-95"
        >
          <defs>
            <linearGradient id="sidebarEmeraldWave" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#10B981" />
              <stop offset="100%" stopColor="#059669" />
            </linearGradient>
          </defs>
          <path
            d="M0,18 C65,0 95,62 175,58 C215,56 240,68 260,82 L260,90 L0,90 Z"
            fill="url(#sidebarEmeraldWave)"
            opacity="0.22"
          />
          <path
            d="M0,36 C55,14 95,70 168,72 C205,73 230,80 260,90 L0,90 Z"
            fill="url(#sidebarEmeraldWave)"
            opacity="0.65"
          />
        </svg>

        {!isAuthenticated ? (
          !isCompact ? (
            <div className="grid grid-cols-2 gap-1.5 relative z-10">
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="px-2 py-1.5 rounded-lg bg-[#144D3B] hover:bg-[#1B5C47] text-white border border-[#236B53] font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                <LogIn className="w-3 h-3 text-emerald-400" />
                <span>Login</span>
              </button>

              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                className="px-2 py-1.5 rounded-lg bg-[#059669] hover:bg-[#047857] text-white font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer shadow-xs"
              >
                <UserPlus className="w-3 h-3" />
                <span>Sign Up</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 relative z-10">
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="p-1.5 rounded-lg bg-[#144D3B] text-emerald-400 hover:bg-[#1B5C47]"
                title="Login"
              >
                <LogIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                className="p-1.5 rounded-lg bg-[#059669] text-white"
                title="Sign Up"
              >
                <UserPlus className="w-4 h-4" />
              </button>
            </div>
          )
        ) : null}

        {!isCompact ? (
          <p className="relative z-10 text-[10px] font-normal leading-relaxed tracking-tight text-[#A7C4B8] pt-1 text-center">
            Developed By <span className="text-white font-semibold">OM Raval</span>
          </p>
        ) : (
          <div className="relative z-10 text-center text-[9px] font-bold text-[#A7C4B8] pt-1">
            MY PUMP
          </div>
        )}
      </div>
    </aside>
  );
}
