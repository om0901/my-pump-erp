import React, { useState, useMemo } from 'react';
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
  Droplets
} from 'lucide-react';
import NumericInput from '../common/NumericInput';

export default function DsrAndDensity() {
  const {
    selectedDate,
    activeWorkingDate = selectedDate,
    showToast,
    densityLogs = [],
    updateDensityLogs = async () => ({ success: true })
  } = useApp();

  // Default sub-tab is 'density'; 'dsr' is the placeholder screen
  const [activeSubTab, setActiveSubTab] = useState('density');

  // Density @ 15°C Calculator state
  const [product, setProduct] = useState('MS'); // 'MS' | 'HSD'
  const [observedDensity, setObservedDensity] = useState('');
  const [temperatureC, setTemperatureC] = useState('');
  const [challanDensity, setChallanDensity] = useState('');
  const [isSaving, setIsSaving] = useState(false);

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
    if (isSaving) return;

    setIsSaving(true);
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
      setIsSaving(false);
    }
  };

  const handleDeleteLog = async (id) => {
    const nextLogs = (Array.isArray(densityLogs) ? densityLogs : []).filter((item) => item?.id !== id);
    await updateDensityLogs(nextLogs, { syncCloud: true });
    showToast('Removed density reading log.', 'info');
  };

  const safeLogs = Array.isArray(densityLogs) ? densityLogs : [];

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
              ASTM D1250 / IS:1448 Table 53B Density @ 15°C Calculator &amp; Daily Sales Report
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
      {/* SCREEN A: DSR (PLACEHOLDER SCREEN FOR TOMORROW) */}
      {/* ===================================================================== */}
      {activeSubTab === 'dsr' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-12 min-h-[420px] flex flex-col items-center justify-center text-center animate-fadeIn">
          <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 text-[#0284C7] mb-3">
            <FileSpreadsheet className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-extrabold text-slate-900">DSR (Daily Sales Report)</h2>
          <p className="text-xs font-medium text-slate-600 mt-1.5">
            Excel-style DSR sheet format will be configured here.
          </p>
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
                      placeholder={isMs ? 'e.g. 730.0 (710–775)' : 'e.g. 825.0 (810–860)'}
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
                    disabled={isSaving || !calculation.isValid}
                    onClick={handleSaveReading}
                    className="ml-auto bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs px-4 py-2 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{isSaving ? 'Saving...' : 'Save Reading'}</span>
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
                <span className="text-[11px] font-bold">ASTM D1250 • Table 53B</span>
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
                      VCF: {calculation.vcf} &nbsp;|&nbsp; α₁₅: {calculation.alpha15} &nbsp;|&nbsp; Quick Check ({calculation.standardFactorCheck}): {calculation.quickCheckDensity.toFixed(1)} kg/m³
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
