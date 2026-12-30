import React, { useState, useEffect, useRef } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { syncStationDataToCloud } from '../../services/supabaseSyncService';
import { upsertUserStationData, getScopedLocalData, setScopedLocalData, getMemoryCloudRow } from '../../services/dbStorageService';
import { db } from '../../db/database';
import { syncSectionBToLubricants, syncDailyEntryToModules, syncNozzlesToStockPatrak, calculateLubricantRowTotal, saveShiftSnapshotToArchive, getShiftSnapshotForDate } from '../../db/storageService';
import { processShiftSave } from '../../services/shiftPipelineService';
import { getTodayDateStr as getLocalTodayDateStr, getYesterdayISO, formatDateDDMMYYYY, getShiftRecordKey } from '../../utils/dateUtils';
import { generateShiftSummaryPdf as generateShiftPdfUtil } from '../../utils/shiftPdfGenerator';
import { getMasterBankAccounts } from '../../utils/bankMaster';
import { getMasterParties } from '../../utils/partyMaster';
import { validateShiftSavePayload } from '../../utils/validation';
import {
  calculateAstm53bDensity,
  checkAstmDensityVariance,
  checkOmcStatutoryLossThreshold,
  calculateCashierSettlement
} from '../../utils/petroleumMath';
import {
  Layers,
  Fuel,
  Database,
  Droplet,
  Users,
  Receipt,
  Smartphone,
  Calculator,
  Building2,
  Save,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  ArrowDownRight,
  ArrowUpRight,
  FileSpreadsheet,
  IndianRupee,
  Calendar,
  Clock,
  Printer,
  Zap,
  Coins,
  X,
  FolderArchive,
  FileText,
  Settings,
  RefreshCw
} from 'lucide-react';
import NumericInput from '../common/NumericInput';
import CashDenominationModal from '../common/CashDenominationModal';
import TanksSetupModal from './TanksSetupModal';
import { persistShiftClosure } from '../../services/dbStorageService';
import {
  DEFAULT_TANK_CONFIGS,
  formatTankCapacityTag,
  getTankBadgeStyles,
  normalizeTankFuelProduct
} from '../../utils/tankConfig';

