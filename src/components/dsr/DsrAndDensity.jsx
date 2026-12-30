import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateDDMMYYYY, getYesterdayISO } from '../../utils/dateUtils';
import { calculateDensityAt15C } from '../../utils/densityCalculator';
import {
  FlaskConical,
  FileSpreadsheet,
  Calculator,
  RotateCcw,
  Save,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Thermometer,
  Droplets,
  Download,
  Calendar,
  ArrowLeft,
  Plus
} from 'lucide-react';
import NumericInput from '../common/NumericInput';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const roundHalfUp = (val) => {
  if (val === '' || val === null || val === undefined) return '';
  const num = Number(val);
  if (!Number.isFinite(num)) return '';
  return Math.round(num);
};

const normalizeDsrSheetMapRounding = (dsrMap) => {
  if (!dsrMap || typeof dsrMap !== 'object' || Array.isArray(dsrMap)) return {};
  const nextMap = { ...dsrMap };
  for (const [sheetKey, sheetVal] of Object.entries(nextMap)) {
    if (sheetKey.startsWith('__') || !sheetVal || typeof sheetVal !== 'object' || Array.isArray(sheetVal)) {
      continue;
    }
    const nextSheet = { ...sheetVal };
    for (const [dayKey, rowVal] of Object.entries(nextSheet)) {
      if (dayKey.startsWith('__') || !rowVal || typeof rowVal !== 'object' || Array.isArray(rowVal)) {
        continue;
      }
      const nextRow = { ...rowVal };
      if (nextRow.salesByMeter !== undefined) nextRow.salesByMeter = roundHalfUp(nextRow.salesByMeter);
      if (nextRow.tank1Stock !== undefined) nextRow.tank1Stock = roundHalfUp(nextRow.tank1Stock);
      if (nextRow.tank2Stock !== undefined) nextRow.tank2Stock = roundHalfUp(nextRow.tank2Stock);
      nextSheet[dayKey] = nextRow;
    }
    nextMap[sheetKey] = nextSheet;
  }
  return nextMap;
};

const formatMonthLabel = (ym) => {
  if (!ym || !ym.includes('-')) return ym || '';
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
};

const getDaysInMonth = (ym) => {
  const [y, m] = String(ym || '2026-12').split('-').map(Number);
  if (!y || !m) return 31;
  return new Date(y, m, 0).getDate();
};

