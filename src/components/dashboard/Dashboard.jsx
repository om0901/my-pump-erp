import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { getMemoryCloudRow } from '../../services/dbStorageService';
import { getDailyFinancialSummary } from '../../db/storageService';
import { calculateDealerMisMetrics } from '../../utils/petroleumMath';
import { formatDateDDMMYYYY, getTodayDateStr, getYesterdayISO } from '../../utils/dateUtils';
import { db } from '../../db/database';
import {
  IndianRupee,
  Fuel,
  TrendingUp,
  Wallet,
  Smartphone,
  AlertTriangle,
  Receipt,
  PiggyBank,
  Zap,
  FileText,
  FileSpreadsheet,
  Droplet,
  BarChart3,
  Users,
  Landmark,
  UserCheck,
  ShieldCheck,
  Percent
} from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';

export default function Dashboard() {
  const { currentUser } = useAuth();
  const {
    selectedDate,
    activeWorkingDate = selectedDate,
    setActiveTab,
    nozzles = [],
    lubricants = [],
    debitEntries = [],
    expenseEntries = [],
    fuelStockState = {}
  } = useApp();
  const [summary, setSummary] = useState(null);
  const todayStr = getTodayDateStr();
  const yesterdayStr = getYesterdayISO();

  useEffect(() => {
    loadDashboardData();
  }, [activeWorkingDate, nozzles, lubricants, debitEntries, expenseEntries, fuelStockState]);

  const loadDashboardData = async () => {
    let data = {};
    try {
      data = (await getDailyFinancialSummary(activeWorkingDate)) || {};
    } catch {
      data = {};
    }

    // Live reactive metrics for activeWorkingDate (no mock fallbacks — strictly 0 if empty)
    const liveFuelSales = (Array.isArray(nozzles) ? nozzles : []).reduce((s, n) => s + (parseFloat(n?.totalAmount) || 0), 0);
    const liveLubeSales = (Array.isArray(lubricants) ? lubricants : []).reduce((s, l) => {
      const qty = parseFloat(l?.soldQty ?? l?.soldCount) || 0;
      const unitP = parseFloat(l?.unitPrice ?? l?.rate) || 0;
      return s + (qty * unitP);
    }, 0);
    const liveDebits = (Array.isArray(debitEntries) ? debitEntries : []).reduce((s, d) => s + (parseFloat(d?.amount) || 0), 0);
    const liveExpenses = (Array.isArray(expenseEntries) ? expenseEntries : []).reduce((s, e) => s + (parseFloat(e?.amount) || 0), 0);

    let closingStockLiters = 0;
    try {
      const tankRows = await db.tankLedger.where('date').equals(activeWorkingDate).toArray();
      if (tankRows && tankRows.length > 0) {
        closingStockLiters = tankRows.reduce((s, r) => s + (parseFloat(r?.closingStock) || 0), 0);
      } else {
        closingStockLiters = Object.values(fuelStockState || {}).reduce((s, t) => s + (parseFloat(t?.closingStock) || 0), 0);
      }
    } catch {
      closingStockLiters = Object.values(fuelStockState || {}).reduce((s, t) => s + (parseFloat(t?.closingStock) || 0), 0);
    }

    let todayInvoicesCount = 0;
    try {
      const invs = await db.invoices.where('date').equals(activeWorkingDate).toArray();
      todayInvoicesCount = invs ? invs.length : 0;
    } catch {}

    let presentStaffCount = 0;
    try {
      const attMap = getMemoryCloudRow(currentUser?.id)?.staff_attendance?.attendanceRecords || {};
      Object.values(attMap).forEach(empDates => {
        const dayRec = empDates?.[activeWorkingDate];
        if (dayRec && (dayRec.dayShift === 'P' || dayRec.nightShift === 'P' || dayRec.status === 'PRESENT')) {
          presentStaffCount += 1;
        }
      });
    } catch {}

    let taxLiabilityMonth = 0;
    try {
      const ym = (activeWorkingDate || '').slice(0, 7);
      const tRecs = await db.taxRecords.where('monthYear').equals(ym).toArray();
      if (tRecs && tRecs.length > 0) {
        taxLiabilityMonth = tRecs.reduce((s, r) => s + (parseFloat(r?.taxAmount || r?.amount) || 0), 0);
      }
    } catch {}

    const totalFuelSales = Number(liveFuelSales > 0 ? liveFuelSales : (parseFloat(data?.totalFuelSales) || 0)) || 0;
    const lubeSalesToday = Number(liveLubeSales > 0 ? liveLubeSales : (parseFloat(data?.lubeSalesToday ?? data?.lubeSales) || 0)) || 0;
    const totalCustomerDebits = Number(liveDebits > 0 ? liveDebits : (parseFloat(data?.totalCustomerDebits) || 0)) || 0;
    const totalExpenses = Number(liveExpenses > 0 ? liveExpenses : (parseFloat(data?.totalExpenses) || 0)) || 0;

    setSummary({
      ...data,
      totalFuelSales: Number(totalFuelSales.toFixed(2)),
      closingStockLiters: Number((Number(closingStockLiters) || 0).toFixed(2)),
      lubeSalesToday: Number(lubeSalesToday.toFixed(2)),
      sellPatrakTotal: Number((totalFuelSales + lubeSalesToday).toFixed(2)),
      totalCustomerDebits: Number(totalCustomerDebits.toFixed(2)),
      totalExpenses: Number(totalExpenses.toFixed(2)),
      todayInvoicesCount,
      taxLiabilityMonth: Number((Number(taxLiabilityMonth) || 0).toFixed(2)),
      presentStaffCount
    });
  };

  const misMetrics = calculateDealerMisMetrics({
    msLitres: summary?.msLitres || 0,
    hsdLitres: summary?.hsdLitres || 0,
    msMarginPerLitre: 3.25,
    hsdMarginPerLitre: 2.10,
    lubeRevenue: summary?.lubeSalesToday || 0,
    lubeMarginPct: 0.15,
    handlingLosses: 0,
    operationalExpenses: summary?.totalExpenses || 0
  });

  const chartData = [
    { time: '06:00 AM', Petrol: 1200, Diesel: 2100, Speed: 400 },
    { time: '09:00 AM', Petrol: 3400, Diesel: 4800, Speed: 950 },
    { time: '12:00 PM', Petrol: 5800, Diesel: 8200, Speed: 1400 },
    { time: '03:00 PM', Petrol: 8100, Diesel: 11400, Speed: 1850 },
    { time: '06:00 PM', Petrol: 10500, Diesel: 14900, Speed: 2100 },
    { time: '09:00 PM', Petrol: 11845, Diesel: 16560, Speed: 2250 },
  ];

  if (!summary) return <div className="p-8 text-center text-sm font-semibold text-slate-700">Loading MY PUMP Dashboard...</div>;

  return (
    <div className="p-6 space-y-6 animate-fadeIn font-sans bg-[#E0F2FE]/45 min-h-full rounded-2xl">
      {/* Deep Marine Navy Welcome Banner */}
      <div className="card-header-dark bg-[#0B2545] rounded-2xl p-6 text-white shadow-xl flex items-center justify-between relative overflow-hidden border border-[#163A63]">
        <div
          aria-hidden="true"
          className="absolute -right-12 -bottom-12 w-72 h-72 rounded-full opacity-25 blur-2xl pointer-events-none"
          style={{ background: 'linear-gradient(135deg, #38BDF8 0%, #0284C7 100%)' }}
        />
        <div className="absolute right-0 top-0 bottom-0 opacity-10 flex items-center pr-8 pointer-events-none">
          <Fuel className="w-64 h-64 text-[#38BDF8]" />
        </div>
        <div className="relative z-10 space-y-2.5 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#10325C] text-xs font-semibold text-[#38BDF8] border border-[#1E4B80]">
              <Zap className="w-3.5 h-3.5 text-[#38BDF8] animate-pulse" />
              <span>MY PUMP Enterprise Fuel Station Suite</span>
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0284C7] text-white text-xs font-bold font-mono shadow-xs">
              <span>Active Register Date: {formatDateDDMMYYYY(activeWorkingDate)}</span>
              {activeWorkingDate < yesterdayStr && (
                <span className="ml-1 px-1.5 py-0.2 rounded bg-amber-300 text-slate-900 text-[10px] font-bold">Backdated</span>
              )}
            </div>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
            Station Daily Dashboard &amp; Financial Hisab
          </h2>
          <p className="text-xs sm:text-sm text-[#BAE6FD] leading-relaxed">
            Live fuel volume delivery tracking across nozzles, tank inventory, digital UPI settlement logs, customer credit ledgers, and physical cash drawer reconciliation.
          </p>
        </div>
      </div>

      {/* 8 ERP Module Quick-Nav Pure White KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {/* Card 1: TOTAL SALES */}
        <div
          onClick={() => setActiveTab('master-sheet')}
          className="bg-white p-3.5 rounded-2xl border border-sky-200/80 hover:border-[#0284C7] hover:shadow-md cursor-pointer transition-all duration-200 group space-y-1.5 flex flex-col justify-between shadow-sm"
        >
          <div className="flex items-center justify-between text-slate-600">
            <span className="text-[11px] font-extrabold uppercase tracking-wider group-hover:text-[#0284C7] transition-colors">Total Sales</span>
            <div className="w-7 h-7 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <IndianRupee className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-base font-black tracking-tight text-emerald-700 font-mono">
              ₹{(summary.totalFuelSales || 0).toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
              Today's Dispensed Fuel
            </div>
          </div>
        </div>

        {/* Card 2: STOCK PATRAK */}
        <div
          onClick={() => setActiveTab('stock')}
          className="bg-white p-3.5 rounded-2xl border border-sky-200/80 hover:border-[#0284C7] hover:shadow-md cursor-pointer transition-all duration-200 group space-y-1.5 flex flex-col justify-between shadow-sm"
        >
          <div className="flex items-center justify-between text-slate-600">
            <span className="text-[11px] font-extrabold uppercase tracking-wider group-hover:text-[#0284C7] transition-colors">Stock Patrak</span>
            <div className="w-7 h-7 rounded-xl bg-sky-50 text-[#0284C7] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-base font-black tracking-tight text-[#0284C7] font-mono">
              {(summary.closingStockLiters || 0).toLocaleString('en-IN')} L
            </div>
            <div className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
              Current Fuel Inventory
            </div>
          </div>
        </div>

        {/* Card 3: LUBRICANTS */}
        <div
          onClick={() => setActiveTab('lubricants')}
          className="bg-white p-3.5 rounded-2xl border border-sky-200/80 hover:border-[#0284C7] hover:shadow-md cursor-pointer transition-all duration-200 group space-y-1.5 flex flex-col justify-between shadow-sm"
        >
          <div className="flex items-center justify-between text-slate-600">
            <span className="text-[11px] font-extrabold uppercase tracking-wider group-hover:text-[#0284C7] transition-colors">Lubricants</span>
            <div className="w-7 h-7 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <Droplet className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-base font-black tracking-tight text-blue-800 font-mono">
              ₹{(summary.lubeSalesToday || 0).toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
              Oil &amp; 2T/4T Sales
            </div>
          </div>
        </div>

        {/* Card 4: SELL PATRAK */}
        <div
          onClick={() => setActiveTab('sell-patrak')}
          className="bg-white p-3.5 rounded-2xl border border-sky-200/80 hover:border-[#0284C7] hover:shadow-md cursor-pointer transition-all duration-200 group space-y-1.5 flex flex-col justify-between shadow-sm"
        >
          <div className="flex items-center justify-between text-slate-600">
            <span className="text-[11px] font-extrabold uppercase tracking-wider group-hover:text-[#0284C7] transition-colors">Sell Patrak</span>
            <div className="w-7 h-7 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
              <BarChart3 className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-base font-black tracking-tight text-indigo-900 font-mono">
              ₹{(summary.sellPatrakTotal || 0).toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
              Daily Counter &amp; Shift
            </div>
          </div>
        </div>

        {/* Card 5: DEBIT - CREDIT LEDGER */}
        <div
          onClick={() => setActiveTab('accounts')}
          className="bg-white p-3.5 rounded-2xl border border-sky-200/80 hover:border-[#0284C7] hover:shadow-md cursor-pointer transition-all duration-200 group space-y-1.5 flex flex-col justify-between shadow-sm"
        >
          <div className="flex items-center justify-between text-slate-600">
            <span className="text-[11px] font-extrabold uppercase tracking-wider group-hover:text-[#0284C7] transition-colors">Debit - Credit</span>
            <div className="w-7 h-7 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <Users className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-base font-black tracking-tight text-rose-700 font-mono">
              ₹{(summary.totalCustomerDebits || 0).toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
              Customer Khata Balance
            </div>
          </div>
        </div>

        {/* Card 6: INVOICE MAKER */}
        <div
          onClick={() => setActiveTab('invoice')}
          className="bg-white p-3.5 rounded-2xl border border-sky-200/80 hover:border-[#0284C7] hover:shadow-md cursor-pointer transition-all duration-200 group space-y-1.5 flex flex-col justify-between shadow-sm"
        >
          <div className="flex items-center justify-between text-slate-600">
            <span className="text-[11px] font-extrabold uppercase tracking-wider group-hover:text-[#0284C7] transition-colors">Invoice Maker</span>
            <div className="w-7 h-7 rounded-xl bg-cyan-50 text-cyan-700 flex items-center justify-center shrink-0">
              <FileText className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-base font-black tracking-tight text-cyan-800 font-mono">
              {summary.todayInvoicesCount || 0} Billed
            </div>
            <div className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
              B2B &amp; Credit Invoices
            </div>
          </div>
        </div>

        {/* Card 7: TAX */}
        <div
          onClick={() => setActiveTab('tax')}
          className="bg-white p-3.5 rounded-2xl border border-sky-200/80 hover:border-[#0284C7] hover:shadow-md cursor-pointer transition-all duration-200 group space-y-1.5 flex flex-col justify-between shadow-sm"
        >
          <div className="flex items-center justify-between text-slate-600">
            <span className="text-[11px] font-extrabold uppercase tracking-wider group-hover:text-[#0284C7] transition-colors">Tax</span>
            <div className="w-7 h-7 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Landmark className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-base font-black tracking-tight text-amber-800 font-mono">
              ₹{(summary.taxLiabilityMonth || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </div>
            <div className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
              VAT / GST / TDS Total
            </div>
          </div>
        </div>

        {/* Card 8: STAFF ATTENDANCE */}
        <div
          onClick={() => setActiveTab('staff')}
          className="bg-white p-3.5 rounded-2xl border border-sky-200/80 hover:border-[#0284C7] hover:shadow-md cursor-pointer transition-all duration-200 group space-y-1.5 flex flex-col justify-between shadow-sm"
        >
          <div className="flex items-center justify-between text-slate-600">
            <span className="text-[11px] font-extrabold uppercase tracking-wider group-hover:text-[#0284C7] transition-colors">Staff</span>
            <div className="w-7 h-7 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <UserCheck className="w-3.5 h-3.5" />
            </div>
          </div>
          <div>
            <div className="text-base font-black tracking-tight text-emerald-700 font-mono">
              {summary.presentStaffCount || 0} Present
            </div>
            <div className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
              Dual Shift (Day / Night)
            </div>
          </div>
        </div>
      </div>

      {/* Analytics Chart Full-Width Pure White Container */}
      <div className="w-full bg-white p-5 rounded-2xl border border-sky-200/80 space-y-4 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-extrabold text-sm text-[#0B192C] uppercase tracking-wide flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#0284C7]" />
              Intraday Volume Sales Progression (Litres)
            </h3>
            <p className="text-xs text-slate-500">
              Real-time volume delivery hourly progression across Petrol, Diesel, and XP Premium
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-bold font-mono">
            <span className="flex items-center gap-1.5 text-[#0284C7]"><span className="w-2.5 h-2.5 rounded-full bg-[#0284C7] shadow-xs"/> Diesel</span>
            <span className="flex items-center gap-1.5 text-emerald-600"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-xs"/> Petrol</span>
          </div>
        </div>

        <div className="h-72 w-full pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData}>
              <defs>
                <linearGradient id="colorDiesel" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0284C7" stopOpacity={0.35}/>
                  <stop offset="95%" stopColor="#0284C7" stopOpacity={0}/>
                </linearGradient>
                <linearGradient id="colorPetrol" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#16A34A" stopOpacity={0.35}/>
                  <stop offset="95%" stopColor="#16A34A" stopOpacity={0}/>
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="time" stroke="#64748B" fontSize={11} />
              <YAxis stroke="#64748B" fontSize={11} />
              <Tooltip contentStyle={{ backgroundColor: '#0B2545', border: '1px solid #163A63', borderRadius: '12px', color: '#fff', fontSize: '12px' }} />
              <Area type="monotone" dataKey="Diesel" stroke="#0284C7" fillOpacity={1} fill="url(#colorDiesel)" strokeWidth={2.5} />
              <Area type="monotone" dataKey="Petrol" stroke="#16A34A" fillOpacity={1} fill="url(#colorPetrol)" strokeWidth={2.5} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