export default function MasterDailySheet() {
  const { currentUser } = useAuth();
  const {
    selectedDate,
    setSelectedDate,
    activeWorkingDate = selectedDate,
    setActiveWorkingDate = setSelectedDate,
    activeShift,
    openingShreeSilak = 0,
    setOpeningShreeSilak = () => {},
    recordsByDate = {},
    saveDateRecordForDate,
    addPdfArchiveEntry,
    pdfArchive = [],
    pdfArchiveRef,
    mpdConfigs = [],
    setMpdConfigs,
    markDirty,
    showToast,
    setActiveTab,
    isLocked,
    setIsLocked,
    dips, setDips,
    rates, setRates,
    lockFuelRates,
    nozzles, setNozzles,
    lubricants = [], setLubricants = () => {},
    expenseEntries, setExpenseEntries,
    otherIncomeEntries = [], setOtherIncomeEntries,
    debitEntries, setDebitEntries,
    jamaEntries, setJamaEntries,
    bankEntries, setBankEntries,
    smartBalanceEntries = [], setSmartBalanceEntries,
    digitalPayEntries = [], setDigitalPayEntries,
    smartMoneyEntries = [], setSmartMoneyEntries,
    denominations, setDenominations,
    customerList = [],
    ledgerEntries = [],
    updateDebitCreditLedger,
    activeLoadedDateRef,
    stationProfile,
    productCatalog = [],
    updateProductCatalog,
    addLubricantProduct,
    bankAccountsMaster = [],
    updateBankAccountsMaster,
    dbReady,
    updateLiveFuelSales,
    simulateSaveToNextShift,
    syncCreditorPayment,
    updateSellPatrakFeed,
    lubricantProducts = [],
    updateCngDispensedLive = () => {},
    staffRoster = [],
    ushinaDirectory = [],
    ushinaDirectoryList = ushinaDirectory,
    updateUshinaDirectory = () => {},
    pumpExpenseCategories = [],
    updatePumpExpenseCategories = () => {},
    otherIncomeRegister = [],
    updateOtherIncomeRegister,
    testingsEntries = [],
    updateTestingsEntries,
    testingsShowSpeed = false,
    dsrRecords = {},
    updateDsrRecords,
    bankDigitalLedger = { upi: [], atm: [], smartMoney: [] },
    updateBankDigitalLedger,
    hasUnsavedChanges,
    markWorkspaceClean,
    registerModuleHandlers,
    commitAllChanges,
    tankConfigs = DEFAULT_TANK_CONFIGS,
    updateTankConfigs
  } = useApp();

  const [isTanksSetupOpen, setIsTanksSetupOpen] = useState(false);

  const activeTankList = React.useMemo(() => {
    return Array.isArray(tankConfigs) && tankConfigs.length > 0 ? tankConfigs : [];
  }, [tankConfigs]);

  // Single Source of Truth for Staff Hisab (staffRoster + backward-compatible legacy entries)
  const staffHisabAccountsList = React.useMemo(() => {
    const baseUshina = (Array.isArray(ushinaDirectoryList) && ushinaDirectoryList.length > 0)
      ? ushinaDirectoryList
      : (Array.isArray(ushinaDirectory) ? ushinaDirectory : []);
    const rosterList = Array.isArray(staffRoster) ? staffRoster : [];
    const seenNames = new Set();
    const result = [];

    rosterList.forEach((emp, idx) => {
      const cleanName = String(emp?.name || '').trim();
      const normName = cleanName.toLowerCase();
      if (!normName || seenNames.has(normName)) return;
      seenNames.add(normName);
      const empId = emp?.id || `emp-${idx + 1}`;
      const matchedAcc = baseUshina.find(u =>
        (u?.staffId && String(u.staffId) === String(empId)) ||
        (u?.id && String(u.id) === String(empId)) ||
        String(u?.name || '').trim().toLowerCase() === normName
      );
      result.push({
        id: matchedAcc?.id || empId,
        staffId: empId,
        name: cleanName,
        category: emp?.role || matchedAcc?.category || 'Staff',
        phone: emp?.mobile || emp?.phone || matchedAcc?.phone || '',
        openingBalance: emp?.openingBalance !== undefined && emp?.openingBalance !== null
          ? (Number(emp.openingBalance) || 0)
          : (Number(matchedAcc?.openingBalance) || 0),
        jamaEntries: Array.isArray(matchedAcc?.jamaEntries) ? matchedAcc.jamaEntries : [],
        udharEntries: Array.isArray(matchedAcc?.udharEntries) ? matchedAcc.udharEntries : []
      });
    });

    // Preserve any legacy account missing from staff_roster cleanly
    baseUshina.forEach((acc, idx) => {
      const cleanName = String(acc?.name || '').trim();
      const normName = cleanName.toLowerCase();
      if (!normName || seenNames.has(normName)) return;
      seenNames.add(normName);
      result.push({
        id: acc?.id || `ush-legacy-${idx + 1}`,
        staffId: acc?.staffId || null,
        name: cleanName,
        category: acc?.category || 'Staff Hisab',
        phone: acc?.phone || '',
        openingBalance: Number(acc?.openingBalance) || 0,
        jamaEntries: Array.isArray(acc?.jamaEntries) ? acc.jamaEntries : [],
        udharEntries: Array.isArray(acc?.udharEntries) ? acc.udharEntries : [],
        isLegacyAccount: true
      });
    });

    return result;
  }, [staffRoster, ushinaDirectoryList, ushinaDirectory]);

  const getLegacyDipKeysForTank = (tank, idx) => {
    const norm = normalizeTankFuelProduct(tank?.fuelProduct);
    const firstIdx = activeTankList.findIndex(t => normalizeTankFuelProduct(t?.fuelProduct) === norm);
    if (firstIdx === idx) {
      if (norm === 'MS (Petrol)') return { cmKey: 'msDipCm', litKey: 'msDipLiters' };
      if (norm === 'HSD (Diesel)') return { cmKey: 'hsdDipCm', litKey: 'hsdDipLiters' };
      if (norm === 'XP (Speed)') return { cmKey: 'speedDipCm', litKey: 'speedDipLiters' };
    }
    return null;
  };

  const getTankDipValue = (tank, idx, field) => {
    const byTank = dips?.byTankId?.[tank.id];
    if (byTank && byTank[field] !== undefined && byTank[field] !== null) {
      return byTank[field];
    }
    const legacy = getLegacyDipKeysForTank(tank, idx);
    if (legacy) {
      const k = field === 'dipCm' ? legacy.cmKey : legacy.litKey;
      return dips?.[k] !== undefined && dips?.[k] !== null ? dips[k] : '';
    }
    return '';
  };

  const handleTankDipChange = (tank, idx, field, val) => {
    setDips(prev => {
      const currentByTank = { ...(prev?.byTankId || {}) };
      const existingEntry = { ...(currentByTank[tank.id] || {}) };
      existingEntry[field] = val;
      currentByTank[tank.id] = existingEntry;

      const next = {
        ...(prev || {}),
        byTankId: currentByTank
      };

      const legacy = getLegacyDipKeysForTank(tank, idx);
      if (legacy) {
        const k = field === 'dipCm' ? legacy.cmKey : legacy.litKey;
        next[k] = val;
      }
      return next;
    });
  };

  const todayStr = getLocalTodayDateStr();
  const yesterdayStr = getYesterdayISO();
  const isHistoricalView = selectedDate < yesterdayStr;
  const isShiftArchived = false;

  const [bankOptions, setBankOptions] = useState(() => getMasterBankAccounts());

  useEffect(() => {
    let isMounted = true;
    const syncBanks = () => {
      if (!isMounted) return;
      const current = getMasterBankAccounts();
      setBankOptions(prev => (JSON.stringify(prev) === JSON.stringify(current) ? prev : current));
    };

    window.addEventListener('storage', syncBanks);
    window.addEventListener('bank_master_updated', syncBanks);
    window.addEventListener('bank_accounts_updated', syncBanks);
    syncBanks();
    return () => {
      isMounted = false;
      window.removeEventListener('storage', syncBanks);
      window.removeEventListener('bank_master_updated', syncBanks);
      window.removeEventListener('bank_accounts_updated', syncBanks);
    };
  }, []);

  const activeBankList = Array.isArray(bankAccountsMaster) ? bankAccountsMaster : bankOptions;

  const [masterParties, setMasterParties] = useState(() => getMasterParties(currentUser?.id));

  useEffect(() => {
    let isMounted = true;
    const syncParties = () => {
      if (!isMounted) return;
      const current = getMasterParties(currentUser?.id);
      setMasterParties(prev => (JSON.stringify(prev) === JSON.stringify(current) ? prev : current));
    };

    window.addEventListener('storage', syncParties);
    window.addEventListener('pump_parties_updated', syncParties);
    syncParties();
    return () => {
      isMounted = false;
      window.removeEventListener('storage', syncParties);
      window.removeEventListener('pump_parties_updated', syncParties);
    };
  }, [currentUser?.id]);

  const activePartiesList = (customerList && customerList.length > 0)
    ? customerList
    : ((masterParties && masterParties.length > 0) ? masterParties : getMasterParties(currentUser?.id));

  const findCatalogItem = (productName, catalog) => {
    if (!productName || !Array.isArray(catalog)) return null;
    for (const group of catalog) {
      if (Array.isArray(group.items)) {
        const match = group.items.find(item => item.name === productName || item.id === productName);
        if (match) return match;
      }
    }
    return null;
  };

  const [matrixProducts, setMatrixProducts] = useState([]);
  const [removedLubes, setRemovedLubes] = useState([]);

  useEffect(() => {
    let isMounted = true;
    const syncMatrixProducts = () => {
      if (!isMounted || !currentUser?.id) return;
      const cloudRow = getMemoryCloudRow(currentUser.id);
      const stockObj = cloudRow?.other_accounts?.lubricantsStock || {};
      const prods = Array.isArray(lubricantProducts) && lubricantProducts.length > 0
        ? lubricantProducts
        : (Array.isArray(stockObj.products) ? stockObj.products : []);
      setMatrixProducts(prev => (JSON.stringify(prev) === JSON.stringify(prods) ? prev : prods));
      const rem = Array.isArray(stockObj.removedProducts) ? stockObj.removedProducts : [];
      setRemovedLubes(prev => (JSON.stringify(prev) === JSON.stringify(rem) ? prev : rem));
    };

    window.addEventListener('pump_product_catalog_updated', syncMatrixProducts);
    window.addEventListener('lubricant_matrix_updated', syncMatrixProducts);
    syncMatrixProducts();

    return () => {
      isMounted = false;
      window.removeEventListener('pump_product_catalog_updated', syncMatrixProducts);
      window.removeEventListener('lubricant_matrix_updated', syncMatrixProducts);
    };
  }, [currentUser?.id, lubricantProducts]);

  // Exclusive Active Lubricant Products from User's Lubricants Module (zero hardcoded fallback)
  const activeLubricantOptions = React.useMemo(() => {
    const map = new Map();

    // Read strictly from active user's lubricantProducts master synced with Lubricants module
    if (Array.isArray(lubricantProducts) && lubricantProducts.length > 0) {
      lubricantProducts.forEach(p => {
        if (p && p.name && !removedLubes.includes(p.id) && !removedLubes.includes(p.name)) {
          map.set(p.name.trim().toLowerCase(), {
            id: p.id || p.name,
            name: p.name.trim(),
            volume: parseFloat(p.packVolume ?? p.volume ?? p.defaultVolume) || 1.0,
            price: parseFloat(p.unitPrice ?? p.price ?? p.defaultPrice) || 0
          });
        }
      });
    }

    return Array.from(map.values());
  }, [lubricantProducts, removedLubes]);

  const getFirstValidLubricant = (index = 0) => {
    if (activeLubricantOptions.length > index && activeLubricantOptions[index]?.name) {
      return activeLubricantOptions[index].name;
    }
    if (activeLubricantOptions.length > 0 && activeLubricantOptions[0]?.name) {
      return activeLubricantOptions[0].name;
    }
    return '';
  };

  const createDefaultLubricantRow = (index = 0) => {
    const pName = getFirstValidLubricant(index);
    const match = activeLubricantOptions.find(opt => opt.name === pName);
    const defaultVol = match ? match.volume : 0;
    const defaultPrice = match ? match.price : 0;

    return {
      id: Date.now() + Math.random(),
      syncId: `lube-${Date.now()}-${Math.random()}`,
      productName: pName,
      litreVolume: defaultVol,
      volume: defaultVol,
      soldQty: 0,
      soldCount: 0,
      unitPrice: defaultPrice,
      rate: defaultPrice,
      totalAmount: 0
    };
  };

  const updateLubricantItem = (index, field, value) => {
    const updated = [...lubricants];
    const item = { ...updated[index] };

    if (field === 'productName') {
      item.productName = value;
      const match = activeLubricantOptions.find(opt => opt.name === value);
      if (match) {
        item.litreVolume = match.volume || 1.0;
        item.volume = match.volume || 1.0;
        item.unitPrice = match.price || 0;
        item.rate = match.price || 0;
      }
    } else if (field === 'litreVolume' || field === 'volume') {
      const v = value === '' ? '' : (parseFloat(value) || 0);
      item.litreVolume = v;
      item.volume = v;
    } else if (field === 'soldQty' || field === 'soldCount') {
      const q = value === '' ? '' : (parseFloat(value) || 0);
      item.soldQty = q;
      item.soldCount = q;
    } else if (field === 'unitPrice' || field === 'rate') {
      const p = value === '' ? '' : (parseFloat(value) || 0);
      item.unitPrice = p;
      item.rate = p;
    } else {
      item[field] = value;
    }

    item.totalAmount = calculateLubricantRowTotal(item);
    updated[index] = item;
    setLubricants(updated);
  };

  useEffect(() => {
    if (!lubricants || lubricants.length === 0) return;

    const registeredNames = new Set(
      activeLubricantOptions.map(opt => (opt.name || '').trim().toLowerCase()).filter(Boolean)
    );

    // 1. Strip any legacy un-saved/default placeholder rows (e.g. '2T Engine Oil (Pouches/Bottles)' with qty 0)
    //    when not present in the active user's Lubricants module
    let changed = false;
    const cleaned = lubricants
      .filter(l => {
        const nameKey = (l?.productName || '').trim().toLowerCase();
        const isRegistered = nameKey && registeredNames.has(nameKey);
        const hasQtyOrTotal = (parseFloat(l?.soldQty ?? l?.soldCount) || 0) > 0 || (parseFloat(l?.totalAmount) || 0) > 0;
        const isLegacyDefault = nameKey === '2t engine oil (pouches/bottles)' || !nameKey;
        if (!hasQtyOrTotal && !isRegistered && (isLegacyDefault || registeredNames.size === 0)) {
          changed = true;
          return false;
        }
        return true;
      })
      .map((l, idx) => {
        if (activeLubricantOptions.length > 0 && (!l.productName || l.productName === 'Select Product / Lubricant')) {
          changed = true;
          const defaultProd = getFirstValidLubricant(idx);
          const match = activeLubricantOptions.find(opt => opt.name === defaultProd);
          const defaultVol = match ? match.volume : 0;
          const defaultPrice = match ? match.price : 0;
          return {
            ...l,
            productName: defaultProd,
            litreVolume: l.litreVolume || defaultVol,
            volume: l.volume || defaultVol,
            unitPrice: l.unitPrice || defaultPrice,
            rate: l.rate || defaultPrice
          };
        }
        return l;
      });

    if (changed) {
      setLubricants(cleaned);
    }
  }, [lubricants, activeLubricantOptions]);

  // --- Cash Calculator Modal State ---
  const [isCashCalcOpen, setIsCashCalcOpen] = useState(false);
  // --- Shift Summary PDF Auto-Prompt State ---
  const [shiftPdfSnapshot, setShiftPdfSnapshot] = useState(null);
  const [showShiftPdfModal, setShowShiftPdfModal] = useState(false);
  const [calcDenoms, setCalcDenoms] = useState({
    n500: 0,
    n200: 0,
    n100: 0,
    n50: 0,
    n20: 0,
    n10: 0,
    n5: 0,
    coins: 0
  });

  const calcTotalCash = (
    (parseFloat(calcDenoms.n500) || 0) * 500 +
    (parseFloat(calcDenoms.n200) || 0) * 200 +
    (parseFloat(calcDenoms.n100) || 0) * 100 +
    (parseFloat(calcDenoms.n50) || 0) * 50 +
    (parseFloat(calcDenoms.n20) || 0) * 20 +
    (parseFloat(calcDenoms.n10) || 0) * 10 +
    (parseFloat(calcDenoms.n5) || 0) * 5 +
    (parseFloat(calcDenoms.coins) || 0) * 1
  );

  // --- Tank Dip Manual Litres (100% Manual Entry - No Automatic Clamping or Calculation) ---
  const msEffectiveLitres = dips.msDipLiters !== undefined && dips.msDipLiters !== '' ? (parseFloat(dips.msDipLiters) || 0) : 0;
  const hsdEffectiveLitres = dips.hsdDipLiters !== undefined && dips.hsdDipLiters !== '' ? (parseFloat(dips.hsdDipLiters) || 0) : 0;
  const speedEffectiveLitres = dips.speedDipLiters !== undefined && dips.speedDipLiters !== '' ? (parseFloat(dips.speedDipLiters) || 0) : 0;

  // --- Strict Normalized Fuel Product Schema ---
  const FUEL_PRODUCTS = [
    { id: 'petrol', label: 'Petrol (MS)', fullName: 'Motor Spirit (Petrol)', defaultRateKey: 'msRate' },
    { id: 'diesel', label: 'Diesel (HSD)', fullName: 'High Speed Diesel', defaultRateKey: 'hsdRate' },
    { id: 'speed', label: 'Speed Petrol (XP)', fullName: 'XP Premium Petrol', defaultRateKey: 'speedRate' },
    { id: 'cng', label: 'CNG', fullName: 'CNG', defaultRateKey: 'cngRate' }
  ];

  const getNormalizedProductName = (rawName) => {
    const p = (rawName || '').trim().toLowerCase();
    if (p.includes('diesel') || p.includes('hsd')) {
      return 'High Speed Diesel';
    }
    if (p.includes('xp') || p.includes('speed') || p.includes('power')) {
      return 'XP Premium Petrol';
    }
    if (p.includes('cng')) {
      return 'CNG';
    }
    return 'Motor Spirit (Petrol)';
  };

  // --- Core Formulas Math ---
  const round2 = (v) => Number((Number(v) || 0).toFixed(2));
  const safeNozzles = Array.isArray(nozzles) ? nozzles : [];
  const totalFuelSalesAmount = round2(safeNozzles.reduce((acc, n) => acc + (parseFloat(n?.totalAmount) || 0), 0));
  const totalFuelSalesLitres = round2(safeNozzles.reduce((acc, n) => acc + (parseFloat(n?.salesLitres) || 0), 0));

  // --- Product-wise Volume & Revenue Aggregations ---
  const nozzleTotals = React.useMemo(() => {
    return safeNozzles.reduce(
      (acc, n) => {
        const norm = getNormalizedProductName(n?.productName);
        const litres = parseFloat(n?.salesLitres) || 0;
        const amt = parseFloat(n?.totalAmount) || 0;

        if (norm === 'High Speed Diesel') {
          acc.dieselLitres += litres;
          acc.dieselAmount += amt;
        } else if (norm === 'XP Premium Petrol') {
          acc.speedLitres += litres;
          acc.speedAmount += amt;
        } else if (norm === 'CNG') {
          acc.cngKg += litres;
          acc.cngAmount += amt;
        } else {
          acc.petrolLitres += litres;
          acc.petrolAmount += amt;
        }
        return acc;
      },
      {
        petrolLitres: 0, petrolAmount: 0,
        dieselLitres: 0, dieselAmount: 0,
        speedLitres: 0, speedAmount: 0,
        cngKg: 0, cngAmount: 0,
        otherLitres: 0, otherAmount: 0
      }
    );
  }, [nozzles]);

  // Real-Time Live Fuel Sales Broadcast Pipeline to Stock Patrak
  useEffect(() => {
    if (!selectedDate) return;
    const pLitres = Number((nozzleTotals.petrolLitres || 0).toFixed(2));
    const dLitres = Number((nozzleTotals.dieselLitres || 0).toFixed(2));
    const sLitres = Number((nozzleTotals.speedLitres || 0).toFixed(2));

    window.dispatchEvent(new CustomEvent('live_fuel_sales_update', {
      detail: {
        date: selectedDate,
        volumes: {
          'PETROL (MS)': pLitres,
          'DIESEL (HSD)': dLitres,
          'SMART FUEL': sLitres
        }
      }
    }));
  }, [selectedDate, nozzleTotals.petrolLitres, nozzleTotals.dieselLitres, nozzleTotals.speedLitres]);

  const safeLubricants = Array.isArray(lubricants) ? lubricants : [];
  const cngLubricantItem = safeLubricants.find(l => (l?.productName || '').toLowerCase().includes('cng'));
  const cngFromLubricantKg = cngLubricantItem ? (parseFloat(cngLubricantItem.soldQty ?? cngLubricantItem.soldCount) || 0) : 0;
  const cngFromLubricantAmt = cngLubricantItem ? calculateLubricantRowTotal(cngLubricantItem) : 0;

  const totalCngKgCombined = nozzleTotals.cngKg + cngFromLubricantKg;
  const totalCngAmtCombined = nozzleTotals.cngAmount + cngFromLubricantAmt;

  // Live Sync Total CNG Volume from Active Nozzles into AppContext
  useEffect(() => {
    const cngVol = Number((totalCngKgCombined || nozzleTotals.cngKg || 0).toFixed(2));
    if (updateCngDispensedLive) {
      updateCngDispensedLive(cngVol);
    }
    try {
      window.dispatchEvent(new CustomEvent('live_cng_sales_update', {
        detail: { date: selectedDate, volume: cngVol }
      }));
    } catch (e) {}
  }, [totalCngKgCombined, nozzleTotals.cngKg, selectedDate, updateCngDispensedLive]);

  const sumOfTotalVolume = round2(safeLubricants.reduce((acc, l) => {
    const rawVol = l?.litreVolume !== undefined && l?.litreVolume !== null && l?.litreVolume !== '' ? l.litreVolume : l?.volume;
    const rawQty = l?.soldQty !== undefined && l?.soldQty !== null && l?.soldQty !== '' ? l.soldQty : l?.soldCount;
    const vol = parseFloat(rawVol) || 0;
    const qty = parseFloat(rawQty) || 0;
    return acc + (vol > 0 && qty > 0 ? (vol * qty) : 0);
  }, 0));

  const sumOfSoldQty = round2(safeLubricants.reduce((acc, l) => {
    const rawQty = l?.soldQty !== undefined && l?.soldQty !== null && l?.soldQty !== '' ? l.soldQty : l?.soldCount;
    return acc + (parseFloat(rawQty) || 0);
  }, 0));

  const grandTotalSellAmount = round2(safeLubricants.reduce((acc, l) => acc + calculateLubricantRowTotal(l), 0));

  const totalOilCngAmount = grandTotalSellAmount;
  const totalFuelAndOilRevenue = round2(totalFuelSalesAmount + totalOilCngAmount);

  const safeDigitalPay = Array.isArray(digitalPayEntries) ? digitalPayEntries : [];
  const safeSmartMoney = Array.isArray(smartMoneyEntries) ? smartMoneyEntries : [];
  const safeOtherIncome = Array.isArray(otherIncomeEntries) ? otherIncomeEntries : [];
  const safeJama = Array.isArray(jamaEntries) ? jamaEntries : [];
  const safeDebits = Array.isArray(debitEntries) ? debitEntries : [];
  const safeExpenses = Array.isArray(expenseEntries) ? expenseEntries : [];
  const safeBanks = Array.isArray(bankEntries) ? bankEntries : [];
  const safeDenoms = denominations && typeof denominations === 'object' ? denominations : {};

  const totalDigitalPay = round2(safeDigitalPay.reduce((acc, d) => acc + (parseFloat(d?.amount) || 0), 0));
  const totalSmartMoney = round2(safeSmartMoney.reduce((acc, s) => acc + (parseFloat(s?.amount) || 0), 0));
  const totalSmartBalance = round2(totalDigitalPay + totalSmartMoney);

  const totalOtherIncome = round2(safeOtherIncome.reduce((acc, i) => acc + (parseFloat(i?.amount) || 0), 0));
  const totalJamaRecovered = round2(safeJama.reduce((acc, j) => acc + (parseFloat(j?.amount) || 0), 0));

  // Financial Engine Logic (Final Shree Silak)
  const totalInflowGrossCashIn = round2(
    (parseFloat(openingShreeSilak) || 0) +
    totalFuelSalesAmount +
    totalOilCngAmount +
    totalJamaRecovered +
    totalOtherIncome
  );

  const totalCustomerDebits = round2(safeDebits.reduce((acc, d) => acc + (parseFloat(d?.amount) || 0), 0));
  const totalExpensesKharch = round2(safeExpenses.reduce((acc, e) => acc + (parseFloat(e?.amount) || 0), 0));
  const totalBankDeposits = round2(safeBanks.reduce((acc, b) => acc + (parseFloat(b?.amount) || 0), 0));

  const totalOutflowDeductions = round2(
    totalCustomerDebits +
    totalSmartBalance +
    totalExpensesKharch +
    totalBankDeposits
  );

  const closingShreeSilak = round2(totalInflowGrossCashIn - totalOutflowDeductions);
  const closingDrawerCashShreeSilak = closingShreeSilak;
  const grossCashInflow = totalInflowGrossCashIn;
  const netCashInHand = round2(closingShreeSilak + totalBankDeposits);

  const actualPhysicalCash = round2(
    ((Number(safeDenoms.n2000) || 0) * 2000) +
    ((Number(safeDenoms.n500) || 0) * 500) +
    ((Number(safeDenoms.n200) || 0) * 200) +
    ((Number(safeDenoms.n100) || 0) * 100) +
    ((Number(safeDenoms.n50) || 0) * 50) +
    ((Number(safeDenoms.n20) || 0) * 20) +
    ((Number(safeDenoms.n10) || 0) * 10) +
    ((Number(safeDenoms.coins) || 0) * 1)
  );

  const cashVariance = round2(actualPhysicalCash - closingShreeSilak);

  // --- Rate Lookup Helper ---
  const getProductRate = (pName) => {
    const norm = getNormalizedProductName(pName);
    const r = rates || {};
    if (norm === 'High Speed Diesel') {
      const val = r['High Speed Diesel'];
      return val !== undefined && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : 0;
    }
    if (norm === 'XP Premium Petrol') {
      const val = r['Speed Petrol'] !== undefined && r['Speed Petrol'] !== '' ? r['Speed Petrol'] : r['XP Premium Petrol'];
      return val !== undefined && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : 0;
    }
    if (norm === 'CNG') {
      const val = r['CNG'];
      return val !== undefined && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : 0;
    }
    const val = r['Motor Spirit (Petrol)'];
    return val !== undefined && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : 0;
  };

  const normalizeFuelProduct = (val) => {
    if (!val) return 'HSD Diesel';
    const norm = String(val).toLowerCase();
    if (norm.includes('hsd') || norm.includes('diesel')) return 'HSD Diesel';
    if (norm.includes('speed') || norm.includes('xp') || norm.includes('premium')) return 'Speed Petrol';
    if (norm.includes('cng')) return 'CNG';
    if (norm.includes('lub') || norm.includes('oil') || norm.includes('urea')) return 'Lubricants';
    if (norm.includes('ms') || norm.includes('petrol')) return 'MS Petrol';
    return 'HSD Diesel';
  };

  const getFuelRate = (fuelProduct) => {
    const norm = normalizeFuelProduct(fuelProduct);
    if (norm === 'Lubricants') return 0;
    const r = rates || {};
    if (norm === 'HSD Diesel') {
      const val = r['High Speed Diesel'];
      return val !== undefined && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : 0;
    }
    if (norm === 'Speed Petrol') {
      const val = r['Speed Petrol'] !== undefined && r['Speed Petrol'] !== '' ? r['Speed Petrol'] : r['XP Premium Petrol'];
      return val !== undefined && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : 0;
    }
    if (norm === 'CNG') {
      const val = r['CNG'];
      return val !== undefined && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : 0;
    }
    const val = r['Motor Spirit (Petrol)'];
    return val !== undefined && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : 0;
  };

  const normalizeTestingFuelType = (val) => {
    const s = String(val || '').trim().toLowerCase();
    if (s.includes('speed') || s.includes('xp')) return 'Speed (Petrol)';
    if (s.includes('ms') || s.includes('petrol')) return 'MS (Petrol)';
    return 'HSD (Diesel)';
  };

  const getTestingFuelRate = (fuelType) => {
    const norm = normalizeTestingFuelType(fuelType);
    if (norm === 'HSD (Diesel)') return Number(getFuelRate('HSD Diesel')) || 0;
    if (norm === 'Speed (Petrol)') return Number(getFuelRate('Speed Petrol')) || 0;
    return Number(getFuelRate('MS Petrol')) || 0;
  };

  const handleRateChange = (fuelKey, rawValue) => {
    // Allow empty string while typing so user can clear and type 0
    if (rawValue === '') {
      setRates(prev => ({ ...prev, [fuelKey]: '' }));
      return;
    }
    const numVal = parseFloat(rawValue);
    const cleanVal = Number.isNaN(numVal) ? 0 : Math.max(0, numVal);
    setRates(prev => {
      const updated = { ...prev, [fuelKey]: cleanVal };
      if (currentUser?.id) {
        setScopedLocalData(currentUser.id, 'pump_last_fuel_rates', updated);
        setScopedLocalData(currentUser.id, 'locked_fuel_rates', updated);
      }
      return updated;
    });
  };

  const handleRateBlur = (fuelKey) => {
    setRates(prev => {
      const currentVal = prev[fuelKey];
      if (currentVal === '' || currentVal === null || currentVal === undefined || Number.isNaN(Number(currentVal))) {
        const updated = { ...prev, [fuelKey]: 0 };
        if (currentUser?.id) {
          setScopedLocalData(currentUser.id, 'pump_last_fuel_rates', updated);
          setScopedLocalData(currentUser.id, 'locked_fuel_rates', updated);
        }
        return updated;
      }
      return prev;
    });
  };

  // --- Section E Real-time Dynamic Breakdown Accumulators ---
  const sectionETotals = React.useMemo(() => {
    let msDebitLitres = 0;
    let hsdDebitLitres = 0;
    let speedDebitLitres = 0;
    let cngDebitLitres = 0;

    let msLocalLitres = 0;
    let hsdLocalLitres = 0;
    let speedLocalLitres = 0;
    let cngLocalLitres = 0;

    let totalDebitBillAmount = 0;
    let totalLocalBillAmount = 0;

    (debitEntries || []).forEach(d => {
      const norm = normalizeFuelProduct(d.fuelProduct || d.fuelType);
      const billType = d.billType || 'Debit Bill';
      const l = parseFloat(d.litres) || 0;
      const amt = parseFloat(d.amount) || 0;

      if (billType === 'Debit Bill') {
        totalDebitBillAmount += amt;
        if (norm === 'HSD Diesel') hsdDebitLitres += l;
        else if (norm === 'Speed Petrol') speedDebitLitres += l;
        else if (norm === 'CNG') cngDebitLitres += l;
        else if (norm === 'MS Petrol') msDebitLitres += l;
      } else if (billType === 'Local Bill') {
        totalLocalBillAmount += amt;
        if (norm === 'HSD Diesel') hsdLocalLitres += l;
        else if (norm === 'Speed Petrol') speedLocalLitres += l;
        else if (norm === 'CNG') cngLocalLitres += l;
        else if (norm === 'MS Petrol') msLocalLitres += l;
      }
    });

    return {
      msDebitLitres: Number(msDebitLitres.toFixed(2)),
      hsdDebitLitres: Number(hsdDebitLitres.toFixed(2)),
      speedDebitLitres: Number(speedDebitLitres.toFixed(2)),
      cngDebitLitres: Number(cngDebitLitres.toFixed(2)),
      msLocalLitres: Number(msLocalLitres.toFixed(2)),
      hsdLocalLitres: Number(hsdLocalLitres.toFixed(2)),
      speedLocalLitres: Number(speedLocalLitres.toFixed(2)),
      cngLocalLitres: Number(cngLocalLitres.toFixed(2)),
      totalDebitBillAmount: Number(totalDebitBillAmount.toFixed(2)),
      totalLocalBillAmount: Number(totalLocalBillAmount.toFixed(2)),
      grandTotalAmount: Number((totalDebitBillAmount + totalLocalBillAmount).toFixed(2))
    };
  }, [debitEntries]);

  // Synchronize Section C Creditors Recovery with Customer Ledger Live State
  const lastJamaSyncRef = React.useRef('');
  useEffect(() => {
    if (!syncCreditorPayment || !Array.isArray(jamaEntries)) return;
    if (activeLoadedDateRef?.current && activeLoadedDateRef.current !== selectedDate) return;
    const jsonStr = JSON.stringify(jamaEntries);
    if (lastJamaSyncRef.current !== jsonStr) {
      lastJamaSyncRef.current = jsonStr;
      syncCreditorPayment(jamaEntries);
    }
  }, [jamaEntries, syncCreditorPayment, selectedDate]);

  // Synchronize Section A + Section E with Sell Patrak Live Feed
  useEffect(() => {
    if (!updateSellPatrakFeed) return;
    const pLitres = nozzleTotals.petrolLitres || 0;
    const dLitres = nozzleTotals.dieselLitres || 0;
    const sLitres = nozzleTotals.speedLitres || 0;

    const msDebit = sectionETotals.msDebitLitres || 0;
    const hsdDebit = sectionETotals.hsdDebitLitres || 0;
    const speedDebit = sectionETotals.speedDebitLitres || 0;

    updateSellPatrakFeed({
      'PETROL (MS)': {
        totalDispensed: Number(pLitres.toFixed(2)),
        debitLitres: Number(msDebit.toFixed(2)),
        cashLitres: Number(Math.max(0, pLitres - msDebit).toFixed(2))
      },
      'DIESEL (HSD)': {
        totalDispensed: Number(dLitres.toFixed(2)),
        debitLitres: Number(hsdDebit.toFixed(2)),
        cashLitres: Number(Math.max(0, dLitres - hsdDebit).toFixed(2))
      },
      'SMART FUEL': {
        totalDispensed: Number(sLitres.toFixed(2)),
        debitLitres: Number(speedDebit.toFixed(2)),
        cashLitres: Number(Math.max(0, sLitres - speedDebit).toFixed(2))
      }
    });
  }, [
    nozzleTotals.petrolLitres,
    nozzleTotals.dieselLitres,
    nozzleTotals.speedLitres,
    sectionETotals.msDebitLitres,
    sectionETotals.hsdDebitLitres,
    sectionETotals.speedDebitLitres,
    updateSellPatrakFeed
  ]);

  const updateDebitEntry = (index, field, val) => {
    const updated = [...debitEntries];
    const item = { ...updated[index] };

    if (field === 'customer') {
      const selectedVal = val;
      const cust = activePartiesList.find(c => String(c.id) === String(selectedVal) || c.name === selectedVal);
      item.customerId = cust ? cust.id : selectedVal;
      item.customerName = cust ? cust.name : selectedVal;
    } else if (field === 'vehicleNo') {
      item.vehicleNo = val;
    } else if (field === 'slipNo' || field === 'billNo') {
      item.slipNo = val;
      item.billNo = val;
    } else if (field === 'fuelProduct' || field === 'fuelType') {
      const normFuel = normalizeFuelProduct(val);
      item.fuelProduct = normFuel;
      item.fuelType = normFuel;
      const l = parseFloat(item.litres) || 0;
      const r = getFuelRate(normFuel);
      item.rate = r;
      if (normFuel === 'Lubricants') {
        item.isManualAmount = true;
      } else {
        item.amount = Number((l * r).toFixed(2));
        item.isManualAmount = false;
      }
    } else if (field === 'litres') {
      const l = val === '' ? '' : (parseFloat(val) || 0);
      item.litres = l;
      const lNum = parseFloat(l) || 0;
      const normFuel = normalizeFuelProduct(item.fuelProduct || item.fuelType);
      const r = getFuelRate(normFuel);
      item.rate = r;
      if (normFuel !== 'Lubricants') {
        item.amount = Number((lNum * r).toFixed(2));
        item.isManualAmount = false;
      }
    } else if (field === 'billType') {
      item.billType = val;
    } else if (field === 'amount') {
      item.amount = val === '' ? '' : (parseFloat(val) || 0);
      const amtNum = parseFloat(val) || 0;
      const normFuel = normalizeFuelProduct(item.fuelProduct || item.fuelType);
      const r = getFuelRate(normFuel);
      item.rate = r;
      if (r > 0 && normFuel !== 'Lubricants') {
        item.litres = val === '' ? '' : Number((amtNum / r).toFixed(2));
      }
      item.isManualAmount = true;
    }

    updated[index] = item;
    setDebitEntries(updated);
  };

  const handleSectionEKeyDown = (e) => {
    const key = e.key;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(key)) {
      const target = e.target;
      const rowContainer = target.closest('.grid-row');
      const container = target.closest('[data-grid-container]');
      if (!rowContainer || !container) return;

      const rows = Array.from(container.querySelectorAll('.grid-row'));
      const rowIndex = rows.indexOf(rowContainer);
      if (rowIndex === -1) return;

      const inputsInRow = Array.from(rowContainer.querySelectorAll('input, select'));
      const colIndex = inputsInRow.indexOf(target);
      if (colIndex === -1) return;

      let nextRow = rowIndex;
      let nextCol = colIndex;

      if (key === 'ArrowUp') {
        nextRow = rowIndex - 1;
      } else if (key === 'ArrowDown' || key === 'Enter') {
        nextRow = rowIndex + 1;
      } else if (key === 'ArrowLeft') {
        if (target.selectionStart === 0 || target.selectionStart === undefined || target.tagName === 'SELECT') {
          nextCol = colIndex - 1;
        } else return;
      } else if (key === 'ArrowRight') {
        if (target.selectionEnd === target.value?.length || target.selectionEnd === undefined || target.tagName === 'SELECT') {
          nextCol = colIndex + 1;
        } else return;
      }

      if (nextRow >= 0 && nextRow < rows.length) {
        const targetRowInputs = Array.from(rows[nextRow].querySelectorAll('input, select'));
        const targetInput = targetRowInputs[Math.min(nextCol, targetRowInputs.length - 1)];
        if (targetInput) {
          e.preventDefault();
          targetInput.focus();
          if (typeof targetInput.select === 'function') targetInput.select();
        }
      }
    }
  };

  useEffect(() => {
    if (!debitEntries || debitEntries.length === 0) return;
    let changed = false;
    const updated = debitEntries.map(d => {
      if (d.isManualAmount) return d;
      const normFuel = normalizeFuelProduct(d.fuelProduct || d.fuelType);
      const r = getFuelRate(normFuel);
      const l = parseFloat(d.litres) || 0;
      const expectedAmount = Number((l * r).toFixed(2));
      if (d.amount !== expectedAmount && l > 0) {
        changed = true;
        return { ...d, fuelProduct: normFuel, fuelType: normFuel, rate: r, amount: expectedAmount };
      }
      return d;
    });
    if (changed) {
      setDebitEntries(updated);
    }
  }, [rates]);

  // Recalculate Testings row amounts automatically whenever fuel rates update
  useEffect(() => {
    if (!Array.isArray(expenseEntries) || expenseEntries.length === 0) return;
    let changed = false;
    const updated = expenseEntries.map((row) => {
      if (row?.category !== 'Testings') return row;
      const fType = normalizeTestingFuelType(row.fuelType || row.description);
      const activeRate = Number(getTestingFuelRate(fType)) || 0;
      const hasLitres = row.litres !== undefined && row.litres !== null && String(row.litres).trim() !== '';
      const litresNum = parseFloat(row.litres) || 0;
      const nextAmt = hasLitres ? Number((litresNum * activeRate).toFixed(2)) : '';
      if (Number(row.rate) !== activeRate || (hasLitres && Number(row.amount) !== nextAmt)) {
        changed = true;
        return {
          ...row,
          fuelType: fType,
          rate: activeRate,
          amount: nextAmt,
          description: hasLitres ? `${fType} (${litresNum} L)` : `${fType} Testing`
        };
      }
      return row;
    });
    if (changed) {
      setExpenseEntries(updated);
    }
  }, [rates]);

  // Self-heal any stale nozzle sales (e.g. closing <= opening or legacy testing deductions)
  useEffect(() => {
    if (!Array.isArray(nozzles) || nozzles.length === 0) return;
    let changed = false;
    const sanitized = nozzles.map(n => {
      const opening = Number(n?.openingReading) || 0;
      const closing = Number(n?.closingReading) || 0;
      const rateVal = Number(n?.rate) || 0;
      const netSale = Math.max(0, Number((closing - opening).toFixed(2)));
      const total = Number((netSale * rateVal).toFixed(2));
      const curSales = Number(n?.salesLitres) || 0;
      const curTotal = Number(n?.totalAmount) || 0;

      if (curSales !== netSale || curTotal !== total) {
        changed = true;
        return {
          ...n,
          salesLitres: netSale,
          totalAmount: total
        };
      }
      return n;
    });

    if (changed) {
      setNozzles(sanitized);
    }
  }, [nozzles]);

  // --- Handlers ---
  const handleNozzleChange = (index, field, value) => {
    if (typeof markDirty === 'function') markDirty();
    const updated = [...nozzles];
    if (index < 0 || index >= updated.length) return;
    const item = { ...updated[index] };
    if (field === 'nozzleId') {
      item[field] = value;
    } else if (field === 'productName') {
      item[field] = value;
      item.rate = getProductRate(value);
    } else {
      item[field] = value === '' ? '' : (parseFloat(value) || 0);
    }
    const opening = Number(item.openingReading) || 0;
    const closing = Number(item.closingReading) || 0;
    const rateVal = Number(item.rate) || 0;
    const netSale = Math.max(0, Number((closing - opening).toFixed(2)));
    const total = Number((netSale * rateVal).toFixed(2));

    item.salesLitres = netSale;
    item.totalAmount = total;

    updated[index] = item;
    setNozzles(updated);

    // Instant Zero-Latency Broadcast to Stock Patrak
    let liveP = 0;
    let liveD = 0;
    let liveS = 0;
    updated.forEach(nz => {
      const norm = getNormalizedProductName(nz.productName);
      const l = parseFloat(nz.salesLitres) || 0;
      if (norm === 'High Speed Diesel') liveD += l;
      else if (norm === 'XP Premium Petrol') liveS += l;
      else if (norm !== 'CNG') liveP += l;
    });

    if (updateLiveFuelSales) {
      updateLiveFuelSales({
        'PETROL (MS)': Number(liveP.toFixed(2)),
        'DIESEL (HSD)': Number(liveD.toFixed(2)),
        'SMART FUEL': Number(liveS.toFixed(2))
      });
    }

    if (updateSellPatrakFeed) {
      updateSellPatrakFeed({
        'PETROL (MS)': {
          totalDispensed: Number(liveP.toFixed(2)),
          debitLitres: Number((sectionETotals?.msDebitLitres || 0).toFixed(2)),
          cashLitres: Number(Math.max(0, liveP - (sectionETotals?.msDebitLitres || 0)).toFixed(2))
        },
        'DIESEL (HSD)': {
          totalDispensed: Number(liveD.toFixed(2)),
          debitLitres: Number((sectionETotals?.hsdDebitLitres || 0).toFixed(2)),
          cashLitres: Number(Math.max(0, liveD - (sectionETotals?.hsdDebitLitres || 0)).toFixed(2))
        },
        'SMART FUEL': {
          totalDispensed: Number(liveS.toFixed(2)),
          debitLitres: Number((sectionETotals?.speedDebitLitres || 0).toFixed(2)),
          cashLitres: Number(Math.max(0, liveS - (sectionETotals?.speedDebitLitres || 0)).toFixed(2))
        }
      });
    }

    window.dispatchEvent(new CustomEvent('live_fuel_sales_update', {
      detail: {
        date: selectedDate,
        volumes: {
          'PETROL (MS)': Number(liveP.toFixed(2)),
          'DIESEL (HSD)': Number(liveD.toFixed(2)),
          'SMART FUEL': Number(liveS.toFixed(2))
        }
      }
    }));
  };

  const handleApplyGlobalRates = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const cleanRate = (v) => {
        if (v === undefined || v === null || v === '') return 0;
        const n = parseFloat(v);
        return Number.isNaN(n) ? 0 : Math.max(0, n);
      };
      const lockedRates = {
        'Motor Spirit (Petrol)': cleanRate(rates['Motor Spirit (Petrol)']),
        'High Speed Diesel': cleanRate(rates['High Speed Diesel']),
        'Speed Petrol': cleanRate(rates['Speed Petrol'] !== undefined && rates['Speed Petrol'] !== '' ? rates['Speed Petrol'] : rates['XP Premium Petrol']),
        'CNG': cleanRate(rates['CNG'])
      };

      if (lockFuelRates) {
        await lockFuelRates(lockedRates);
      } else {
        setRates(lockedRates);
      }

      if (Array.isArray(nozzles)) {
        const updated = nozzles.map(n => {
          const norm = getNormalizedProductName(n?.productName);
          let newRate = 0;
          if (norm === 'High Speed Diesel') newRate = lockedRates['High Speed Diesel'];
          else if (norm === 'XP Premium Petrol') newRate = lockedRates['Speed Petrol'];
          else if (norm === 'CNG') newRate = lockedRates['CNG'];
          else newRate = lockedRates['Motor Spirit (Petrol)'];

          const sales = parseFloat(n?.salesLitres) || 0;
          return {
            ...n,
            rate: newRate,
            totalAmount: Number((sales * newRate).toFixed(2))
          };
        });
        setNozzles(updated);

        if (currentUser?.id) {
          setScopedLocalData(currentUser.id, 'pump_nozzle_master_config', updated);
        }
        if (markWorkspaceClean) {
          markWorkspaceClean({ rates: lockedRates, nozzles: updated });
        }
      }
      showToast('Fuel Rates Locked & Applied to All Nozzles!', 'success');
    } catch (err) {
      console.error('Handled action error without reloading in handleApplyGlobalRates:', err);
      showToast('Error applying rates: ' + err.message, 'error');
    }
  };

  const handleClearAllNozzles = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      if (!Array.isArray(nozzles) || nozzles.length === 0) return;
      if (window.confirm('Are you sure you want to reset all current nozzle closing readings?')) {
        const reset = nozzles.map(n => {
          const op = parseFloat(n?.openingReading) || 0;
          return {
            ...n,
            closingReading: op,
            testingLitres: 0,
            salesLitres: 0,
            totalAmount: 0
          };
        });
        setNozzles(reset);

        if (updateLiveFuelSales) {
          updateLiveFuelSales({
            'PETROL (MS)': 0,
            'DIESEL (HSD)': 0,
            'SMART FUEL': 0
          });
        }

        if (updateSellPatrakFeed) {
          updateSellPatrakFeed({
            'PETROL (MS)': {
              totalDispensed: 0,
              debitLitres: Number((sectionETotals?.msDebitLitres || 0).toFixed(2)),
              cashLitres: 0
            },
            'DIESEL (HSD)': {
              totalDispensed: 0,
              debitLitres: Number((sectionETotals?.hsdDebitLitres || 0).toFixed(2)),
              cashLitres: 0
            },
            'SMART FUEL': {
              totalDispensed: 0,
              debitLitres: Number((sectionETotals?.speedDebitLitres || 0).toFixed(2)),
              cashLitres: 0
            }
          });
        }

        window.dispatchEvent(new CustomEvent('live_fuel_sales_update', {
          detail: {
            date: selectedDate,
            volumes: {
              'PETROL (MS)': 0,
              'DIESEL (HSD)': 0,
              'SMART FUEL': 0
            }
          }
        }));

        showToast('Reset all nozzle closing readings to opening readings.', 'info');
      }
    } catch (err) {
      console.error('Handled action error without reloading in handleClearAllNozzles:', err);
    }
  };
  const handleResetNozzles = handleClearAllNozzles;

  const handleSaveToNextShift = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      // Capture a snapshot copy of the just-completed shift's full data for the PDF generator
      const completedShiftSnapshot = {
        stationName: stationProfile?.fuelStationName || 'SHITAL PETROL PUMP',
        gstin: stationProfile?.gstin || '24AAAAA0000A1Z5',
        address: stationProfile?.address || 'State Highway, Kheralu',
        date: selectedDate,
        shiftType: activeShift,
        timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }),
        rates: { ...rates },
        dips: { ...dips },
        nozzles: (Array.isArray(nozzles) ? nozzles : []).map((n, idx) => ({
          ...n,
          mpdId: n.mpdId || getMpdIdForNozzle(n, idx),
          productName: getNormalizedProductName(n.productName)
        })),
        nozzleTotals: { ...nozzleTotals },
        totalCngKgCombined,
        totalCngAmtCombined,
        totalFuelSalesAmount,
        lubricants: (Array.isArray(lubricants) ? lubricants : []).map(l => ({
          ...l,
          rowTotal: calculateLubricantRowTotal(l)
        })),
        totalOilCngAmount,
        jamaEntries: (Array.isArray(jamaEntries) ? jamaEntries : []).map(j => ({ ...j })),
        totalJamaRecovered,
        otherIncomeEntries: (Array.isArray(otherIncomeEntries) ? otherIncomeEntries : []).map(i => ({ ...i })),
        totalOtherIncome,
        openingShreeSilak: parseFloat(openingShreeSilak) || 0,
        totalInflowGrossCashIn,
        debitEntries: (Array.isArray(debitEntries) ? debitEntries : []).map(d => ({ ...d })),
        totalCustomerDebits,
        sectionETotals: { ...sectionETotals },
        digitalPayEntries: (Array.isArray(digitalPayEntries) ? digitalPayEntries : []).map(d => ({ ...d })),
        smartMoneyEntries: (Array.isArray(smartMoneyEntries) ? smartMoneyEntries : []).map(s => ({ ...s })),
        totalDigitalPay,
        totalSmartMoney,
        totalSmartBalance,
        expenseEntries: (Array.isArray(expenseEntries) ? expenseEntries : []).map(e => ({ ...e })),
        totalExpensesKharch,
        bankEntries: (Array.isArray(bankEntries) ? bankEntries : []).map(b => ({ ...b })),
        totalBankDeposits,
        totalOutflowDeductions,
        closingShreeSilak,
        savedAt: new Date().toISOString()
      };

      setShiftPdfSnapshot(completedShiftSnapshot);
      setShowShiftPdfModal(true);

      // Permanently store this generated shift report in PDF Archive Vault immediately (even if user clicks Dismiss)
      if (addPdfArchiveEntry) {
        await addPdfArchiveEntry(completedShiftSnapshot, { forceNew: true });
      }

      // 1. STEP A: Compile & Save Today's Complete Snapshot into my_pump_daily_shifts_archive & recordsByDate
      const shiftSnapshot = {
        date: selectedDate,
        shiftType: activeShift,
        dips,
        tankDips: dips,
        rates,
        fuelRates: rates,
        nozzles,
        sectionA_Nozzles: nozzles,
        lubricants,
        sectionB_Lubricants: lubricants,
        expenseEntries,
        sectionG_Expenses: expenseEntries,
        otherIncomeEntries,
        sectionD_OtherIncome: otherIncomeEntries,
        debitEntries,
        sectionE_Debiters: debitEntries,
        jamaEntries,
        sectionC_Crediters: jamaEntries,
        bankEntries,
        sectionH_BankHisab: bankEntries,
        smartBalanceEntries,
        digitalPayEntries,
        smartMoneyEntries,
        sectionF_DigitalPay: [...(Array.isArray(digitalPayEntries) ? digitalPayEntries : []), ...(Array.isArray(smartMoneyEntries) ? smartMoneyEntries : [])],
        denominations,
        openingShreeSilak,
        closingShreeSilak,
        status: 'LOCKED',
        savedAt: new Date().toISOString()
      };
      if (saveDateRecordForDate) {
        await saveDateRecordForDate(selectedDate, activeShift, {
          ...shiftSnapshot,
          openingSilak: parseFloat(openingShreeSilak) || 0,
          closingSilak: closingShreeSilak,
          status: 'LOCKED'
        });
      }
      // 2. Trigger Simulation Shift Handover immediately for instant, smooth, zero-error UI advancement
      if (simulateSaveToNextShift) {
        simulateSaveToNextShift();
      }

      // 3. Background permanent local database, archives/ & rolling safety backup persistence
      try {
        persistShiftClosure({
          date: selectedDate,
          shiftType: activeShift,
          nozzles: Array.isArray(nozzles) ? nozzles : [],
          dips: dips || {},
          rates: rates || {},
          lubricants: Array.isArray(lubricants) ? lubricants : [],
          expenseEntries: Array.isArray(expenseEntries) ? expenseEntries : [],
          otherIncomeEntries: Array.isArray(otherIncomeEntries) ? otherIncomeEntries : [],
          debitEntries: Array.isArray(debitEntries) ? debitEntries : [],
          jamaEntries: Array.isArray(jamaEntries) ? jamaEntries : [],
          bankEntries: Array.isArray(bankEntries) ? bankEntries : [],
          smartBalanceEntries: Array.isArray(smartBalanceEntries) ? smartBalanceEntries : [],
          smartMoneyEntries: Array.isArray(smartMoneyEntries) ? smartMoneyEntries : [],
          denominations: denominations || {},
          stationProfile: stationProfile || {},
          totals: {
            grossInflow: totalInflowGrossCashIn,
            totalDeductions: totalOutflowDeductions
          },
          closingShreeSilak,
          openingShreeSilak: parseFloat(openingShreeSilak) || 0
        }).catch(err => console.warn('Background local archive persistence bypassed:', err));
      } catch (err) {
        console.warn('Local archive save skipped:', err);
      }

      // 4. Background async save (bypasses any DB error so UI transitions remain instantaneous)
      try {
        processShiftSave({
          selectedDate,
          activeShift,
          shiftData: {
            ...shiftSnapshot,
            nozzleTotals,
            nozzles: Array.isArray(nozzles) ? nozzles : [],
            lubricants: Array.isArray(lubricants) ? lubricants : [],
            debitEntries: Array.isArray(debitEntries) ? debitEntries : [],
            jamaEntries: Array.isArray(jamaEntries) ? jamaEntries : [],
            smartBalanceEntries: Array.isArray(smartBalanceEntries) ? smartBalanceEntries : [],
            digitalPayEntries: Array.isArray(digitalPayEntries) ? digitalPayEntries : [],
            smartMoneyEntries: Array.isArray(smartMoneyEntries) ? smartMoneyEntries : [],
            bankEntries: Array.isArray(bankEntries) ? bankEntries : [],
            customerList: Array.isArray(customerList) ? customerList : [],
            rates: rates || {}
          }
        }).catch(err => console.warn('Background shift persistence bypassed:', err));
      } catch (err) {
        console.warn('Background shift save skipped in simulation mode:', err);
      }

      // 3. STEP C: In-Place Workspace Reset (Stay on Active Shift Context - DO NOT jump date to tomorrow)
      const refreshedNozzles = (Array.isArray(nozzles) ? nozzles : []).map(nz => {
        const prevClosing = parseFloat(nz.closingReading) || 0;
        const newOpening = prevClosing > 0 ? prevClosing : (parseFloat(nz.openingReading) || 0);
        return {
          ...nz,
          openingReading: newOpening,
          closingReading: 0,
          testingLitres: 0,
          salesLitres: 0,
          totalAmount: 0
        };
      });

      // Rollover Closing Shree Silak -> New Opening Shree Silak
      const nextOpeningCash = closingShreeSilak;
      setOpeningShreeSilak(nextOpeningCash);

      // Preserve locked fuel rates across shifts in session state
      if (currentUser?.id) {
        setScopedLocalData(currentUser.id, 'pump_last_fuel_rates', rates);
        setScopedLocalData(currentUser.id, 'locked_fuel_rates', rates);
      }

      // Apply In-Place Reset States for Sections A through H (Clean Zero State)
      setNozzles(refreshedNozzles);
      setLubricants([]);
      setJamaEntries([]);
      setOtherIncomeEntries([]);
      setDebitEntries([]);
      setDigitalPayEntries([]);
      setSmartMoneyEntries([]);
      setSmartBalanceEntries([]);
      setExpenseEntries([]);
      setBankEntries([]);
      setDenominations({ n2000: 0, n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0 });
      if (markWorkspaceClean) {
        markWorkspaceClean({
          openingShreeSilak: nextOpeningCash,
          nozzles: refreshedNozzles,
          lubricants: [],
          jamaEntries: [],
          otherIncomeEntries: [],
          debitEntries: [],
          digitalPayEntries: [],
          smartMoneyEntries: [],
          smartBalanceEntries: [],
          expenseEntries: [],
          bankEntries: [],
          denominations: { n2000: 0, n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0 }
        });
      }

      showToast(`Shift data for ${formatDateDDMMYYYY(selectedDate)} saved & archived! Workspace is ready for the next shift.`, 'success');
    } catch (err) {
      console.error('Handled action error without reloading in handleSaveToNextShift:', err);
      showToast('Error saving shift: ' + err.message, 'error');
    }
  };
  const handleSaveShift = handleSaveToNextShift;

  // --- MPD Dispenser Grouped Architecture (Fully Dynamic Multi-MPD & Multi-Nozzle) ---
  const mpdList = Array.isArray(mpdConfigs) ? mpdConfigs : [];

  const getMpdIdForNozzle = (n, index) => {
    if (n?.mpdId && typeof n.mpdId === 'string' && n.mpdId.startsWith('MPD-')) {
      const num = parseInt(n.mpdId.replace('MPD-', ''), 10);
      if (num >= 1) return `MPD-${num}`;
    }
    const match = (n?.nozzleId || '').match(/N(\d+)/i);
    if (match) {
      const nozzleNum = parseInt(match[1], 10);
      const mpdNum = Math.ceil(nozzleNum / 4);
      return `MPD-${Math.max(1, mpdNum)}`;
    }
    const autoNum = typeof index === 'number' ? Math.floor(index / 4) + 1 : 1;
    return `MPD-${Math.max(1, autoNum)}`;
  };

  const activeMpdIds = Array.from(new Set([
    ...mpdList,
    ...(Array.isArray(nozzles) ? nozzles : []).map((n, idx) => getMpdIdForNozzle(n, idx))
  ]))
  .filter(id => {
    const num = parseInt(id.replace('MPD-', ''), 10) || 0;
    return num >= 1;
  })
  .sort((a, b) => {
    const numA = parseInt(a.replace('MPD-', ''), 10) || 0;
    const numB = parseInt(b.replace('MPD-', ''), 10) || 0;
    return numA - numB;
  });

  const getMpdTitle = (mpdId) => {
    const num = parseInt(mpdId.replace('MPD-', ''), 10) || 1;
    return `MPD ${num} (DISPENSER UNIT ${num})`;
  };

  const getMpdTotals = (mpdNozzles) => {
    if (!Array.isArray(mpdNozzles)) {
      return { petrolLitres: 0, petrolAmount: 0, dieselLitres: 0, dieselAmount: 0, speedLitres: 0, speedAmount: 0, cngKg: 0, cngAmount: 0, grandTotal: 0 };
    }
    return mpdNozzles.reduce((acc, n) => {
      const norm = getNormalizedProductName(n?.productName);
      const litres = parseFloat(n?.salesLitres) || 0;
      const amt = parseFloat(n?.totalAmount) || 0;

      if (norm === 'High Speed Diesel') {
        acc.dieselLitres += litres;
        acc.dieselAmount += amt;
      } else if (norm === 'XP Premium Petrol') {
        acc.speedLitres += litres;
        acc.speedAmount += amt;
      } else if (norm === 'CNG') {
        acc.cngKg += litres;
        acc.cngAmount += amt;
      } else {
        acc.petrolLitres += litres;
        acc.petrolAmount += amt;
      }
      acc.grandTotal += amt;
      return acc;
    }, { petrolLitres: 0, petrolAmount: 0, dieselLitres: 0, dieselAmount: 0, speedLitres: 0, speedAmount: 0, cngKg: 0, cngAmount: 0, grandTotal: 0 });
  };

  const handleAddMpd = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      let nextNum = 1;
      while (activeMpdIds.includes(`MPD-${nextNum}`)) {
        nextNum++;
      }

      const newMpdId = `MPD-${nextNum}`;
      const startIdx = (nextNum - 1) * 4 + 1;
      const msRate = rates?.['Motor Spirit (Petrol)'] ?? 0;
      const hsdRate = rates?.['High Speed Diesel'] ?? 0;

      const nextMpdList = Array.from(new Set([...mpdList, newMpdId])).sort((a, b) => {
        return (parseInt(a.replace('MPD-', ''), 10) || 0) - (parseInt(b.replace('MPD-', ''), 10) || 0);
      });
      if (typeof setMpdConfigs === 'function') {
        setMpdConfigs(nextMpdList);
      }
      if (typeof markDirty === 'function') {
        markDirty();
      }

      const newNozzles = [
        { _localId: Date.now() + Math.random(), date: selectedDate, mpdId: newMpdId, nozzleId: `N${startIdx}`, productName: 'Motor Spirit (Petrol)', openingReading: 0, closingReading: 0, testingLitres: 0, salesLitres: 0, rate: msRate, totalAmount: 0, shiftId: activeShift },
        { _localId: Date.now() + Math.random(), date: selectedDate, mpdId: newMpdId, nozzleId: `N${startIdx + 1}`, productName: 'Motor Spirit (Petrol)', openingReading: 0, closingReading: 0, testingLitres: 0, salesLitres: 0, rate: msRate, totalAmount: 0, shiftId: activeShift },
        { _localId: Date.now() + Math.random(), date: selectedDate, mpdId: newMpdId, nozzleId: `N${startIdx + 2}`, productName: 'High Speed Diesel', openingReading: 0, closingReading: 0, testingLitres: 0, salesLitres: 0, rate: hsdRate, totalAmount: 0, shiftId: activeShift },
        { _localId: Date.now() + Math.random(), date: selectedDate, mpdId: newMpdId, nozzleId: `N${startIdx + 3}`, productName: 'High Speed Diesel', openingReading: 0, closingReading: 0, testingLitres: 0, salesLitres: 0, rate: hsdRate, totalAmount: 0, shiftId: activeShift }
      ];

      setNozzles(prev => [...(Array.isArray(prev) ? prev : []), ...newNozzles]);
      showToast(`Added ${newMpdId} (Dispenser Unit ${nextNum}) with 4 standard nozzles!`, 'success');
    } catch (err) {
      console.error('Handled action error in handleAddMpd:', err);
      showToast('Error adding MPD: ' + (err?.message || 'Unknown error'), 'error');
    }
  };

  const handleDeleteMpd = (targetMpdId, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const confirmed = typeof window !== 'undefined' && window.confirm
        ? window.confirm(`Are you sure you want to remove ${targetMpdId} and all its nozzles?`)
        : true;
      if (confirmed) {
        setNozzles(prev => (Array.isArray(prev) ? prev.filter((n, idx) => getMpdIdForNozzle(n, idx) !== targetMpdId) : []));
        const filteredMpds = activeMpdIds.filter(id => id !== targetMpdId);
        if (typeof setMpdConfigs === 'function') {
          setMpdConfigs(filteredMpds);
        }
        if (typeof markDirty === 'function') {
          markDirty();
        }
        showToast(`Removed ${targetMpdId} from station configuration.`, 'info');
      }
    } catch (err) {
      console.error('Handled action error in handleDeleteMpd:', err);
      showToast('Error removing MPD: ' + (err?.message || 'Unknown error'), 'error');
    }
  };

  const handleReloadMpdFromPreviousDay = (targetMpdId, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const currentActiveDate = String(activeWorkingDate || selectedDate || '').slice(0, 10);
      if (!currentActiveDate) return;

      const [ay, am, ad] = currentActiveDate.split('-').map(Number);
      const prevD = new Date(ay, (am || 1) - 1, (ad || 1) - 1);
      const prevDateStr = `${prevD.getFullYear()}-${String(prevD.getMonth() + 1).padStart(2, '0')}-${String(prevD.getDate()).padStart(2, '0')}`;
      const prevDisplayDate = formatDateDDMMYYYY(prevDateStr);

      const prevDayObj = recordsByDate?.[prevDateStr];
      const shiftKey = activeShift && String(activeShift).toLowerCase().includes('night') ? 'nightShift' : 'dayShift';
      const prevDayRec = (prevDayObj && typeof prevDayObj === 'object')
        ? (prevDayObj[shiftKey] || prevDayObj.nightShift || prevDayObj.dayShift || null)
        : null;

      const rawPrevAllNozzles = prevDayRec
        ? (prevDayRec.sectionA_Nozzles || prevDayRec.nozzles || prevDayRec.nozzle_readings || [])
        : [];
      const prevMpdNozzles = Array.isArray(rawPrevAllNozzles)
        ? rawPrevAllNozzles.filter((n, idx) => getMpdIdForNozzle(n, idx) === targetMpdId)
        : [];

      if (!prevDayRec || prevMpdNozzles.length === 0) {
        showToast(`No saved data found for previous day (${prevDisplayDate})`, 'warning');
        return;
      }

      const clonedPrevNozzles = JSON.parse(JSON.stringify(prevMpdNozzles));
      const currentList = Array.isArray(nozzles) ? nozzles : [];
      const currentMpdNozzles = currentList.filter((n, idx) => getMpdIdForNozzle(n, idx) === targetMpdId);

      const reloadedNozzles = clonedPrevNozzles.map((pn, idx) => {
        const cleanNozzleId = String(pn?.nozzleId || pn?.id || `N${idx + 1}`)
          .replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '')
          .trim();
        const prodName = pn?.productName || 'Motor Spirit (Petrol)';
        const activeProdRate = parseFloat(getProductRate(prodName)) || 0;
        const existingMatch = currentMpdNozzles.find(
          cn => String(cn?.nozzleId || '').replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '').trim().toUpperCase() === cleanNozzleId.toUpperCase()
        ) || currentMpdNozzles[idx];
        const existingRate = parseFloat(existingMatch?.rate) || 0;
        const resolvedRate = activeProdRate > 0 ? activeProdRate : (existingRate > 0 ? existingRate : (parseFloat(pn?.rate) || 0));

        return {
          _localId: Date.now() + Math.random() + idx,
          date: currentActiveDate,
          mpdId: targetMpdId,
          nozzleId: cleanNozzleId || `N${idx + 1}`,
          productName: prodName,
          openingReading: Number(pn?.closingReading ?? pn?.closingMeter) || 0,
          closingReading: 0,
          testingLitres: 0,
          salesLitres: 0,
          rate: resolvedRate,
          totalAmount: 0,
          shiftId: activeShift
        };
      });

      setNozzles(prev => {
        const cur = Array.isArray(prev) ? prev : [];
        const firstIdx = cur.findIndex((n, i) => getMpdIdForNozzle(n, i) === targetMpdId);
        const others = cur.filter((n, i) => getMpdIdForNozzle(n, i) !== targetMpdId);
        if (firstIdx === -1) {
          return [...others, ...reloadedNozzles];
        }
        const beforeCount = cur.slice(0, firstIdx).filter((n, i) => getMpdIdForNozzle(n, i) !== targetMpdId).length;
        return [
          ...others.slice(0, beforeCount),
          ...reloadedNozzles,
          ...others.slice(beforeCount)
        ];
      });

      if (typeof markDirty === 'function') {
        markDirty();
      }
      showToast(`MPD reloaded from ${prevDisplayDate}`, 'success');
    } catch (err) {
      console.error('Handled action error in handleReloadMpdFromPreviousDay:', err);
      showToast('Error reloading MPD: ' + (err?.message || 'Unknown error'), 'error');
    }
  };

  const handleAddNozzleToMpd = (targetMpdId, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const currentNozzles = Array.isArray(nozzles) ? nozzles : [];
      const mpdNozzles = currentNozzles.filter((n, idx) => getMpdIdForNozzle(n, idx) === targetMpdId);
      const numInMpd = mpdNozzles.length + 1;
      const mpdNum = parseInt(targetMpdId.replace('MPD-', ''), 10) || 1;

      // Find highest nozzle number currently used
      let maxN = 0;
      currentNozzles.forEach(nz => {
        const m = (nz?.nozzleId || '').match(/N(\d+)/i);
        if (m) {
          const num = parseInt(m[1], 10);
          if (num > maxN) maxN = num;
        }
      });
      const nextNozzleNum = maxN > 0 ? maxN + 1 : (mpdNum - 1) * 4 + numInMpd;
      const isDiesel = nextNozzleNum % 2 === 0;
      const defaultProduct = isDiesel ? 'High Speed Diesel' : 'Motor Spirit (Petrol)';
      const defaultRate = rates?.[defaultProduct] ?? 0;

      const newNozzle = {
        _localId: Date.now() + Math.random(),
        date: selectedDate,
        mpdId: targetMpdId,
        nozzleId: `N${nextNozzleNum}`,
        productName: defaultProduct,
        openingReading: 0,
        closingReading: 0,
        testingLitres: 0,
        salesLitres: 0,
        rate: defaultRate,
        totalAmount: 0,
        shiftId: activeShift
      };

      setNozzles(prev => [...(Array.isArray(prev) ? prev : []), newNozzle]);
      showToast(`Added new nozzle (${newNozzle.nozzleId}) to ${targetMpdId}`, 'success');
    } catch (err) {
      console.error('Handled action error in handleAddNozzleToMpd:', err);
      showToast('Error adding nozzle: ' + (err?.message || 'Unknown error'), 'error');
    }
  };

  const handleReloadOpeningSilakFromPreviousDay = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const currentActiveDate = String(activeWorkingDate || selectedDate || '').slice(0, 10);
      if (!currentActiveDate) return;

      const [ay, am, ad] = currentActiveDate.split('-').map(Number);
      const prevD = new Date(ay, (am || 1) - 1, (ad || 1) - 1);
      const prevDateStr = `${prevD.getFullYear()}-${String(prevD.getMonth() + 1).padStart(2, '0')}-${String(prevD.getDate()).padStart(2, '0')}`;
      const prevDisplayDate = formatDateDDMMYYYY(prevDateStr);

      const prevDayObj = recordsByDate?.[prevDateStr];
      const shiftKey = activeShift && String(activeShift).toLowerCase().includes('night') ? 'nightShift' : 'dayShift';
      const prevDayRec = (prevDayObj && typeof prevDayObj === 'object')
        ? (prevDayObj[shiftKey] || prevDayObj.nightShift || prevDayObj.dayShift || null)
        : null;

      if (!prevDayRec) {
        showToast(`No saved data found for previous day (${prevDisplayDate})`, 'warning');
        return;
      }

      const rawClosing =
        prevDayRec.finalClosingSilak ??
        prevDayRec.closingSilak ??
        prevDayRec.closingShreeSilak ??
        prevDayRec.shreeSilak ??
        prevDayRec.closing_cash ??
        0;
      const numericClosing = Number(rawClosing) || 0;
      setOpeningShreeSilak(numericClosing);
      if (typeof markDirty === 'function') {
        markDirty();
      }
      showToast(`Opening Shree Silak reloaded from ${prevDisplayDate}`, 'success');
    } catch (err) {
      console.error('Error reloading Opening Shree Silak:', err);
      showToast('Error reloading Opening Shree Silak: ' + (err?.message || 'Unknown error'), 'error');
    }
  };

  // Section Row Actions shielded with try/catch & preventDefault
  const handleDeleteNozzle = (targetNozzle, realIdx, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      if (targetNozzle?.id && typeof targetNozzle.id === 'number') {
        db.nozzleReadings.delete(targetNozzle.id).catch(err => console.warn('DB delete nozzle skipped:', err));
      }
      setNozzles(prev => {
        if (!Array.isArray(prev)) return [];
        let next = prev;
        if (targetNozzle) {
          const filtered = prev.filter(item => item !== targetNozzle);
          if (filtered.length !== prev.length) next = filtered;
        } else if (typeof realIdx === 'number' && realIdx >= 0) {
          next = prev.filter((_, i) => i !== realIdx);
        }
        return next;
      });
      showToast('Nozzle deleted successfully', 'info');
    } catch (err) {
      console.error('Handled action error in handleDeleteNozzle:', err);
      showToast('Error deleting nozzle: ' + (err?.message || 'Unknown error'), 'error');
    }
  };

  const handleAddLubricantRow = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      if (activeLubricantOptions.length === 0) {
        showToast('No products in Lubricants module. Add products in the Lubricants tab first.', 'info');
        return;
      }
      setLubricants(prev => [
        ...(Array.isArray(prev) ? prev : []),
        createDefaultLubricantRow(Array.isArray(prev) ? prev.length : 0)
      ]);
    } catch (err) {
      console.error('Handled action error without reloading in handleAddLubricantRow:', err);
    }
  };

  const handleDeleteLubricantRow = (idx, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setLubricants(prev => (Array.isArray(prev) ? prev.filter((_, i) => i !== idx) : []));
    } catch (err) {
      console.error('Handled action error without reloading in handleDeleteLubricantRow:', err);
    }
  };

  const handleAddJamaRow = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const pList = Array.isArray(activePartiesList) ? activePartiesList : [];
      const rowId = `jama-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      if (typeof markDirty === 'function') markDirty();
      setJamaEntries(prev => [
        ...(Array.isArray(prev) ? prev : []),
        {
          id: rowId,
          syncId: rowId,
          customerId: pList[0]?.id ?? '',
          customerName: pList[0]?.name ?? '',
          paymentMode: 'Cash',
          amount: '',
          notes: 'Credit recovery'
        }
      ]);
    } catch (err) {
      console.error('Handled action error without reloading in handleAddJamaRow:', err);
    }
  };

  const updateJamaRow = (rowKey, rowIdx, patch) => {
    if (typeof markDirty === 'function') markDirty();
    setJamaEntries((prev) => {
      const safePrev = Array.isArray(prev) ? prev : [];
      return safePrev.map((item, i) => {
        const itemKey = item?.id ?? item?.syncId;
        const isMatch =
          rowKey !== undefined && rowKey !== null && itemKey !== undefined && itemKey !== null
            ? String(itemKey) === String(rowKey)
            : i === rowIdx;
        return isMatch ? { ...item, ...patch } : item;
      });
    });
  };

  const handleDeleteJamaRow = (rowKey, rowIdx, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      if (typeof markDirty === 'function') markDirty();
      setJamaEntries((prev) => {
        const safePrev = Array.isArray(prev) ? prev : [];
        return safePrev.filter((item, i) => {
          const itemKey = item?.id ?? item?.syncId;
          if (rowKey !== undefined && rowKey !== null && itemKey !== undefined && itemKey !== null) {
            return String(itemKey) !== String(rowKey);
          }
          return i !== rowIdx;
        });
      });
    } catch (err) {
      console.error('Handled action error without reloading in handleDeleteJamaRow:', err);
    }
  };

  const handleAddOtherIncomeRow = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setOtherIncomeEntries(prev => [
        ...(Array.isArray(prev) ? prev : []),
        {
          id: Date.now() + Math.random(),
          accountId: null,
          partyName: 'Other Income',
          category: 'Other Income',
          isStandaloneOtherIncome: true,
          description: '',
          amount: 0
        }
      ]);
    } catch (err) {
      console.error('Handled action error without reloading in handleAddOtherIncomeRow:', err);
    }
  };

  const handleDeleteOtherIncomeRow = (idx, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setOtherIncomeEntries(prev => (Array.isArray(prev) ? prev.filter((_, i) => i !== idx) : []));
    } catch (err) {
      console.error('Handled action error without reloading in handleDeleteOtherIncomeRow:', err);
    }
  };

  const handleAddDebitRow = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const pList = Array.isArray(activePartiesList) ? activePartiesList : [];
      setDebitEntries(prev => [
        ...(Array.isArray(prev) ? prev : []),
        {
          id: Date.now() + Math.random(),
          syncId: `debit-${Date.now()}-${Math.random()}`,
          customerId: pList[0]?.id || '',
          customerName: pList[0]?.name || '',
          vehicleNo: '',
          billNo: '',
          billType: 'Debit Bill',
          fuelProduct: 'HSD Diesel',
          fuelType: 'HSD Diesel',
          litres: 0,
          slipNo: '',
          rate: getFuelRate('HSD Diesel'),
          amount: 0
        }
      ]);
    } catch (err) {
      console.error('Handled action error without reloading in handleAddDebitRow:', err);
    }
  };

  const handleDeleteDebitRow = (idx, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setDebitEntries(prev => (Array.isArray(prev) ? prev.filter((_, i) => i !== idx) : []));
    } catch (err) {
      console.error('Handled action error without reloading in handleDeleteDebitRow:', err);
    }
  };

  const handleAddDigitalPayRow = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setDigitalPayEntries(prev => [
        ...(Array.isArray(prev) ? prev : []),
        { id: Date.now() + Math.random(), method: 'UPI', amount: 0 }
      ]);
    } catch (err) {
      console.error('Handled action error without reloading in handleAddDigitalPayRow:', err);
    }
  };

  const handleDeleteDigitalPayRow = (idx, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setDigitalPayEntries(prev => (Array.isArray(prev) ? prev.filter((_, i) => i !== idx) : []));
    } catch (err) {
      console.error('Handled action error without reloading in handleDeleteDigitalPayRow:', err);
    }
  };

  const handleAddSmartMoneyRow = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setSmartMoneyEntries(prev => [
        ...(Array.isArray(prev) ? prev : []),
        { id: Date.now() + Math.random(), program: 'PETRO CARD / FLEET CARD', amount: 0 }
      ]);
    } catch (err) {
      console.error('Handled action error without reloading in handleAddSmartMoneyRow:', err);
    }
  };

  const handleDeleteSmartMoneyRow = (idx, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setSmartMoneyEntries(prev => (Array.isArray(prev) ? prev.filter((_, i) => i !== idx) : []));
    } catch (err) {
      console.error('Handled action error without reloading in handleDeleteSmartMoneyRow:', err);
    }
  };

  const handleAddExpenseRow = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const expCats = Array.isArray(pumpExpenseCategories) ? pumpExpenseCategories : [];
      setExpenseEntries(prev => [
        ...(Array.isArray(prev) ? prev : []),
        {
          id: Date.now() + Math.random(),
          category: 'Daily Pump Expenses',
          description: expCats[0]?.name || 'Cha / Refreshments',
          amount: 0
        }
      ]);
    } catch (err) {
      console.error('Handled action error without reloading in handleAddExpenseRow:', err);
    }
  };

  const updateExpenseRow = (rowKey, rowIdx, patchOrFn) => {
    if (typeof markDirty === 'function') markDirty();
    setExpenseEntries((prev) => {
      const safePrev = Array.isArray(prev) ? prev : [];
      return safePrev.map((item, i) => {
        const itemKey = item?.id;
        const isMatch =
          rowKey !== undefined && rowKey !== null && itemKey !== undefined && itemKey !== null
            ? String(itemKey) === String(rowKey)
            : i === rowIdx;
        if (!isMatch) return item;
        const patch = typeof patchOrFn === 'function' ? patchOrFn(item) : patchOrFn;
        return { ...item, ...patch };
      });
    });
  };

  const handleDeleteExpenseRow = (rowKeyOrIdx, maybeEvent, maybeRowIdx) => {
    const e = typeof rowKeyOrIdx === 'number' ? maybeEvent : maybeEvent;
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      if (typeof markDirty === 'function') markDirty();
      setExpenseEntries((prev) => {
        const safePrev = Array.isArray(prev) ? prev : [];
        if (typeof maybeRowIdx === 'number' || typeof rowKeyOrIdx !== 'number') {
          return safePrev.filter((item, i) => {
            if (rowKeyOrIdx !== undefined && rowKeyOrIdx !== null && item?.id !== undefined && item?.id !== null) {
              return String(item.id) !== String(rowKeyOrIdx);
            }
            return i !== maybeRowIdx;
          });
        }
        return safePrev.filter((_, i) => i !== rowKeyOrIdx);
      });
    } catch (err) {
      console.error('Handled action error without reloading in handleDeleteExpenseRow:', err);
    }
  };

  const handleAddBankRow = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      const bList = Array.isArray(activeBankList) && activeBankList.length > 0 ? activeBankList : [];
      setBankEntries(prev => [
        ...(Array.isArray(prev) ? prev : []),
        {
          id: Date.now() + Math.random(),
          bankAccountId: bList[0]?.id || '',
          bankName: bList[0]?.name || '',
          accountNumber: bList[0]?.accountNumber || '',
          slipNo: '',
          amount: 0,
          depositedBy: 'Shift Manager'
        }
      ]);
    } catch (err) {
      console.error('Handled action error without reloading in handleAddBankRow:', err);
    }
  };

  const handleDeleteBankRow = (idx, e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    try {
      setBankEntries(prev => (Array.isArray(prev) ? prev.filter((_, i) => i !== idx) : []));
    } catch (err) {
      console.error('Handled action error without reloading in handleDeleteBankRow:', err);
    }
  };

  // --- PDF Generation Engine (A4 DSR Statement) ---
  const generateDsrPdf = () => {
    try {
      const doc = new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4'
      });

      const formatRs = (val) => `Rs. ${(parseFloat(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const stationName = stationProfile?.fuelStationName || 'SHITAL PETROL PUMP';
      const cleanName = stationName.replace(/[^\w-]/g, '_');
      const cleanDate = (selectedDate || '').replace(/\//g, '-');
      const cleanShift = (activeShift || 'Shift').replace(/[^\w-]/g, '_');
      const filename = `DSR_${cleanName}_${cleanDate}_${cleanShift}.pdf`;

      // Header Banner (Obsidian Charcoal + Warm Amber Accent)
      doc.setFillColor(30, 30, 36); // #1E1E24
      doc.rect(0, 0, pageWidth, 25, 'F');
      doc.setFillColor(245, 158, 11); // #F59E0B
      doc.rect(0, 23.5, pageWidth, 1.5, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text(`${stationName.toUpperCase()} - DAILY SALES REGISTER (DSR)`, 14, 10.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(228, 228, 231);
      doc.text(`Shift Date: ${selectedDate}   |   Shift: ${activeShift}   |   GSTIN: ${stationProfile?.gstin || '24AAAAA0000A1Z5'}`, 14, 16);
      doc.setTextColor(161, 161, 170);
      doc.text(`Address: ${stationProfile?.address || 'State Highway, Kheralu'}`, 14, 21);

      let startY = 30;

      const drawSectionHeader = (title) => {
        if (startY + 18 > pageHeight - 18) {
          doc.addPage();
          startY = 15;
        }
        doc.setFillColor(30, 30, 36); // #1E1E24
        doc.rect(14, startY, 182, 6.5, 'F');
        doc.setFillColor(245, 158, 11); // #F59E0B
        doc.rect(14, startY, 2, 6.5, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(255, 255, 255);
        doc.text(title, 18.5, startY + 4.5);
        startY += 8;
      };

      // Section 1: Underground Tank Dips & Station Fuel Rates
      drawSectionHeader('1. UNDERGROUND TANK DIPS & STATION FUEL RATES');

      const tankRows = activeTankList.length > 0
        ? activeTankList.map((tank, idx) => {
            const cmVal = parseFloat(getTankDipValue(tank, idx, 'dipCm')) || 0;
            const litVal = parseFloat(getTankDipValue(tank, idx, 'dipLiters')) || 0;
            const normProd = normalizeTankFuelProduct(tank.fuelProduct);
            const activeRate =
              normProd === 'HSD (Diesel)'
                ? (rates['High Speed Diesel'] ?? 0)
                : normProd === 'XP (Speed)'
                ? (rates['Speed Petrol'] ?? rates['XP Premium Petrol'] ?? 0)
                : normProd === 'CNG'
                ? (rates['CNG'] ?? 0)
                : (rates['Motor Spirit (Petrol)'] ?? 0);
            const capTag = formatTankCapacityTag(tank);
            return [
              `${tank.label} - ${normProd}${capTag ? ` (${capTag})` : ''}`,
              `${cmVal} cm`,
              `${litVal.toLocaleString('en-IN')} L`,
              formatRs(activeRate)
            ];
          })
        : [
            ['MS Petrol Tank', `${dips.msDipCm || 0} cm`, `${msEffectiveLitres.toLocaleString('en-IN')} L`, formatRs(rates['Motor Spirit (Petrol)'] ?? 0)],
            ['HSD Diesel Tank', `${dips.hsdDipCm || 0} cm`, `${hsdEffectiveLitres.toLocaleString('en-IN')} L`, formatRs(rates['High Speed Diesel'] ?? 0)],
            ['Speed Petrol Tank', `${dips.speedDipCm || 0} cm`, `${speedEffectiveLitres.toLocaleString('en-IN')} L`, formatRs(rates['Speed Petrol'] ?? rates['XP Premium Petrol'] ?? 0)]
          ];
      tankRows.push(['CNG Rate Matrix', 'N/A', 'N/A', formatRs(rates['CNG'] ?? 0)]);

      autoTable(doc, {
        startY: startY,
        head: [['Fuel Tank / Product', 'Dip Reading', 'Calculated Volume', 'Active Rate (Rs.)']],
        body: tankRows,
        theme: 'grid',
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
        headStyles: { fillColor: [30, 30, 36], textColor: 255, fontSize: 8.5, fontStyle: 'bold', cellPadding: 2.5 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
          0: { cellWidth: 56 },
          1: { cellWidth: 42, halign: 'right' },
          2: { cellWidth: 46, halign: 'right' },
          3: { cellWidth: 38, halign: 'right' }
        },
        margin: { left: 14, right: 14 }
      });

      startY = doc.lastAutoTable.finalY + 6;

      // Nozzle Readings & Fuel Sales (MPDs)
      drawSectionHeader(`2. NOZZLE READINGS (${activeMpdIds.length} MPDs | ${nozzles.length} Nozzles)`);

      const nozzleRows = nozzles.map(n => {
        const mpdId = getMpdIdForNozzle(n, nozzles.indexOf(n));
        return [
          `${mpdId} / ${n.nozzleId || '-'}`,
          getNormalizedProductName(n.productName),
          (n.openingReading || 0).toLocaleString('en-IN'),
          (n.closingReading || 0).toLocaleString('en-IN'),
          (n.salesLitres || 0).toFixed(2),
          formatRs(n.rate || 0),
          formatRs(n.totalAmount || 0)
        ];
      });

      nozzleRows.push([
        {
          content: `MS Petrol: ${nozzleTotals.petrolLitres.toFixed(2)} L (${formatRs(nozzleTotals.petrolAmount)})  |  HSD Diesel: ${nozzleTotals.dieselLitres.toFixed(2)} L (${formatRs(nozzleTotals.dieselAmount)})  |  Speed: ${nozzleTotals.speedLitres.toFixed(2)} L (${formatRs(nozzleTotals.speedAmount)})  |  CNG: ${totalCngKgCombined.toFixed(2)} Kg (${formatRs(totalCngAmtCombined)})`,
          colSpan: 7,
          styles: { fillColor: [241, 245, 249], textColor: [30, 30, 36], fontStyle: 'bold', halign: 'left', fontSize: 8 }
        }
      ]);

      autoTable(doc, {
        startY: startY,
        head: [['MPD / Nozzle', 'Fuel Product', 'Opening', 'Closing', 'Net Sale (L)', 'Rate (Rs.)', 'Total (Rs.)']],
        body: nozzleRows,
        theme: 'grid',
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
        headStyles: { fillColor: [30, 30, 36], textColor: 255, fontSize: 8.5, fontStyle: 'bold', cellPadding: 2.5 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
          0: { cellWidth: 24 },
          1: { cellWidth: 34 },
          2: { cellWidth: 28, halign: 'right' },
          3: { cellWidth: 28, halign: 'right' },
          4: { cellWidth: 24, halign: 'right' },
          5: { cellWidth: 18, halign: 'right' },
          6: { cellWidth: 26, halign: 'right' }
        },
        margin: { left: 14, right: 14 }
      });

      startY = doc.lastAutoTable.finalY + 6;

      // Lubricants & Inventory
      drawSectionHeader('3. LUBRICANTS & OIL INVENTORY SALES');

      const lubeRows = lubricants.filter(l => (parseFloat(l.soldQty ?? l.soldCount ?? 0)) > 0).map(l => [
        l.productName,
        `${parseFloat(l.litreVolume ?? l.volume) || 0} L`,
        (l.soldQty ?? l.soldCount ?? 0).toString(),
        formatRs(l.unitPrice || l.rate || 0),
        formatRs(calculateLubricantRowTotal(l))
      ]);

      if (lubeRows.length === 0) {
        lubeRows.push([{ content: 'No lubricant items sold in this shift', colSpan: 5, styles: { halign: 'center', textColor: 120 } }]);
      }

      autoTable(doc, {
        startY: startY,
        head: [['Product Name', 'Volume/Pack', 'Sold Qty', 'Unit Price (Rs.)', 'Total Sale (Rs.)']],
        body: lubeRows,
        theme: 'grid',
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
        headStyles: { fillColor: [30, 30, 36], textColor: 255, fontSize: 8.5, fontStyle: 'bold', cellPadding: 2.5 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
          0: { cellWidth: 66 },
          1: { cellWidth: 28, halign: 'right' },
          2: { cellWidth: 24, halign: 'right' },
          3: { cellWidth: 32, halign: 'right' },
          4: { cellWidth: 32, halign: 'right' }
        },
        margin: { left: 14, right: 14 }
      });

      startY = doc.lastAutoTable.finalY + 6;

      // Section 4: Side-by-Side Financial Flow
      drawSectionHeader('4. TRANSACTION ACCOUNTS & RECONCILIATION SUMMARY');

      const summaryRows = [
        ['1. Opening Shree Silak (Prev. Cash)', `+ ${formatRs(openingShreeSilak)}`, '1. Debiters / Credit Slips (Sec E)', `- ${formatRs(totalCustomerDebits)}`],
        ['2. Fuel Sales Revenue (Sec A)', `+ ${formatRs(totalFuelSalesAmount)}`, '2. Digital / Smart Money (Sec F)', `- ${formatRs(totalSmartBalance)}`],
        ['3. Lubricants / Oil Sales (Sec B)', `+ ${formatRs(totalOilCngAmount)}`, '3. Expenses & Kharch (Sec G)', `- ${formatRs(totalExpensesKharch)}`],
        ['4. Crediters / Jama Recovery (Sec C)', `+ ${formatRs(totalJamaRecovered)}`, '4. Bank Deposits (Sec H)', `- ${formatRs(totalBankDeposits)}`],
        ['5. Other Station Income (Sec D)', `+ ${formatRs(totalOtherIncome)}`, 'TOTAL DEDUCTIONS (OUTFLOW)', `- ${formatRs(totalOutflowDeductions)}`],
        [
          { content: `TOTAL GROSS INFLOW: ${formatRs(totalInflowGrossCashIn)}`, colSpan: 2, styles: { fillColor: [236, 253, 245], textColor: [4, 120, 87], fontStyle: 'bold' } },
          { content: `TOTAL DEDUCTIONS: - ${formatRs(totalOutflowDeductions)}`, colSpan: 2, styles: { fillColor: [255, 241, 242], textColor: [190, 18, 60], fontStyle: 'bold', halign: 'right' } }
        ]
      ];

      autoTable(doc, {
        startY: startY,
        head: [['CASH INFLOW (AAVAJ / JAMME)', 'AMOUNT (Rs.)', 'DEDUCTIONS (UDHAR / NIKAS)', 'AMOUNT (Rs.)']],
        body: summaryRows,
        theme: 'grid',
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
        headStyles: { fillColor: [30, 30, 36], textColor: 255, fontSize: 8.5, fontStyle: 'bold', cellPadding: 2.5 },
        columnStyles: {
          0: { cellWidth: 58 },
          1: { cellWidth: 33, halign: 'right' },
          2: { cellWidth: 58 },
          3: { cellWidth: 33, halign: 'right' }
        },
        margin: { left: 14, right: 14 }
      });

      startY = doc.lastAutoTable.finalY + 5;

      if (startY > 245) {
        doc.addPage();
        startY = 15;
      }

      // Section 5: Master Shree Silak Hero Box
      doc.setFillColor(30, 30, 36); // #1E1E24
      doc.roundedRect(14, startY, 182, 16, 2, 2, 'F');
      doc.setFillColor(245, 158, 11); // #F59E0B
      doc.rect(14, startY, 2.5, 16, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text('FINAL CLOSING SHREE SILAK (ACTUAL DRAWER CASH IN-HAND)', 19, startY + 6.5);

      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(212, 212, 216);
      doc.text(`Math: (Gross Inflow ${formatRs(totalInflowGrossCashIn)}) - (Total Deductions ${formatRs(totalOutflowDeductions)})`, 19, startY + 12);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(52, 211, 153);
      doc.text(formatRs(closingShreeSilak), pageWidth - 18, startY + 10, { align: 'right' });

      startY += 22;

      if (startY > 265) {
        doc.addPage();
        startY = 18;
      }

      // Footer & Signatures
      doc.setDrawColor(203, 213, 225);
      doc.line(14, startY, pageWidth - 14, startY);

      startY += 8;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);

      doc.text('Shift Manager Signature: _______________________', 14, startY);
      doc.text('Cashier Signature: _______________________', pageWidth - 14, startY, { align: 'right' });

      startY += 7;
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text('Developed By OM Raval And Instructed By Shaileshkumar Raval   |   MY PUMP System', 14, startY);

      doc.save(filename);
    } catch (pdfErr) {
      console.error('PDF Generation Error:', pdfErr);
      showToast('Shift saved, but PDF export failed: ' + pdfErr.message, 'warning');
    }
  };

  const buildCurrentShiftPdfSnapshot = () => ({
    stationName: stationProfile?.fuelStationName || 'SHITAL PETROL PUMP',
    gstin: stationProfile?.gstin || '24AAAAA0000A1Z5',
    address: stationProfile?.address || 'State Highway, Kheralu',
    date: selectedDate,
    shiftType: activeShift,
    timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
    rates: { ...rates },
    dips: { ...dips },
    tankConfigs: activeTankList.map(t => ({ ...t })),
    tankStatuses: activeTankList.map((tank, idx) => ({
      ...tank,
      dipCm: getTankDipValue(tank, idx, 'dipCm'),
      dipLiters: getTankDipValue(tank, idx, 'dipLiters')
    })),
    nozzles: nozzles.map((n, idx) => ({
      ...n,
      mpdId: n.mpdId || getMpdIdForNozzle(n, idx),
      productName: getNormalizedProductName(n.productName)
    })),
    nozzleTotals: { ...nozzleTotals },
    totalCngKgCombined,
    totalCngAmtCombined,
    totalFuelSalesAmount,
    lubricants: lubricants.map(l => ({ ...l, rowTotal: calculateLubricantRowTotal(l) })),
    totalOilCngAmount,
    jamaEntries: jamaEntries.map(j => ({ ...j })),
    totalJamaRecovered,
    otherIncomeEntries: otherIncomeEntries.map(i => ({ ...i })),
    totalOtherIncome,
    openingShreeSilak: parseFloat(openingShreeSilak) || 0,
    totalInflowGrossCashIn,
    debitEntries: debitEntries.map(d => ({ ...d })),
    totalCustomerDebits,
    sectionETotals: { ...sectionETotals },
    digitalPayEntries: digitalPayEntries.map(d => ({ ...d })),
    smartMoneyEntries: smartMoneyEntries.map(s => ({ ...s })),
    totalDigitalPay,
    totalSmartMoney,
    totalSmartBalance,
    expenseEntries: expenseEntries.map(e => ({ ...e })),
    totalExpensesKharch,
    bankEntries: bankEntries.map(b => ({ ...b })),
    totalBankDeposits,
    totalOutflowDeductions,
    closingShreeSilak,
    savedAt: new Date().toISOString()
  });

  // --- Client-Side High-Density Shift Summary PDF Generator (Shared Utility + Permanent Archive) ---
  const generateShiftSummaryPdf = async (data, { autoArchive = true } = {}) => {
    if (!data) return;
    if (autoArchive && addPdfArchiveEntry) {
      await addPdfArchiveEntry(data);
    }
    generateShiftPdfUtil(data, { showToast, stationProfile, tankConfigs: activeTankList });
  };

  // --- UNIFIED AUTOMATIC CROSS-MODULE SYNCHRONIZATION ENGINE ---
  const handleSaveMasterShift = async (e, opts = {}) => {
    const isSilent = Boolean(e?.silent || opts?.silent);
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    if (activeLoadedDateRef?.current && activeLoadedDateRef.current !== selectedDate) {
      showToast('Date transition in progress, please wait a moment before saving.', 'warning');
      return;
    }
    try {
      const cloneObj = (v) => {
        try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
      };
      const normalizedJamaForSave = (Array.isArray(jamaEntries) ? jamaEntries : []).map((j, idx) => {
        const stableId = j?.id ?? j?.syncId ?? `jama-${selectedDate}-${idx}`;
        const matchedParty = (Array.isArray(activePartiesList) ? activePartiesList : []).find(
          (c) =>
            (j?.customerId !== undefined && j?.customerId !== null && j?.customerId !== '' && String(c.id) === String(j.customerId)) ||
            (j?.customerName && String(c.name || '').trim().toLowerCase() === String(j.customerName).trim().toLowerCase())
        );
        return {
          ...j,
          id: stableId,
          syncId: j?.syncId || stableId,
          customerId: matchedParty?.id ?? j?.customerId ?? '',
          customerName: matchedParty?.name ?? j?.customerName ?? '',
          paymentMode: j?.paymentMode || 'Cash',
          amount: parseFloat(j?.amount) || 0
        };
      });
      const shiftSnapshot = cloneObj({
        date: selectedDate,
        shiftType: activeShift,
        dips,
        rates,
        nozzles,
        lubricants,
        expenseEntries,
        otherIncomeEntries,
        debitEntries,
        jamaEntries: normalizedJamaForSave,
        bankEntries,
        smartBalanceEntries,
        digitalPayEntries,
        smartMoneyEntries,
        denominations,
        openingShreeSilak,
        closingShreeSilak,
        savedAt: new Date().toISOString()
      });
      let syncedUshinaForCloud = Array.isArray(ushinaDirectory) ? ushinaDirectory : [];
      let syncedPumpExpensesForCloud = Array.isArray(pumpExpenseCategories) ? pumpExpenseCategories : [];
      try {
        await saveShiftSnapshotToArchive(shiftSnapshot);

        const activeTables = [
          db.tankDips,
          db.dailyRates,
          db.nozzleReadings,
          db.tanks,
          db.tankLedger,
          db.lubricants,
          db.debitEntries,
          db.jamaEntries,
          db.otherIncome,
          db.expenses,
          db.bankDeposits,
          db.cashDenominations,
          db.upiLogs,
          db.ledgerEntries,
          db.customers,
          db.masterShifts
        ].filter(Boolean);

        await db.transaction('rw', activeTables, async () => {
        // 1. Underground Tank Dips
        const existingDip = await db.tankDips.where('date').equals(selectedDate).first();
        if (existingDip) {
          await db.tankDips.update(existingDip.id, { ...dips, shiftId: activeShift });
        } else {
          await db.tankDips.add({ date: selectedDate, shiftId: activeShift, ...dips });
        }

        // 2. Today Fuel Rates
        const existingRates = await db.dailyRates.where('date').equals(selectedDate).first();
        if (existingRates) {
          await db.dailyRates.update(existingRates.id, { rates, shiftId: activeShift });
        } else {
          await db.dailyRates.add({ date: selectedDate, shiftId: activeShift, rates });
        }
        if (currentUser?.id) {
          setScopedLocalData(currentUser.id, 'pump_last_fuel_rates', rates);
          setScopedLocalData(currentUser.id, 'locked_fuel_rates', rates);
        }
        try {
          await db.settings.put({
            key: 'pump_last_fuel_rates',
            data: rates,
            updatedAt: new Date().toISOString()
          });
        } catch (e) {}

        // 3. SECTION A: NOZZLE READINGS & TANK LEDGER DEDUCTION
        const oldNozzles = await db.nozzleReadings.where('date').equals(selectedDate).toArray();
        for (const on of oldNozzles) await db.nozzleReadings.delete(on.id);

        for (const n of nozzles) {
          await db.nozzleReadings.add({
            date: selectedDate,
            shiftId: activeShift,
            mpdId: n.mpdId || getMpdIdForNozzle(n, nozzles.indexOf(n)),
            nozzleId: n.nozzleId,
            productName: getNormalizedProductName(n.productName),
            openingReading: parseFloat(n.openingReading) || 0,
            closingReading: parseFloat(n.closingReading) || 0,
            testingLitres: parseFloat(n.testingLitres) || 0,
            salesLitres: parseFloat(n.salesLitres) || 0,
            rate: parseFloat(n.rate) || 0,
            totalAmount: parseFloat(n.totalAmount) || 0
          });
        }

        // 3b. SECTION B: LUBRICANTS SALES REGISTER SYNC
        await syncSectionBToLubricants(selectedDate, lubricants);

        // 4. SECTION D: OTHER INCOME (USHINA JAMA / MISC)
        const oldInc = await db.otherIncome.where('date').equals(selectedDate).toArray();
        for (const oi of oldInc) await db.otherIncome.delete(oi.id);
        for (const inc of (otherIncomeEntries || [])) {
          if (parseFloat(inc.amount) > 0) {
            await db.otherIncome.add({
              date: selectedDate,
              shiftId: activeShift,
              category: inc.category || inc.partyName || '',
              description: inc.description || 'Other Income',
              amount: parseFloat(inc.amount) || 0
            });
          }
        }

        // 5. SECTION G: EXPENSES (USHINA UDHAR / PUMP DIRECT EXPENSES)
        const oldExp = await db.expenses.where('date').equals(selectedDate).toArray();
        for (const oe of oldExp) await db.expenses.delete(oe.id);
        for (const e of (expenseEntries || [])) {
          if (parseFloat(e.amount) > 0) {
            await db.expenses.add({
              date: selectedDate,
              shiftId: activeShift,
              category: e.category,
              description: e.description || e.category,
              amount: parseFloat(e.amount) || 0,
              paymentMode: 'Cash Drawer',
              recordedBy: 'Shift Manager'
            });
          }
        }

        // 5a. Sync Daily Pump Expenses into pump_direct_expenses / pumpExpenseCategories
        try {
          let currentCategories = Array.isArray(pumpExpenseCategories) ? pumpExpenseCategories : [];
          if (currentCategories.length === 0) {
            const dbCats = await db.settings.get('pump_direct_expenses');
            if (dbCats && Array.isArray(dbCats.data)) currentCategories = dbCats.data;
          }
          if (Array.isArray(currentCategories) && currentCategories.length > 0) {
            const dailyPumpExps = (expenseEntries || []).filter(
              e => e.category === 'Daily Pump Expenses' && (parseFloat(e.amount) || 0) > 0
            );
            const updatedCategories = currentCategories.map(cat => {
              const catNameLower = String(cat?.name || '').trim().toLowerCase();
              const cleanEntries = (Array.isArray(cat?.entries) ? cat.entries : []).filter(
                entry => !(
                  entry.date === selectedDate &&
                  (entry.fromDailyShift || entry.entrySource === 'daily_shift' || String(entry.id || '').startsWith('dpe-shift-'))
                )
              );
              const newCatEntries = dailyPumpExps
                .filter(e => String(e.description || '').trim().toLowerCase() === catNameLower)
                .map((e, eIdx) => ({
                  id: `dpe-shift-${selectedDate}-${activeShift}-${e.id ?? eIdx}`,
                  sourceId: e.id ?? eIdx,
                  date: selectedDate,
                  shiftId: activeShift,
                  amount: parseFloat(e.amount) || 0,
                  description: `Daily Entry Shift Expense (${formatDateDDMMYYYY(selectedDate)})`,
                  paymentMode: 'Cash / Shift Drawer',
                  fromDailyShift: true
                }));
              return {
                ...cat,
                entries: [...newCatEntries, ...cleanEntries]
              };
            });
            syncedPumpExpensesForCloud = updatedCategories;
            if (typeof updatePumpExpenseCategories === 'function') {
              updatePumpExpenseCategories(updatedCategories);
            }
            await db.settings.put({
              key: 'pump_direct_expenses',
              data: updatedCategories,
              updatedAt: new Date().toISOString()
            });
          }
        } catch (err) {
          console.error('Error syncing Daily Pump Expenses during shift save:', err);
        }

        // 5b. Sync Other Expenses into pump_other_expenses store (replace all daily_shift rows for selectedDate cleanly)
        const otherExps = (expenseEntries || []).filter(e => 
          (e.category === 'Other Expenses' || e.category === 'Other Expense') && (parseFloat(e.amount) || 0) > 0
        );
        try {
          const dbRec = await db.settings.get('pump_other_expenses');
          const existingOther = Array.isArray(dbRec?.data) ? dbRec.data : [];
          const filtered = existingOther.filter(
            e => !(e.date === selectedDate && (e.fromDailyShift || e.entrySource === 'daily_shift' || String(e.id || '').startsWith('oe-shift-')))
          );
          const newItems = otherExps.map((e, idx) => ({
            id: `oe-shift-${selectedDate}-${activeShift}-${e.id ?? idx}`,
            sourceId: e.id ?? idx,
            date: selectedDate,
            shiftId: activeShift,
            remarks: e.description || 'Shift Expense',
            amount: parseFloat(e.amount) || 0,
            fromDailyShift: true
          }));
          const merged = [...newItems, ...filtered];
          await db.settings.put({
            key: 'pump_other_expenses',
            data: merged,
            updatedAt: new Date().toISOString()
          });
          window.dispatchEvent(new Event('pump_oa_sync'));
        } catch (err) {
          console.error('Error saving other expenses during shift save:', err);
        }

        // 5c. Sync Staff Hisab Accounts: Other Income -> Staff JAMA & Daily Expenses (Staff Hisab) -> Staff UDHAR / UPAD
        try {
          let currentUshina = Array.isArray(staffHisabAccountsList) && staffHisabAccountsList.length > 0
            ? staffHisabAccountsList
            : (Array.isArray(ushinaDirectory) ? ushinaDirectory : []);
          if (currentUshina.length === 0) {
            const dbUsh = (await db.settings.get('other_accounts_ushina')) || (await db.settings.get('vividh_khata_accounts'));
            if (dbUsh && Array.isArray(dbUsh.data)) currentUshina = dbUsh.data;
          }

          if (Array.isArray(currentUshina) && currentUshina.length > 0) {
            const updatedUshina = currentUshina.map((acc, aIdx) => {
              const accName = (acc.name || '').trim().toLowerCase();
              const accStaffId = (acc.staffId || acc.id || '').trim().toLowerCase();
              const currentAccId = (acc.id || '').trim().toLowerCase();

              // Remove ALL previous saved Rojmel-synced entries for selectedDate to ensure strict idempotency
              const cleanJama = (acc.jamaEntries || []).filter(
                j => !(j.date === selectedDate && (j.fromDailyShift || j.entrySource === 'daily_shift' || String(j.id || '').startsWith('jama-shift-')))
              );
              const cleanUdhar = (acc.udharEntries || []).filter(
                u => !(u.date === selectedDate && (u.fromDailyShift || u.entrySource === 'daily_shift' || String(u.id || '').startsWith('udhar-shift-')))
              );

              // Find Other Income matching Staff Hisab accounts (standalone "Other Income" NEVER routes to Staff Hisab)
              const newJamaFromSecD = (otherIncomeEntries || [])
                .filter(inc => {
                  const amt = parseFloat(inc.amount) || 0;
                  if (amt <= 0) return false;
                  const cat = (inc.category || '').trim().toLowerCase();
                  if (cat === 'other income' || inc.isStandaloneOtherIncome) return false;
                  const desc = (inc.description || '').trim().toLowerCase();
                  const pName = (inc.partyName || '').trim().toLowerCase();
                  const accId = (inc.accountId || '').trim().toLowerCase();
                  const incStaffId = (inc.staffId || '').trim().toLowerCase();

                  return (
                    (incStaffId && accStaffId && incStaffId === accStaffId) ||
                    cat === accName ||
                    pName === accName ||
                    (accId && accId === currentAccId) ||
                    desc === accName ||
                    ((cat === 'staff hisab' || cat === 'ushina khata' || cat === 'ushina') && desc === accName)
                  );
                })
                .map((inc, iIdx) => ({
                  id: `jama-shift-${selectedDate}-${activeShift}-${inc.id ?? iIdx}`,
                  sourceId: inc.id ?? iIdx,
                  date: selectedDate,
                  shiftId: activeShift,
                  staffId: acc.staffId || acc.id || null,
                  amount: parseFloat(inc.amount) || 0,
                  remarks: inc.description ? `${inc.description} (Rojmel Other Income)` : `Rojmel Other Income (${formatDateDDMMYYYY(selectedDate)})`,
                  fromDailyShift: true
                }));

              // Find Daily Expenses -> Staff Hisab entries (UDHAR / UPAD)
              const newUdharFromSecG = (expenseEntries || [])
                .filter(exp => {
                  const amt = parseFloat(exp.amount) || 0;
                  if (amt <= 0) return false;
                  const cat = (exp.category || '').trim().toLowerCase();
                  if (cat !== 'staff hisab' && cat !== 'ushina khata' && cat !== 'ushina') return false;
                  const desc = (exp.description || '').trim().toLowerCase();
                  const expStaffId = (exp.staffId || '').trim().toLowerCase();
                  return (expStaffId && accStaffId && expStaffId === accStaffId) || desc === accName || (!desc && aIdx === 0);
                })
                .map((exp, eIdx) => ({
                  id: `udhar-shift-${selectedDate}-${activeShift}-${exp.id ?? eIdx}`,
                  sourceId: exp.id ?? eIdx,
                  date: selectedDate,
                  shiftId: activeShift,
                  staffId: acc.staffId || acc.id || null,
                  amount: parseFloat(exp.amount) || 0,
                  description: exp.description ? `Rojmel Upad (${formatDateDDMMYYYY(selectedDate)}) - ${exp.description}` : `Rojmel Upad (${formatDateDDMMYYYY(selectedDate)})`,
                  fromDailyShift: true
                }));

              return {
                ...acc,
                jamaEntries: [...newJamaFromSecD, ...cleanJama],
                udharEntries: [...newUdharFromSecG, ...cleanUdhar]
              };
            });

            syncedUshinaForCloud = updatedUshina;
            if (currentUser?.id) {
              setScopedLocalData(currentUser.id, 'pump_ushina_directory', updatedUshina);
            }
            if (typeof updateUshinaDirectory === 'function') {
              updateUshinaDirectory(updatedUshina, { syncCloud: false });
            }
            await db.settings.put({
              key: 'other_accounts_ushina',
              data: updatedUshina,
              updatedAt: new Date().toISOString()
            });
            await db.settings.put({
              key: 'vividh_khata_accounts',
              data: updatedUshina,
              updatedAt: new Date().toISOString()
            });
            window.dispatchEvent(new Event('pump_oa_sync'));
          }
        } catch (err) {
          console.error('Error syncing Staff Hisab Jama/Udhar from Rojmel:', err);
        }

        // 6. SECTION F: BANK DEPOSIT
        const oldDeposits = await db.bankDeposits.where('date').equals(selectedDate).toArray();
        for (const ob of oldDeposits) await db.bankDeposits.delete(ob.id);
        for (const b of bankEntries) {
          if (parseFloat(b.amount) > 0) {
            await db.bankDeposits.add({
              date: selectedDate,
              bankName: b.bankName,
              accountNumber: b.accountNumber || '13495',
              slipNo: b.slipNo || 'DEP-AUTO',
              amount: parseFloat(b.amount) || 0,
              depositedBy: b.depositedBy || 'Shift Manager'
            });
          }
        }

        // 7. SECTION G: CASH DENOMINATIONS
        const existingCash = await db.cashDenominations.where('date').equals(selectedDate).first();
        if (existingCash) {
          await db.cashDenominations.update(existingCash.id, { ...denominations, totalCash: actualPhysicalCash });
        } else {
          await db.cashDenominations.add({ date: selectedDate, shiftId: activeShift, ...denominations, totalCash: actualPhysicalCash });
        }

        // Master Shift Record Archive
        await db.masterShifts.add({
          date: selectedDate,
          shiftId: activeShift,
          openingShreeSilak,
          totalFuelSales: totalFuelSalesAmount,
          totalOilCng: totalOilCngAmount,
          grossInflow: totalInflowGrossCashIn,
          totalCustomerDebits,
          totalExpensesKharch,
          totalDigitalPay: totalSmartBalance,
          totalBankDeposits,
          shreeSilak: closingShreeSilak,
          actualPhysicalCash,
          cashVariance,
          timestamp: new Date().toISOString()
        });
      });

        // Execute Master Cross-Module Synchronization Pipeline
        await syncDailyEntryToModules(selectedDate, activeShift, {
          lubricants,
          nozzles,
          nozzleTotals,
          debitEntries,
          jamaEntries: normalizedJamaForSave,
          otherIncomeEntries,
          expenseEntries,
          smartBalanceEntries,
          digitalPayEntries,
          smartMoneyEntries,
          bankEntries,
          customerList,
          rates
        });

        await syncNozzlesToStockPatrak(selectedDate, {
          petrolLitres: nozzleTotals.petrolLitres,
          dieselLitres: nozzleTotals.dieselLitres,
          speedLitres: nozzleTotals.speedLitres
        }, true);
      } catch (idbSaveErr) {
        console.warn('[MasterDailySheet] IndexedDB cache save skipped:', idbSaveErr);
      }

      // Non-Destructive Safeguard: Auto-create missing products in catalog/matrix with Opening Stock = 0
      if (Array.isArray(lubricants)) {
        let catalogCopy = JSON.parse(JSON.stringify(productCatalog || []));
        let catalogChanged = false;

        let lubeCategory = catalogCopy.find(g => {
          const c = (g.category || '').toLowerCase();
          return c.includes('lube') || c.includes('oil');
        });

        if (!lubeCategory) {
          lubeCategory = { category: 'Lubricants & Engine Oils', items: [] };
          catalogCopy.push(lubeCategory);
          catalogChanged = true;
        }

        const currentMonthKey = selectedDate ? selectedDate.slice(0, 7) : new Date().toISOString().slice(0, 7);
        const prevStockObj = currentUser?.id ? (getScopedLocalData(currentUser.id, 'lubricants', {}) || {}) : {};
        let currentMatrix = { ...(prevStockObj.stockMatrixByMonth?.[currentMonthKey] || getScopedLocalData(currentUser?.id, `lube_stock_matrix_${currentMonthKey}`, {}) || {}) };

        let matrixChanged = false;

        for (const item of lubricants) {
          if (item && item.productName && item.productName.trim()) {
            const pName = item.productName.trim();
            const qty = parseFloat(item.soldQty ?? item.soldCount) || 0;

            if (qty > 0) {
              const existsInCat = lubeCategory.items.some(i => i.name.toLowerCase() === pName.toLowerCase());
              if (!existsInCat) {
                const vol = parseFloat(item.litreVolume ?? item.volume) || 1.0;
                const price = parseFloat(item.unitPrice ?? item.rate) || 0;
                lubeCategory.items.push({
                  id: `lub-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
                  name: pName,
                  defaultUnit: 'Liter',
                  defaultTax: 'GST',
                  defaultGst: 18,
                  defaultVat: 0,
                  defaultVolume: vol,
                  defaultPrice: price
                });
                catalogChanged = true;
              }

              if (!currentMatrix[pName]) {
                currentMatrix[pName] = { openingTins: 0, openingLiters: 0, receiptDate: '', receiptTins: 0, receiptLiters: 0 };
                matrixChanged = true;
              }
              if (typeof addLubricantProduct === 'function') {
                const existsInMaster = (Array.isArray(lubricantProducts) ? lubricantProducts : []).some(
                  p => (p?.name || '').trim().toLowerCase() === pName.toLowerCase()
                );
                if (!existsInMaster) {
                  addLubricantProduct({
                    id: `lub-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
                    name: pName,
                    unit: 'Liter',
                    volume: parseFloat(item.litreVolume ?? item.volume) || 1.0,
                    price: parseFloat(item.unitPrice ?? item.rate) || 0
                  });
                }
              }
            }
          }
        }

        if (catalogChanged && typeof updateProductCatalog === 'function') {
          await updateProductCatalog(catalogCopy);
        }

        if (matrixChanged && currentUser?.id) {
          setScopedLocalData(currentUser.id, `lube_stock_matrix_${currentMonthKey}`, currentMatrix);
          setScopedLocalData(currentUser.id, 'lubricants', {
            ...prevStockObj,
            products: Array.isArray(lubricantProducts) ? lubricantProducts : (prevStockObj.products || []),
            stockMatrixByMonth: {
              ...(prevStockObj.stockMatrixByMonth || {}),
              [currentMonthKey]: currentMatrix
            }
          });
        }
      }

      window.dispatchEvent(new Event('pump_product_catalog_updated'));
      window.dispatchEvent(new Event('lubricant_matrix_updated'));

      // Persist into Date-Indexed Record Architecture (recordsByDate[activeWorkingDate])
      let updatedDateRecordsMap = recordsByDate;
      if (saveDateRecordForDate) {
        updatedDateRecordsMap = await saveDateRecordForDate(
          selectedDate,
          activeShift,
          {
            ...shiftSnapshot,
            openingSilak: parseFloat(openingShreeSilak) || 0,
            closingSilak: closingShreeSilak,
            status: isLocked ? 'LOCKED' : 'DRAFT'
          },
          {},
          { syncCloud: false }
        );
      }

      // Keep Historical Data PDF archive synchronized on every Save (Ctrl+S & Save Data)
      if (addPdfArchiveEntry) {
        await addPdfArchiveEntry(buildCurrentShiftPdfSnapshot(), { syncCloud: false });
      }
      const latestPdfArchiveForCloud = Array.isArray(pdfArchiveRef?.current)
        ? pdfArchiveRef.current
        : (Array.isArray(pdfArchive) ? pdfArchive : []);
      const activeMpdConfigsForCloud = Array.isArray(activeMpdIds) ? activeMpdIds : mpdList;

      // Build strictly date-isolated debit_credit_ledger snapshot (preserve all other dates & manual entries)
      const currentLedgerParties = Array.isArray(activePartiesList) ? activePartiesList : (Array.isArray(customerList) ? customerList : []);
      const existingCloudLedger = Array.isArray(ledgerEntries) ? ledgerEntries : [];
      const preservedOtherLedger = existingCloudLedger.filter((el) => {
        if (!el) return false;
        const det = String(el.deterministicId || el.id || '');
        const isSameDateDailySync =
          String(el.date || '').slice(0, 10) === selectedDate &&
          (
            el.entrySource === 'daily_shift' ||
            det.startsWith('SYNC-') ||
            det.startsWith('jama-') ||
            det.startsWith('live-jama-') ||
            det.startsWith(`debit-daily-${selectedDate}`) ||
            det.startsWith(`jama-daily-${selectedDate}`) ||
            String(el.notes || '').includes(`Shift Recovery (${selectedDate})`)
          );
        return !isSameDateDailySync;
      });
      const dateDebitLedgerRows = (Array.isArray(debitEntries) ? debitEntries : [])
        .filter(d => (parseFloat(d?.amount) || 0) > 0)
        .map((d, idx) => {
          const detId = d.syncId || `SYNC-E-${selectedDate}-${activeShift}-${d.id || idx}`;
          const matchedParty = currentLedgerParties.find(c => (c.name || '').trim().toLowerCase() === (d.customerName || '').trim().toLowerCase());
          const prodName = d.fuelProduct || d.productName || d.fuelType || 'HSD Diesel';
          const litresVal = parseFloat(d.quantityLitres ?? d.litres) || 0;
          const rateVal = parseFloat(d.rate) || (litresVal > 0 ? Number((parseFloat(d.amount) / litresVal).toFixed(2)) : 0);
          return {
            id: detId,
            deterministicId: detId,
            customerId: matchedParty?.id || d.customerId || null,
            partyId: matchedParty?.id || d.customerId || null,
            customerName: matchedParty?.name || d.customerName || '',
            date: selectedDate,
            type: 'DEBIT',
            amount: parseFloat(d.amount) || 0,
            litres: litresVal,
            rate: rateVal,
            productName: prodName,
            billType: d.billType || 'Debit Bill',
            vehicleNo: d.vehicleNumber || d.vehicleNo || '',
            slipNo: d.slipNumber || d.slipNo || '',
            entrySource: 'daily_shift'
          };
        });
      const dateJamaLedgerRows = normalizedJamaForSave
        .filter(j => (parseFloat(j?.amount) || 0) > 0)
        .map((j, idx) => {
          const detId = `SYNC-C-${selectedDate}-${activeShift}-${j.id || j.syncId || idx}`;
          const matchedParty = currentLedgerParties.find(
            c =>
              (j.customerId !== undefined && j.customerId !== null && j.customerId !== '' && String(c.id) === String(j.customerId)) ||
              (c.name || '').trim().toLowerCase() === (j.customerName || '').trim().toLowerCase()
          );
          return {
            id: detId,
            deterministicId: detId,
            customerId: matchedParty?.id || j.customerId || null,
            partyId: matchedParty?.id || j.customerId || null,
            customerName: matchedParty?.name || j.customerName || '',
            date: selectedDate,
            type: 'CREDIT',
            amount: parseFloat(j.amount) || 0,
            litres: 0,
            rate: 0,
            paymentMode: j.paymentMode || 'Cash',
            vehicleNo: j.paymentMode || 'Cash',
            notes: `${j.paymentMode || 'Cash'} - Shift Recovery (${selectedDate})`,
            entrySource: 'daily_shift'
          };
        });
      const syncedDebitCreditLedger = {
        parties: currentLedgerParties,
        entries: [...preservedOtherLedger, ...dateDebitLedgerRows, ...dateJamaLedgerRows]
      };
      if (typeof updateDebitCreditLedger === 'function') {
        await updateDebitCreditLedger(syncedDebitCreditLedger.parties, syncedDebitCreditLedger.entries, { syncCloud: false });
      }

      // Sync date-wise Other Income Register (preserves all other dates & manual entries)
      const existingOtherIncomeList = Array.isArray(otherIncomeRegister) ? otherIncomeRegister : [];
      const preservedOtherIncome = existingOtherIncomeList.filter(item => {
        if (!item) return false;
        const isSameDateDaily =
          String(item.date || '').slice(0, 10) === selectedDate &&
          (item.fromDailyShift || item.entrySource === 'daily_shift' || String(item.id || '').startsWith(`inc-shift-${selectedDate}`));
        return !isSameDateDaily;
      });
      const currentDateIncomeRows = (Array.isArray(otherIncomeEntries) ? otherIncomeEntries : [])
        .filter(inc => (parseFloat(inc?.amount) || 0) > 0)
        .map((inc, idx) => ({
          id: `inc-shift-${selectedDate}-${activeShift}-${inc.id || idx}`,
          date: selectedDate,
          shiftId: activeShift,
          category: inc.category || inc.partyName || 'Other Income',
          remarks: inc.description || inc.remarks || 'Rojmel Other Income',
          amount: parseFloat(inc.amount) || 0,
          fromDailyShift: true,
          entrySource: 'daily_shift'
        }));
      const syncedOtherIncomeRegister = [...currentDateIncomeRows, ...preservedOtherIncome].sort((a, b) =>
        String(b?.date || '').localeCompare(String(a?.date || ''))
      );
      if (typeof updateOtherIncomeRegister === 'function') {
        await updateOtherIncomeRegister(syncedOtherIncomeRegister, { syncCloud: false });
      }

      // Sync date-wise Testings rows (Rojmel Daily Expenses -> Testings) into pump_station_data
      const existingTestingsList = Array.isArray(testingsEntries) ? testingsEntries : [];
      const preservedOtherTestings = existingTestingsList.filter((item) => {
        if (!item) return false;
        const isSameDateDaily =
          String(item.date || '').slice(0, 10) === selectedDate &&
          (item.fromDailyShift || item.entrySource === 'daily_shift' || String(item.id || '').startsWith(`test-shift-${selectedDate}`));
        return !isSameDateDaily;
      });
      const currentDateTestingRows = (Array.isArray(expenseEntries) ? expenseEntries : [])
        .filter((e) => e?.category === 'Testings' && ((parseFloat(e?.litres) || 0) > 0 || (parseFloat(e?.amount) || 0) > 0))
        .map((e, idx) => {
          const fType = normalizeTestingFuelType(e.fuelType || e.description);
          const lVal = parseFloat(e.litres) || 0;
          const activeRate = Number(getTestingFuelRate(fType)) || parseFloat(e.rate) || 0;
          const amtVal = parseFloat(e.amount) || Number((lVal * activeRate).toFixed(2));
          return {
            id: `test-shift-${selectedDate}-${activeShift}-${e.id ?? idx}`,
            sourceId: e.id ?? idx,
            date: selectedDate,
            shiftId: activeShift,
            fuelType: fType,
            litres: lVal,
            rate: activeRate,
            amount: amtVal,
            remarks: e.remarks || e.description || `${fType} Testing (${lVal} L)`,
            fromDailyShift: true,
            entrySource: 'daily_shift'
          };
        });
      const syncedTestingsEntries = [...currentDateTestingRows, ...preservedOtherTestings].sort((a, b) =>
        String(b?.date || '').localeCompare(String(a?.date || ''))
      );
      if (typeof updateTestingsEntries === 'function') {
        await updateTestingsEntries(syncedTestingsEntries, { syncCloud: false });
      }

      // Sync Rojmel Tanks (Tank 1, 2, 3), MS/HSD Sales, and Testing Litres -> DSR Sheet (date-wise, immutable merge)
      const [dsrYear, dsrMonth, dsrDayStr] = String(selectedDate || '').slice(0, 10).split('-');
      const dsrMonthKey = dsrYear && dsrMonth ? `${dsrYear}-${dsrMonth}` : '';
      const dsrDayNum = parseInt(dsrDayStr, 10);
      const dsrDayKey = Number.isFinite(dsrDayNum) && dsrDayNum >= 1 ? String(dsrDayNum) : '';

      let syncedDsrRecords =
        dsrRecords && typeof dsrRecords === 'object' && !Array.isArray(dsrRecords)
          ? cloneObj(dsrRecords)
          : {};

      if (dsrMonthKey && dsrDayKey) {
        const hsdTankList = [];
        const msTankList = [];
        (Array.isArray(activeTankList) ? activeTankList : []).forEach((tank, idx) => {
          const normProd = normalizeTankFuelProduct(tank?.fuelProduct);
          const dipVal = Number(getTankDipValue(tank, idx, 'dipCm')) || 0;
          const stockVal = Number(getTankDipValue(tank, idx, 'dipLiters')) || 0;
          if (normProd === 'HSD (Diesel)') {
            hsdTankList.push({ dipVal, stockVal });
          } else if (normProd === 'MS (Petrol)') {
            msTankList.push({ dipVal, stockVal });
          }
        });

        const roundHalfUp = (val) => {
          if (val === '' || val === null || val === undefined) return 0;
          const num = Number(val);
          if (!Number.isFinite(num)) return 0;
          return Math.round(num);
        };

        const hsdTotalSalesL = roundHalfUp(nozzleTotals?.dieselLitres);
        const msTotalSalesL = roundHalfUp(nozzleTotals?.petrolLitres);

        let hsdTestingL = 0;
        let msTestingL = 0;
        (Array.isArray(expenseEntries) ? expenseEntries : []).forEach((exp) => {
          if (exp?.category !== 'Testings') return;
          const fType = normalizeTestingFuelType(exp?.fuelType || exp?.description);
          const lVal = Number(exp?.litres) || 0;
          if (fType === 'HSD (Diesel)') hsdTestingL += lVal;
          else if (fType === 'MS (Petrol)') msTestingL += lVal;
        });
        hsdTestingL = Number(hsdTestingL.toFixed(2));
        msTestingL = Number(msTestingL.toFixed(2));

        const hsdSheetKey = `${dsrMonthKey}_HSD`;
        const msSheetKey = `${dsrMonthKey}_MS`;
        const prevHsdSheet =
          syncedDsrRecords[hsdSheetKey] && typeof syncedDsrRecords[hsdSheetKey] === 'object'
            ? syncedDsrRecords[hsdSheetKey]
            : {};
        const prevMsSheet =
          syncedDsrRecords[msSheetKey] && typeof syncedDsrRecords[msSheetKey] === 'object'
            ? syncedDsrRecords[msSheetKey]
            : {};
        const prevHsdRow =
          prevHsdSheet[dsrDayKey] && typeof prevHsdSheet[dsrDayKey] === 'object'
            ? prevHsdSheet[dsrDayKey]
            : {};
        const prevMsRow =
          prevMsSheet[dsrDayKey] && typeof prevMsSheet[dsrDayKey] === 'object'
            ? prevMsSheet[dsrDayKey]
            : {};

        const hsdPatch = {
          salesByMeter: hsdTotalSalesL,
          pumpTest: hsdTestingL
        };
        if (hsdTankList[0]) {
          hsdPatch.tank1Dip = hsdTankList[0].dipVal;
          hsdPatch.tank1Stock = roundHalfUp(hsdTankList[0].stockVal);
        }
        if (hsdTankList[1]) {
          hsdPatch.tank2Dip = hsdTankList[1].dipVal;
          hsdPatch.tank2Stock = roundHalfUp(hsdTankList[1].stockVal);
        }

        const msPatch = {
          salesByMeter: msTotalSalesL,
          pumpTest: msTestingL
        };
        if (msTankList[0]) {
          msPatch.tank1Dip = msTankList[0].dipVal;
          msPatch.tank1Stock = roundHalfUp(msTankList[0].stockVal);
        }
        if (msTankList[1]) {
          msPatch.tank2Dip = msTankList[1].dipVal;
          msPatch.tank2Stock = roundHalfUp(msTankList[1].stockVal);
        }

        syncedDsrRecords = {
          ...syncedDsrRecords,
          [hsdSheetKey]: {
            ...prevHsdSheet,
            [dsrDayKey]: {
              ...prevHsdRow,
              ...hsdPatch
            }
          },
          [msSheetKey]: {
            ...prevMsSheet,
            [dsrDayKey]: {
              ...prevMsRow,
              ...msPatch
            }
          }
        };
      }
      if (typeof updateDsrRecords === 'function') {
        await updateDsrRecords(syncedDsrRecords, { syncCloud: false });
      }

      // Sync date-wise Bank Digital Ledger (UPI, ATM, Smart Money) — preserves all other dates
      const prevDigital = bankDigitalLedger && typeof bankDigitalLedger === 'object' ? bankDigitalLedger : { upi: [], atm: [], smartMoney: [] };
      const filterOtherDatesDaily = (list, prefix) =>
        (Array.isArray(list) ? list : []).filter(item => {
          if (!item) return false;
          const isSameDateDaily =
            String(item.date || '').slice(0, 10) === selectedDate &&
            (item.entrySource === 'daily_shift' || String(item.id || '').startsWith(`${prefix}-daily-${selectedDate}`));
          return !isSameDateDaily;
        });

      const syncedUpiForCloud = [
        ...(Array.isArray(digitalPayEntries) ? digitalPayEntries : [])
          .filter(d => (d?.method === 'UPI' || !d?.method) && (parseFloat(d?.amount) || 0) > 0)
          .map((d, idx) => ({
            id: `upi-daily-${selectedDate}-${activeShift}-${d.id || idx}`,
            date: selectedDate,
            monthKey: selectedDate.slice(0, 7),
            provider: d.provider || 'UPI QR',
            utrNo: d.utrNo || d.txnId || `UPI-${selectedDate}-${idx + 1}`,
            bankAccount: d.bankAccount || 'Main Pump Account',
            amount: parseFloat(d.amount) || 0,
            entrySource: 'daily_shift'
          })),
        ...filterOtherDatesDaily(prevDigital.upi, 'upi')
      ];

      const syncedAtmForCloud = [
        ...(Array.isArray(digitalPayEntries) ? digitalPayEntries : [])
          .filter(d => d?.method === 'CARD' && (parseFloat(d?.amount) || 0) > 0)
          .map((d, idx) => ({
            id: `atm-daily-${selectedDate}-${activeShift}-${d.id || idx}`,
            date: selectedDate,
            monthKey: selectedDate.slice(0, 7),
            posTid: d.provider || 'POS Machine',
            batchNo: d.txnId || `BATCH-${selectedDate}-${idx + 1}`,
            cardType: 'Debit/Credit Card',
            netAmount: parseFloat(d.amount) || 0,
            mdrAmount: 0,
            entrySource: 'daily_shift'
          })),
        ...filterOtherDatesDaily(prevDigital.atm, 'atm')
      ];

      const syncedSmartMoneyForCloud = [
        ...(Array.isArray(smartMoneyEntries) ? smartMoneyEntries : [])
          .filter(sm => (parseFloat(sm?.amount) || 0) > 0)
          .map((sm, idx) => ({
            id: `sm-daily-${selectedDate}-${activeShift}-${sm.id || idx}`,
            date: selectedDate,
            monthKey: selectedDate.slice(0, 7),
            program: sm.program || 'Fleet / Petro Card',
            cardNo: sm.cardNo || 'PUMP-FLEET-CARD',
            amount: parseFloat(sm.amount) || 0,
            remarks: sm.remarks || 'Daily Shift Smart Money Settlement',
            entrySource: 'daily_shift'
          })),
        ...filterOtherDatesDaily(prevDigital.smartMoney, 'sm')
      ];

      const syncedBankDigitalLedger = {
        upi: syncedUpiForCloud,
        atm: syncedAtmForCloud,
        smartMoney: syncedSmartMoneyForCloud
      };
      if (typeof updateBankDigitalLedger === 'function') {
        await updateBankDigitalLedger(syncedBankDigitalLedger, { syncCloud: false });
      }

      // Sync date-wise Bank Deposit entries inside station Bank Accounts Master (preserves all dates)
      const baseBankMaster = Array.isArray(bankAccountsMaster) ? cloneObj(bankAccountsMaster) : [];
      const syncedBankAccountsMaster = baseBankMaster.map(acc => {
        if (!acc) return acc;
        const cleanOtherDeposits = (Array.isArray(acc.deposits) ? acc.deposits : []).filter(dep => {
          if (!dep) return false;
          const isSameDateDaily =
            String(dep.date || '').slice(0, 10) === selectedDate &&
            (dep.entrySource === 'daily_shift' || String(dep.id || '').startsWith(`bank-dep-daily-${selectedDate}`));
          return !isSameDateDaily;
        });
        const matchedDeposits = (Array.isArray(bankEntries) ? bankEntries : [])
          .filter(b => {
            const amt = parseFloat(b?.amount) || 0;
            if (amt <= 0) return false;
            const byId = b.bankAccountId && String(b.bankAccountId) === String(acc.id);
            const byName = b.bankName && acc.name && b.bankName.trim().toLowerCase() === acc.name.trim().toLowerCase();
            return byId || byName;
          })
          .map((b, idx) => ({
            id: `bank-dep-daily-${selectedDate}-${activeShift}-${b.id || idx}`,
            date: selectedDate,
            monthKey: selectedDate.slice(0, 7),
            slipRefNo: b.slipNo || 'DEP-AUTO',
            debit: 0,
            credit: parseFloat(b.amount) || 0,
            entrySource: 'daily_shift'
          }));
        return {
          ...acc,
          deposits: [...matchedDeposits, ...cleanOtherDeposits]
        };
      });
      if (typeof updateBankAccountsMaster === 'function') {
        await updateBankAccountsMaster(syncedBankAccountsMaster, { syncCloud: false });
      }

      // Direct Supabase Cloud Save (Exclusive Cloud Truth — zero localStorage persistence)
      let cloudError = null;
      if (!currentUser?.id) {
        cloudError = 'Authentication required to save to Supabase Cloud.';
      } else {
        try {
          const totalInflowCalculated =
            (Number(openingShreeSilak) || 0) +
            (Number(totalFuelSalesAmount) || 0) +
            (Number(totalOilCngAmount) || 0) +
            (Number(totalJamaRecovered) || 0) +
            (Number(totalOtherIncome) || 0);
          const totalDeductionsCalculated =
            (Number(totalCustomerDebits) || 0) +
            (Number(totalSmartBalance) || 0) +
            (Number(totalExpensesKharch) || 0) +
            (Number(totalBankDeposits) || 0);
          const finalClosingSilakCalculated =
            totalInflowCalculated - totalDeductionsCalculated;
          const netCashInHandCalculated =
            finalClosingSilakCalculated + (Number(totalBankDeposits) || 0);

          const validationRes = validateShiftSavePayload({
            selectedDate,
            nozzles,
            rates,
            tankConfigs,
            lubricants,
            expenseEntries,
            otherIncomeEntries,
            debitEntries,
            jamaEntries,
            bankEntries,
            openingShreeSilak,
            finalClosingSilak: finalClosingSilakCalculated,
            dsrRecords: syncedDsrRecords
          });
          if (!validationRes.valid) {
            cloudError = `Validation failed (${validationRes.error})`;
            throw new Error(cloudError);
          }

          const res = await upsertUserStationData(currentUser.id, {
            stationProfile,
            nozzles,
            mpdConfigs: activeMpdConfigsForCloud,
            rates,
            dips,
            tankConfigs,
            lubricantProducts,
            dailyRecords: updatedDateRecordsMap,
            pdfArchive: latestPdfArchiveForCloud,
            otherIncomeRegister: syncedOtherIncomeRegister,
            testingsEntries: syncedTestingsEntries,
            testingsShowSpeed: Boolean(testingsShowSpeed),
            dsrRecords: syncedDsrRecords,
            dsr_records: syncedDsrRecords,
            bankDigitalLedger: syncedBankDigitalLedger,
            bankAccountsMaster: syncedBankAccountsMaster,
            bankHisab: syncedBankAccountsMaster,
            debitCreditLedger: syncedDebitCreditLedger,
            customerList: syncedDebitCreditLedger.parties,
            ledgerEntries: syncedDebitCreditLedger.entries,
            dailyShifts: [
              {
                date: selectedDate,
                shiftType: activeShift,
                totals: {
                  grossInflow: totalInflowCalculated,
                  totalInflowCalculated,
                  totalDeductions: totalDeductionsCalculated,
                  totalDeductionsCalculated,
                  closingSilak: finalClosingSilakCalculated,
                  finalClosingSilakCalculated,
                  netCashInHand: netCashInHandCalculated
                },
                savedAt: new Date().toISOString()
              }
            ],
            otherAccounts: {
              ushinaDirectory: syncedUshinaForCloud,
              pumpExpenses: syncedPumpExpensesForCloud,
              otherIncomeEntries: syncedOtherIncomeRegister,
              testingsEntries: syncedTestingsEntries,
              testingsShowSpeed: Boolean(testingsShowSpeed),
              dsrRecords: syncedDsrRecords,
              bankHisabDigital: syncedBankDigitalLedger,
              tankConfigs,
              mpdConfig: activeMpdConfigsForCloud,
              pdfArchive: latestPdfArchiveForCloud,
              parties: syncedDebitCreditLedger.parties
            }
          });
          if (!res?.success || !res?.data || res?.error) {
            cloudError = res?.error?.message || String(res?.error || 'Failed to confirm write to Supabase Cloud.');
          }
        } catch (err) {
          cloudError = err?.message || String(err);
        }
      }

      if (cloudError) {
        showToast('Cloud Save Failed: ' + cloudError, 'error');
        throw new Error(cloudError);
      } else if (!isSilent) {
        showToast('Saved to Cloud Successfully!', 'success');
      }
      if (markWorkspaceClean) {
        markWorkspaceClean();
      }
    } catch (err) {
      console.error('Handled action error without reloading:', err);
      showToast('Error saving Daily Shift: ' + (err?.message || String(err)), 'error');
      throw err;
    }
  };

  const handleSaveAllSections = handleSaveMasterShift;
  const saveMasterShiftRef = useRef(handleSaveMasterShift);
  saveMasterShiftRef.current = handleSaveMasterShift;

  useEffect(() => {
    if (!registerModuleHandlers) return;
    return registerModuleHandlers({
      onSave: (opts) => saveMasterShiftRef.current?.(opts)
    });
  }, [registerModuleHandlers]);

  const goToToday = () => {
    if (setSelectedDate) setSelectedDate(todayStr);
  };

  if (!dbReady) return <div className="p-8 text-center text-sm font-semibold text-slate-700">Loading Rojmel Daily Shift Sheet...</div>;

  return (
    <div className="p-3.5 space-y-3.5 animate-fadeIn pb-20 bg-[#E0F2FE]/45 min-h-screen text-slate-900 font-sans">
      {/* 1. HEADER & GLOBAL MASTER WORKING DATE BAR */}
      <div className="flex flex-col xl:flex-row items-start xl:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-sky-200/80 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <Fuel className="w-5 h-5 text-[#0284C7]" />
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-bold text-slate-900 tracking-wide">
              {stationProfile?.fuelStationName || "Shital Petroleum, Kheralu"}
            </h2>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-sky-50 text-[#0369A1] border border-sky-200">
              Rojmel
            </span>
          </div>

          {/* Primary Master Working Date Selector (Controls Entire ERP) */}
          <div className="flex flex-wrap items-center gap-2 bg-[#F0F9FF] border border-sky-200 rounded-xl px-2.5 py-1">
            <Calendar className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
            <input
              type="date"
              value={activeWorkingDate}
              max={todayStr}
              data-ignore-dirty="true"
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                if (val > todayStr) setActiveWorkingDate(todayStr);
                else setActiveWorkingDate(val);
              }}
              className="bg-white border border-sky-300 text-slate-900 font-mono font-bold text-xs px-2 py-1 rounded-lg outline-none focus:border-[#0284C7] cursor-pointer"
              title="Select Master Working Date for entire MY PUMP ERP"
            />
            <span className="text-[11px] font-bold text-[#0B2545] font-mono px-2 py-0.5 rounded-lg bg-white border border-sky-200">
              Active Register Date: {formatDateDDMMYYYY(activeWorkingDate)}
            </span>
            {isHistoricalView && (
              <>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold uppercase tracking-wider">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                  Backdated Entry Mode
                </span>
                <button
                  type="button"
                  onClick={goToToday}
                  className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white cursor-pointer transition-colors"
                >
                  Today
                </button>
              </>
            )}
          </div>
        </div>

        {/* Global Controls & Cash Calculator Button */}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button"
            onClick={(e) => {
              if (e && e.preventDefault) e.preventDefault();
              if (e && e.stopPropagation) e.stopPropagation();
              try {
                setCalcDenoms({
                  n500: denominations?.n500 || 0,
                  n200: denominations?.n200 || 0,
                  n100: denominations?.n100 || 0,
                  n50: denominations?.n50 || 0,
                  n20: denominations?.n20 || 0,
                  n10: denominations?.n10 || 0,
                  n5: denominations?.n5 || 0,
                  coins: denominations?.coins || 0,
                });
                setIsCashCalcOpen(true);
              } catch (err) {
                console.error('Handled cash calc error:', err);
              }
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-sky-50 text-slate-800 border border-slate-300 text-xs font-semibold tracking-wide transition-all active:scale-95 cursor-pointer"
          >
            <Calculator className="w-3.5 h-3.5 text-emerald-600" />
            <span>Cash Denomination (Kupan)</span>
          </button>

          {hasUnsavedChanges && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-600 animate-pulse" />
              <span>Unsaved Changes •</span>
            </span>
          )}

          <button type="button"
            onClick={() => (commitAllChanges ? commitAllChanges() : handleSaveMasterShift())}
            className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white px-3.5 py-1.5 rounded-xl text-xs font-semibold shadow-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save (Ctrl+S)</span>
          </button>
        </div>
      </div>

      {/* SECTION A: NOZZLE METER READINGS & TANK DIP */}
      <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3">
        {/* Top Controls: 2-Card Responsive Grid (Tank Dips + Daily Fuel Rates) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch pb-3 border-b border-slate-200">
          
          {/* 1. LEFT CARD: TANK DIP INPUTS (6 Columns) */}
          <div className="lg:col-span-6 bg-white border border-sky-200/80 rounded-2xl overflow-hidden flex flex-col justify-between shadow-sm">
            <div className="card-header-dark bg-[#0B2545] px-3 py-2 flex items-center justify-between gap-2">
              <h4 className="text-[13px] font-bold text-white tracking-wide flex items-center gap-1.5">
                <Database className="w-4 h-4 text-[#38BDF8]" /> Underground Tanks
              </h4>
              <button
                type="button"
                onClick={() => setIsTanksSetupOpen(true)}
                className="flex items-center gap-1.5 bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/30 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer active:scale-95"
                title="Configure station underground tanks, oil company & KL capacity"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Tanks Set Up</span>
              </button>
            </div>

            <div className="p-2.5 space-y-2.5">
            {activeTankList.length === 0 ? (
              <div className="border border-dashed border-sky-300 bg-[#F0F9FF] rounded-xl p-5 text-center space-y-1.5">
                <p className="text-xs font-bold text-slate-800">No underground tanks configured</p>
                <p className="text-[11px] text-slate-600">
                  Click <strong>&quot;Tanks Set Up&quot;</strong> above to add Tank 1, Tank 2, and set oil company capacities.
                </p>
              </div>
            ) : (
            <div className={`grid grid-cols-1 sm:grid-cols-2 ${activeTankList.length === 2 ? 'md:grid-cols-2' : 'md:grid-cols-3'} gap-2`}>
              {activeTankList.map((tank, idx) => {
                const badgeStyles = getTankBadgeStyles(tank.fuelProduct);
                const capTag = formatTankCapacityTag(tank);
                const cmVal = getTankDipValue(tank, idx, 'dipCm');
                const litVal = getTankDipValue(tank, idx, 'dipLiters');

                return (
                  <div key={tank.id || idx} className="flex flex-col space-y-1.5 bg-white border border-slate-200 p-2.5 rounded-xl shadow-xs">
                    <div className="flex items-center justify-between gap-1">
                      <span className={`${badgeStyles.productPill} font-semibold rounded-full px-2 py-0.5 text-[11px] inline-flex items-center justify-center truncate`}>
                        {tank.fuelProduct}
                      </span>
                      <span className={`${badgeStyles.tankBadge} font-bold px-2 py-0.5 rounded-lg text-[11px] shadow-xs shrink-0`}>
                        Tank {idx + 1}
                      </span>
                    </div>

                    {capTag && (
                      <div className="flex items-center justify-between text-[10px] font-mono font-semibold text-slate-600 bg-slate-50 border border-slate-200/80 rounded-md px-2 py-0.5">
                        <span>{capTag}</span>
                        <span>{(tank.capacityLitres || 0).toLocaleString('en-IN')} L</span>
                      </div>
                    )}

                    <div>
                      <label className="text-[10px] font-semibold text-slate-700 uppercase tracking-wider block mb-0.5">Dip Level (cm)</label>
                      <NumericInput
                        value={cmVal}
                        onChange={(val) => handleTankDipChange(tank, idx, 'dipCm', val)}
                        className="w-full bg-white text-slate-900 border border-slate-300 font-bold focus:ring-2 focus:ring-sky-500 rounded-lg text-xs px-2 py-1 text-right font-mono outline-none transition-all tabular-nums"
                        placeholder="cm"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-0.5">
                        <label className="text-[10px] font-semibold text-slate-700 uppercase tracking-wider">Volume (Litres)</label>
                        <span className="text-[9px] text-slate-500 font-mono font-medium">Manual Litres</span>
                      </div>
                      <div className="relative flex items-center">
                        <NumericInput
                          value={litVal !== undefined && litVal !== null ? litVal : ''}
                          onChange={(val) => handleTankDipChange(tank, idx, 'dipLiters', val)}
                          className="w-full bg-white text-emerald-700 font-bold border border-slate-300 focus:ring-2 focus:ring-sky-500 rounded-lg text-xs px-2 py-1 pr-6 text-right font-mono outline-none transition-all tabular-nums"
                          placeholder="Litres"
                        />
                        <span className="absolute right-2 text-[10px] font-bold text-slate-600 pointer-events-none">L</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            )}

            {/* Real-Time Nozzle Sales Volume Aggregation Sub-Bar */}
            <div className="pt-2 border-t border-slate-200">
              <div className="text-[10px] font-bold uppercase text-slate-700 tracking-wider mb-1 flex items-center justify-between">
                <span>Shift Dispensed Volume (Active Nozzles):</span>
                <span className="text-[9px] font-mono text-slate-600 font-medium">Live Dispensed</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-xs">
                {/* Petrol Sold (Light Green) */}
                <div className="bg-emerald-50 border border-emerald-300 p-1.5 rounded-lg flex flex-col justify-between">
                  <span className="text-[10px] font-bold text-emerald-800">MS Petrol</span>
                  <span className="text-[12px] font-bold font-mono text-slate-950 tabular-nums">
                    {nozzleTotals.petrolLitres.toLocaleString('en-IN', { minimumFractionDigits: 2 })} L
                  </span>
                </div>

                {/* Diesel Sold (Blue) */}
                <div className="bg-sky-50 border border-sky-300 p-1.5 rounded-lg flex flex-col justify-between">
                  <span className="text-[10px] font-bold text-[#0284C7]">HSD Diesel</span>
                  <span className="text-[12px] font-bold font-mono text-slate-950 tabular-nums">
                    {nozzleTotals.dieselLitres.toLocaleString('en-IN', { minimumFractionDigits: 2 })} L
                  </span>
                </div>

                {/* Speed Sold (Dark Green) */}
                <div className="bg-green-100 border border-green-700 p-1.5 rounded-lg flex flex-col justify-between">
                  <span className="text-[10px] font-bold text-[#14532D]">Speed Petrol</span>
                  <span className="text-[12px] font-bold font-mono text-green-950 tabular-nums">
                    {nozzleTotals.speedLitres.toLocaleString('en-IN', { minimumFractionDigits: 2 })} L
                  </span>
                </div>

                {/* CNG Sold (Orange) */}
                <div className="bg-orange-50 border border-orange-300 p-1.5 rounded-lg flex flex-col justify-between">
                  <span className="text-[10px] font-bold text-[#EA580C]">CNG Total</span>
                  <span className="text-[12px] font-bold font-mono text-slate-950 tabular-nums">
                    {totalCngKgCombined.toLocaleString('en-IN', { minimumFractionDigits: 2 })} Kg
                  </span>
                </div>
              </div>
            </div>
            </div>
          </div>

          {/* 2. RIGHT CARD: DAILY FUEL RATES (6 Columns) */}
          <div className="lg:col-span-6 bg-white border border-sky-200/80 rounded-2xl overflow-hidden flex flex-col justify-between shadow-sm">
            <div className="card-header-dark bg-[#0B2545] px-3 py-2 flex items-center justify-between">
              <h4 className="text-[13px] font-bold text-white tracking-wide flex items-center gap-1.5">
                <Fuel className="w-4 h-4 text-[#38BDF8]" />
                <span>Current Fuel Rates (₹/Ltr)</span>
              </h4>
              <span className="text-[11px] font-medium text-[#BAE6FD] font-mono">Daily Price Master</span>
            </div>

            <div className="p-2.5 flex-1 flex flex-col justify-between space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              {/* MS Petrol Rate */}
              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl text-slate-900 font-medium">
                <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold rounded-full px-2.5 py-0.5 text-[11px] inline-flex items-center justify-center">MS Petrol</span>
                <div className="flex items-center gap-1">
                  <span className="text-slate-600 text-xs font-mono font-bold">₹</span>
                  <NumericInput
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={rates['Motor Spirit (Petrol)'] !== undefined ? rates['Motor Spirit (Petrol)'] : 0}
                    onChange={(val) => handleRateChange('Motor Spirit (Petrol)', val)}
                    onBlur={() => handleRateBlur('Motor Spirit (Petrol)')}
                    className="w-16 bg-white text-slate-900 border border-slate-300 font-bold text-xs px-1.5 py-0.5 rounded text-right font-mono outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* HSD Diesel Rate */}
              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl text-slate-900 font-medium">
                <span className="bg-sky-50 text-sky-700 border border-sky-200 font-semibold rounded-full px-2.5 py-0.5 text-[11px] inline-flex items-center justify-center">HSD Diesel</span>
                <div className="flex items-center gap-1">
                  <span className="text-slate-600 text-xs font-mono font-bold">₹</span>
                  <NumericInput
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={rates['High Speed Diesel'] !== undefined ? rates['High Speed Diesel'] : 0}
                    onChange={(val) => handleRateChange('High Speed Diesel', val)}
                    onBlur={() => handleRateBlur('High Speed Diesel')}
                    className="w-16 bg-white text-slate-900 border border-slate-300 font-bold text-xs px-1.5 py-0.5 rounded text-right font-mono outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* Speed Rate */}
              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl text-slate-900 font-medium">
                <span className="bg-blue-50 text-blue-800 border border-blue-200 font-semibold rounded-full px-2.5 py-0.5 text-[11px] inline-flex items-center justify-center">XP Speed</span>
                <div className="flex items-center gap-1">
                  <span className="text-slate-600 text-xs font-mono font-bold">₹</span>
                  <NumericInput
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={(rates['Speed Petrol'] !== undefined && rates['Speed Petrol'] !== '') ? rates['Speed Petrol'] : (rates['XP Premium Petrol'] !== undefined ? rates['XP Premium Petrol'] : 0)}
                    onChange={(val) => handleRateChange('Speed Petrol', val)}
                    onBlur={() => handleRateBlur('Speed Petrol')}
                    className="w-16 bg-white text-slate-900 border border-slate-300 font-bold text-xs px-1.5 py-0.5 rounded text-right font-mono outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* CNG Rate */}
              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl text-slate-900 font-medium">
                <span className="bg-cyan-50 text-cyan-800 border border-cyan-200 font-semibold rounded-full px-2.5 py-0.5 text-[11px] inline-flex items-center justify-center">CNG (/kg)</span>
                <div className="flex items-center gap-1">
                  <span className="text-slate-600 text-xs font-mono font-bold">₹</span>
                  <NumericInput
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={rates['CNG'] !== undefined ? rates['CNG'] : 0}
                    onChange={(val) => handleRateChange('CNG', val)}
                    onBlur={() => handleRateBlur('CNG')}
                    className="w-16 bg-white text-slate-900 border border-slate-300 font-bold text-xs px-1.5 py-0.5 rounded text-right font-mono outline-none tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Apply Rates Button */}
            <button type="button"
              onClick={handleApplyGlobalRates}
              className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white px-3 py-2 rounded-xl text-xs font-semibold shadow-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer w-full mt-1"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Apply Rates to Active Nozzles</span>
            </button>
            </div>
          </div>
        </div>

        {/* Section Title & Action Buttons Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 pb-2.5">
          <h3 className="text-[13px] font-semibold text-[#0B192C] tracking-wide flex items-center gap-2">
            <Fuel className="w-4 h-4 text-[#0284C7]" />
            <span>Daily Shift Entry (Fuel grid) - {activeMpdIds.length} MPDs | {nozzles.length} Nozzles</span>
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            {activeMpdIds.length < 24 && (
              <button type="button"
                onClick={handleAddMpd}
                className="bg-white hover:bg-sky-50 text-[#0B192C] border border-sky-200 text-xs font-semibold px-3 py-1.5 rounded-xl shadow-xs active:scale-95 transition-all flex items-center cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 mr-1 text-[#0284C7]" />
                <span>Add MPD</span>
              </button>
            )}
          </div>
        </div>

        {/* MPD Cards List */}
        <div className="space-y-3">
          {activeMpdIds.map((mpdId) => {
            const mpdNozzles = nozzles.filter((n, idx) => getMpdIdForNozzle(n, idx) === mpdId);
            const mpdTotals = getMpdTotals(mpdNozzles);
            const mpdTitle = getMpdTitle(mpdId);

            return (
              <div key={mpdId} className="bg-white border border-sky-200/80 rounded-2xl p-2.5 space-y-2 shadow-xs">
                {/* MPD Card Header */}
                <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Fuel className="w-4 h-4 text-[#38BDF8]" />
                    <h4 className="text-[12px] font-bold text-white uppercase tracking-wide">
                      {mpdTitle}
                    </h4>
                    <span className="bg-[#0284C7] text-white border border-sky-400/40 text-[10px] font-bold px-2.5 py-0.5 rounded-full shadow-2xs">
                      {mpdNozzles.length} Nozzles
                    </span>
                    <button
                      type="button"
                      onClick={(e) => handleReloadMpdFromPreviousDay(mpdId, e)}
                      className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/30 text-[11px] font-semibold transition-all active:scale-95 cursor-pointer"
                      title="Reload this MPD's nozzles & opening meters from previous day (D-1)"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Reload</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button type="button"
                      onClick={(e) => handleAddNozzleToMpd(mpdId, e)}
                      className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white text-xs font-semibold px-2.5 py-1 rounded-xl transition-all active:scale-95 flex items-center cursor-pointer shadow-2xs"
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" />
                      <span>Add Nozzle</span>
                    </button>
                    <button type="button"
                      onClick={(e) => handleDeleteMpd(mpdId, e)}
                      className="p-1 rounded-md bg-rose-600/20 border border-rose-500/40 text-rose-300 hover:bg-rose-600/40 transition-all cursor-pointer"
                      title={`Delete ${mpdTitle}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* MPD Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800">
                        <th className="text-[11px] font-bold text-slate-700 dark:text-slate-400 uppercase tracking-wider py-1.5 px-2 text-center bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 w-24">NOZZLE ID</th>
                        <th className="text-[11px] font-bold text-slate-700 dark:text-slate-400 uppercase tracking-wider py-1.5 px-2.5 text-left bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">FUEL PRODUCT</th>
                        <th className="text-[11px] font-bold text-slate-700 dark:text-slate-400 uppercase tracking-wider py-1.5 px-2 text-right bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">OPENING</th>
                        <th className="text-[11px] font-bold text-slate-700 dark:text-slate-400 uppercase tracking-wider py-1.5 px-2 text-right bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">CLOSING</th>
                        <th className="text-[11px] font-bold text-blue-700 dark:text-blue-400 uppercase tracking-wider py-1.5 px-2 text-right bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">SALES (L)</th>
                        <th className="text-[11px] font-bold text-slate-700 dark:text-slate-400 uppercase tracking-wider py-1.5 px-2 text-right bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 w-24">RATE (₹)</th>
                        <th className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider py-1.5 px-2.5 text-right bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">TOTAL (₹)</th>
                        <th className="text-[11px] font-bold text-slate-700 dark:text-slate-400 uppercase tracking-wider py-1.5 px-2 text-center bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 w-12">ACTION</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#1b2537]">
                      {mpdNozzles.map((n) => {
                        const realIdx = nozzles.indexOf(n);
                        return (
                          <tr key={n._localId || n.id || (n.nozzleId + '_' + realIdx)} className="bg-white dark:bg-[#121927] hover:bg-slate-50 dark:hover:bg-[#172033] transition-colors">
                            <td className="p-1.5 text-center">
                              <input
                                type="text"
                                value={String(n.nozzleId || '').replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '').trim()}
                                onChange={(e) => handleNozzleChange(realIdx, 'nozzleId', e.target.value)}
                                className="w-20 bg-white dark:bg-[#172033] border border-slate-300 dark:border-[#23304a] text-blue-700 dark:text-blue-400 font-mono font-bold text-xs px-1.5 py-1 rounded text-center outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            </td>
                            <td className="p-1.5">
                              <select
                                value={getNormalizedProductName(n.productName)}
                                onChange={(e) => handleNozzleChange(realIdx, 'productName', e.target.value)}
                                className="w-full bg-white dark:bg-[#172033] border border-slate-300 dark:border-[#23304a] text-slate-900 dark:text-slate-100 text-xs px-2 py-1 rounded outline-none cursor-pointer font-medium focus:ring-2 focus:ring-blue-500"
                              >
                                {FUEL_PRODUCTS.map(prod => (
                                  <option key={prod.id} value={prod.fullName} className="bg-white dark:bg-[#121927] text-slate-900 dark:text-slate-100">
                                    {prod.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-1.5 text-right">
                              <NumericInput
                                step="0.1"
                                value={n.openingReading}
                                onChange={(val) => handleNozzleChange(realIdx, 'openingReading', val)}
                                className="w-24 bg-white dark:bg-[#172033] border border-slate-300 dark:border-[#23304a] focus:border-blue-500 focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-slate-100 text-xs px-2 py-1 rounded text-right font-mono font-bold outline-none tabular-nums"
                              />
                            </td>
                            <td className="p-1.5 text-right">
                              <NumericInput
                                step="0.1"
                                value={n.closingReading}
                                onChange={(val) => handleNozzleChange(realIdx, 'closingReading', val)}
                                className="w-24 bg-white dark:bg-[#172033] border border-slate-300 dark:border-[#23304a] focus:border-blue-500 focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-slate-100 text-xs px-2 py-1 rounded text-right font-mono font-bold outline-none tabular-nums"
                              />
                            </td>
                            <td className="p-1.5 text-right font-mono font-bold text-xs text-blue-700 dark:text-blue-400 tabular-nums">
                              {(n.salesLitres || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td className="p-1.5 text-right">
                              <NumericInput
                                step="0.01"
                                value={n.rate}
                                onChange={(val) => handleNozzleChange(realIdx, 'rate', val)}
                                className="w-20 bg-white dark:bg-[#172033] border border-slate-300 dark:border-[#23304a] focus:border-amber-500 focus:ring-2 focus:ring-amber-500 text-amber-700 dark:text-amber-400 font-bold text-xs px-1.5 py-1 rounded text-right font-mono outline-none tabular-nums"
                              />
                            </td>
                            <td className="p-1.5 text-right font-mono font-bold text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                              ₹{(n.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td className="p-1.5 text-center">
                              <button type="button"
                                onClick={(e) => handleDeleteNozzle(n, realIdx, e)}
                                className="p-1 rounded bg-rose-950/40 border border-rose-800/40 text-rose-400 hover:bg-rose-900/60 transition-all cursor-pointer"
                                title="Delete Nozzle"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* MPD Card Machine-Wise Sub-Footer */}
                <div className="bg-slate-50 dark:bg-[#121927] border border-slate-200 dark:border-[#1e293b] px-3 py-1.5 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-emerald-800 dark:text-emerald-400 font-bold">
                      MS: <span className="font-bold text-slate-900 dark:text-slate-100">{mpdTotals.petrolLitres.toFixed(2)} L</span> <span className="text-slate-600 dark:text-slate-400 font-normal">(₹{mpdTotals.petrolAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })})</span>
                    </span>
                    <span className="text-amber-800 dark:text-amber-400 font-bold">
                      HSD: <span className="font-bold text-slate-900 dark:text-slate-100">{mpdTotals.dieselLitres.toFixed(2)} L</span> <span className="text-slate-600 dark:text-slate-400 font-normal">(₹{mpdTotals.dieselAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })})</span>
                    </span>
                    <span className="text-purple-800 dark:text-purple-400 font-bold">
                      Speed: <span className="font-bold text-slate-900 dark:text-slate-100">{mpdTotals.speedLitres.toFixed(2)} L</span> <span className="text-slate-600 dark:text-slate-400 font-normal">(₹{mpdTotals.speedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })})</span>
                    </span>
                    <span className="text-sky-800 dark:text-blue-400 font-bold">
                      CNG: <span className="font-bold text-slate-900 dark:text-slate-100">{mpdTotals.cngKg.toFixed(2)} Kg</span> <span className="text-slate-600 dark:text-slate-400 font-normal">(₹{mpdTotals.cngAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })})</span>
                    </span>
                  </div>
                  <div className="bg-white dark:bg-[#172033] border border-slate-300 dark:border-[#23304a] text-emerald-700 dark:text-emerald-400 font-mono font-bold px-2.5 py-1 rounded text-xs">
                    MPD Total: ₹{mpdTotals.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Station Grand Summary (Full Section A Footer) */}
        <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl space-y-2 mt-2.5">
          <div className="flex items-center justify-between">
            <h4 className="text-[12px] font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
              <IndianRupee className="w-3.5 h-3.5 text-emerald-700" /> Fuel Product Sales Rakam Summary
            </h4>
            <span className="text-[11px] font-semibold text-slate-700 font-mono">
              Total Volume: {totalFuelSalesLitres.toLocaleString('en-IN', { minimumFractionDigits: 2 })} L
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2">
            {/* Petrol Sale Rakam */}
            <div className="bg-white border border-slate-200 p-2 rounded-lg">
              <div className="text-[10px] font-bold text-emerald-700 uppercase tracking-wide">MS Petrol Rakam</div>
              <div className="text-[13px] font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                ₹{nozzleTotals.petrolAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </div>
            </div>

            {/* Diesel Sale Rakam */}
            <div className="bg-white border border-slate-200 p-2 rounded-lg">
              <div className="text-[10px] font-bold text-[#0284C7] uppercase tracking-wide">HSD Diesel Rakam</div>
              <div className="text-[13px] font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                ₹{nozzleTotals.dieselAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </div>
            </div>

            {/* Speed Sale Rakam */}
            <div className="bg-white border border-slate-200 p-2 rounded-lg">
              <div className="text-[10px] font-bold text-[#1E3A8A] uppercase tracking-wide">Speed Petrol Rakam</div>
              <div className="text-[13px] font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                ₹{nozzleTotals.speedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </div>
            </div>

            {/* CNG Sale Rakam */}
            <div className="bg-white border border-slate-200 p-2 rounded-lg">
              <div className="text-[10px] font-bold text-cyan-800 uppercase tracking-wide">CNG Sale Rakam</div>
              <div className="text-[13px] font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                ₹{totalCngAmtCombined.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </div>
            </div>

            {/* Grand Total Revenue */}
            <div className="bg-[#F0F9FF] border border-sky-200 p-2 rounded-lg flex flex-col justify-between">
              <div className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider">Total Fuel Revenue</div>
              <div className="text-[13px] font-bold font-mono tabular-nums mt-0.5 text-emerald-700 flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-600 inline-block animate-pulse"></span>
                ₹{totalFuelSalesAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION B: TANKS & INVENTORY */}
      <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3">
        <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Droplet className="w-4 h-4 text-[#38BDF8]" />
            <h3 className="text-[13px] font-bold text-white tracking-wide">
              Lubricants Matrix (Inventory Sales)
            </h3>
          </div>
          <div>
            <button type="button"
              onClick={handleAddLubricantRow}
              disabled={activeLubricantOptions.length === 0}
              title={activeLubricantOptions.length === 0 ? 'Add products in the Lubricants tab first' : 'Add Lubricant Sale Row'}
              className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white text-xs font-semibold px-3 py-1.5 rounded-xl shadow-sm active:scale-95 transition-all flex items-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              <span>+ Add Lubricant</span>
            </button>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#163A63]">
                  <th className="text-[11px] font-bold text-white uppercase tracking-wider py-1.5 px-2.5 text-left bg-[#0B2545]">PRODUCT NAME</th>
                  <th className="text-[11px] font-bold text-[#38BDF8] uppercase tracking-wider py-1.5 px-2 text-right bg-[#0B2545] w-28">VOLUME (L)</th>
                  <th className="text-[11px] font-bold text-[#7DD3FC] uppercase tracking-wider py-1.5 px-2 text-right bg-[#0B2545] w-24">SOLD QTY</th>
                  <th className="text-[11px] font-bold text-white uppercase tracking-wider py-1.5 px-2 text-right bg-[#0B2545] w-24">UNIT PRICE (₹)</th>
                  <th className="text-[11px] font-bold text-emerald-300 uppercase tracking-wider py-1.5 px-2.5 text-right bg-[#0B2545] w-32">TOTAL SALE (₹)</th>
                  <th className="text-[11px] font-bold text-white uppercase tracking-wider py-1.5 px-2 text-center bg-[#0B2545] w-12">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {lubricants.length === 0 ? (
                  <tr className="bg-white">
                    <td colSpan={6} className="p-4 text-center text-xs text-slate-500 font-medium">
                      {activeLubricantOptions.length === 0
                        ? 'No products in Lubricants module. Add products in the Lubricants tab first.'
                        : 'No lubricant sales added for this shift yet. Click "+ Add Lubricant" to record a sale.'}
                    </td>
                  </tr>
                ) : (
                  lubricants.map((l, idx) => {
                    const total = calculateLubricantRowTotal(l);
                    const hasMatchingProduct = Boolean(l.productName && activeLubricantOptions.some(opt => opt.name === l.productName));
                    const selectValue = hasMatchingProduct ? l.productName : (getFirstValidLubricant(idx) || '');
                    return (
                      <tr key={l.id || l.syncId || `lube-${idx}`} className="bg-white hover:bg-sky-50/40 transition-colors">
                        <td className="p-1.5">
                          <select
                            value={selectValue}
                            onChange={(e) => updateLubricantItem(idx, 'productName', e.target.value)}
                            className="w-full bg-white border border-slate-300 rounded px-2.5 py-1 text-xs text-slate-900 font-semibold outline-none cursor-pointer"
                          >
                            {activeLubricantOptions.length === 0 ? (
                              <option value="" disabled className="bg-white text-slate-400">
                                No products in Lubricants module yet
                              </option>
                            ) : (
                              activeLubricantOptions.map((opt) => (
                                <option key={opt.id || opt.name} value={opt.name} className="bg-white text-slate-900">
                                  {opt.name} ({opt.volume}L)
                                </option>
                              ))
                            )}
                          </select>
                        </td>
                      <td className="p-1.5 text-right">
                        <NumericInput
                          step="0.001"
                          value={
                            l.litreVolume !== undefined && l.litreVolume !== null && l.litreVolume !== '' && !isNaN(parseFloat(l.litreVolume))
                              ? l.litreVolume
                              : l.volume !== undefined && l.volume !== null && l.volume !== '' && !isNaN(parseFloat(l.volume))
                              ? l.volume
                              : 0
                          }
                          onChange={(val) => updateLubricantItem(idx, 'litreVolume', val)}
                          className="w-24 bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-1 focus:ring-[#0284C7] text-slate-900 font-semibold text-xs px-2 py-1 rounded text-right font-mono outline-none tabular-nums"
                        />
                      </td>
                      <td className="p-1.5 text-right">
                        <NumericInput
                          value={l.soldQty ?? l.soldCount ?? 0}
                          onChange={(val) => updateLubricantItem(idx, 'soldQty', val)}
                          className="w-20 bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-1 focus:ring-[#0284C7] text-slate-900 text-xs px-2 py-1 rounded text-right font-mono outline-none tabular-nums font-bold"
                        />
                      </td>
                      <td className="p-1.5 text-right">
                        <NumericInput
                          step="0.01"
                          value={l.unitPrice ?? l.rate ?? 0}
                          onChange={(val) => updateLubricantItem(idx, 'unitPrice', val)}
                          className="w-20 bg-white border border-slate-300 focus:border-[#0284C7] focus:ring-1 focus:ring-[#0284C7] text-slate-900 font-semibold text-xs px-2 py-1 rounded text-right font-mono outline-none tabular-nums"
                        />
                      </td>
                      <td className="p-1.5 text-right font-mono font-bold text-xs text-emerald-700 tabular-nums">
                        ₹{total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="p-1.5 text-center">
                        <button type="button"
                          onClick={(e) => handleDeleteLubricantRow(idx, e)}
                          className="p-1 rounded bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-all cursor-pointer"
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

        {/* Section B Footer: 3 Aggregated Totals Summary Bar */}
        <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl flex flex-wrap items-center justify-between gap-2.5 text-xs font-mono">
          <div className="flex items-center gap-2">
            <Droplet className="w-3.5 h-3.5 text-[#0284C7]" />
            <span className="text-slate-900 uppercase font-bold text-[11px] tracking-wider">Lubricants Summary</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* 1. Total Litres / Volume */}
            <div className="bg-white border border-slate-200 px-2.5 py-1 rounded-lg flex items-center gap-1.5">
              <span className="text-slate-700 font-semibold text-[10px] uppercase">Dispensed Vol:</span>
              <span className="text-slate-900 font-mono font-bold text-xs tabular-nums">
                {sumOfTotalVolume.toLocaleString('en-IN', { minimumFractionDigits: 2 })} L
              </span>
            </div>

            {/* 2. Total Sold Qty */}
            <div className="bg-white border border-slate-200 px-2.5 py-1 rounded-lg flex items-center gap-1.5">
              <span className="text-slate-700 font-semibold text-[10px] uppercase">Sold Qty:</span>
              <span className="text-[#0284C7] font-mono font-bold text-xs tabular-nums">
                {sumOfSoldQty.toLocaleString()} Pcs
              </span>
            </div>

            {/* 3. Total Sell Amount (Rakam) */}
            <div className="bg-[#F0F9FF] border border-sky-200 px-3 py-1 rounded-lg flex items-center gap-2 text-emerald-700 font-bold">
              <span className="text-[10px] uppercase tracking-wider text-slate-900">Total Sale Rakam:</span>
              <span className="text-emerald-700 font-mono font-bold text-xs md:text-sm tabular-nums">
                ₹{grandTotalSellAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ROW 1 GRID: SECTION C (CREDITERS) & SECTION D (OTHER INCOME) SIDE-BY-SIDE */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        {/* 3. SECTION C: CREDITERS */}
        <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3 h-full flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <IndianRupee className="w-4 h-4 text-[#38BDF8]" />
                <h3 className="text-[13px] font-bold text-white tracking-wide">
                  Creditors (Jama Recovery)
                </h3>
              </div>
              <div>
                <button type="button"
                  onClick={handleAddJamaRow}
                  className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white text-xs font-semibold px-2.5 py-1 rounded-xl shadow-sm active:scale-95 transition-all flex items-center cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  <span>+ Add</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-12 gap-2 text-[10px] font-bold uppercase text-slate-700 pb-1 px-1">
              <div className="col-span-4">CREDITOR / PARTY</div>
              <div className="col-span-4">PAYMENT MODE</div>
              <div className="col-span-3 text-right">AMOUNT (₹)</div>
              <div className="col-span-1 text-center">ACTION</div>
            </div>

            <div className="space-y-1.5">
              {(Array.isArray(jamaEntries) ? jamaEntries : []).map((j, idx) => {
                const rowKey = j?.id ?? j?.syncId ?? null;
                const matchedParty = activePartiesList.find(
                  (c) =>
                    (j?.customerId !== undefined && j?.customerId !== null && j?.customerId !== '' && String(c.id) === String(j.customerId)) ||
                    (j?.customerName && String(c.name || '').trim().toLowerCase() === String(j.customerName).trim().toLowerCase())
                );
                const selectPartyVal = matchedParty
                  ? String(matchedParty.id ?? matchedParty.name)
                  : String(j?.customerId || j?.customerName || '');

                return (
                <div key={rowKey ?? `jama-${idx}`} className="p-2 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-12 gap-2 text-xs items-center">
                  <div className="col-span-4">
                    <select
                      value={selectPartyVal}
                      onChange={(e) => {
                        const selectedVal = e.target.value;
                        const cust = activePartiesList.find(
                          c => String(c.id ?? c.name) === String(selectedVal) || String(c.name || '').trim().toLowerCase() === String(selectedVal).trim().toLowerCase()
                        );
                        updateJamaRow(rowKey, idx, {
                          customerId: cust ? cust.id : selectedVal,
                          customerName: cust ? cust.name : selectedVal
                        });
                      }}
                      className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 font-semibold text-xs outline-none truncate cursor-pointer"
                    >
                      <option value="" disabled className="bg-white text-slate-900">Select Party Name...</option>
                      {!matchedParty && j?.customerName && (
                        <option value={selectPartyVal} className="bg-white text-slate-900">
                          {j.customerName}
                        </option>
                      )}
                      {activePartiesList.map(cust => (
                        <option key={cust.id || cust.name} value={String(cust.id ?? cust.name)} className="bg-white text-slate-900">
                          {cust.name} {cust.village ? `(${cust.village})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-4">
                    <select
                      value={j?.paymentMode || 'Cash'}
                      onChange={(e) => {
                        updateJamaRow(rowKey, idx, { paymentMode: e.target.value });
                      }}
                      className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 font-semibold text-xs outline-none cursor-pointer"
                    >
                      <option value="Cash" className="bg-white text-slate-900">Cash In Hand</option>
                      <option value="Cheque" className="bg-white text-slate-900">Cheque Deposit</option>
                      <option value="UPI" className="bg-white text-slate-900">UPI Transfer</option>
                    </select>
                  </div>
                  <div className="col-span-3">
                    <NumericInput
                      placeholder="₹ 0.00"
                      value={j?.amount ?? ''}
                      onChange={(val) => {
                        updateJamaRow(rowKey, idx, { amount: val === '' ? '' : val });
                      }}
                      onBlur={() => {
                        const rawAmt = j?.amount;
                        if (rawAmt === '' || rawAmt === null || rawAmt === undefined) return;
                        const numAmt = parseFloat(rawAmt);
                        updateJamaRow(rowKey, idx, { amount: Number.isFinite(numAmt) ? numAmt : 0 });
                      }}
                      className="w-full bg-white border border-slate-300 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500 rounded px-2 py-1 font-mono text-xs font-bold text-emerald-700 outline-none text-right tabular-nums"
                    />
                  </div>
                  <div className="col-span-1 text-center">
                    <button type="button"
                      onClick={(e) => handleDeleteJamaRow(rowKey, idx, e)}
                      className="p-1 rounded bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-all cursor-pointer"
                      title="Remove Crediter Entry"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          </div>

          {/* Section C Footer Summary */}
          <div className="bg-[#F0F9FF] border border-sky-200 p-2 rounded-lg mt-2.5 flex items-center justify-between gap-2 text-xs font-mono">
            <div className="flex items-center gap-1.5">
              <IndianRupee className="w-3.5 h-3.5 text-emerald-700" />
              <span className="text-slate-900 font-bold uppercase text-[10px] tracking-wider">Creditor Total:</span>
            </div>
            <div className="text-emerald-700 font-mono font-bold text-xs md:text-sm tabular-nums">
              ₹{totalJamaRecovered.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
          </div>
        </div>

        {/* 4. SECTION D: OTHER INCOME */}
        <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3 h-full flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-[#38BDF8]" />
                <h3 className="text-[13px] font-bold text-white tracking-wide">
                  Other Income
                </h3>
              </div>
              <div>
                <button type="button"
                  onClick={handleAddOtherIncomeRow}
                  className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white text-xs font-semibold px-2.5 py-1 rounded-xl shadow-sm active:scale-95 transition-all flex items-center cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  <span>+ Add</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-12 gap-2 text-[10px] font-bold uppercase text-slate-700 pb-1 px-1">
              <div className="col-span-4">SOURCE / CATEGORY</div>
              <div className="col-span-4">DESCRIPTION / REMARKS</div>
              <div className="col-span-3 text-right">AMOUNT (₹)</div>
              <div className="col-span-1 text-center">ACTION</div>
            </div>

            <div className="space-y-1.5">
              {otherIncomeEntries.map((i, idx) => {
                const partyList = staffHisabAccountsList;
                const currentCategory = i.category || i.partyName || 'Other Income';
                const activeParty = currentCategory === 'Other Income'
                  ? null
                  : (partyList.find(p => (i.staffId && p.staffId === i.staffId) || p.id === i.accountId || p.name === currentCategory) || null);

                return (
                  <div key={i.id || `inc-${idx}`} className="p-2 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-12 gap-2 text-xs items-center">
                    <div className="col-span-4">
                      <select
                        value={currentCategory}
                        onChange={(e) => {
                          const val = e.target.value;
                          const isStandalone = val === 'Other Income';
                          const selectedAcc = isStandalone ? null : (partyList.find(p => p.name === val) || null);
                          const updated = [...otherIncomeEntries];
                          updated[idx] = {
                            ...updated[idx],
                            category: val,
                            partyName: val,
                            staffId: isStandalone ? null : (selectedAcc?.staffId || selectedAcc?.id || updated[idx]?.staffId || null),
                            accountId: isStandalone ? null : (selectedAcc?.id || updated[idx]?.accountId || null),
                            isStandaloneOtherIncome: isStandalone
                          };
                          setOtherIncomeEntries(updated);
                        }}
                        className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 text-xs outline-none cursor-pointer font-semibold"
                      >
                        <option value="Other Income" className="bg-white text-slate-900">
                          Other Income
                        </option>
                        {partyList.map(party => (
                          <option key={party.id || party.name} value={party.name} className="bg-white text-slate-900">
                            {party.name}
                          </option>
                        ))}
                        {currentCategory && currentCategory !== 'Other Income' && !partyList.some(p => p.name === currentCategory) && (
                          <option value={currentCategory} className="bg-white text-slate-900">{currentCategory}</option>
                        )}
                      </select>
                    </div>
                    <div className="col-span-4">
                      <input
                        type="text"
                        placeholder="Remarks / Description"
                        value={i.description || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          const updated = [...otherIncomeEntries];
                          updated[idx] = {
                            ...updated[idx],
                            category: updated[idx]?.category || currentCategory,
                            partyName: updated[idx]?.partyName || currentCategory,
                            accountId: updated[idx]?.accountId || activeParty?.id || null,
                            description: val
                          };
                          setOtherIncomeEntries(updated);
                        }}
                        className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 font-medium text-xs outline-none"
                      />
                    </div>
                    <div className="col-span-3">
                      <NumericInput
                        placeholder="₹ 0.00"
                        value={i.amount}
                        onChange={(val) => {
                          const numVal = parseFloat(val) || 0;
                          const updated = [...otherIncomeEntries];
                          updated[idx] = {
                            ...updated[idx],
                            category: updated[idx]?.category || currentCategory,
                            partyName: updated[idx]?.partyName || currentCategory,
                            staffId: currentCategory === 'Other Income' ? null : (updated[idx]?.staffId || activeParty?.staffId || activeParty?.id || null),
                            accountId: currentCategory === 'Other Income' ? null : (updated[idx]?.accountId || activeParty?.id || null),
                            amount: numVal
                          };
                          setOtherIncomeEntries(updated);
                        }}
                        className="w-full bg-white border border-slate-300 focus:border-teal-600 focus:ring-1 focus:ring-teal-500 rounded px-2 py-1 font-mono text-xs font-bold text-teal-700 outline-none text-right tabular-nums"
                      />
                    </div>
                    <div className="col-span-1 text-center">
                      <button type="button"
                        onClick={(e) => handleDeleteOtherIncomeRow(idx, e)}
                        className="p-1 rounded bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-all cursor-pointer"
                        title="Remove Income Entry"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section D Footer Summary */}
          <div className="bg-[#F0F9FF] border border-sky-200 p-2 rounded-lg mt-2.5 flex items-center justify-between gap-2 text-xs font-mono">
            <div className="flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-teal-700" />
              <span className="text-slate-900 font-bold uppercase text-[10px] tracking-wider">Other Income Total:</span>
            </div>
            <div className="text-teal-700 font-mono font-bold text-xs md:text-sm tabular-nums">
              ₹{totalOtherIncome.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
          </div>
        </div>
      </div>

      {/* 5. SECTION E: DEBITERS */}
      <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3" data-grid-container onKeyDown={handleSectionEKeyDown}>
        <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#38BDF8]" />
            <h3 className="text-[13px] font-bold text-white tracking-wide">
              Customer Debit Slips (Udhar Khata)
            </h3>
          </div>
          <div>
            <button type="button"
              onClick={handleAddDebitRow}
              className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white text-xs font-semibold px-2.5 py-1 rounded-xl shadow-sm active:scale-95 transition-all flex items-center cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              <span>+ Add Slip</span>
            </button>
          </div>
        </div>

        {/* Header Labels */}
        <div className="grid grid-cols-12 gap-2 text-[10px] font-bold uppercase tracking-wider text-white bg-[#0B2545] p-2 rounded-xl border border-[#163A63]">
          <div className="col-span-3 text-left pl-2 text-white">Customer Name</div>
          <div className="col-span-1 text-left text-white">Vehicle No</div>
          <div className="col-span-1 text-left text-white">Bill No</div>
          <div className="col-span-2 text-left text-[#38BDF8]">Bill Type</div>
          <div className="col-span-2 text-left text-white">Fuel / Product</div>
          <div className="col-span-1 text-right text-sky-300">Litres</div>
          <div className="col-span-1 text-right text-[#38BDF8]">Amount (₹)</div>
          <div className="col-span-1 text-center text-white">Action</div>
        </div>

        <div className="space-y-1.5">
          {debitEntries.map((d, idx) => (
            <div key={d.id || d.syncId || `debit-${idx}`} className="grid-row p-2 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-12 gap-2 text-xs items-center">
              {/* 1. Customer Name */}
              <div className="grid-cell col-span-3">
                <select
                  value={d.customerId || (activePartiesList.find(c => c.name === d.customerName)?.id || activePartiesList[0]?.id || 1)}
                  onChange={(e) => updateDebitEntry(idx, 'customer', e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 font-semibold text-xs outline-none truncate cursor-pointer"
                >
                  <option value="" disabled className="bg-white text-slate-900">Select Customer...</option>
                  {activePartiesList.map(cust => (
                    <option key={cust.id || cust.name} value={cust.id || cust.name} className="bg-white text-slate-900">
                      {cust.name} {cust.village ? `(${cust.village})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Vehicle No */}
              <div className="grid-cell col-span-1">
                <input
                  type="text"
                  placeholder="GJ-01"
                  value={d.vehicleNo || ''}
                  onChange={(e) => updateDebitEntry(idx, 'vehicleNo', e.target.value)}
                  className="w-full bg-white border border-slate-300 text-slate-900 font-semibold font-mono text-xs px-1.5 py-1 rounded uppercase outline-none"
                />
              </div>

              {/* 3. Bill No / Slip No */}
              <div className="grid-cell col-span-1">
                <input
                  type="text"
                  placeholder="Slip"
                  value={d.slipNo || d.billNo || ''}
                  onChange={(e) => updateDebitEntry(idx, 'slipNo', e.target.value)}
                  className="w-full bg-white border border-slate-300 text-slate-900 font-semibold font-mono text-xs px-1.5 py-1 rounded outline-none"
                />
              </div>

              {/* 4. Bill Type Selector */}
              <div className="grid-cell col-span-2">
                <select
                  value={d.billType || 'Debit Bill'}
                  onChange={(e) => updateDebitEntry(idx, 'billType', e.target.value)}
                  className="w-full bg-white border border-slate-300 text-slate-900 font-semibold text-xs px-2 py-1 rounded outline-none cursor-pointer"
                >
                  <option value="Debit Bill" className="bg-white text-slate-900">Debit Bill</option>
                  <option value="Local Bill" className="bg-white text-slate-900">Local Bill</option>
                </select>
              </div>

              {/* 5. Fuel / Product Selector */}
              <div className="grid-cell col-span-2">
                <select
                  value={normalizeFuelProduct(d.fuelProduct || d.fuelType)}
                  onChange={(e) => updateDebitEntry(idx, 'fuelProduct', e.target.value)}
                  className="w-full bg-white border border-slate-300 text-slate-900 font-semibold text-xs px-2 py-1 rounded outline-none cursor-pointer"
                >
                  <option value="HSD Diesel" className="bg-white text-slate-900">HSD (₹{(Number(rates['High Speed Diesel'] ?? 0) || 0).toFixed(2)})</option>
                  <option value="MS Petrol" className="bg-white text-slate-900">MS (₹{(Number(rates['Motor Spirit (Petrol)'] ?? 0) || 0).toFixed(2)})</option>
                  <option value="Speed Petrol" className="bg-white text-slate-900">XP Speed (₹{(Number(rates['Speed Petrol'] ?? rates['XP Premium Petrol'] ?? 0) || 0).toFixed(2)})</option>
                  <option value="CNG" className="bg-white text-slate-900">CNG (₹{(Number(rates['CNG'] ?? 0) || 0).toFixed(2)})</option>
                  <option value="Lubricants" className="bg-white text-slate-900">Lubricants</option>
                </select>
              </div>

              {/* 6. Litres */}
              <div className="grid-cell col-span-1">
                <NumericInput
                  placeholder="0.00"
                  value={d.litres}
                  onChange={(val) => updateDebitEntry(idx, 'litres', val)}
                  className="w-full bg-white border border-slate-300 focus:border-[#0284C7] rounded px-1.5 py-1 font-mono text-xs font-bold text-[#0284C7] outline-none text-right tabular-nums"
                />
              </div>

              {/* 7. Debit Amount (₹) */}
              <div className="grid-cell col-span-1">
                <NumericInput
                  placeholder="₹ 0.00"
                  value={d.amount}
                  onChange={(val) => updateDebitEntry(idx, 'amount', val)}
                  className="w-full bg-white border border-slate-300 focus:border-rose-500 rounded px-1.5 py-1 font-mono text-xs font-bold text-rose-700 outline-none text-right tabular-nums"
                />
              </div>

              {/* 8. Action */}
              <div className="grid-cell col-span-1 text-center">
                <button type="button"
                  onClick={(e) => handleDeleteDebitRow(idx, e)}
                  className="p-1 rounded bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-all cursor-pointer"
                  title="Remove Credit Entry"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Section E Real-time Dynamic Breakdown Summary Bar */}
        <div className="bg-slate-100/90 border border-slate-300 p-3 rounded-xl space-y-2.5 shadow-xs dark:bg-[#0e1420] dark:border-[#1b2537]">
          {/* Row 1: Product-wise Debit Litres */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-300/80 pb-2.5 dark:border-[#1b2537]">
            <div className="flex items-center gap-1.5 text-xs">
              <Fuel className="w-4 h-4 text-slate-800 dark:text-blue-400" />
              <span className="text-slate-900 font-sans font-bold uppercase text-[11px] tracking-wider dark:text-slate-300">
                Debit Fuel Volume:
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono">
              <span className="bg-amber-100 text-amber-950 border border-amber-400 font-bold px-3 py-1 rounded-lg text-xs font-mono shadow-xs dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700">
                Petrol Debit: {sectionETotals.msDebitLitres.toFixed(2)} L
              </span>
              <span className="bg-blue-100 text-blue-950 border border-blue-400 font-bold px-3 py-1 rounded-lg text-xs font-mono shadow-xs dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-700">
                Diesel Debit: {sectionETotals.hsdDebitLitres.toFixed(2)} L
              </span>
              <span className="bg-purple-100 text-purple-950 border border-purple-400 font-bold px-3 py-1 rounded-lg text-xs font-mono shadow-xs dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-700">
                Speed Debit: {sectionETotals.speedDebitLitres.toFixed(2)} L
              </span>
              <span className="bg-emerald-100 text-emerald-950 border border-emerald-400 font-bold px-3 py-1 rounded-lg text-xs font-mono shadow-xs dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700">
                CNG Debit: {sectionETotals.cngDebitLitres.toFixed(2)} L
              </span>
            </div>
          </div>

          {/* Row 2: Category Totals & Grand Section E */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs font-mono">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="bg-blue-50 text-blue-900 border border-blue-300 font-bold px-3.5 py-1.5 rounded-xl text-xs font-mono shadow-xs dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800 flex items-center">
                <span>Total Debit Bills:</span>
                <span className="text-blue-700 font-extrabold text-sm ml-1.5 dark:text-blue-400">
                  ₹{sectionETotals.totalDebitBillAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-emerald-50 text-emerald-900 border border-emerald-300 font-bold px-3.5 py-1.5 rounded-xl text-xs font-mono shadow-xs dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800 flex items-center">
                <span>Total Local Bills:</span>
                <span className="text-emerald-700 font-extrabold text-sm ml-1.5 dark:text-emerald-400">
                  ₹{sectionETotals.totalLocalBillAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 bg-rose-50/80 border border-rose-300 px-3.5 py-1.5 rounded-xl shadow-xs dark:bg-rose-950/40 dark:border-rose-900/50">
              <Users className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              <span className="text-slate-900 font-bold uppercase tracking-wider text-xs dark:text-slate-300">
                Grand Total:
              </span>
              <span className="text-rose-700 font-black text-base font-mono tabular-nums ml-1.5 dark:text-rose-400">
                ₹{sectionETotals.grandTotalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 6. SECTION F: DIGITAL PAYMENT */}
      <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3">
        {/* Card Main Header Title */}
        <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex items-center gap-2">
          <Zap className="w-4 h-4 text-[#38BDF8]" />
          <h3 className="text-[13px] font-bold text-white tracking-wide">
            Digital Payment & Petro Card Settlement
          </h3>
        </div>

        {/* Side-by-Side 2-Column Split Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">

          {/* PART 1: LEFT SUB-CARD ➔ 1. DIGITAL PAY */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
              <div className="flex items-center gap-2">
                <Smartphone className="w-3.5 h-3.5 text-[#0284C7]" />
                <h4 className="text-[12px] font-bold text-slate-900 uppercase tracking-wide">
                  1. Digital Pay (UPI / POS)
                </h4>
              </div>
              <button type="button"
                onClick={handleAddDigitalPayRow}
                className="bg-sky-50 hover:bg-sky-100 text-[#0369A1] border border-sky-200 text-xs font-semibold px-2.5 py-1 rounded-lg shadow-2xs active:scale-95 transition-all flex items-center cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                <span>+ Add</span>
              </button>
            </div>

            {/* Column Headers */}
            <div className="grid grid-cols-12 gap-2 text-[10px] font-bold uppercase text-slate-700 px-1">
              <div className="col-span-6">SOURCE / METHOD</div>
              <div className="col-span-5 text-right">AMOUNT (₹)</div>
              <div className="col-span-1 text-center">ACTION</div>
            </div>

            {/* Dynamic Rows */}
            <div className="space-y-1.5">
              {digitalPayEntries.map((item, idx) => (
                <div key={item.id || `dp-${idx}`} className="p-2 rounded-lg bg-white border border-slate-200 grid grid-cols-12 gap-2 text-xs items-center">
                  <div className="col-span-6">
                    <select
                      value={item.method || 'UPI'}
                      onChange={(e) => {
                        const updated = [...digitalPayEntries];
                        updated[idx].method = e.target.value;
                        setDigitalPayEntries(updated);
                      }}
                      className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 font-semibold text-xs outline-none cursor-pointer"
                    >
                      <option value="UPI" className="bg-white text-slate-900">UPI (PhonePe, GPay, QR)</option>
                      <option value="CARD" className="bg-white text-slate-900">CARD (Debit / Credit POS)</option>
                    </select>
                  </div>
                  <div className="col-span-5">
                    <NumericInput
                      placeholder="₹ 0.00"
                      value={item.amount}
                      onChange={(val) => {
                        const updated = [...digitalPayEntries];
                        updated[idx].amount = parseFloat(val) || 0;
                        setDigitalPayEntries(updated);
                      }}
                      className="w-full bg-white border border-slate-300 focus:border-rose-500 rounded px-2 py-1 font-mono text-xs font-bold text-rose-700 outline-none text-right tabular-nums"
                    />
                  </div>
                  <div className="col-span-1 text-center">
                    <button type="button"
                      onClick={(e) => handleDeleteDigitalPayRow(idx, e)}
                      className="p-1 rounded bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-all cursor-pointer"
                      title="Remove Digital Pay Entry"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Sub-card Footer */}
            <div className="bg-[#F0F9FF] border border-sky-200 px-3 py-1.5 rounded-lg flex items-center justify-between text-xs font-mono mt-1">
              <span className="text-slate-900 font-bold uppercase text-[10px] tracking-wider">Total Digital Pay:</span>
              <span className="text-rose-700 font-mono font-bold text-xs tabular-nums">
                ₹{totalDigitalPay.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {/* PART 2: RIGHT SUB-CARD ➔ 2. SMART MONEY */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
              <div className="flex items-center gap-2">
                <Building2 className="w-3.5 h-3.5 text-[#1E3A8A]" />
                <h4 className="text-[12px] font-bold text-slate-900 uppercase tracking-wide">
                  2. Smart Money (Fleet Card)
                </h4>
              </div>
              <button type="button"
                onClick={handleAddSmartMoneyRow}
                className="bg-sky-50 hover:bg-sky-100 text-[#0369A1] border border-sky-200 text-xs font-semibold px-2.5 py-1 rounded-lg shadow-2xs active:scale-95 transition-all flex items-center cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                <span>+ Add</span>
              </button>
            </div>

            {/* Column Headers */}
            <div className="grid grid-cols-12 gap-2 text-[10px] font-bold uppercase text-slate-700 px-1">
              <div className="col-span-6">SOURCE / PROGRAM</div>
              <div className="col-span-5 text-right">AMOUNT (₹)</div>
              <div className="col-span-1 text-center">ACTION</div>
            </div>

            {/* Dynamic Rows */}
            <div className="space-y-1.5">
              {smartMoneyEntries.map((item, idx) => (
                <div key={item.id || `sm-${idx}`} className="p-2 rounded-lg bg-white border border-slate-200 grid grid-cols-12 gap-2 text-xs items-center">
                  <div className="col-span-6">
                    <select
                      value={item.program || 'PETRO CARD / FLEET CARD'}
                      onChange={(e) => {
                        const updated = [...smartMoneyEntries];
                        updated[idx].program = e.target.value;
                        setSmartMoneyEntries(updated);
                      }}
                      className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 font-semibold text-xs outline-none cursor-pointer"
                    >
                      <option value="PETRO CARD / FLEET CARD" className="bg-white text-slate-900">PETRO CARD / FLEET CARD</option>
                    </select>
                  </div>
                  <div className="col-span-5">
                    <NumericInput
                      placeholder="₹ 0.00"
                      value={item.amount}
                      onChange={(val) => {
                        const updated = [...smartMoneyEntries];
                        updated[idx].amount = parseFloat(val) || 0;
                        setSmartMoneyEntries(updated);
                      }}
                      className="w-full bg-white border border-slate-300 focus:border-rose-500 rounded px-2 py-1 font-mono text-xs font-bold text-rose-700 outline-none text-right tabular-nums"
                    />
                  </div>
                  <div className="col-span-1 text-center">
                    <button type="button"
                      onClick={(e) => handleDeleteSmartMoneyRow(idx, e)}
                      className="p-1 rounded bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-all cursor-pointer"
                      title="Remove Smart Money Entry"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Sub-card Footer */}
            <div className="bg-[#F0F9FF] border border-sky-200 px-3 py-1.5 rounded-lg flex items-center justify-between text-xs font-mono mt-1">
              <span className="text-slate-900 font-bold uppercase text-[10px] tracking-wider">Total Smart Money:</span>
              <span className="text-rose-700 font-mono font-bold text-xs tabular-nums">
                ₹{totalSmartMoney.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        </div>

        {/* Section F Grand Summary Footer */}
        <div className="bg-[#F0F9FF] border border-sky-200 p-2.5 rounded-lg flex items-center justify-between gap-2 text-xs font-mono">
          <div className="flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-rose-600" />
            <span className="text-slate-900 font-bold uppercase text-[10px] tracking-wider">
              Total Digital Payment Settlement:
            </span>
          </div>
          <div className="text-rose-700 font-mono font-bold text-xs md:text-sm tabular-nums">
            ₹{totalSmartBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
        </div>
      </div>

      {/* ROW 2 GRID: SECTION G (EXPENSES TRACKER) & SECTION H (BANK HISAB) SIDE-BY-SIDE */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        {/* 7. SECTION G: EXPENSES TRACKER */}
        <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3 h-full flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#38BDF8]" />
                <h3 className="text-[13px] font-bold text-white tracking-wide">
                  Daily Expenses (Kharch)
                </h3>
              </div>
              <div>
                <button type="button"
                  onClick={handleAddExpenseRow}
                  className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white text-xs font-semibold px-2.5 py-1 rounded-xl shadow-sm active:scale-95 transition-all flex items-center cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  <span>+ Add</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-12 gap-2 text-[10px] font-bold uppercase text-slate-700 pb-1 px-1">
              <div className="col-span-4">EXPENSES CATEGORY</div>
              <div className="col-span-4">DESCRIPTION / REMARKS</div>
              <div className="col-span-3 text-right">AMOUNT (₹)</div>
              <div className="col-span-1 text-center">ACTION</div>
            </div>

            <div className="space-y-1.5">
              {(Array.isArray(expenseEntries) ? expenseEntries : []).map((e, idx) => {
                const partyList = staffHisabAccountsList;
                const isTestings = e.category === 'Testings';
                const isStaffHisab = e.category === 'Staff Hisab' || e.category === 'Ushina Khata' || e.category === 'Ushina';
                const isOtherExp = e.category === 'Other Expenses' || e.category === 'Other Expense';
                const currentDesc = e.description || (isStaffHisab ? (partyList[0]?.name || '') : (isOtherExp ? '' : (pumpExpenseCategories[0]?.name || '')));
                const currentTestingFuel = normalizeTestingFuelType(e.fuelType || e.description);
                const speedRateAvailable = (Number(getFuelRate('Speed Petrol')) || 0) > 0;
                const showSpeedOption = Boolean(testingsShowSpeed || speedRateAvailable || currentTestingFuel === 'Speed (Petrol)');

                return (
                  <div key={e.id || `exp-${idx}`} className="p-2 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-12 gap-2 text-xs items-center">
                    {/* Column 1: EXPENSES CATEGORY (4 Options: Daily Pump Expenses, Staff Hisab, Other Expenses, Testings) */}
                    <div className="col-span-4">
                      <select
                        value={isTestings ? 'Testings' : (isOtherExp ? 'Other Expenses' : (isStaffHisab ? 'Staff Hisab' : 'Daily Pump Expenses'))}
                        onChange={(val) => {
                          const newCat = val.target.value;
                          if (newCat === 'Testings') {
                            const defFuel = 'HSD (Diesel)';
                            const defRate = Number(getTestingFuelRate(defFuel)) || 0;
                            updateExpenseRow(e.id, idx, {
                              category: 'Testings',
                              fuelType: defFuel,
                              litres: '',
                              rate: defRate,
                              amount: '',
                              description: `${defFuel} Testing`,
                              staffId: null
                            });
                            return;
                          }
                          const firstStaff = partyList[0];
                          const defaultDesc = newCat === 'Staff Hisab'
                            ? (firstStaff?.name || '')
                            : (newCat === 'Other Expenses' ? '' : (pumpExpenseCategories[0]?.name || ''));
                          updateExpenseRow(e.id, idx, {
                            category: newCat,
                            description: defaultDesc,
                            fuelType: undefined,
                            litres: undefined,
                            rate: undefined,
                            staffId: newCat === 'Staff Hisab' ? (firstStaff?.staffId || firstStaff?.id || null) : null
                          });
                        }}
                        className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 text-xs outline-none cursor-pointer font-semibold"
                      >
                        <option value="Daily Pump Expenses" className="bg-white text-slate-900">Daily Pump Expenses</option>
                        <option value="Staff Hisab" className="bg-white text-slate-900">Staff Hisab</option>
                        <option value="Other Expenses" className="bg-white text-slate-900">Other Expenses</option>
                        <option value="Testings" className="bg-white text-slate-900">Testings</option>
                      </select>
                    </div>

                    {/* Column 2: DESCRIPTION / REMARKS (OR Conditional Fuel Sub-Category + Litres STRICTLY for Testings) */}
                    <div className="col-span-4">
                      {isTestings ? (
                        <div className="grid grid-cols-12 gap-1.5 items-center">
                          <div className="col-span-7">
                            <select
                              value={currentTestingFuel}
                              onChange={(ev) => {
                                const nextFuel = ev.target.value;
                                updateExpenseRow(e.id, idx, (prevRow) => {
                                  const activeRate = Number(getTestingFuelRate(nextFuel)) || 0;
                                  const rawL = prevRow?.litres;
                                  const hasL = rawL !== undefined && rawL !== null && String(rawL).trim() !== '';
                                  const litresNum = parseFloat(rawL) || 0;
                                  const computedAmount = hasL ? Number((litresNum * activeRate).toFixed(2)) : '';
                                  return {
                                    fuelType: nextFuel,
                                    rate: activeRate,
                                    amount: computedAmount,
                                    description: hasL ? `${nextFuel} (${litresNum} L)` : `${nextFuel} Testing`
                                  };
                                });
                              }}
                              className="w-full bg-white border border-slate-300 rounded px-1.5 py-1 text-slate-900 text-xs outline-none cursor-pointer font-semibold"
                              title="Select Testing Fuel Type"
                            >
                              <option value="HSD (Diesel)" className="bg-white text-slate-900">HSD (Diesel)</option>
                              <option value="MS (Petrol)" className="bg-white text-slate-900">MS (Petrol)</option>
                              {showSpeedOption && (
                                <option value="Speed (Petrol)" className="bg-white text-slate-900">Speed (Petrol)</option>
                              )}
                            </select>
                          </div>
                          <div className="col-span-5 relative">
                            <NumericInput
                              step="0.01"
                              placeholder="Litres (L)"
                              value={e.litres ?? ''}
                              onChange={(val) => {
                                updateExpenseRow(e.id, idx, (prevRow) => {
                                  const fType = normalizeTestingFuelType(prevRow?.fuelType || prevRow?.description);
                                  const activeRate = Number(getTestingFuelRate(fType)) || 0;
                                  const isBlank = val === '' || val === null || val === undefined;
                                  const litresNum = parseFloat(val) || 0;
                                  const computedAmount = isBlank ? '' : Number((litresNum * activeRate).toFixed(2));
                                  return {
                                    fuelType: fType,
                                    litres: isBlank ? '' : val,
                                    rate: activeRate,
                                    amount: computedAmount,
                                    description: isBlank ? `${fType} Testing` : `${fType} (${litresNum} L)`
                                  };
                                });
                              }}
                              className="w-full bg-white border border-slate-300 focus:border-[#0284C7] rounded px-1.5 py-1 font-mono text-xs font-bold text-slate-900 outline-none text-right tabular-nums"
                              title="Enter Testing Litres (L)"
                            />
                          </div>
                        </div>
                      ) : isOtherExp ? (
                        <input
                          type="text"
                          placeholder="Enter expense description / remarks..."
                          value={e.description || ''}
                          onChange={(val) => {
                            updateExpenseRow(e.id, idx, { description: val.target.value });
                          }}
                          className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 font-medium text-xs outline-none focus:border-[#0284C7]"
                        />
                      ) : (
                        <select
                          value={currentDesc}
                          onChange={(val) => {
                            const selectedDesc = val.target.value;
                            const selectedStaff = isStaffHisab ? partyList.find(p => p.name === selectedDesc) : null;
                            updateExpenseRow(e.id, idx, {
                              description: selectedDesc,
                              staffId: isStaffHisab ? (selectedStaff?.staffId || selectedStaff?.id || null) : null
                            });
                          }}
                          className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 text-xs outline-none cursor-pointer font-semibold"
                        >
                          {isStaffHisab ? (
                            <>
                              {partyList.length === 0 && (
                                <option value="" disabled className="bg-white text-slate-400">
                                  No staff added yet (Add in Staff Attendance)
                                </option>
                              )}
                              {partyList.map(party => (
                                <option key={party.id || party.name} value={party.name} className="bg-white text-slate-900">
                                  {party.name}
                                </option>
                              ))}
                              {currentDesc && !partyList.some(p => p.name === currentDesc) && (
                                <option value={currentDesc} className="bg-white text-slate-900">{currentDesc}</option>
                              )}
                            </>
                          ) : (
                            <>
                              {pumpExpenseCategories.map(cat => (
                                <option key={cat.id || cat.name} value={cat.name} className="bg-white text-slate-900">
                                  {cat.name}
                                </option>
                              ))}
                              {currentDesc && !pumpExpenseCategories.some(c => c.name === currentDesc) && (
                                <option value={currentDesc} className="bg-white text-slate-900">{currentDesc}</option>
                              )}
                            </>
                          )}
                        </select>
                      )}
                    </div>

                    {/* Column 3: AMOUNT (₹) */}
                    <div className="col-span-3">
                      <NumericInput
                        placeholder="₹ 0.00"
                        value={e.amount ?? ''}
                        onChange={(val) => {
                          updateExpenseRow(e.id, idx, { amount: val === '' ? '' : val });
                        }}
                        onBlur={() => {
                          if (e.amount === '' || e.amount === null || e.amount === undefined) return;
                          const num = parseFloat(e.amount);
                          updateExpenseRow(e.id, idx, { amount: Number.isFinite(num) ? Number(num.toFixed(2)) : 0 });
                        }}
                        className="w-full bg-white border border-slate-300 focus:border-rose-500 rounded px-2 py-1 font-mono text-xs font-bold text-rose-700 outline-none text-right tabular-nums"
                      />
                    </div>

                    {/* Column 4: ACTION */}
                    <div className="col-span-1 text-center">
                      <button type="button"
                        onClick={(ev) => handleDeleteExpenseRow(e.id, ev, idx)}
                        className="p-1 rounded bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-all cursor-pointer"
                        title="Remove Expense"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section G Footer Summary */}
          <div className="bg-[#F0F9FF] border border-sky-200 p-2 rounded-lg mt-2.5 flex items-center justify-between gap-2 text-xs font-mono">
            <div className="flex items-center gap-1.5">
              <Receipt className="w-3.5 h-3.5 text-rose-600" />
              <span className="text-slate-900 font-bold uppercase text-[10px] tracking-wider">Total Expenses:</span>
            </div>
            <div className="text-rose-700 font-mono font-bold text-xs md:text-sm tabular-nums">
              ₹{totalExpensesKharch.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
          </div>
        </div>

        {/* 8. SECTION H: BANK HISAB */}
        <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3 h-full flex flex-col justify-between">
          <div className="space-y-2.5">
            <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#38BDF8]" />
                <h3 className="text-[13px] font-bold text-white tracking-wide">
                  Bank Deposits
                </h3>
              </div>
              <div>
                <button type="button"
                  onClick={handleAddBankRow}
                  className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white text-xs font-semibold px-2.5 py-1 rounded-xl shadow-sm active:scale-95 transition-all flex items-center cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  <span>+ Add</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-12 gap-2 text-[10px] font-bold uppercase text-slate-700 pb-1 px-1">
              <div className="col-span-4">BANK ACCOUNT</div>
              <div className="col-span-4">DEPOSIT SLIP / REF NO</div>
              <div className="col-span-3 text-right">AMOUNT (₹)</div>
              <div className="col-span-1 text-center">ACTION</div>
            </div>

            <div className="space-y-1.5">
              {bankEntries.map((b, idx) => (
                <div key={b.id || `bank-${idx}`} className="p-2 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-12 gap-2 text-xs items-center">
                  <div className="col-span-4">
                    <select
                      value={b.bankName || (activeBankList.find(acc => acc.id === b.bankAccountId)?.name) || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const selectedBank = (activeBankList || []).find(
                          acc => acc.name === val || acc.id === val
                        );
                        const updated = [...bankEntries];
                        if (selectedBank) {
                          updated[idx].bankAccountId = selectedBank.id;
                          updated[idx].bankName = selectedBank.name;
                          updated[idx].accountNumber = selectedBank.accountNumber;
                        } else {
                          updated[idx].bankName = val;
                        }
                        setBankEntries(updated);
                      }}
                      className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-slate-900 font-semibold text-xs outline-none cursor-pointer"
                    >
                      <option value="" disabled className="bg-white text-slate-900">Select Bank Account...</option>
                      {(activeBankList || []).map((bank) => (
                        <option key={bank.id || bank.name} value={bank.name} className="bg-white text-slate-900">
                          {bank.name}
                        </option>
                      ))}
                      {b.bankName && !(activeBankList || []).some(acc => acc.name === b.bankName || acc.id === b.bankAccountId) && (
                        <option value={b.bankName} className="bg-white text-slate-900">{b.bankName}</option>
                      )}
                    </select>
                  </div>
                  <div className="col-span-4">
                    <input
                      type="text"
                      placeholder="Slip / Ref No"
                      value={b.slipNo}
                      onChange={(e) => {
                        const updated = [...bankEntries];
                        updated[idx].slipNo = e.target.value;
                        setBankEntries(updated);
                      }}
                      className="w-full bg-white border border-slate-300 text-slate-900 font-medium font-mono text-xs px-2 py-1 rounded outline-none"
                    />
                  </div>
                  <div className="col-span-3">
                    <NumericInput
                      placeholder="₹ 0.00"
                      value={b.amount}
                      onChange={(val) => {
                        const updated = [...bankEntries];
                        updated[idx].amount = parseFloat(val) || 0;
                        setBankEntries(updated);
                      }}
                      className="w-full bg-white border border-slate-300 focus:border-[#0284C7] rounded px-2 py-1 font-mono text-xs font-bold text-[#0284C7] outline-none text-right tabular-nums"
                    />
                  </div>
                  <div className="col-span-1 text-center">
                    <button type="button"
                      onClick={(e) => handleDeleteBankRow(idx, e)}
                      className="p-1 rounded bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-all cursor-pointer"
                      title="Remove Bank Entry"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Section H Footer Summary */}
          <div className="bg-[#F0F9FF] border border-sky-200 p-2 rounded-lg mt-2.5 flex items-center justify-between gap-2 text-xs font-mono">
            <div className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-[#0284C7]" />
              <span className="text-slate-900 font-bold uppercase text-[10px] tracking-wider">Total Bank Deposits:</span>
            </div>
            <div className="text-[#0284C7] font-mono font-bold text-xs md:text-sm tabular-nums">
              ₹{totalBankDeposits.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
          </div>
        </div>
      </div>

      {/* 9. FINAL SHREE SILAK (DAILY BALANCE SHEET) WIDGET */}
      <div className="bg-white border border-sky-200/80 rounded-2xl shadow-sm p-3.5 space-y-3">
        {/* Widget Header */}
        <div className="card-header-dark bg-[#0B2545] rounded-xl px-3 py-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-[#38BDF8]" />
            <div>
              <h3 className="text-[13px] font-bold text-white tracking-wide">
                Final Shree Silak (Daily Balance Sheet & Cashier Settlement)
              </h3>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 bg-[#10325C] border border-[#1E4B80] rounded-lg px-2.5 py-1 text-xs font-mono">
              <span className="text-[#BAE6FD] text-[11px]">Tally Status:</span>
              {actualPhysicalCash > 0 ? (
                Math.abs(cashVariance) < 0.01 ? (
                  <span className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-sm shadow-emerald-500/50 inline-block"></span>
                    Safe / Zero Variance
                  </span>
                ) : cashVariance < 0 ? (
                  <span className="flex items-center gap-1.5 text-rose-300 font-semibold">
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-400 shadow-sm shadow-rose-500/50 inline-block"></span>
                    Shortage: -₹{Math.abs(cashVariance).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-amber-300 font-semibold">
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-400 shadow-sm shadow-amber-500/50 inline-block"></span>
                    Excess: +₹{cashVariance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                )
              ) : (
                <span className="flex items-center gap-1.5 text-white font-semibold">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#38BDF8] inline-block"></span>
                  Kupan Open
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 2-Column Side-by-Side Financial Flow (AAVAJ INFLOW vs UDHAR OUTFLOW) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">

          {/* LEFT BOX: TOTAL INFLOW / GROSS CASH IN (AAVAJ / JAMME) */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2 flex flex-col justify-between">
            <div className="space-y-2">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <ArrowDownRight className="w-4 h-4 text-emerald-700" />
                  <h4 className="text-[12px] font-bold text-emerald-800 uppercase tracking-wide">
                    Gross Cash In (Aavaj / Jamme)
                  </h4>
                </div>
                <span className="text-[10px] font-bold font-mono text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                  Total Inflow
                </span>
              </div>

              <div className="space-y-1.5 text-xs font-medium">
                {/* 1. Opening Shree Silak */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-slate-900 font-medium">1. Opening Shree Silak</span>
                    <span className="text-[10px] text-slate-700 font-mono">(Prev Cash)</span>
                    <button
                      type="button"
                      onClick={handleReloadOpeningSilakFromPreviousDay}
                      className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200 text-[11px] font-semibold transition-all active:scale-95 cursor-pointer"
                      title="Reload Opening Shree Silak from previous day (D-1)"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Reload</span>
                    </button>
                  </div>
                  <div className="w-28">
                    <NumericInput
                      placeholder="0.00"
                      value={openingShreeSilak}
                      onChange={(val) => setOpeningShreeSilak(parseFloat(val) || 0)}
                      className="w-full text-right bg-white border border-slate-300 focus:border-[#0284C7] rounded px-2 py-1 font-mono text-xs font-bold text-emerald-700 outline-none tabular-nums"
                    />
                  </div>
                </div>

                {/* 2. Fuel Sales */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <span className="text-slate-900 font-medium">2. Fuel Sales Revenue</span>
                  <span className="font-mono font-bold text-slate-900 text-xs tabular-nums">
                    +₹{totalFuelSalesAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                {/* 3. Lubricants Sales */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <span className="text-slate-900 font-medium">3. Lubricants Sales</span>
                  <span className="font-mono font-bold text-slate-900 text-xs tabular-nums">
                    +₹{totalOilCngAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                {/* 4. Creditors Recd / Jama Recovery */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <span className="text-slate-900 font-medium">4. Creditors Recd</span>
                  <span className="font-mono font-bold text-emerald-700 text-xs tabular-nums">
                    +₹{totalJamaRecovered.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                {/* 5. Other Income */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <span className="text-slate-900 font-medium">5. Other Station Income</span>
                  <span className="font-mono font-bold text-teal-700 text-xs tabular-nums">
                    +₹{totalOtherIncome.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>

            {/* Total Inflow Footer Box */}
            <div className="bg-[#F0F9FF] border border-sky-200 p-2.5 rounded-lg flex items-center justify-between font-mono mt-1">
              <span className="text-slate-900 font-bold text-[11px] uppercase tracking-wider">
                Total Gross Inflow:
              </span>
              <span className="text-emerald-700 font-bold text-xs md:text-sm tabular-nums">
                ₹{totalInflowGrossCashIn.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {/* RIGHT BOX: TOTAL OUTFLOW / DEDUCTIONS (UDHAR / NIKAS) */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2 flex flex-col justify-between">
            <div className="space-y-2">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <ArrowUpRight className="w-4 h-4 text-rose-700" />
                  <h4 className="text-[12px] font-bold text-rose-800 uppercase tracking-wide">
                    Deductions (Udhar / Nikas)
                  </h4>
                </div>
                <span className="text-[10px] font-bold font-mono text-rose-700 bg-rose-50 px-2.5 py-0.5 rounded-full border border-rose-200">
                  Total Deductions
                </span>
              </div>

              <div className="space-y-1.5 text-xs font-medium">
                {/* 1. Debiters / Credit Slips */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <span className="text-slate-900 font-medium">1. Debiters / Credit Slips</span>
                  <span className="font-mono font-bold text-rose-700 text-xs tabular-nums">
                    -₹{totalCustomerDebits.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                {/* 2. Digital Payments */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <span className="text-slate-900 font-medium">2. Digital / Smart Money</span>
                  <span className="font-mono font-bold text-amber-700 text-xs tabular-nums">
                    -₹{totalSmartBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                {/* 3. Expenses Tracker */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <span className="text-slate-900 font-medium">3. Expenses Kharch</span>
                  <span className="font-mono font-bold text-rose-700 text-xs tabular-nums">
                    -₹{totalExpensesKharch.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                {/* 4. Bank Deposits */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between shadow-2xs">
                  <span className="text-slate-900 font-medium">4. Bank Deposits</span>
                  <span className="font-mono font-bold text-[#0284C7] text-xs tabular-nums">
                    -₹{totalBankDeposits.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                {/* Filler Card to keep 5 rows symmetric */}
                <div className="bg-white border border-slate-200 p-2 rounded-lg flex items-center justify-between text-slate-700 font-mono text-[11px] shadow-2xs">
                  <span>Non-Cash / Bank Settlements</span>
                  <span className="text-emerald-700 font-bold">Verified</span>
                </div>
              </div>
            </div>

            {/* Total Outflow Footer Box */}
            <div className="bg-[#F0F9FF] border border-sky-200 p-2.5 rounded-lg flex items-center justify-between font-mono mt-1">
              <span className="text-slate-900 font-bold text-[11px] uppercase tracking-wider">
                Total Deductions:
              </span>
              <span className="text-rose-700 font-bold text-xs md:text-sm tabular-nums">
                -₹{totalOutflowDeductions.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        </div>

        {/* COMPACT SINGLE-ROW SLEEK CLOSING SHREE SILAK CARD */}
        <div className="p-3 rounded-xl bg-[#F0F9FF] border border-sky-200 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#0284C7]" />
              <h4 className="text-[13px] font-bold text-slate-900 uppercase tracking-wide">
                Closing Shree Silak (Drawer Cash)
              </h4>
            </div>
            <p className="text-[11px] text-slate-700 font-mono font-medium">
              Math: Gross Inflow - Total Deductions
            </p>
          </div>

          <div className="bg-white border border-sky-200 px-3.5 py-1.5 rounded-xl flex items-center gap-2.5 shadow-2xs">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
              Drawer Cash:
            </span>
            <span className="text-emerald-700 font-bold font-mono text-[14px] flex items-center gap-1.5 tabular-nums">
              <span className="h-2 w-2 rounded-full bg-emerald-600 inline-block animate-pulse"></span>
              ₹{closingShreeSilak.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        {/* BOTTOM ACTION BUTTONS BAR */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
          <button
            type="button"
            onClick={handleClearAllNozzles}
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 hover:border-red-300 font-semibold text-sm transition-colors shadow-sm cursor-pointer active:scale-95"
          >
            <RotateCcw className="w-4 h-4 text-red-600" />
            <span>Reset Nozzle Readings (Clear All)</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async (e) => {
                if (e && e.preventDefault) e.preventDefault();
                if (e && e.stopPropagation) e.stopPropagation();
                if (commitAllChanges) {
                  await commitAllChanges({ silent: true });
                }
                await generateShiftSummaryPdf(buildCurrentShiftPdfSnapshot(), { autoArchive: true });
              }}
              className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold text-sm transition-all shadow-sm cursor-pointer active:scale-95"
              title="Save Data, Download Rojmel Report PDF & Archive to Historical Data"
            >
              <FileText className="w-4 h-4 text-white" />
              <span>Save Data</span>
            </button>
          </div>
        </div>
      </div>

      {/* MULTI-TABBED CASH CALCULATOR MODAL */}
      <CashDenominationModal
        isOpen={isCashCalcOpen}
        onClose={() => setIsCashCalcOpen(false)}
        onApply={(aggregatedNotes, grandTotal) => {
          setDenominations(aggregatedNotes);
          showToast(`Applied Grand Total ₹ ${grandTotal.toLocaleString('en-IN')} to Shift Cash Settlement!`, 'success');
        }}
        showToast={showToast}
      />

      {/* DYNAMIC TANKS SET UP MODAL */}
      <TanksSetupModal
        isOpen={isTanksSetupOpen}
        onClose={() => setIsTanksSetupOpen(false)}
        tankConfigs={tankConfigs}
        onSave={async (cleanedTanks) => {
          if (updateTankConfigs) {
            await updateTankConfigs(cleanedTanks);
            showToast(`Saved ${cleanedTanks.length} underground tank configuration${cleanedTanks.length === 1 ? '' : 's'}!`, 'success');
          }
        }}
        showToast={showToast}
      />

      {/* 📄 AUTO-PROMPTED SHIFT SUMMARY PDF CONFIRMATION BANNER / MODAL */}
      {showShiftPdfModal && shiftPdfSnapshot && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[95%] max-w-3xl bg-slate-900/95 backdrop-blur-md border-2 border-indigo-500/80 rounded-2xl shadow-2xl p-4 text-slate-100 animate-fadeIn">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-950/90 border border-indigo-500/50 flex items-center justify-center text-indigo-400 shrink-0 shadow-inner">
                <FileText className="w-5 h-5 text-indigo-300" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="font-bold text-sm text-white">
                    Shift Saved & Rolled Over Successfully!
                  </h4>
                  <span className="text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 px-2 py-0.5 rounded-full font-mono font-semibold">
                    ✓ Ready
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-0.5">
                  Shift: <strong className="text-sky-300">{formatDateDDMMYYYY(shiftPdfSnapshot.date)}</strong> ({shiftPdfSnapshot.shiftType}) • Final Drawer Cash: <strong className="text-emerald-400 font-mono">₹{shiftPdfSnapshot.closingShreeSilak?.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={async (e) => {
                  if (e && e.preventDefault) e.preventDefault();
                  if (e && e.stopPropagation) e.stopPropagation();
                  try {
                    await generateShiftSummaryPdf(shiftPdfSnapshot, { autoArchive: false });
                  } catch (err) {
                    console.error('Handled modal PDF error:', err);
                  }
                }}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl shadow-lg shadow-indigo-600/30 flex items-center gap-2 transition-all active:scale-95 cursor-pointer border border-indigo-400/40"
              >
                <FileText className="w-4 h-4 text-white" />
                <span>📄 Download Shift Summary PDF</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  if (e && e.preventDefault) e.preventDefault();
                  setShowShiftPdfModal(false);
                }}
                className="bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-xs font-semibold px-3 py-2.5 rounded-xl transition-all cursor-pointer"
                title="Dismiss banner"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