export default function DsrAndDensity() {
  const {
    selectedDate,
    activeWorkingDate = selectedDate,
    showToast,
    densityLogs = [],
    updateDensityLogs = async () => ({ success: true }),
    dsrRecords = {},
    updateDsrRecords = async () => ({ success: true }),
    hasUnsavedChanges = false,
    markDirty,
    markWorkspaceClean,
    registerModuleHandlers
  } = useApp();

  // Default sub-tab is 'density'; 'dsr' holds Petrol (MS) + Diesel (HSD) Stock Registers
  const [activeSubTab, setActiveSubTab] = useState('density');

  // =========================================================================
  // SCREEN B: DENSITY @ 15°C CALCULATOR STATE
  // =========================================================================
  const [product, setProduct] = useState('MS'); // 'MS' | 'HSD'
  const [observedDensity, setObservedDensity] = useState('');
  const [temperatureC, setTemperatureC] = useState('');
  const [challanDensity, setChallanDensity] = useState('');
  const [isSavingDensity, setIsSavingDensity] = useState(false);

  const calculation = useMemo(
    () =>
      calculateDensityAt15C({
        observedDensity,
        temperatureC,
        product,
        challanDensity
      }),
    [observedDensity, temperatureC, product, challanDensity]
  );

  const isMs = product === 'MS';

  const handleCalculateClick = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!String(observedDensity).trim() || !String(temperatureC).trim()) {
      showToast('Enter both Observed Hydrometer Reading and Temperature (°C).', 'warning');
      return;
    }
    if (!calculation.isValid && calculation.error) {
      showToast(calculation.error, 'warning');
    }
  };

  const handleClear = () => {
    setObservedDensity('');
    setTemperatureC('');
    setChallanDensity('');
  };

  const handleSaveReading = async () => {
    if (!calculation.isValid || calculation.densityAt15 === null) {
      showToast(calculation.error || 'Enter valid Hydrometer and Temperature readings first.', 'warning');
      return;
    }
    if (isSavingDensity) return;

    setIsSavingDensity(true);
    try {
      const logEntry = {
        id: `den-${Date.now()}`,
        date: activeWorkingDate || getYesterdayISO(),
        product: product === 'HSD' ? 'HSD (Diesel)' : 'MS (Petrol)',
        productKey: product,
        observedDensity: calculation.observedDensity,
        temperature: calculation.temperatureC,
        densityAt15: calculation.densityAt15,
        challanDensity: calculation.challanDensity,
        variance: calculation.variance,
        status: calculation.challanStatus || 'RECORDED',
        createdAt: new Date().toISOString()
      };

      const nextLogs = [logEntry, ...(Array.isArray(densityLogs) ? densityLogs : [])];
      const res = await updateDensityLogs(nextLogs, { syncCloud: true });
      if (res && res.success === false) {
        return;
      }
      showToast(`Saved ${logEntry.product} Density @ 15°C: ${logEntry.densityAt15.toFixed(1)} kg/m³`, 'success');
    } finally {
      setIsSavingDensity(false);
    }
  };

  const handleDeleteLog = async (id) => {
    const nextLogs = (Array.isArray(densityLogs) ? densityLogs : []).filter((item) => item?.id !== id);
    await updateDensityLogs(nextLogs, { syncCloud: true });
    showToast('Removed density reading log.', 'info');
  };

  const safeLogs = Array.isArray(densityLogs) ? densityLogs : [];

  // =========================================================================
  // SCREEN A: DSR (STOCK REGISTER — PETROL (MS) & DIESEL (HSD))
  // =========================================================================
  const [dsrProduct, setDsrProduct] = useState('MS'); // 'MS' | 'HSD'
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const d = activeWorkingDate || getYesterdayISO();
    return String(d).slice(0, 7) || '2026-12';
  });
  const [localDsrMap, setLocalDsrMap] = useState(() =>
    normalizeDsrSheetMapRounding(dsrRecords)
  );
  const localDsrMapRef = useRef(localDsrMap);
  localDsrMapRef.current = localDsrMap;
  const hasLocalDsrDirtyRef = useRef(false);
  const [isSavingDsr, setIsSavingDsr] = useState(false);

  // Sync local DSR map cleanly when cloud dsrRecords updates (never clobber active unsaved edits)
  useEffect(() => {
    if (hasUnsavedChanges || hasLocalDsrDirtyRef.current) return;
    if (dsrRecords && typeof dsrRecords === 'object' && !Array.isArray(dsrRecords)) {
      setLocalDsrMap(normalizeDsrSheetMapRounding(dsrRecords));
    }
  }, [dsrRecords, hasUnsavedChanges]);

  const sheetKey = `${selectedMonth}_${dsrProduct}`;
  const rawMonthSheet = useMemo(() => {
    const node = localDsrMap?.[sheetKey];
    return node && typeof node === 'object' ? node : {};
  }, [localDsrMap, sheetKey]);

  // Unified Tank 1 (default) & optional Tank 2 toggle persisted per product in cloud dsrRecords
  const showTank2Cols = Boolean(localDsrMap?.__tank2Visible?.[dsrProduct]);
  const daysCount = useMemo(() => getDaysInMonth(selectedMonth), [selectedMonth]);

  const handleToggleTank2 = async () => {
    const nextVisible = !showTank2Cols;
    const baseMap =
      localDsrMapRef.current && typeof localDsrMapRef.current === 'object' && !Array.isArray(localDsrMapRef.current)
        ? localDsrMapRef.current
        : {};
    const baseVis =
      baseMap.__tank2Visible && typeof baseMap.__tank2Visible === 'object'
        ? baseMap.__tank2Visible
        : {};
    const nextMap = {
      ...baseMap,
      __tank2Visible: {
        ...baseVis,
        [dsrProduct]: nextVisible
      }
    };
    localDsrMapRef.current = nextMap;
    setLocalDsrMap((prev) => {
      const safePrev = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
      const prevVis =
        safePrev.__tank2Visible && typeof safePrev.__tank2Visible === 'object'
          ? safePrev.__tank2Visible
          : {};
      const updated = {
        ...safePrev,
        __tank2Visible: {
          ...prevVis,
          [dsrProduct]: nextVisible
        }
      };
      localDsrMapRef.current = updated;
      return updated;
    });
    await updateDsrRecords(nextMap, { syncCloud: true });
  };

  // Sequential Day 1..31 DSR Computation matching D S R.xlsx formulas 1:1
  const dsrRows = useMemo(() => {
    const rows = [];
    let prevProductTotalStocks = 0;
    let prevCumulativeSales = 0;
    let prevLossGainMtd = 0;

    for (let day = 1; day <= daysCount; day++) {
      const r = rawMonthSheet[day] || rawMonthSheet[String(day)] || {};

      const tank1StockRounded = roundHalfUp(r.tank1Stock);
      const tank2StockRounded = roundHalfUp(r.tank2Stock);
      const tank1StockNum = tank1StockRounded === '' ? 0 : tank1StockRounded;
      const tank2StockNum = showTank2Cols ? (tank2StockRounded === '' ? 0 : tank2StockRounded) : 0;
      const productTotalStocks = round2(tank1StockNum + tank2StockNum);

      const hasOpeningOverride =
        r.openingStock !== undefined && r.openingStock !== null;
      const openingStockNum =
        day === 1
          ? Number(r.openingStock) || 0
          : hasOpeningOverride
          ? Number(r.openingStock) || 0
          : prevProductTotalStocks;

      // Display blank while editing or empty; for Day 2+ auto-carried when not overridden, display carried prev stock if > 0
      const openingDisplayValue =
        day === 1
          ? (r.openingStock ?? '')
          : hasOpeningOverride
          ? r.openingStock
          : prevProductTotalStocks > 0
          ? String(prevProductTotalStocks)
          : '';

      const receiptNum = Number(r.receiptQty) || 0;
      const totalStock = round2(openingStockNum + receiptNum);

      const salesByMeterRounded = roundHalfUp(r.salesByMeter);
      const salesByMeterNum = salesByMeterRounded === '' ? 0 : salesByMeterRounded;
      const pumpTestNum = Number(r.pumpTest) || 0;
      const netSaleByMeter = round2(salesByMeterNum - pumpTestNum);

      const cumulativeSales =
        day === 1 ? netSaleByMeter : round2(prevCumulativeSales + netSaleByMeter);

      const salesByDip = round2(totalStock - productTotalStocks);
      const lossGainDay = round2(salesByDip - netSaleByMeter);
      const lossGainMtd =
        day === 1 ? lossGainDay : round2(prevLossGainMtd + lossGainDay);
      const lossGainPct =
        cumulativeSales !== 0 ? (lossGainMtd / cumulativeSales) * 100 : 0;

      rows.push({
        day,
        dateDisplay: `${String(day).padStart(2, '0')}/${selectedMonth.slice(5, 7)}/${selectedMonth.slice(0, 4)}`,
        openingDisplayValue,
        hasOpeningOverride,
        openingStockNum,
        receiptInput: r.receiptQty ?? '',
        receiptNum,
        totalStock,
        salesByMeterInput: r.salesByMeter ?? '',
        salesByMeterNum,
        pumpTestInput: r.pumpTest ?? '',
        pumpTestNum,
        netSaleByMeter,
        cumulativeSales,
        salesByDip,
        lossGainDay,
        lossGainMtd,
        lossGainPct,
        tank1DipInput: r.tank1Dip ?? '',
        tank1StockInput: r.tank1Stock ?? '',
        tank1StockNum,
        tank2DipInput: r.tank2Dip ?? '',
        tank2StockInput: r.tank2Stock ?? '',
        tank2StockNum,
        productTotalStocks
      });

      prevProductTotalStocks = productTotalStocks;
      prevCumulativeSales = cumulativeSales;
      prevLossGainMtd = lossGainMtd;
    }

    return rows;
  }, [rawMonthSheet, daysCount, selectedMonth, showTank2Cols]);

  const dsrTotals = useMemo(() => {
    return dsrRows.reduce(
      (acc, row) => {
        acc.receipt += row.receiptNum;
        acc.salesByMeter += row.salesByMeterNum;
        acc.pumpTest += row.pumpTestNum;
        acc.netSaleByMeter += row.netSaleByMeter;
        return acc;
      },
      { receipt: 0, salesByMeter: 0, pumpTest: 0, netSaleByMeter: 0 }
    );
  }, [dsrRows]);

  const handleDsrCellChange = (day, field, val) => {
    hasLocalDsrDirtyRef.current = true;
    if (typeof markDirty === 'function') markDirty();
    const targetSheetKey = `${selectedMonth}_${dsrProduct}`;
    const dayKey = String(day);
    setLocalDsrMap((prev) => {
      const safePrev = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
      const existingSheet = safePrev[targetSheetKey];
      const safeSheet =
        existingSheet && typeof existingSheet === 'object' && !Array.isArray(existingSheet)
          ? existingSheet
          : {};
      const existingRow = safeSheet[dayKey] ?? safeSheet[day];
      const safeRow =
        existingRow && typeof existingRow === 'object' && !Array.isArray(existingRow)
          ? existingRow
          : {};
      const nextRow = Object.assign({}, safeRow, { [field]: val ?? '' });
      const nextSheet = Object.assign({}, safeSheet, { [dayKey]: nextRow });
      const nextMap = Object.assign({}, safePrev, { [targetSheetKey]: nextSheet });
      localDsrMapRef.current = nextMap;
      return nextMap;
    });
  };

  const handleDsrOpeningBlur = (day) => {
    if (day <= 1) return;
    const targetSheetKey = `${selectedMonth}_${dsrProduct}`;
    const dayKey = String(day);
    setLocalDsrMap((prev) => {
      const safePrev = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
      const safeSheet = safePrev[targetSheetKey];
      if (!safeSheet || typeof safeSheet !== 'object') return prev;
      const existingRow = safeSheet[dayKey] ?? safeSheet[day];
      if (!existingRow || typeof existingRow !== 'object') return prev;
      if (String(existingRow.openingStock ?? '').trim() !== '') return prev;
      const nextRow = { ...existingRow };
      delete nextRow.openingStock;
      const nextSheet = Object.assign({}, safeSheet, { [dayKey]: nextRow });
      return Object.assign({}, safePrev, { [targetSheetKey]: nextSheet });
    });
  };

  const handleDsrRoundedBlur = (day, field) => {
    const targetSheetKey = `${selectedMonth}_${dsrProduct}`;
    const dayKey = String(day);
    setLocalDsrMap((prev) => {
      const safePrev = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
      const safeSheet = safePrev[targetSheetKey];
      if (!safeSheet || typeof safeSheet !== 'object') return prev;
      const existingRow = safeSheet[dayKey] ?? safeSheet[day];
      if (!existingRow || typeof existingRow !== 'object') return prev;
      const rawVal = existingRow[field];
      if (rawVal === undefined) return prev;
      const roundedVal = roundHalfUp(rawVal);
      if (String(rawVal) === String(roundedVal)) return prev;
      const nextRow = Object.assign({}, existingRow, { [field]: roundedVal });
      const nextSheet = Object.assign({}, safeSheet, { [dayKey]: nextRow });
      const nextMap = Object.assign({}, safePrev, { [targetSheetKey]: nextSheet });
      localDsrMapRef.current = nextMap;
      return nextMap;
    });
  };

  const handleSaveDsr = async ({ silent = false } = {}) => {
    if (isSavingDsr) return;
    setIsSavingDsr(true);
    try {
      const roundedMap = normalizeDsrSheetMapRounding(localDsrMapRef.current);
      localDsrMapRef.current = roundedMap;
      setLocalDsrMap(roundedMap);
      const res = await updateDsrRecords(roundedMap, { syncCloud: true });
      if (res && res.success === false) {
        return;
      }
      hasLocalDsrDirtyRef.current = false;
      if (typeof markWorkspaceClean === 'function') {
        markWorkspaceClean();
      }
      if (!silent) {
        showToast(
          `Saved ${dsrProduct === 'HSD' ? 'Diesel (HSD)' : 'Petrol (MS)'} DSR (${formatMonthLabel(selectedMonth)}) to Cloud!`,
          'success'
        );
      }
    } finally {
      setIsSavingDsr(false);
    }
  };

  const handleSaveDsrRef = useRef(handleSaveDsr);
  handleSaveDsrRef.current = handleSaveDsr;

  useEffect(() => {
    if (!registerModuleHandlers) return undefined;
    return registerModuleHandlers({
      onSave: async (opts) => {
        await handleSaveDsrRef.current({ silent: Boolean(opts?.silent) });
      },
      onDiscard: () => {
        hasLocalDsrDirtyRef.current = false;
        const saved =
          dsrRecords && typeof dsrRecords === 'object' && !Array.isArray(dsrRecords) ? dsrRecords : {};
        setLocalDsrMap(saved);
      }
    });
  }, [registerModuleHandlers, dsrRecords]);

  const handleExportDsrCsv = () => {
    const productLabel = dsrProduct === 'HSD' ? 'DIESEL_HSD' : 'PETROL_MS';
    const headers = [
      'Date',
      'Opening Stock',
      'RECEIPT Invoice Qty.',
      'TOTAL STOCK',
      'SALES BY METER',
      'Pump Test',
      'NET SALE BY METER',
      'CUMULATIVE SALES',
      'SALES BY DIP',
      'Loss/Gain For the day (Lts.)',
      'Loss/Gain MTD (Lts.)',
      'Loss/Gain %',
      'TANK 1 DIP',
      'TANK 1 STOCK',
      ...(showTank2Cols ? ['TANK 2 DIP', 'TANK 2 STOCK'] : []),
      'PRODUCT TOTAL STOCKS'
    ];

    const lines = [headers.join(',')];
    dsrRows.forEach((row) => {
      const cells = [
        row.dateDisplay,
        row.openingStockNum.toFixed(2),
        row.receiptNum.toFixed(2),
        row.totalStock.toFixed(2),
        row.salesByMeterNum.toFixed(2),
        row.pumpTestNum.toFixed(2),
        row.netSaleByMeter.toFixed(2),
        row.cumulativeSales.toFixed(2),
        row.salesByDip.toFixed(2),
        row.lossGainDay.toFixed(2),
        row.lossGainMtd.toFixed(2),
        `${row.lossGainPct.toFixed(2)}%`,
        row.tank1DipInput === '' ? '' : row.tank1DipInput,
        row.tank1StockNum.toFixed(2),
        ...(showTank2Cols
          ? [
              row.tank2DipInput === '' ? '' : row.tank2DipInput,
              row.tank2StockNum.toFixed(2)
            ]
          : []),
        row.productTotalStocks.toFixed(2)
      ];
      lines.push(cells.join(','));
    });

    lines.push(
      [
        'TOTAL',
        '',
        round2(dsrTotals.receipt).toFixed(2),
        '',
        round2(dsrTotals.salesByMeter).toFixed(2),
        round2(dsrTotals.pumpTest).toFixed(2),
        round2(dsrTotals.netSaleByMeter).toFixed(2),
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        ...(showTank2Cols ? ['', ''] : []),
        ''
      ].join(',')
    );

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DSR_${productLabel}_${selectedMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported DSR_${productLabel}_${selectedMonth}.csv`, 'success');
  };

  const isDsrMs = dsrProduct === 'MS';

  return (
    <div className="p-4 space-y-3.5 animate-fadeIn bg-[#E0F2FE]/45 min-h-screen select-text font-sans text-slate-900">
      {/* Top Header Bar */}
      <div className="card-header-dark bg-[#0B2545] p-3 rounded-2xl border border-[#163A63] shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-white">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-[#10325C] text-[#38BDF8] border border-[#1E4B80]">
            <FlaskConical className="w-4 h-4" />
          </div>
          <div>
            <h1 className="font-bold text-xs text-white flex items-center gap-2 tracking-wide">
              <span>DSR &amp; Density</span>
            </h1>
            <p className="text-[11px] text-[#BAE6FD] font-medium">
              ASTM D1250-80 / IS:1448 Table 53B Density @ 15°C Calculator &amp; Daily Stock Register (DSR)
            </p>
          </div>
        </div>
      </div>

      {/* 2-Screen Sub-Tabs Switcher */}
      <div className="flex items-center gap-2 border-b border-sky-200 pb-2.5">
        <button
          type="button"
          onClick={() => setActiveSubTab('density')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === 'density'
              ? 'bg-sky-50 text-[#0369A1] border border-sky-200 border-l-4 border-l-[#0284C7] shadow-xs'
              : 'text-slate-700 hover:text-slate-900 hover:bg-white'
          }`}
        >
          <FlaskConical className="w-3.5 h-3.5" />
          <span>Density</span>
          <span className="text-[10px] bg-white text-[#0369A1] font-mono font-bold px-1.5 py-0.5 rounded border border-sky-200">
            {safeLogs.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('dsr')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === 'dsr'
              ? 'bg-sky-50 text-[#0369A1] border border-sky-200 border-l-4 border-l-[#0284C7] shadow-xs'
              : 'text-slate-700 hover:text-slate-900 hover:bg-white'
          }`}
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          <span>DSR</span>
        </button>
      </div>

      {/* ===================================================================== */}
      {/* SCREEN A: FULL-SCREEN EXCEL STOCK REGISTER (DSR) WORKSPACE OVERLAY   */}
      {/* ===================================================================== */}
      {activeSubTab === 'dsr' && (
        <div className="fixed inset-0 z-40 bg-slate-50 flex flex-col animate-fadeIn select-text font-sans text-slate-900">
          {/* Compact Single-Row Top Toolbar */}
          <header className="bg-[#0B2545] text-white px-4 py-2.5 border-b border-[#163A63] shadow-sm flex flex-wrap items-center justify-between gap-3 shrink-0">
            {/* Left: Back Button + Title Badge */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setActiveSubTab('density')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#10325C] hover:bg-[#164075] border border-[#1E4B80] text-white text-xs font-semibold transition-all active:scale-95 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>Back to Density &amp; Portal</span>
              </button>

              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#0284C7]/25 border border-sky-400/30 text-[#BAE6FD] text-[11px] font-extrabold tracking-wider uppercase">
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>STOCK REGISTER (DSR)</span>
              </span>
            </div>

            {/* Center: Product Switcher Tabs */}
            <div className="flex items-center gap-1.5 bg-[#071A33] border border-[#163A63] rounded-xl p-1">
              <button
                type="button"
                onClick={() => setDsrProduct('MS')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  isDsrMs
                    ? 'bg-emerald-400 text-slate-950 border border-emerald-500 shadow-xs'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <Droplets className="w-3.5 h-3.5" />
                <span>Petrol (MS)</span>
              </button>
              <button
                type="button"
                onClick={() => setDsrProduct('HSD')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  !isDsrMs
                    ? 'bg-[#0284C7] text-white border border-sky-500 shadow-xs'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <Droplets className="w-3.5 h-3.5" />
                <span>Diesel (HSD)</span>
              </button>
            </div>

            {/* Right: Tank 2 Toggle + Month/Year Picker + Export CSV + Save */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleTank2}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-1.5 cursor-pointer ${
                  showTank2Cols
                    ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-400/40'
                    : 'bg-[#10325C] hover:bg-[#164075] text-sky-200 border-[#1E4B80]'
                }`}
                title={showTank2Cols ? 'Hide Product Tank No. 2 columns (preserves data)' : 'Add Product Tank No. 2 columns'}
              >
                {!showTank2Cols && <Plus className="w-3.5 h-3.5" />}
                <span>{showTank2Cols ? 'Hide Tank 2' : '+ Tank 2'}</span>
              </button>

              <div className="flex items-center gap-1.5 bg-white border border-sky-300 rounded-xl px-2.5 py-1 text-slate-900">
                <Calendar className="w-3.5 h-3.5 text-[#0284C7]" />
                <input
                  type="month"
                  value={selectedMonth}
                  data-ignore-dirty="true"
                  onChange={(e) => {
                    if (e.target.value) setSelectedMonth(e.target.value);
                  }}
                  className="bg-transparent text-xs font-mono font-bold text-slate-900 outline-none cursor-pointer"
                />
                <span className="hidden xl:inline text-[11px] font-semibold text-slate-600 border-l border-slate-200 pl-2">
                  {formatMonthLabel(selectedMonth)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleExportDsrCsv}
                className="bg-[#10325C] hover:bg-[#164075] text-white border border-[#1E4B80] font-semibold text-xs px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>Export CSV</span>
              </button>

              <button
                type="button"
                disabled={isSavingDsr}
                onClick={() => handleSaveDsr({ silent: false })}
                className="bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-60 text-white font-semibold text-xs px-3.5 py-1.5 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSavingDsr ? 'Saving...' : 'Save (Ctrl+S)'}</span>
              </button>
            </div>
          </header>

          {/* Full-Viewport Scrollable Excel-Style Stock Register Table */}
          <div className="flex-1 overflow-auto bg-white">
            <table className="w-full border-collapse text-xs font-sans">
              <thead className="sticky top-0 z-20 shadow-sm">
                {/* Group Header Row matching D S R.xlsx */}
                <tr className="bg-[#0B2545] text-white uppercase tracking-wider font-bold text-[10px]">
                  <th
                    rowSpan="2"
                    className="sticky left-0 z-30 bg-[#0B2545] px-3 py-2.5 border border-[#163A63] text-center min-w-[96px] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.25)]"
                  >
                    DATE
                  </th>
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[108px]">
                    OPENING STOCK
                  </th>
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[108px]">
                    RECEIPT
                  </th>
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[104px] bg-[#10325C]">
                    TOTAL STOCK
                  </th>
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[108px]">
                    SALES BY METER
                  </th>
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[96px]">
                    PUMP TEST
                  </th>
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[108px] bg-[#10325C]">
                    NET SALE BY METER
                  </th>
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[112px] bg-[#10325C]">
                    CUMULATIVE SALES
                  </th>
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[104px] bg-[#10325C]">
                    SALES BY DIP
                  </th>
                  <th colSpan="3" className="px-2 py-1.5 border border-[#163A63] text-center bg-[#163A63]">
                    NET (LOSS) / GAIN
                  </th>
                  <th colSpan="2" className="px-2 py-1.5 border border-[#163A63] text-center">
                    PRODUCT TANK NO. 1
                  </th>
                  {showTank2Cols && (
                    <th colSpan="2" className="px-2 py-1.5 border border-[#163A63] text-center">
                      PRODUCT TANK NO. 2
                    </th>
                  )}
                  <th rowSpan="2" className="px-2.5 py-2 border border-[#163A63] text-right min-w-[114px] bg-[#10325C]">
                    PRODUCT TOTAL STOCKS
                  </th>
                </tr>
                <tr className="bg-[#10325C] text-[#BAE6FD] uppercase tracking-wider font-bold text-[10px]">
                  <th className="px-2.5 py-1.5 border border-[#163A63] text-right min-w-[94px]">
                    FOR THE DAY
                  </th>
                  <th className="px-2.5 py-1.5 border border-[#163A63] text-right min-w-[94px]">
                    MTD (Lts.)
                  </th>
                  <th className="px-2.5 py-1.5 border border-[#163A63] text-right min-w-[74px]">%</th>
                  <th className="px-2.5 py-1.5 border border-[#163A63] text-right min-w-[92px]">DIP</th>
                  <th className="px-2.5 py-1.5 border border-[#163A63] text-right min-w-[102px]">STOCK</th>
                  {showTank2Cols && (
                    <>
                      <th className="px-2.5 py-1.5 border border-[#163A63] text-right min-w-[92px]">DIP</th>
                      <th className="px-2.5 py-1.5 border border-[#163A63] text-right min-w-[102px]">STOCK</th>
                    </>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200 bg-white">
                {dsrRows.map((row) => {
                  const lossDayNegative = row.lossGainDay < 0;
                  const lossDayPositive = row.lossGainDay > 0;
                  const lossMtdNegative = row.lossGainMtd < 0;
                  const lossMtdPositive = row.lossGainMtd > 0;

                  return (
                    <tr key={row.day} className="even:bg-slate-50/50 hover:bg-sky-50/50 transition-colors">
                      {/* Sticky Left Date Column */}
                      <td className="sticky left-0 z-10 px-3 py-1.5 border border-slate-200 text-center font-mono font-bold text-slate-900 whitespace-nowrap bg-slate-100 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">
                        {row.dateDisplay}
                      </td>

                      {/* Opening Stock (Editable Input Cell) */}
                      <td className="p-1.5 border border-slate-200 min-w-[104px]">
                        <NumericInput
                          step="0.01"
                          placeholder="0"
                          value={row.openingDisplayValue}
                          onChange={(val) => handleDsrCellChange(row.day, 'openingStock', val)}
                          onBlur={() => handleDsrOpeningBlur(row.day)}
                          className="w-full min-w-[90px] bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20 rounded-md px-2 py-1 text-right font-mono font-semibold text-slate-900 outline-none tabular-nums"
                        />
                      </td>

                      {/* RECEIPT Invoice Qty. (Editable Input Cell) */}
                      <td className="p-1.5 border border-slate-200 min-w-[104px]">
                        <NumericInput
                          step="0.01"
                          placeholder=""
                          value={row.receiptInput}
                          onChange={(val) => handleDsrCellChange(row.day, 'receiptQty', val)}
                          className="w-full min-w-[90px] bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20 rounded-md px-2 py-1 text-right font-mono font-semibold text-emerald-800 outline-none tabular-nums"
                        />
                      </td>

                      {/* TOTAL STOCK (Auto-Calculated Cell) */}
                      <td className="px-2.5 py-1.5 border border-slate-200 text-right font-mono font-bold text-slate-900 bg-slate-100/80 tabular-nums whitespace-nowrap">
                        {row.totalStock.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* SALES BY METER (Editable Input Cell) */}
                      <td className="p-1.5 border border-slate-200 min-w-[104px]">
                        <NumericInput
                          step="0.01"
                          placeholder=""
                          value={row.salesByMeterInput}
                          onChange={(val) => handleDsrCellChange(row.day, 'salesByMeter', val)}
                          onBlur={() => handleDsrRoundedBlur(row.day, 'salesByMeter')}
                          className="w-full min-w-[90px] bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20 rounded-md px-2 py-1 text-right font-mono font-semibold text-slate-900 outline-none tabular-nums"
                        />
                      </td>

                      {/* Pump Test (Editable Input Cell) */}
                      <td className="p-1.5 border border-slate-200 min-w-[96px]">
                        <NumericInput
                          step="0.01"
                          placeholder=""
                          value={row.pumpTestInput}
                          onChange={(val) => handleDsrCellChange(row.day, 'pumpTest', val)}
                          className="w-full min-w-[84px] bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20 rounded-md px-2 py-1 text-right font-mono font-medium text-slate-700 outline-none tabular-nums"
                        />
                      </td>

                      {/* NET SALE BY METER (Auto-Calculated Cell) */}
                      <td className="px-2.5 py-1.5 border border-slate-200 text-right font-mono font-bold text-[#0369A1] bg-sky-50/70 tabular-nums whitespace-nowrap">
                        {row.netSaleByMeter.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* CUMULATIVE SALES (Auto-Calculated Cell) */}
                      <td className="px-2.5 py-1.5 border border-slate-200 text-right font-mono font-bold text-slate-900 bg-slate-100/80 tabular-nums whitespace-nowrap">
                        {row.cumulativeSales.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* SALES BY DIP (Auto-Calculated Cell) */}
                      <td className="px-2.5 py-1.5 border border-slate-200 text-right font-mono font-bold text-slate-900 bg-slate-100/80 tabular-nums whitespace-nowrap">
                        {row.salesByDip.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* Net (Loss)/Gain For the day (Auto-Calculated Cell) */}
                      <td
                        className={`px-2.5 py-1.5 border border-slate-200 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          lossDayNegative
                            ? 'text-rose-700 bg-rose-50/70'
                            : lossDayPositive
                            ? 'text-emerald-700 bg-emerald-50/70'
                            : 'text-slate-600 bg-slate-100/80'
                        }`}
                      >
                        {row.lossGainDay.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* Net (Loss)/Gain MTD (Auto-Calculated Cell) */}
                      <td
                        className={`px-2.5 py-1.5 border border-slate-200 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          lossMtdNegative
                            ? 'text-rose-700 bg-rose-50/70'
                            : lossMtdPositive
                            ? 'text-emerald-700 bg-emerald-50/70'
                            : 'text-slate-600 bg-slate-100/80'
                        }`}
                      >
                        {row.lossGainMtd.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>

                      {/* % (Auto-Calculated Cell) */}
                      <td
                        className={`px-2.5 py-1.5 border border-slate-200 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          row.lossGainPct < 0
                            ? 'text-rose-700 bg-rose-50/70'
                            : row.lossGainPct > 0
                            ? 'text-emerald-700 bg-emerald-50/70'
                            : 'text-slate-600 bg-slate-100/80'
                        }`}
                      >
                        {row.lossGainPct.toFixed(2)}%
                      </td>

                      {/* PRODUCT TANK NO. 1 DIP & STOCK (Editable Input Cells) */}
                      <td className="p-1.5 border border-slate-200 min-w-[92px]">
                        <NumericInput
                          step="0.1"
                          placeholder=""
                          value={row.tank1DipInput}
                          onChange={(val) => handleDsrCellChange(row.day, 'tank1Dip', val)}
                          className="w-full min-w-[80px] bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20 rounded-md px-2 py-1 text-right font-mono text-slate-800 outline-none tabular-nums"
                        />
                      </td>
                      <td className="p-1.5 border border-slate-200 min-w-[102px]">
                        <NumericInput
                          step="0.01"
                          placeholder=""
                          value={row.tank1StockInput}
                          onChange={(val) => handleDsrCellChange(row.day, 'tank1Stock', val)}
                          onBlur={() => handleDsrRoundedBlur(row.day, 'tank1Stock')}
                          className="w-full min-w-[90px] bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20 rounded-md px-2 py-1 text-right font-mono font-semibold text-slate-900 outline-none tabular-nums"
                        />
                      </td>

                      {/* PRODUCT TANK NO. 2 DIP & STOCK (Optional Editable Input Cells) */}
                      {showTank2Cols && (
                        <>
                          <td className="p-1.5 border border-slate-200 min-w-[92px]">
                            <NumericInput
                              step="0.1"
                              placeholder=""
                              value={row.tank2DipInput}
                              onChange={(val) => handleDsrCellChange(row.day, 'tank2Dip', val)}
                              className="w-full min-w-[80px] bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20 rounded-md px-2 py-1 text-right font-mono text-slate-800 outline-none tabular-nums"
                            />
                          </td>
                          <td className="p-1.5 border border-slate-200 min-w-[102px]">
                            <NumericInput
                              step="0.01"
                              placeholder=""
                              value={row.tank2StockInput}
                              onChange={(val) => handleDsrCellChange(row.day, 'tank2Stock', val)}
                              onBlur={() => handleDsrRoundedBlur(row.day, 'tank2Stock')}
                              className="w-full min-w-[90px] bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20 rounded-md px-2 py-1 text-right font-mono font-semibold text-slate-900 outline-none tabular-nums"
                            />
                          </td>
                        </>
                      )}

                      {/* PRODUCT TOTAL STOCKS (Auto-Calculated Cell) */}
                      <td className="px-2.5 py-1.5 border border-slate-200 text-right font-mono font-black text-slate-900 bg-sky-50/70 tabular-nums whitespace-nowrap">
                        {row.productTotalStocks.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              {/* Sticky Bottom MONTHLY TOTALS Row */}
              <tfoot className="sticky bottom-0 z-20 bg-[#0B2545] text-white font-mono text-xs font-bold shadow-[0_-2px_6px_rgba(0,0,0,0.18)]">
                <tr>
                  <td className="sticky left-0 z-30 bg-[#0B2545] px-3 py-2.5 border border-[#163A63] text-center font-sans uppercase tracking-wider whitespace-nowrap">
                    MONTHLY TOTALS
                  </td>
                  <td className="px-2.5 py-2.5 border border-[#163A63]"></td>
                  <td className="px-2.5 py-2.5 border border-[#163A63] text-right text-emerald-300 tabular-nums whitespace-nowrap">
                    {round2(dsrTotals.receipt).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="px-2.5 py-2.5 border border-[#163A63]"></td>
                  <td className="px-2.5 py-2.5 border border-[#163A63] text-right text-[#BAE6FD] tabular-nums whitespace-nowrap">
                    {round2(dsrTotals.salesByMeter).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="px-2.5 py-2.5 border border-[#163A63] text-right text-amber-300 tabular-nums whitespace-nowrap">
                    {round2(dsrTotals.pumpTest).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="px-2.5 py-2.5 border border-[#163A63] text-right text-[#38BDF8] tabular-nums whitespace-nowrap">
                    {round2(dsrTotals.netSaleByMeter).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td colSpan={showTank2Cols ? 10 : 8} className="px-2.5 py-2.5 border border-[#163A63]"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SCREEN B: DENSITY (MS PETROL & HSD DIESEL DENSITY @ 15°C CALCULATOR) */}
      {/* ===================================================================== */}
      {activeSubTab === 'density' && (
        <div className="space-y-4 animate-fadeIn">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left Card: Calculator Inputs */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="bg-[#0B2545] px-4 py-2.5 flex items-center justify-between text-white">
                <div className="flex items-center gap-2">
                  <Calculator className="w-4 h-4 text-[#38BDF8]" />
                  <span className="text-xs font-bold tracking-wide uppercase">
                    Density @ 15°C Calculator (ASTM Table 53B)
                  </span>
                </div>
                <span className="text-[11px] font-mono text-[#BAE6FD]">
                  {formatDateDDMMYYYY(activeWorkingDate || getYesterdayISO())}
                </span>
              </div>

              <div className="p-4 space-y-4" data-ignore-dirty="true">
                {/* Product Toggle */}
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wide mb-1.5">
                    Select Fuel Product
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setProduct('MS')}
                      className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-2 cursor-pointer ${
                        isMs
                          ? 'bg-emerald-400 text-slate-950 border-emerald-500 shadow-sm'
                          : 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100/70'
                      }`}
                    >
                      <Droplets className="w-3.5 h-3.5" />
                      <span>MS (Petrol)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setProduct('HSD')}
                      className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-2 cursor-pointer ${
                        !isMs
                          ? 'bg-[#0284C7] text-white border-sky-600 shadow-sm'
                          : 'bg-sky-50/70 text-sky-800 border-sky-200 hover:bg-sky-100/70'
                      }`}
                    >
                      <Droplets className="w-3.5 h-3.5" />
                      <span>HSD (Diesel)</span>
                    </button>
                  </div>
                </div>

                {/* Numeric Inputs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wide mb-1">
                      Observed Hydrometer Reading (kg/m³) *
                    </label>
                    <NumericInput
                      step="0.1"
                      placeholder={isMs ? 'e.g. 730.0 (710–775)' : 'e.g. 823.0 (810–860)'}
                      value={observedDensity}
                      onChange={(val) => setObservedDensity(val)}
                      className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-mono font-bold outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20"
                    />
                    <p className="text-[10px] text-slate-500 font-medium mt-1">
                      {isMs ? 'Typical MS range: 710 – 775 kg/m³' : 'Typical HSD range: 810 – 860 kg/m³'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wide mb-1 flex items-center gap-1">
                      <Thermometer className="w-3.5 h-3.5 text-[#0284C7]" />
                      <span>Observed Temperature (°C) *</span>
                    </label>
                    <NumericInput
                      step="0.1"
                      placeholder="e.g. 25.0 (0.0 – 50.0)"
                      value={temperatureC}
                      onChange={(val) => setTemperatureC(val)}
                      className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-mono font-bold outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20"
                    />
                    <p className="text-[10px] text-slate-500 font-medium mt-1">
                      Typical range: 0.0 °C to 50.0 °C
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wide mb-1">
                    Challan / Invoice Density @ 15°C (kg/m³) — Optional
                  </label>
                  <NumericInput
                    step="0.1"
                    placeholder={isMs ? 'e.g. 739.0' : 'e.g. 832.0'}
                    value={challanDensity}
                    onChange={(val) => setChallanDensity(val)}
                    className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-mono font-bold outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-500/20"
                  />
                  <p className="text-[10px] text-slate-500 font-medium mt-1">
                    Enter OMC tank truck invoice density to check ±3.0 kg/m³ variance tolerance.
                  </p>
                </div>

                {calculation.error && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{calculation.error}</span>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={handleCalculateClick}
                    className="bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold text-xs px-4 py-2 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    <span>Calculate</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleClear}
                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-semibold text-xs px-3.5 py-2 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>

                  <button
                    type="button"
                    disabled={isSavingDensity || !calculation.isValid}
                    onClick={handleSaveReading}
                    className="ml-auto bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs px-4 py-2 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{isSavingDensity ? 'Saving...' : 'Save Reading'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right Card: Result Display */}
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div
                className={`px-4 py-2.5 flex items-center justify-between border-b ${
                  isMs
                    ? 'bg-emerald-400 text-slate-950 border-emerald-500'
                    : 'bg-[#0284C7] text-white border-sky-600'
                }`}
              >
                <span className="text-xs font-extrabold tracking-wide uppercase">
                  {isMs ? 'MS (Petrol) Result' : 'HSD (Diesel) Result'}
                </span>
                <span className="text-[11px] font-bold">ASTM D1250-80 • Table 53B</span>
              </div>

              <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                <div
                  className={`rounded-2xl border p-5 text-center ${
                    isMs
                      ? 'bg-emerald-50 border-emerald-300'
                      : 'bg-sky-50 border-sky-300'
                  }`}
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Density @ 15°C
                  </div>
                  <div className="text-3xl sm:text-4xl font-mono font-black text-slate-900 mt-1.5">
                    {calculation.isValid && calculation.densityAt15 !== null
                      ? `${calculation.densityAt15.toFixed(1)} kg/m³`
                      : '—.— kg/m³'}
                  </div>
                  {calculation.isValid && (
                    <div className="text-[11px] font-mono font-semibold text-slate-600 mt-2">
                      HYC: {calculation.hyc} &nbsp;|&nbsp; VCF: {calculation.vcf} &nbsp;|&nbsp; α₁₅: {calculation.alpha15}
                    </div>
                  )}
                </div>

                {/* Optional Challan Comparison Box */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-600">Challan / Invoice @ 15°C:</span>
                    <span className="font-mono font-bold text-slate-900">
                      {calculation.challanDensity ? `${calculation.challanDensity.toFixed(1)} kg/m³` : 'Not Entered'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-600">Difference (Observed − Challan):</span>
                    <span className="font-mono font-black text-slate-900">
                      {calculation.variance !== null
                        ? `${calculation.variance > 0 ? '+' : ''}${calculation.variance.toFixed(1)} kg/m³`
                        : '—'}
                    </span>
                  </div>

                  {calculation.challanStatus && (
                    <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-600">Tolerance Status:</span>
                      {calculation.isWithinTolerance ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                          <span>{calculation.challanStatus}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-900 border border-rose-300 text-[11px] font-bold">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-700" />
                          <span>{calculation.challanStatus}</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Saved Density Check Logs Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="bg-[#0B2545] px-4 py-2.5 flex items-center justify-between text-white">
              <span className="text-xs font-bold tracking-wide uppercase">
                Saved Density @ 15°C Readings Log
              </span>
              <span className="text-[11px] font-mono text-[#BAE6FD]">
                {safeLogs.length} {safeLogs.length === 1 ? 'record' : 'records'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 text-[11px] font-extrabold uppercase border-b border-slate-200">
                    <th className="p-2.5 text-center w-12">#</th>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Product</th>
                    <th className="p-2.5 text-right">Observed (kg/m³)</th>
                    <th className="p-2.5 text-right">Temp (°C)</th>
                    <th className="p-2.5 text-right">Density @ 15°C</th>
                    <th className="p-2.5 text-right">Challan @ 15°C</th>
                    <th className="p-2.5 text-right">Difference</th>
                    <th className="p-2.5 text-center">Status</th>
                    <th className="p-2.5 text-center w-16">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-semibold">
                  {safeLogs.length === 0 ? (
                    <tr>
                      <td colSpan="10" className="p-8 text-center text-xs text-slate-500">
                        No density readings saved yet. Enter Hydrometer &amp; Temperature above and click <strong>Save Reading</strong>.
                      </td>
                    </tr>
                  ) : (
                    safeLogs.map((row, idx) => {
                      const rowIsMs = String(row?.productKey || row?.product || '').toUpperCase().includes('MS');
                      const isPass = String(row?.status || '').startsWith('PASS');
                      const isWarn = String(row?.status || '').includes('VARIANCE');
                      return (
                        <tr key={row?.id || idx} className="hover:bg-sky-50/40 transition-colors">
                          <td className="p-2.5 text-center font-mono text-slate-500">{idx + 1}</td>
                          <td className="p-2.5 font-mono text-slate-800 whitespace-nowrap">
                            {formatDateDDMMYYYY(row?.date)}
                          </td>
                          <td className="p-2.5">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                rowIsMs
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                  : 'bg-sky-50 text-sky-800 border-sky-300'
                              }`}
                            >
                              {row?.product || (rowIsMs ? 'MS (Petrol)' : 'HSD (Diesel)')}
                            </span>
                          </td>
                          <td className="p-2.5 text-right font-mono text-slate-800">
                            {Number(row?.observedDensity || 0).toFixed(1)}
                          </td>
                          <td className="p-2.5 text-right font-mono text-slate-700">
                            {Number(row?.temperature || 0).toFixed(1)}°C
                          </td>
                          <td className="p-2.5 text-right font-mono font-black text-slate-900">
                            {Number(row?.densityAt15 || 0).toFixed(1)}
                          </td>
                          <td className="p-2.5 text-right font-mono text-slate-700">
                            {row?.challanDensity ? Number(row.challanDensity).toFixed(1) : '—'}
                          </td>
                          <td className="p-2.5 text-right font-mono text-slate-800">
                            {row?.variance !== null && row?.variance !== undefined
                              ? `${row.variance > 0 ? '+' : ''}${Number(row.variance).toFixed(1)}`
                              : '—'}
                          </td>
                          <td className="p-2.5 text-center">
                            {isPass ? (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                                {row.status}
                              </span>
                            ) : isWarn ? (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-300">
                                {row.status}
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                                {row?.status || 'RECORDED'}
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => handleDeleteLog(row.id)}
                              className="p-1 rounded text-rose-400 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="Delete Reading"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
