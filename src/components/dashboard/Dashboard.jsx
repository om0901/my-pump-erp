import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { calculateLubricantRowTotal, getShiftSnapshotForDate } from '../../db/storageService';
import {
  ArrowRight,
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Droplet,
  FileSpreadsheet,
  Fuel,
  IndianRupee,
  Landmark,
  Receipt,
  Sparkles,
  UserCheck,
  Users,
  Wallet
} from 'lucide-react';

export default function Dashboard() {
  const {
    selectedDate,
    activeShift,
    setActiveTab,
    stationProfile,
    dips,
    rates,
    fuelRates,
    nozzles,
    lubricants,
    expenseEntries,
    otherIncomeEntries,
    debitEntries,
    jamaEntries,
    bankEntries,
    digitalPayEntries,
    smartMoneyEntries,
    fuelStockState,
    hasUnsavedChanges
  } = useApp();

  const { currentUser } = useAuth();
  const [shiftOpeningSilak, setShiftOpeningSilak] = useState(null);
  const [staffSummary, setStaffSummary] = useState({ present: 0, total: 0 });

  const formatDisplayDate = (isoDate) => {
    if (!isoDate || typeof isoDate !== 'string') return '';
    const parts = isoDate.split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return isoDate;
  };

  const stationName =
    stationProfile?.fuelStationName?.trim() ||
    currentUser?.fuelStationName?.trim() ||
    'MY PETROL PUMP';
  const ownerName =
    stationProfile?.ownerName?.trim() ||
    currentUser?.ownerName?.trim() ||
    'Station Owner';

  const shortShiftLabel = useMemo(() => {
    const s = (activeShift || '').toLowerCase();
    if (s.includes('night')) return 'Night Shift';
    return 'Day Shift';
  }, [activeShift]);

  // Load shift snapshot opening silak & live staff present count for selectedDate
  useEffect(() => {
    let mounted = true;

    const loadSnapshotAndStaff = async () => {
      try {
        const { snapshot } = await getShiftSnapshotForDate(selectedDate, activeShift);
        if (mounted) {
          if (snapshot && snapshot.openingShreeSilak !== undefined && snapshot.openingShreeSilak !== '') {
            setShiftOpeningSilak(parseFloat(snapshot.openingShreeSilak) || 0);
          } else {
            setShiftOpeningSilak(null);
          }
        }
      } catch {
        if (mounted) setShiftOpeningSilak(null);
      }

      // Compute staff present count for selectedDate from localStorage attendance map
      try {
        const dateKey = selectedDate || new Date().toISOString().split('T')[0];
        const ym = dateKey.slice(0, 7);
        const dayNum = parseInt(dateKey.split('-')[2], 10);

        const rawRoster = localStorage.getItem('staff_roster');
        const roster = rawRoster ? JSON.parse(rawRoster) : [];
        const rawMonthAtt =
          localStorage.getItem(`staff_monthly_attendance_${ym}`) ||
          localStorage.getItem(`staff_attendance_map_${ym}`);
        const monthAtt = rawMonthAtt ? JSON.parse(rawMonthAtt) : {};

        let presentCount = 0;
        if (Array.isArray(roster) && roster.length > 0 && !Number.isNaN(dayNum)) {
          roster.forEach((emp) => {
            const empDays = monthAtt?.[emp.id] || {};
            const dayObj = empDays?.[dayNum] || empDays?.[String(dayNum)];
            const dShift = parseFloat(dayObj?.dayShift) || 0;
            const nShift = parseFloat(dayObj?.nightShift) || 0;
            if (dShift > 0 || nShift > 0) {
              presentCount += 1;
            }
          });
        }
        if (mounted) {
          setStaffSummary({
            present: presentCount,
            total: Array.isArray(roster) ? roster.length : 0
          });
        }
      } catch {
        if (mounted) setStaffSummary({ present: 0, total: 0 });
      }
    };

    loadSnapshotAndStaff();
    return () => {
      mounted = false;
    };
  }, [selectedDate, activeShift]);

  // --- LIVE SECTION A-I AGGREGATIONS (STRICT ZERO FALLBACKS) ---
  const metrics = useMemo(() => {
    const safeNozzles = Array.isArray(nozzles) ? nozzles : [];
    const safeLubes = Array.isArray(lubricants) ? lubricants : [];
    const safeDebits = Array.isArray(debitEntries) ? debitEntries : [];
    const safeJama = Array.isArray(jamaEntries) ? jamaEntries : [];
    const safeOtherIncome = Array.isArray(otherIncomeEntries) ? otherIncomeEntries : [];
    const safeExpenses = Array.isArray(expenseEntries) ? expenseEntries : [];
    const safeBanks = Array.isArray(bankEntries) ? bankEntries : [];
    const safeDigital = Array.isArray(digitalPayEntries) ? digitalPayEntries : [];
    const safeSmart = Array.isArray(smartMoneyEntries) ? smartMoneyEntries : [];

    let petrolLitres = 0;
    let petrolAmount = 0;
    let dieselLitres = 0;
    let dieselAmount = 0;
    let speedLitres = 0;
    let speedAmount = 0;
    let cngKg = 0;
    let cngAmount = 0;

    safeNozzles.forEach((n) => {
      const p = (n?.productName || '').toLowerCase();
      const l = parseFloat(n?.salesLitres) || 0;
      const amt = parseFloat(n?.totalAmount) || 0;

      if (p.includes('diesel') || p.includes('hsd')) {
        dieselLitres += l;
        dieselAmount += amt;
      } else if (p.includes('speed') || p.includes('xp') || p.includes('power') || p.includes('premium')) {
        speedLitres += l;
        speedAmount += amt;
      } else if (p.includes('cng')) {
        cngKg += l;
        cngAmount += amt;
      } else {
        petrolLitres += l;
        petrolAmount += amt;
      }
    });

    const totalFuelLitres = petrolLitres + dieselLitres + speedLitres;
    const totalFuelSalesAmount = petrolAmount + dieselAmount + speedAmount + cngAmount;

    const totalLubeSales = safeLubes.reduce((acc, item) => acc + calculateLubricantRowTotal(item), 0);
    const totalJamaRecovered = safeJama.reduce((acc, j) => acc + (parseFloat(j?.amount) || 0), 0);
    const totalOtherIncome = safeOtherIncome.reduce((acc, i) => acc + (parseFloat(i?.amount) || 0), 0);

    const openingSilak =
      shiftOpeningSilak !== null
        ? shiftOpeningSilak
        : parseFloat(stationProfile?.openingShreeSilak) || 0;

    const totalInflow = openingSilak + totalFuelSalesAmount + totalLubeSales + totalJamaRecovered + totalOtherIncome;

    const activeDebitCount = safeDebits.filter((d) => (parseFloat(d?.amount) || 0) > 0).length;
    const totalCustomerDebits = safeDebits.reduce((acc, d) => acc + (parseFloat(d?.amount) || 0), 0);
    const totalDigitalPay = safeDigital.reduce((acc, d) => acc + (parseFloat(d?.amount) || 0), 0);
    const totalSmartMoney = safeSmart.reduce((acc, s) => acc + (parseFloat(s?.amount) || 0), 0);
    const totalDigitalSettlements = totalDigitalPay + totalSmartMoney;
    const totalExpenses = safeExpenses.reduce((acc, e) => acc + (parseFloat(e?.amount) || 0), 0);
    const totalBankDeposits = safeBanks.reduce((acc, b) => acc + (parseFloat(b?.amount) || 0), 0);

    const totalDeductions = totalCustomerDebits + totalDigitalSettlements + totalExpenses + totalBankDeposits;
    const closingShreeSilak = totalInflow - totalDeductions;
    const combinedDigitalAndBank = totalDigitalSettlements + totalBankDeposits;

    return {
      petrolLitres,
      petrolAmount,
      dieselLitres,
      dieselAmount,
      speedLitres,
      speedAmount,
      cngKg,
      cngAmount,
      totalFuelLitres,
      totalFuelSalesAmount,
      totalLubeSales,
      openingSilak,
      closingShreeSilak,
      totalCustomerDebits,
      activeDebitCount,
      totalDigitalSettlements,
      totalBankDeposits,
      combinedDigitalAndBank
    };
  }, [
    nozzles,
    lubricants,
    debitEntries,
    jamaEntries,
    otherIncomeEntries,
    expenseEntries,
    bankEntries,
    digitalPayEntries,
    smartMoneyEntries,
    shiftOpeningSilak,
    stationProfile?.openingShreeSilak
  ]);

  const activeRates = fuelRates || rates || {};
  const msRate = parseFloat(activeRates['Motor Spirit (Petrol)']) || 0;
  const hsdRate = parseFloat(activeRates['High Speed Diesel']) || 0;
  const xpRate = parseFloat(activeRates['Speed Petrol'] ?? activeRates['XP Premium Petrol']) || 0;
  const cngRate = parseFloat(activeRates['CNG']) || 0;

  // Tank dip vs stock bars data
  const tankProgressItems = useMemo(() => {
    const msDip = parseFloat(dips?.msDipLiters) || parseFloat(fuelStockState?.['PETROL (MS)']?.closingStock) || 0;
    const hsdDip = parseFloat(dips?.hsdDipLiters) || parseFloat(fuelStockState?.['DIESEL (HSD)']?.closingStock) || 0;
    const xpDip = parseFloat(dips?.speedDipLiters) || parseFloat(fuelStockState?.['SMART FUEL']?.closingStock) || 0;

    return [
      {
        id: 'ms',
        label: 'MS Petrol (Tank 1)',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        barClass: 'bg-emerald-500',
        tankClass: 'bg-emerald-600 text-white',
        tankTag: 'Tank 1',
        dipLitres: msDip,
        dispensed: metrics.petrolLitres,
        revenue: metrics.petrolAmount,
        unit: 'L',
        capacityRef: Math.max(20000, msDip + metrics.petrolLitres, 1)
      },
      {
        id: 'hsd',
        label: 'HSD Diesel (Tank 2)',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
        barClass: 'bg-amber-500',
        tankClass: 'bg-orange-600 text-white',
        tankTag: 'Tank 2',
        dipLitres: hsdDip,
        dispensed: metrics.dieselLitres,
        revenue: metrics.dieselAmount,
        unit: 'L',
        capacityRef: Math.max(20000, hsdDip + metrics.dieselLitres, 1)
      },
      {
        id: 'xp',
        label: 'XP Speed (Tank 3)',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
        barClass: 'bg-rose-500',
        tankClass: 'bg-red-600 text-white',
        tankTag: 'Tank 3',
        dipLitres: xpDip,
        dispensed: metrics.speedLitres,
        revenue: metrics.speedAmount,
        unit: 'L',
        capacityRef: Math.max(10000, xpDip + metrics.speedLitres, 1)
      }
    ];
  }, [dips, fuelStockState, metrics]);

  const pendingAlerts = useMemo(() => {
    const alerts = [];
    if (hasUnsavedChanges) {
      alerts.push({
        type: 'warning',
        text: 'Unsaved edits in current register — save before switching shifts.'
      });
    }
    if (msRate === 0 && hsdRate === 0) {
      alerts.push({
        type: 'info',
        text: 'Fuel rates are currently Rs. 0.00. Update rates inside Rojmel → Daily Price Master.'
      });
    }
    if ((parseFloat(dips?.msDipLiters) || 0) === 0 && (parseFloat(dips?.hsdDipLiters) || 0) === 0) {
      alerts.push({
        type: 'info',
        text: 'No underground tank dip volumes recorded yet for today.'
      });
    }
    if (alerts.length === 0) {
      alerts.push({
        type: 'ok',
        text: 'All station ledgers, fuel rates, and balances are synced.'
      });
    }
    return alerts;
  }, [hasUnsavedChanges, msRate, hsdRate, dips]);

  const formatRs = (val) =>
    `₹${(Number(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div className="p-4 sm:p-6 space-y-5 animate-fadeIn font-sans max-w-[1600px] mx-auto">
      {/* 1. TOP HERO BANNER */}
      <div className="bg-[#0E3A2C] text-white rounded-2xl p-6 shadow-[0_6px_24px_rgba(14,58,44,0.16)] border border-[#1B5C47] relative overflow-hidden flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 w-64 h-64 rounded-full bg-emerald-400/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-24 -bottom-16 w-52 h-52 rounded-full bg-emerald-500/10 blur-2xl"
        />

        <div className="relative z-10 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-xs font-semibold">
              <Clock className="w-3.5 h-3.5 text-emerald-300" />
              <span>{shortShiftLabel}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#144D3B] text-[#A7C4B8] border border-[#236B53] text-xs font-mono font-semibold">
              <Calendar className="w-3.5 h-3.5 text-emerald-400" />
              <span>{formatDisplayDate(selectedDate)}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#144D3B] text-[#A7C4B8] border border-[#236B53] text-xs font-medium">
              <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Owner: {ownerName}</span>
            </span>
          </div>

          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white uppercase">
            {stationName}
          </h2>
          <p className="text-xs sm:text-sm text-[#A7C4B8] max-w-2xl leading-relaxed">
            Real-time Bento command center for active nozzle revenue, drawer cash Silak, underground tank stock, and shift settlements.
          </p>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('master-sheet')}
            className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm px-5 py-3 rounded-xl shadow-md transition-all duration-200 hover:-translate-y-0.5 flex items-center gap-2 cursor-pointer active:scale-95"
          >
            <span>Open Today&apos;s Rojmel</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 2. ROW 1 — 4 LIVE KPI STAT CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Today's Fuel Revenue */}
        <div
          onClick={() => setActiveTab('master-sheet')}
          className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_12px_rgba(14,58,44,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-emerald-300 cursor-pointer flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Today&apos;s Fuel Revenue
            </span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200/80 flex items-center justify-center shrink-0">
              <Fuel className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono tabular-nums">
              {formatRs(metrics.totalFuelSalesAmount)}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono">
                {metrics.totalFuelLitres.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L
              </span>
              {metrics.cngKg > 0 && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200 font-mono">
                  {metrics.cngKg.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kg CNG
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Card 2: Closing Shree Silak (Drawer Cash) */}
        <div
          onClick={() => setActiveTab('master-sheet')}
          className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_12px_rgba(14,58,44,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-emerald-300 cursor-pointer flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Closing Shree Silak
            </span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/80 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className={`text-2xl font-extrabold tracking-tight font-mono tabular-nums ${metrics.closingShreeSilak >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
              {formatRs(metrics.closingShreeSilak)}
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>Live Drawer Cash (Sec I)</span>
              <span className="font-mono font-semibold text-slate-700">
                Op: {formatRs(metrics.openingSilak)}
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Total Credit / Udhar Given */}
        <div
          onClick={() => setActiveTab('accounts')}
          className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_12px_rgba(14,58,44,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-rose-300 cursor-pointer flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Total Credit / Udhar
            </span>
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 border border-rose-200/80 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono tabular-nums">
              {formatRs(metrics.totalCustomerDebits)}
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>Section E Debit Slips</span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold">
                {metrics.activeDebitCount} Slips
              </span>
            </div>
          </div>
        </div>

        {/* Card 4: Digital & Bank Settlements */}
        <div
          onClick={() => setActiveTab('banking')}
          className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_12px_rgba(14,58,44,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-sky-300 cursor-pointer flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Digital &amp; Bank
            </span>
            <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 border border-sky-200/80 flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono tabular-nums">
              {formatRs(metrics.combinedDigitalAndBank)}
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>UPI/Card: {formatRs(metrics.totalDigitalSettlements)}</span>
              <span>Bank: {formatRs(metrics.totalBankDeposits)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 3. ROW 2 — INTERACTIVE BENTO WIDGETS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Widget 1 (Span 2 cols): Fuel-Wise Sales & Tank Stock Bars */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_12px_rgba(14,58,44,0.04)] transition-all duration-200 hover:shadow-md space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Landmark className="w-4 h-4 text-emerald-600" />
                <span>Fuel-Wise Sales &amp; Tank Stock Comparison</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Live Tank Dip / Closing Volume vs Active Shift Dispensed Litres
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('stock')}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1"
            >
              <span>View Stock Patrak</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-4">
            {tankProgressItems.map((tank) => {
              const dipPct = Math.min(100, Math.round((tank.dipLitres / tank.capacityRef) * 100));
              const soldPct = Math.min(100, Math.round((tank.dispensed / tank.capacityRef) * 100));
              return (
                <div
                  key={tank.id}
                  className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-2.5 transition-all duration-200 hover:bg-slate-50"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${tank.badgeClass}`}>
                        {tank.label}
                      </span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${tank.tankClass}`}>
                        {tank.tankTag}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className="text-slate-600">
                        Tank Stock:{' '}
                        <strong className="text-slate-900">
                          {tank.dipLitres.toLocaleString('en-IN', { maximumFractionDigits: 2 })} {tank.unit}
                        </strong>
                      </span>
                      <span className="text-emerald-700 font-bold">
                        Dispensed:{' '}
                        {tank.dispensed.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {tank.unit}
                      </span>
                      <span className="text-slate-800 font-bold hidden sm:inline">
                        ({formatRs(tank.revenue)})
                      </span>
                    </div>
                  </div>

                  {/* Dual Visual Progress Bars */}
                  <div className="space-y-1.5">
                    <div className="w-full h-2.5 bg-slate-200/80 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${tank.barClass} transition-all duration-500`}
                        style={{ width: `${Math.max(dipPct, tank.dipLitres > 0 ? 4 : 0)}%` }}
                        title={`Tank Dip Volume: ${tank.dipLitres} ${tank.unit}`}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>Shift Sold Ratio</span>
                      <div className="flex-1 mx-3 h-1.5 bg-slate-200/70 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#0E3A2C] transition-all duration-500"
                          style={{ width: `${Math.max(soldPct, tank.dispensed > 0 ? 3 : 0)}%` }}
                        />
                      </div>
                      <span className="font-mono font-semibold text-slate-700">
                        {tank.dispensed.toLocaleString('en-IN', { minimumFractionDigits: 2 })} {tank.unit}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* CNG & Lubricants Live Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200/70 flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-sky-700">CNG Shift Sales</span>
                  <div className="text-base font-extrabold text-slate-900 font-mono mt-0.5">
                    {metrics.cngKg.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kg
                  </div>
                </div>
                <span className="text-xs font-bold font-mono text-sky-800 bg-white px-2.5 py-1 rounded-lg border border-sky-200">
                  {formatRs(metrics.cngAmount)}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/70 flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Lubricants Today</span>
                  <div className="text-base font-extrabold text-slate-900 font-mono mt-0.5">
                    {formatRs(metrics.totalLubeSales)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('lubricants')}
                  className="text-xs font-semibold text-emerald-700 bg-white hover:bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 cursor-pointer transition-colors"
                >
                  Open Matrix
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Widget 2 (Span 1 col): Quick Station Snapshot & Pending Alerts */}
        <div className="lg:col-span-1 bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_12px_rgba(14,58,44,0.04)] transition-all duration-200 hover:shadow-md flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                <span>Station Snapshot &amp; Alerts</span>
              </h3>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                Live
              </span>
            </div>

            {/* Locked Fuel Rates Summary */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
                <span>Locked Fuel Rates</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('master-sheet')}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline normal-case cursor-pointer"
                >
                  Edit in Rojmel
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-emerald-700">MS Petrol</span>
                  <span className="text-xs font-bold font-mono text-slate-900">₹{msRate.toFixed(2)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-amber-700">HSD Diesel</span>
                  <span className="text-xs font-bold font-mono text-slate-900">₹{hsdRate.toFixed(2)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-rose-700">XP Speed</span>
                  <span className="text-xs font-bold font-mono text-slate-900">₹{xpRate.toFixed(2)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-sky-700">CNG / Kg</span>
                  <span className="text-xs font-bold font-mono text-slate-900">₹{cngRate.toFixed(2)}</span>
                </div>
              </div>
            </div>

            {/* Active Staff Present Count */}
            <div
              onClick={() => setActiveTab('staff')}
              className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/80 flex items-center justify-between cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:bg-emerald-50"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900">Staff Present Today</div>
                  <div className="text-[11px] text-slate-600">
                    {staffSummary.total > 0 ? `${staffSummary.total} total roster members` : 'No staff roster added yet'}
                  </div>
                </div>
              </div>
              <span className="text-lg font-extrabold font-mono text-emerald-700">
                {staffSummary.present}
              </span>
            </div>

            {/* Pending Alerts */}
            <div className="space-y-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                Pending Alerts
              </span>
              <div className="space-y-1.5">
                {pendingAlerts.map((al, idx) => (
                  <div
                    key={idx}
                    className={`p-2.5 rounded-xl text-xs flex items-start gap-2 border ${
                      al.type === 'warning'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : al.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    {al.type === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          al.type === 'warning' ? 'text-amber-600' : 'text-slate-500'
                        }`}
                      />
                    )}
                    <span className="leading-snug font-medium">{al.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Quick Jump Links */}
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
              Quick Jump Modules
            </span>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('stock')}
                className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-slate-800 hover:text-emerald-800 text-[11px] font-semibold flex flex-col items-center gap-1 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>Stock Patrak</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('lubricants')}
                className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-slate-800 hover:text-emerald-800 text-[11px] font-semibold flex flex-col items-center gap-1 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer"
              >
                <Droplet className="w-4 h-4 text-emerald-600" />
                <span>Lubricants</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('expenses')}
                className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-slate-800 hover:text-emerald-800 text-[11px] font-semibold flex flex-col items-center gap-1 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer"
              >
                <Receipt className="w-4 h-4 text-emerald-600" />
                <span>Other A/Cs</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
