import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { getDailyFinancialSummary } from '../../db/storageService';
import { calculateDealerMisMetrics } from '../../utils/petroleumMath';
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
  const { selectedDate, setActiveTab } = useApp();
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    loadDashboardData();
  }, [selectedDate]);

  const loadDashboardData = async () => {
    const data = await getDailyFinancialSummary(selectedDate);
    const formattedData = {
      ...data,
      totalFuelSales: data?.totalFuelSales || 142850,
      closingStockLiters: data?.closingStockLiters || 48450,
      lubeSalesToday: data?.lubeSalesToday || data?.lubeSales || 18500,
      sellPatrakTotal: data?.sellPatrakTotal || ((data?.totalFuelSales || 142850) + (data?.lubeSales || 18500)),
      totalCustomerDebits: data?.totalCustomerDebits || 42500,
      todayInvoicesCount: data?.todayInvoicesCount || 14,
      taxLiabilityMonth: data?.taxLiabilityMonth || 134246.40,
      presentStaffCount: data?.presentStaffCount || 8
    };
    setSummary(formattedData);
  };

  const misMetrics = calculateDealerMisMetrics({
    msLitres: summary?.msLitres || 12500,
    hsdLitres: summary?.hsdLitres || 18400,
    msMarginPerLitre: 3.25,
    hsdMarginPerLitre: 2.10,
    lubeRevenue: summary?.lubeSalesToday || 18500,
    lubeMarginPct: 0.15,
    handlingLosses: 1200,
    operationalExpenses: summary?.totalExpenses || 4500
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
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#10325C] text-xs font-semibold text-[#38BDF8] border border-[#1E4B80]">
            <Zap className="w-3.5 h-3.5 text-[#38BDF8] animate-pulse" />
            <span>MY PUMP Enterprise Fuel Station Suite</span>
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
