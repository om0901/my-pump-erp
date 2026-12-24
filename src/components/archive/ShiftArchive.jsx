import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateDDMMYYYY, getTodayDateStr, getYesterdayISO } from '../../utils/dateUtils';
import { generateShiftSummaryPdf } from '../../utils/shiftPdfGenerator';
import {
  Archive,
  Calendar,
  CalendarRange,
  Download,
  ExternalLink,
  FileText,
  Filter,
  IndianRupee,
  RotateCcw,
  Sun,
  Moon,
  Layers
} from 'lucide-react';

export default function ShiftArchive() {
  const {
    pdfArchive = [],
    activeWorkingDate,
    stationProfile,
    showToast,
    loadArchiveReportIntoRojmel,
    tankConfigs = []
  } = useApp();

  const todayStr = getTodayDateStr();
  const defaultWorkingDateStr = getYesterdayISO();
  const safeArchive = Array.isArray(pdfArchive) ? pdfArchive : [];
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'single' | 'range'
  const [singleDate, setSingleDate] = useState(() => activeWorkingDate || defaultWorkingDateStr);
  const [fromDate, setFromDate] = useState(() => {
    const base = (activeWorkingDate || defaultWorkingDateStr).slice(0, 7);
    return base && base.length === 7 ? `${base}-01` : `${defaultWorkingDateStr.slice(0, 7)}-01`;
  });
  const [toDate, setToDate] = useState(() => activeWorkingDate || defaultWorkingDateStr);

  const filteredReports = useMemo(() => {
    const list = [...safeArchive];
    let filtered = list;

    if (filterMode === 'single' && singleDate) {
      filtered = list.filter((item) => item.shiftDate === singleDate);
    } else if (filterMode === 'range') {
      filtered = list.filter((item) => {
        const d = item.shiftDate || '';
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
        return true;
      });
    }

    // Sort chronologically for Date Range (oldest to newest), or newest-first for All/Single
    if (filterMode === 'range') {
      filtered.sort((a, b) => {
        const dateCmp = (a.shiftDate || '').localeCompare(b.shiftDate || '');
        if (dateCmp !== 0) return dateCmp;
        const shiftCmp = (a.shiftType || '').localeCompare(b.shiftType || '');
        if (shiftCmp !== 0) return shiftCmp;
        return new Date(a.generatedAt || 0) - new Date(b.generatedAt || 0);
      });
    } else {
      filtered.sort((a, b) => {
        const dateCmp = (b.shiftDate || '').localeCompare(a.shiftDate || '');
        if (dateCmp !== 0) return dateCmp;
        return new Date(b.generatedAt || 0) - new Date(a.generatedAt || 0);
      });
    }

    return filtered;
  }, [pdfArchive, filterMode, singleDate, fromDate, toDate]);

  const summaryStats = useMemo(() => {
    return filteredReports.reduce(
      (acc, entry) => {
        const m = entry?.summaryMetrics || {};
        acc.fuelRevenue += parseFloat(m.totalFuelRevenue) || 0;
        acc.collections += parseFloat(m.totalCollections) || 0;
        acc.deductions += parseFloat(m.totalDeductions) || 0;
        return acc;
      },
      { fuelRevenue: 0, collections: 0, deductions: 0 }
    );
  }, [filteredReports]);

  const handleResetFilters = () => {
    setFilterMode('all');
  };

  const handleDownloadPdf = (entry) => {
    if (!entry?.fullSnapshotData) {
      showToast('Snapshot data missing for this report.', 'error');
      return;
    }
    generateShiftSummaryPdf(entry.fullSnapshotData, { showToast, stationProfile, tankConfigs });
  };

  const handleLoadInRojmel = async (entry) => {
    if (!loadArchiveReportIntoRojmel) return;
    await loadArchiveReportIntoRojmel(entry);
    showToast(`Loaded ${formatDateDDMMYYYY(entry.shiftDate)} (${entry.shiftType}) into Rojmel`, 'success');
  };

  const formatGeneratedTime = (isoStr) => {
    if (!isoStr) return '-';
    try {
      const d = new Date(isoStr);
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
      return `${dd}/${mm}/${yyyy}, ${time}`;
    } catch {
      return isoStr;
    }
  };

  return (
    <div className="p-4 space-y-3.5 animate-fadeIn bg-[#E0F2FE]/45 min-h-screen select-text font-sans text-slate-900">
      {/* Filter Bar Card (Pure White Card with #0B2545 Deep Marine Navy Header) */}
      <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm overflow-hidden">
        {/* Deep Marine Navy Header */}
        <div className="card-header-dark bg-[#0B2545] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-[#163A63] text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#10325C] border border-[#1E4B80] text-[#38BDF8] flex items-center justify-center shrink-0">
              <Archive className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white tracking-wide flex items-center gap-2">
                <span>Historical Data</span>
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#0284C7] text-white">
                  {filteredReports.length} {filteredReports.length === 1 ? 'Report' : 'Reports'}
                </span>
              </h2>
              <p className="text-[11px] text-[#BAE6FD]">
                Permanent date &amp; shift closing PDF archive with instant re-download and Rojmel recall
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleResetFilters}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#10325C] hover:bg-[#164075] border border-[#1E4B80] text-white text-xs font-semibold transition-all active:scale-95 cursor-pointer self-start sm:self-auto"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>Show All Saved Reports</span>
          </button>
        </div>

        {/* Filter Controls & Summary Strip */}
        <div className="p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
            {/* Filter Mode Toggle */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1 mr-1">
                <Filter className="w-3.5 h-3.5 text-[#0284C7]" /> Filter Mode:
              </span>
              <button
                type="button"
                onClick={() => setFilterMode('single')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  filterMode === 'single'
                    ? 'bg-[#0284C7] text-white shadow-sm'
                    : 'bg-white text-slate-800 border border-slate-300 hover:bg-sky-50'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>Single Date</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('range')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  filterMode === 'range'
                    ? 'bg-[#0284C7] text-white shadow-sm'
                    : 'bg-white text-slate-800 border border-slate-300 hover:bg-sky-50'
                }`}
              >
                <CalendarRange className="w-3.5 h-3.5" />
                <span>Date Range (From – To)</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-[#0B2545] text-white shadow-sm'
                    : 'bg-white text-slate-800 border border-slate-300 hover:bg-sky-50'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>All Saved ({safeArchive.length})</span>
              </button>
            </div>

            {/* Active Filter Pickers */}
            {filterMode === 'single' && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] font-bold uppercase text-slate-700">Select Date:</label>
                <input
                  type="date"
                  value={singleDate}
                  max={todayStr}
                  onChange={(e) => setSingleDate(e.target.value)}
                  className="bg-white border border-slate-300 text-slate-900 font-mono font-semibold text-xs px-2.5 py-1.5 rounded-xl outline-none focus:border-[#0284C7]"
                />
                <span className="text-xs font-mono font-bold text-[#0369A1] bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-lg">
                  {formatDateDDMMYYYY(singleDate)}
                </span>
              </div>
            )}

            {filterMode === 'range' && (
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  <label className="text-[11px] font-bold uppercase text-slate-700">From:</label>
                  <input
                    type="date"
                    value={fromDate}
                    max={todayStr}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="bg-white border border-slate-300 text-slate-900 font-mono font-semibold text-xs px-2.5 py-1.5 rounded-xl outline-none focus:border-[#0284C7]"
                  />
                  <span className="text-[11px] font-mono font-semibold text-slate-700">
                    ({formatDateDDMMYYYY(fromDate)})
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="text-[11px] font-bold uppercase text-slate-700">To:</label>
                  <input
                    type="date"
                    value={toDate}
                    max={todayStr}
                    onChange={(e) => setToDate(e.target.value)}
                    className="bg-white border border-slate-300 text-slate-900 font-mono font-semibold text-xs px-2.5 py-1.5 rounded-xl outline-none focus:border-[#0284C7]"
                  />
                  <span className="text-[11px] font-mono font-semibold text-slate-700">
                    ({formatDateDDMMYYYY(toDate)})
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Summary Strip for Filtered Range */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#F0F9FF] border border-sky-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                Combined Fuel Revenue
              </div>
              <div className="text-base font-bold font-mono text-[#0284C7] mt-0.5 tabular-nums flex items-center gap-1">
                <IndianRupee className="w-3.5 h-3.5" />
                <span>{summaryStats.fuelRevenue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                Total Collections (B, C, D)
              </div>
              <div className="text-base font-bold font-mono text-emerald-700 mt-0.5 tabular-nums flex items-center gap-1">
                <IndianRupee className="w-3.5 h-3.5" />
                <span>{summaryStats.collections.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
            </div>

            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                Total Deductions (E, F, G, H)
              </div>
              <div className="text-base font-bold font-mono text-rose-700 mt-0.5 tabular-nums flex items-center gap-1">
                <IndianRupee className="w-3.5 h-3.5" />
                <span>{summaryStats.deductions.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                Report Count
              </div>
              <div className="text-base font-bold font-mono text-slate-900 mt-0.5 tabular-nums flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[#0B2545]" />
                <span>{filteredReports.length} Saved PDF{filteredReports.length === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Saved Reports Table Card */}
      <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse font-sans text-xs">
            <thead>
              <tr className="bg-[#0B2545] text-white text-[11px] font-bold uppercase tracking-wider border-b border-[#163A63]">
                <th className="py-2.5 px-3 border-r border-[#163A63]">Date (DD/MM/YYYY)</th>
                <th className="py-2.5 px-3 border-r border-[#163A63]">Shift</th>
                <th className="py-2.5 px-3 border-r border-[#163A63] text-right">Fuel Sales (Rs.)</th>
                <th className="py-2.5 px-3 border-r border-[#163A63] text-right">Closing Shree Silak (Rs.)</th>
                <th className="py-2.5 px-3 border-r border-[#163A63]">Generated Time</th>
                <th className="py-2.5 px-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredReports.length === 0 ? (
                <tr>
                  <td colSpan="6" className="p-10 text-center text-slate-700">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Archive className="w-9 h-9 text-sky-400" />
                      <p className="font-bold text-sm text-slate-900">
                        No Shift Reports Found
                      </p>
                      <p className="text-xs text-slate-600 max-w-md">
                        Close a shift with <strong>&quot;Save To Next Shift&quot;</strong> or generate a <strong>Shift PDF</strong> in Rojmel and it will appear here permanently for one-click re-download.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredReports.map((entry) => {
                  const isNight = (entry.shiftType || '').toLowerCase().includes('night');
                  const metrics = entry.summaryMetrics || {};
                  return (
                    <tr
                      key={entry.id}
                      className="border-b border-slate-200 hover:bg-[#F0F9FF] transition-colors text-slate-900"
                    >
                      <td className="py-2.5 px-3 border-r border-slate-200 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {formatDateDDMMYYYY(entry.shiftDate)}
                      </td>
                      <td className="py-2.5 px-3 border-r border-slate-200 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                            isNight
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                              : 'bg-sky-50 text-[#0369A1] border-sky-200'
                          }`}
                        >
                          {isNight ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />}
                          <span>{entry.shiftType || 'Day Shift'}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 border-r border-slate-200 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        Rs. {(parseFloat(metrics.totalFuelRevenue) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 border-r border-slate-200 text-right font-mono font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                        Rs. {(parseFloat(metrics.closingSilak) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 border-r border-slate-200 font-mono text-slate-700 text-[11px] whitespace-nowrap">
                        {formatGeneratedTime(entry.generatedAt)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleDownloadPdf(entry)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold text-xs shadow-xs transition-all active:scale-95 cursor-pointer"
                            title={`Download ${entry.fileName || 'Shift Report PDF'}`}
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download PDF</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleLoadInRojmel(entry)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-sky-100 text-slate-900 border border-slate-300 font-semibold text-xs transition-all active:scale-95 cursor-pointer"
                            title="Open this date & shift snapshot in Rojmel"
                          >
                            <ExternalLink className="w-3.5 h-3.5 text-[#0284C7]" />
                            <span>Load in Rojmel</span>
                          </button>
                        </div>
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
  );
}
