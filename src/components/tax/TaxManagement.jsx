import React from 'react';
import { Landmark, ShieldCheck, ArrowLeft, Clock } from 'lucide-react';
import { useApp } from '../../context/AppContext';

export default function TaxManagement() {
  const { setActiveTab } = useApp();

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#E0F2FE]/45 p-6 flex items-center justify-center font-sans">
      <div className="w-full max-w-xl bg-white border border-sky-200 rounded-2xl shadow-lg overflow-hidden">
        {/* Deep Marine Navy Top Accent Strip */}
        <div className="bg-[#0B2545] px-6 py-3.5 border-b border-[#163A63] flex items-center justify-between">
          <div className="flex items-center gap-2.5 text-white">
            <ShieldCheck className="w-4 h-4 text-[#38BDF8]" />
            <span className="text-xs font-bold tracking-wider uppercase">
              Statutory &amp; Taxation Module
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/30 text-[#BAE6FD] text-[11px] font-semibold">
            <Clock className="w-3 h-3" />
            <span>In Development</span>
          </span>
        </div>

        {/* Centered Coming Soon Card Body */}
        <div className="px-8 py-12 text-center space-y-5">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-sky-100 text-[#0284C7] border border-sky-200 flex items-center justify-center shadow-xs">
            <Landmark className="w-8 h-8" />
          </div>

          <div className="space-y-2.5">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Tax &amp; Statutory Compliance &mdash; Coming Soon
            </h1>
            <p className="text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
              GST, VAT, and OMC Purchase Tax filing tools are currently under development and will be available in an upcoming update.
            </p>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => setActiveTab('master-sheet')}
              className="inline-flex items-center gap-2 bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold text-sm rounded-xl px-5 py-2.5 shadow-sm transition-all active:scale-95 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Rojmel</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
