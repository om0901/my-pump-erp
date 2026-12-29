import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { db, seedSampleData } from '../db/database';
import { syncSectionBToLubricants, getShiftSnapshotForDate, getLatestPreviousShiftSnapshot, saveShiftSnapshotToArchive, syncDailyEntryToModules } from '../db/storageService';
import { getMasterBankAccounts, saveMasterBankAccounts, DEFAULT_PUMP_BANKS } from '../utils/bankMaster';
import { getMasterParties, saveMasterParties } from '../utils/partyMaster';
import { useAuth } from './AuthContext';
import { syncStationDataToCloud, pullStationDataFromCloud } from '../services/supabaseSyncService';
import { fetchUserStationData, upsertUserStationData, unpackStationRow, getScopedLocalData, setScopedLocalData, clearMemoryCloudStore, getLastConfirmedWriteTimestamp, isUserCloudHydrated } from '../services/dbStorageService';
import { supabase } from '../lib/supabaseClient';
import { getTodayDateStr, getYesterdayISO, getShiftRecordKey, normalizeShiftTag, formatShortShiftLabel } from '../utils/dateUtils';
import { buildShiftReportFileName } from '../utils/shiftPdfGenerator';
import { DEFAULT_TANK_CONFIGS, normalizeTankConfigs, toStockPatrakProductKey } from '../utils/tankConfig';

const AppContext = createContext();

export const DEFAULT_STATION_PROFILE = {
  fuelStationName: '',
  gstin: '',
  address: '',
  phone: '',
  email: '',
  ownerName: '',
  managerName: '',
  openingShreeSilak: 0,
  isOnboarded: false
};

export const DEFAULT_PRODUCT_CATALOG = [
  {
    category: "Fuels (OMC)",
    items: [
      { id: "fuel-1", name: "Petrol (MS)", defaultUnit: "Liter", defaultTax: "VAT", defaultVat: 13.7, defaultGst: 0, defaultVolume: 1.0, defaultPrice: 0 },
      { id: "fuel-2", name: "Diesel (HSD)", defaultUnit: "Liter", defaultTax: "VAT", defaultVat: 14.9, defaultGst: 0, defaultVolume: 1.0, defaultPrice: 0 },
      { id: "fuel-3", name: "Speed / Power (Premium)", defaultUnit: "Liter", defaultTax: "VAT", defaultVat: 13.7, defaultGst: 0, defaultVolume: 1.0, defaultPrice: 0 },
      { id: "fuel-4", name: "CNG", defaultUnit: "KG", defaultTax: "VAT", defaultVat: 5.0, defaultGst: 0, defaultVolume: 1.0, defaultPrice: 0 }
    ]
  },
  {
    category: "Lubricants & Engine Oils",
    items: []
  },
  {
    category: "Additives & Specialties",
    items: []
  }
];

export const DEFAULT_BANK_ACCOUNTS = DEFAULT_PUMP_BANKS;

export const DEFAULT_USHINA_DIRECTORY = [];

export const DEFAULT_PUMP_EXPENSE_CATEGORIES = [];

export const DEFAULT_MPD_CONFIGS = ['MPD-1', 'MPD-2', 'MPD-3', 'MPD-4'];

export function normalizeMpdConfigs(list) {
  if (!Array.isArray(list)) return [];
  const nums = new Set();
  list.forEach((item) => {
    if (typeof item === 'string') {
      const m = item.match(/(\d+)/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n >= 1) nums.add(n);
      }
    } else if (typeof item === 'number' && item >= 1) {
      nums.add(Math.floor(item));
    }
  });
  return Array.from(nums).sort((a, b) => a - b).map(n => `MPD-${n}`);
}

function resolveNozzleMpdId(n, idx = 0) {
  if (n?.mpdId && typeof n.mpdId === 'string' && n.mpdId.startsWith('MPD-')) {
    const num = parseInt(n.mpdId.replace('MPD-', ''), 10);
    if (num >= 1) return `MPD-${num}`;
  }
  const match = String(n?.nozzleId || '').match(/N(\d+)/i);
  if (match) {
    const nozzleNum = parseInt(match[1], 10);
    return `MPD-${Math.max(1, Math.ceil(nozzleNum / 4))}`;
  }
  return `MPD-${Math.max(1, Math.floor(idx / 4) + 1)}`;
}

function getPreviousCalendarDateStr(dateStr) {
  const parts = String(dateStr || getTodayDateStr()).slice(0, 10).split('-').map(Number);
  const d = new Date(parts[0] || new Date().getFullYear(), (parts[1] || 1) - 1, (parts[2] || 1) - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function deepClone(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  try {
    if (typeof structuredClone === 'function') return structuredClone(val);
  } catch {}
  try {
    return JSON.parse(JSON.stringify(val));
  } catch {
    return val;
  }
}

export function AppProvider({ children }) {
  // AuthContext is available here because AppProvider is nested inside AuthProvider
  const { currentUser, setCurrentUser, logout } = useAuth();
  const [activeTab, setActiveTabState] = useState('master-sheet');
  const isDarkMode = false;
  const [selectedDate, setSelectedDateState] = useState(getYesterdayISO);
  const [activeShift, setActiveShiftState] = useState('Day Shift (Morning 6am - 6pm)');
  const [dbReady, setDbReady] = useState(false);
  const [cloudHydrated, setCloudHydrated] = useState(false);
  const [cloudBootLoading, setCloudBootLoading] = useState(false);
  const cloudHydratedRef = useRef(false);
  cloudHydratedRef.current = cloudHydrated;
  const lastSyncedUpdatedAtRef = useRef(null);
  const [toastMessage, setToastMessage] = useState(null);
  const toastTimerRef = useRef(null);
  const showToast = useCallback((message, type = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage({ message, type });
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3500);
  }, []);

  const [isLocked, setIsLocked] = useState(false);

  // --- EXCEL-STYLE UNSAVED CHANGES GUARD STATE ---
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSavedSnapshot, setLastSavedSnapshot] = useState(null);
  const [pendingTransition, setPendingTransition] = useState(null);

  const hasUnsavedChangesRef = useRef(false);
  hasUnsavedChangesRef.current = hasUnsavedChanges;
  const hasUserEditedRef = useRef(false);
  const activeLoadedDateRef = useRef(null);
  const dateLoadSeqRef = useRef(0);
  const lastSavedSnapshotRef = useRef(null);
  const isHydratingRef = useRef(true);
  const isDirtyCheckReadyRef = useRef(false);
  const moduleDirtyRef = useRef(false);
  const moduleHandlersRef = useRef({ onSave: null, onDiscard: null });
  const hydrateSettleTimerRef = useRef(null);
  const workingStateRef = useRef({});

  // --- IN-MEMORY FUEL STOCK PATRAK STATE & ADVANCEMENT SIMULATION ---
  const [fuelStockState, setFuelStockState] = useState(() => ({
    'PETROL (MS)': {
      openingStock: 0,
      receivedStock: 0,
      salesLitres: 0,
      totalStock: 0,
      closingStock: 0
    },
    'DIESEL (HSD)': {
      openingStock: 0,
      receivedStock: 0,
      salesLitres: 0,
      totalStock: 0,
      closingStock: 0
    },
    'SMART FUEL': {
      openingStock: 0,
      receivedStock: 0,
      salesLitres: 0,
      totalStock: 0,
      closingStock: 0
    }
  }));

  const [stockLedgerHistory, setStockLedgerHistory] = useState(() => {
    const yesterday = getYesterdayISO();
    return {
      'PETROL (MS)': [
        { id: 'ms-init', date: yesterday, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }
      ],
      'DIESEL (HSD)': [
        { id: 'hsd-init', date: yesterday, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }
      ],
      'SMART FUEL': [
        { id: 'smart-init', date: yesterday, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }
      ]
    };
  });

  const normalizeFuelKey = (name) => {
    const n = (name || '').toUpperCase();
    if (n.includes('PETROL') || n.includes('MS') || n.includes('MOTOR SPIRIT')) return 'PETROL (MS)';
    if (n.includes('DIESEL') || n.includes('HSD')) return 'DIESEL (HSD)';
    if (n.includes('SMART') || n.includes('SPEED') || n.includes('XP') || n.includes('POWER')) return 'SMART FUEL';
    return name;
  };

  const updateLiveFuelSales = useCallback((fuelTypeOrMap, netLitres) => {
    setFuelStockState(prev => {
      const next = { ...prev };
      if (typeof fuelTypeOrMap === 'object' && fuelTypeOrMap !== null) {
        Object.entries(fuelTypeOrMap).forEach(([rawType, val]) => {
          const k = normalizeFuelKey(rawType);
          if (next[k]) {
            const sales = Number((parseFloat(val) || 0).toFixed(2));
            const op = parseFloat(next[k].openingStock) || 0;
            const rec = parseFloat(next[k].receivedStock) || 0;
            const total = op + rec;
            const closing = total - sales;
            next[k] = {
              ...next[k],
              salesLitres: sales,
              totalStock: Number(total.toFixed(2)),
              closingStock: Number(closing.toFixed(2))
            };
          }
        });
      } else if (typeof fuelTypeOrMap === 'string') {
        const k = normalizeFuelKey(fuelTypeOrMap);
        if (next[k]) {
          const sales = Number((parseFloat(netLitres) || 0).toFixed(2));
          const op = parseFloat(next[k].openingStock) || 0;
          const rec = parseFloat(next[k].receivedStock) || 0;
          const total = op + rec;
          const closing = total - sales;
          next[k] = {
            ...next[k],
            salesLitres: sales,
            totalStock: Number(total.toFixed(2)),
            closingStock: Number(closing.toFixed(2))
          };
        }
      }
      return next;
    });

    setStockLedgerHistory(prev => {
      const next = { ...prev };
      const curDate = selectedDate;
      const volumes = typeof fuelTypeOrMap === 'object' && fuelTypeOrMap !== null
        ? fuelTypeOrMap
        : { [fuelTypeOrMap]: netLitres };

      Object.entries(volumes).forEach(([rawType, val]) => {
        const k = normalizeFuelKey(rawType);
        const rows = next[k] ? [...next[k]] : [];
        const sales = Number((parseFloat(val) || 0).toFixed(2));
        const idx = rows.findIndex(r => r.date === curDate);
        if (idx >= 0) {
          const r = rows[idx];
          const op = parseFloat(r.openingStock) || 0;
          const rec = parseFloat(r.receiveStock) || 0;
          const total = op + rec;
          const closing = total - sales;
          rows[idx] = {
            ...r,
            sellStock: sales,
            totalStock: Number(total.toFixed(2)),
            closingStock: Number(closing.toFixed(2))
          };
        } else {
          const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;
          const op = lastRow ? (parseFloat(lastRow.closingStock) || 0) : 10000;
          const total = op;
          const closing = total - sales;
          rows.push({
            id: `${k}-${curDate}`,
            date: curDate,
            openingStock: op,
            receiveStock: 0,
            totalStock: Number(total.toFixed(2)),
            sellStock: sales,
            closingStock: Number(closing.toFixed(2)),
            isFinalized: false
          });
        }
        next[k] = rows;
      });
      return next;
    });
  }, [selectedDate]);

  const updateReceivedStock = useCallback((fuelType, receivedQty) => {
    const k = normalizeFuelKey(fuelType);
    const rec = Number((parseFloat(receivedQty) || 0).toFixed(2));
    setFuelStockState(prev => {
      const current = prev[k] || { openingStock: 10000, receivedStock: 0, salesLitres: 0, totalStock: 10000, closingStock: 10000 };
      const total = current.openingStock + rec;
      const closing = total - current.salesLitres;
      return {
        ...prev,
        [k]: {
          ...current,
          receivedStock: rec,
          totalStock: Number(total.toFixed(2)),
          closingStock: Number(closing.toFixed(2))
        }
      };
    });

    setStockLedgerHistory(prev => {
      const next = { ...prev };
      const rows = next[k] ? [...next[k]] : [];
      const idx = rows.findIndex(r => r.date === selectedDate);
      if (idx >= 0) {
        const r = rows[idx];
        const op = parseFloat(r.openingStock) || 0;
        const sell = parseFloat(r.sellStock) || 0;
        const total = op + rec;
        const closing = total - sell;
        rows[idx] = {
          ...r,
          receiveStock: rec,
          totalStock: Number(total.toFixed(2)),
          closingStock: Number(closing.toFixed(2))
        };
        next[k] = rows;
      }
      return next;
    });
  }, [selectedDate]);

  // --- IN-MEMORY CUSTOMER LEDGER (JAMA RECOVERY) STATE & SYNC ---
  const [customerLedgerState, setCustomerLedgerState] = useState([]);

  const syncCreditorPayment = useCallback((entries) => {
    const curDate = workingStateRef.current.selectedDate || selectedDate;
    if (isHydratingRef.current || (activeLoadedDateRef.current && activeLoadedDateRef.current !== curDate)) {
      return;
    }
    if (!entries) {
      setCustomerLedgerState(prev => prev.length === 0 ? prev : []);
      return;
    }
    const list = Array.isArray(entries) ? entries : [entries];
    const formatted = list
      .filter(j => j && (parseFloat(j.amount) || 0) > 0 && (j.customerId || j.customerName))
      .map((j, idx) => {
        const mode = (j.paymentMode || 'Cash').toUpperCase();
        let displayMode = 'CASH IN HAND';
        if (mode.includes('CHEQUE')) displayMode = 'CHEQUE';
        else if (mode.includes('UPI')) displayMode = 'UPI';

        return {
          id: `live-jama-${j.id || j.syncId || `${j.customerId || j.customerName}-${idx}`}`,
          customerId: j.customerId,
          partyId: j.customerId,
          customerName: j.customerName,
          date: curDate,
          type: 'CREDIT',
          amount: parseFloat(j.amount) || 0,
          litres: 0,
          rate: 0,
          vehicleNo: displayMode,
          paymentMode: displayMode,
          notes: `${displayMode} - Shift Collection (${curDate})`,
          isLive: true
        };
      });

    setCustomerLedgerState(prev => {
      if (JSON.stringify(prev) === JSON.stringify(formatted)) return prev;
      try {
        window.dispatchEvent(new CustomEvent('live_customer_ledger_update', {
          detail: { date: curDate, entries: formatted }
        }));
      } catch (e) {}
      return formatted;
    });
  }, [selectedDate]);

  // --- IN-MEMORY SELL PATRAK BIFURCATION LIVE FEED ---
  const [sellPatrakLiveFeed, setSellPatrakLiveFeed] = useState(() => ({
    'PETROL (MS)': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 },
    'DIESEL (HSD)': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 },
    'SMART FUEL': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 }
  }));

  const updateSellPatrakFeed = useCallback((feedData) => {
    if (!feedData) return;
    setSellPatrakLiveFeed(prev => {
      let hasChange = false;
      const next = { ...prev };
      Object.entries(feedData).forEach(([k, v]) => {
        const normKey = normalizeFuelKey(k);
        if (next[normKey]) {
          const newTotal = Number((parseFloat(v.totalDispensed) || 0).toFixed(2));
          const newDebit = Number((parseFloat(v.debitLitres) || 0).toFixed(2));
          const newCash = Number((parseFloat(v.cashLitres) || 0).toFixed(2));
          if (
            next[normKey].totalDispensed !== newTotal ||
            next[normKey].debitLitres !== newDebit ||
            next[normKey].cashLitres !== newCash
          ) {
            hasChange = true;
            next[normKey] = {
              totalDispensed: newTotal,
              debitLitres: newDebit,
              cashLitres: newCash
            };
          }
        }
      });
      if (!hasChange) return prev;
      try {
        window.dispatchEvent(new CustomEvent('live_sell_patrak_update', {
          detail: { date: selectedDate, feed: feedData }
        }));
      } catch (e) {}
      return next;
    });
  }, [selectedDate]);

  // --- SHARED LUBRICANTS PRODUCTS MASTER (PURE SUPABASE CLOUD) ---
  const readUserLubricantProducts = useCallback((uid) => {
    if (!uid) return [];
    const scopedNew = getScopedLocalData(uid, 'lubricants_products', null);
    if (Array.isArray(scopedNew)) return scopedNew;
    const scoped = getScopedLocalData(uid, 'lubricant_products', null);
    if (Array.isArray(scoped)) return scoped;
    const userLubes = getScopedLocalData(uid, 'lubricants', null);
    if (Array.isArray(userLubes?.products)) return userLubes.products;
    return [];
  }, []);

  const persistUserLubricantProducts = useCallback((nextProducts, uid = currentUser?.id) => {
    const safeList = Array.isArray(nextProducts) ? nextProducts : [];
    try {
      if (uid) {
        setScopedLocalData(uid, 'lubricants_products', safeList);
        setScopedLocalData(uid, 'lubricant_products', safeList);
        const prevLubes = getScopedLocalData(uid, 'lubricants', {}) || {};
        const updatedLubes = {
          ...prevLubes,
          products: safeList,
          updatedAt: new Date().toISOString()
        };
        setScopedLocalData(uid, 'lubricants', updatedLubes);
        if (!cloudHydratedRef.current && !isUserCloudHydrated(uid)) return;
        upsertUserStationData(uid, {
          lubricantProducts: safeList,
          otherAccounts: { lubricantsStock: updatedLubes }
        }).catch(err => console.warn('[AppContext] Cloud lubricant products sync error:', err));
      }
      window.dispatchEvent(new Event('lubricant_matrix_updated'));
    } catch (e) {}
  }, [currentUser?.id]);

  const [lubricantProducts, setLubricantProducts] = useState([]);
  const lubricantProductsRef = useRef(lubricantProducts);
  lubricantProductsRef.current = lubricantProducts;

  const updateLubricantProducts = useCallback((newProducts) => {
    const safeList = Array.isArray(newProducts) ? newProducts : [];
    lubricantProductsRef.current = safeList;
    setLubricantProducts(safeList);
    persistUserLubricantProducts(safeList);
    return safeList;
  }, [persistUserLubricantProducts]);

  const addLubricantProduct = useCallback((product) => {
    const prev = Array.isArray(lubricantProductsRef.current) ? lubricantProductsRef.current : [];
    const exists = prev.some(p => (p.name || '').trim().toLowerCase() === (product.name || '').trim().toLowerCase());
    if (exists) return prev;
    const next = [...prev, product];
    lubricantProductsRef.current = next;
    setLubricantProducts(next);
    persistUserLubricantProducts(next);
    return next;
  }, [persistUserLubricantProducts]);

  const deleteLubricantProduct = useCallback((targetId, targetName) => {
    const prev = Array.isArray(lubricantProductsRef.current) ? lubricantProductsRef.current : [];
    const next = prev.filter(p => {
      const matchId = targetId && p.id === targetId;
      const matchName = targetName && (p.name || '').trim().toLowerCase() === targetName.trim().toLowerCase();
      return !matchId && !matchName;
    });
    lubricantProductsRef.current = next;
    setLubricantProducts(next);
    persistUserLubricantProducts(next);
    return next;
  }, [persistUserLubricantProducts]);

  // Sync lubricantProducts changes across browser events for active user
  useEffect(() => {
    let isMounted = true;
    const handleLubeSync = () => {
      if (!isMounted || !currentUser?.id) return;
      try {
        const list = readUserLubricantProducts(currentUser.id);
        setLubricantProducts(prev => (JSON.stringify(prev) === JSON.stringify(list) ? prev : list));
      } catch (e) {}
    };
    window.addEventListener('lubricant_matrix_updated', handleLubeSync);
    window.addEventListener('storage', handleLubeSync);
    return () => {
      isMounted = false;
      window.removeEventListener('lubricant_matrix_updated', handleLubeSync);
      window.removeEventListener('storage', handleLubeSync);
    };
  }, [currentUser?.id, readUserLubricantProducts]);

  // --- LIVE CNG DISPENSED VOLUME FROM ACTIVE NOZZLES ---
  const [cngDispensedLive, setCngDispensedLive] = useState(0);
  const updateCngDispensedLive = useCallback((val) => {
    const num = Number((parseFloat(val) || 0).toFixed(2));
    setCngDispensedLive(prev => prev === num ? prev : num);
    try {
      window.dispatchEvent(new CustomEvent('live_cng_sales_update', {
        detail: { date: selectedDate, volume: num }
      }));
    } catch (e) {}
  }, [selectedDate]);

  // --- SHARED OTHER ACCOUNTS MASTERS (STAFF HISAB & DAILY PUMP EXPENSES - CLOUD ONLY) ---
  const [staffRoster, setStaffRosterState] = useState([]);
  const staffRosterRef = useRef([]);
  const [ushinaDirectory, setUshinaDirectoryState] = useState(DEFAULT_USHINA_DIRECTORY);
  const ushinaDirectoryRef = useRef(DEFAULT_USHINA_DIRECTORY);

  const setUshinaDirectory = useCallback((valOrUpdater) => {
    setUshinaDirectoryState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safeNext = Array.isArray(next) ? next : [];
      ushinaDirectoryRef.current = safeNext;
      return safeNext;
    });
  }, []);

  const setStaffRoster = useCallback((valOrUpdater) => {
    setStaffRosterState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safeNext = Array.isArray(next) ? next : [];
      staffRosterRef.current = safeNext;
      return safeNext;
    });
  }, []);

  const [pumpExpenseCategories, setPumpExpenseCategories] = useState(DEFAULT_PUMP_EXPENSE_CATEGORIES);

  const [otherIncomeRegister, setOtherIncomeRegisterState] = useState([]);
  const otherIncomeRegisterRef = useRef([]);
  const setOtherIncomeRegister = useCallback((valOrUpdater) => {
    setOtherIncomeRegisterState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safeNext = Array.isArray(next) ? deepClone(next) : [];
      otherIncomeRegisterRef.current = safeNext;
      return safeNext;
    });
  }, []);

  const updateOtherIncomeRegister = useCallback(async (newList, { syncCloud = true } = {}) => {
    const uid = currentUser?.id;
    const safeList = Array.isArray(newList) ? deepClone(newList) : [];
    setOtherIncomeRegister(safeList);
    if (uid) {
      setScopedLocalData(uid, 'other_income_entries', safeList);
      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(uid))) {
        const res = await upsertUserStationData(uid, {
          otherIncomeRegister: safeList,
          other_income_entries: safeList
        }).catch((err) => ({ success: false, error: err?.message || 'Cloud save failed' }));
        if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
        if (!res?.success && res?.error) {
          showToast('Cloud Save Failed: ' + res.error, 'error');
        }
        return res;
      }
    }
    return { success: true };
  }, [currentUser?.id, setOtherIncomeRegister, showToast]);

  const [testingsEntries, setTestingsEntriesState] = useState([]);
  const testingsEntriesRef = useRef([]);
  const setTestingsEntries = useCallback((valOrUpdater) => {
    setTestingsEntriesState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safeNext = Array.isArray(next) ? deepClone(next) : [];
      testingsEntriesRef.current = safeNext;
      return safeNext;
    });
  }, []);

  const updateTestingsEntries = useCallback(async (newList, { syncCloud = true } = {}) => {
    const uid = currentUser?.id;
    const safeList = Array.isArray(newList) ? deepClone(newList) : [];
    setTestingsEntries(safeList);
    if (uid) {
      setScopedLocalData(uid, 'testings_entries', safeList);
      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(uid))) {
        const res = await upsertUserStationData(uid, {
          testingsEntries: safeList,
          testings_entries: safeList
        }).catch((err) => ({ success: false, error: err?.message || 'Cloud save failed' }));
        if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
        if (!res?.success && res?.error) {
          showToast('Cloud Save Failed: ' + res.error, 'error');
        }
        return res;
      }
    }
    return { success: true };
  }, [currentUser?.id, setTestingsEntries, showToast]);

  const [testingsShowSpeed, setTestingsShowSpeedState] = useState(false);
  const testingsShowSpeedRef = useRef(false);
  const setTestingsShowSpeed = useCallback((val) => {
    const boolVal = Boolean(val);
    testingsShowSpeedRef.current = boolVal;
    setTestingsShowSpeedState(boolVal);
  }, []);

  const updateTestingsShowSpeed = useCallback(async (nextBool, { syncCloud = true } = {}) => {
    const uid = currentUser?.id;
    const boolVal = Boolean(nextBool);
    setTestingsShowSpeed(boolVal);
    if (uid && syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(uid))) {
      const res = await upsertUserStationData(uid, {
        testingsShowSpeed: boolVal,
        testings_show_speed: boolVal
      }).catch((err) => ({ success: false, error: err?.message || 'Cloud save failed' }));
      if (res?.updatedAt) {
        lastSyncedUpdatedAtRef.current = res.updatedAt;
      }
      return res;
    }
    return { success: true };
  }, [currentUser?.id, setTestingsShowSpeed]);

  const [densityLogs, setDensityLogsState] = useState([]);
  const densityLogsRef = useRef([]);
  const setDensityLogs = useCallback((valOrUpdater) => {
    setDensityLogsState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safeNext = Array.isArray(next) ? deepClone(next) : [];
      densityLogsRef.current = safeNext;
      return safeNext;
    });
  }, []);

  const updateDensityLogs = useCallback(async (newList, { syncCloud = true } = {}) => {
    const uid = currentUser?.id;
    const safeList = Array.isArray(newList) ? deepClone(newList) : [];
    setDensityLogs(safeList);
    if (uid) {
      setScopedLocalData(uid, 'density_logs', safeList);
      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(uid))) {
        const res = await upsertUserStationData(uid, {
          densityLogs: safeList,
          density_logs: safeList
        }).catch((err) => ({ success: false, error: err?.message || 'Cloud save failed' }));
        if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
        if (!res?.success && res?.error) {
          showToast('Cloud Save Failed: ' + res.error, 'error');
        }
        return res;
      }
    }
    return { success: true };
  }, [currentUser?.id, setDensityLogs, showToast]);

  const [dsrRecords, setDsrRecordsState] = useState({});
  const dsrRecordsRef = useRef({});
  const setDsrRecords = useCallback((valOrUpdater) => {
    setDsrRecordsState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safeNext = next && typeof next === 'object' && !Array.isArray(next) ? deepClone(next) : {};
      dsrRecordsRef.current = safeNext;
      return safeNext;
    });
  }, []);

  const updateDsrRecords = useCallback(async (nextObj, { syncCloud = true } = {}) => {
    const uid = currentUser?.id;
    const safeObj = nextObj && typeof nextObj === 'object' && !Array.isArray(nextObj) ? deepClone(nextObj) : {};
    setDsrRecords(safeObj);
    if (uid) {
      setScopedLocalData(uid, 'dsr_records', safeObj);
      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(uid))) {
        const res = await upsertUserStationData(uid, {
          dsrRecords: safeObj,
          dsr_records: safeObj
        }).catch((err) => ({ success: false, error: err?.message || 'Cloud save failed' }));
        if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
        if (!res?.success && res?.error) {
          showToast('Cloud Save Failed: ' + res.error, 'error');
        }
        return res;
      }
    }
    return { success: true };
  }, [currentUser?.id, setDsrRecords, showToast]);

  const [bankDigitalLedger, setBankDigitalLedgerState] = useState({ upi: [], atm: [], smartMoney: [] });
  const bankDigitalLedgerRef = useRef({ upi: [], atm: [], smartMoney: [] });
  const setBankDigitalLedger = useCallback((valOrUpdater) => {
    setBankDigitalLedgerState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safeNext = {
        upi: Array.isArray(next?.upi) ? deepClone(next.upi) : [],
        atm: Array.isArray(next?.atm) ? deepClone(next.atm) : [],
        smartMoney: Array.isArray(next?.smartMoney) ? deepClone(next.smartMoney) : []
      };
      bankDigitalLedgerRef.current = safeNext;
      return safeNext;
    });
  }, []);

  const updateBankDigitalLedger = useCallback(async (nextObj, { syncCloud = true } = {}) => {
    const uid = currentUser?.id;
    const safeNext = {
      upi: Array.isArray(nextObj?.upi) ? deepClone(nextObj.upi) : [],
      atm: Array.isArray(nextObj?.atm) ? deepClone(nextObj.atm) : [],
      smartMoney: Array.isArray(nextObj?.smartMoney) ? deepClone(nextObj.smartMoney) : []
    };
    setBankDigitalLedger(safeNext);
    if (uid) {
      setScopedLocalData(uid, 'bank_hisab_digital', safeNext);
      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(uid))) {
        const res = await upsertUserStationData(uid, {
          bankDigitalLedger: safeNext,
          bank_hisab_digital: safeNext
        }).catch((err) => ({ success: false, error: err?.message || 'Cloud save failed' }));
        if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
        if (!res?.success && res?.error) {
          showToast('Cloud Save Failed: ' + res.error, 'error');
        }
        return res;
      }
    }
    return { success: true };
  }, [currentUser?.id, setBankDigitalLedger, showToast]);

  const normalizeStaffEntry = useCallback((emp, idx = 0) => ({
    id: emp?.id || `emp-${idx + 1}-${Date.now()}`,
    name: String(emp?.name || '').trim(),
    role: String(emp?.role || '').trim(),
    shift: emp?.shift || 'Day Shift',
    mobile: String(emp?.mobile || emp?.phone || '').trim(),
    aadhaarNumber: String(emp?.aadhaarNumber || '').trim(),
    address: String(emp?.address || '').trim(),
    openingBalance: Number(emp?.openingBalance) || 0,
    salaryType: emp?.salaryType || 'daily',
    dailyRate: Number(emp?.dailyRate) || 0,
    monthlySalary: Number(emp?.monthlySalary) || 0
  }), []);

  const syncDirectoryWithRoster = useCallback((rosterList = [], existingDir = []) => {
    const safeRoster = Array.isArray(rosterList) ? rosterList : [];
    const safeDir = Array.isArray(existingDir) ? existingDir : [];
    const matchedDirIndices = new Set();

    const mergedRosterAccounts = safeRoster
      .filter(emp => (emp?.name || '').trim().length > 0)
      .map((emp, idx) => {
        const empId = String(emp.id || `emp-${idx + 1}`);
        const empNormName = String(emp.name || '').trim().toLowerCase();
        const matchIdx = safeDir.findIndex((u, uIdx) => {
          if (matchedDirIndices.has(uIdx)) return false;
          const uStaffId = u?.staffId ? String(u.staffId) : '';
          const uId = u?.id ? String(u.id) : '';
          const uName = String(u?.name || '').trim().toLowerCase();
          return (uStaffId && uStaffId === empId) || uId === empId || (uName && uName === empNormName);
        });
        const matched = matchIdx >= 0 ? safeDir[matchIdx] : null;
        if (matchIdx >= 0) matchedDirIndices.add(matchIdx);

        const resolvedOpening =
          emp?.openingBalance !== undefined && emp?.openingBalance !== null
            ? Number(emp.openingBalance) || 0
            : (Number(matched?.openingBalance) || 0);

        return {
          id: matched?.id || empId,
          staffId: empId,
          name: String(emp.name || '').trim(),
          category: String(emp.role || matched?.category || 'Staff').trim(),
          phone: String(emp.mobile || emp.phone || matched?.phone || '').trim(),
          openingBalance: resolvedOpening,
          jamaEntries: Array.isArray(matched?.jamaEntries) ? matched.jamaEntries : [],
          udharEntries: Array.isArray(matched?.udharEntries) ? matched.udharEntries : []
        };
      });

    // Backward compatibility: keep any unmatched legacy Ushina accounts intact without data loss
    const preservedLegacy = safeDir
      .filter((_, uIdx) => !matchedDirIndices.has(uIdx))
      .map((u, idx) => ({
        id: u?.id || `ush-legacy-${idx + 1}`,
        staffId: u?.staffId || null,
        name: String(u?.name || '').trim(),
        category: u?.category || 'Staff Hisab',
        phone: u?.phone || '',
        openingBalance: Number(u?.openingBalance) || 0,
        jamaEntries: Array.isArray(u?.jamaEntries) ? u.jamaEntries : [],
        udharEntries: Array.isArray(u?.udharEntries) ? u.udharEntries : [],
        isLegacyAccount: true
      }))
      .filter(u => u.name.length > 0);

    return [...mergedRosterAccounts, ...preservedLegacy];
  }, []);

  const updateStaffRoster = useCallback(async (newRoster, { syncCloud = true } = {}) => {
    const normalized = Array.isArray(newRoster)
      ? newRoster.map((emp, idx) => normalizeStaffEntry(emp, idx)).filter(emp => emp.name.length > 0)
      : [];

    setStaffRoster(normalized);
    const syncedDirectory = syncDirectoryWithRoster(normalized, ushinaDirectoryRef.current);
    setUshinaDirectory(syncedDirectory);

    if (currentUser?.id) {
      setScopedLocalData(currentUser.id, 'staff_roster', normalized);
      const prevAtt = getScopedLocalData(currentUser.id, 'staff_attendance', null) || {};
      setScopedLocalData(currentUser.id, 'staff_attendance', {
        ...prevAtt,
        roster: normalized
      });
      setScopedLocalData(currentUser.id, 'pump_ushina_directory', syncedDirectory);

      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(currentUser.id))) {
        const res = await upsertUserStationData(currentUser.id, {
          staffAttendance: {
            ...prevAtt,
            roster: normalized
          },
          otherAccounts: { ushinaDirectory: syncedDirectory }
        }).catch((err) => ({ success: false, error: err?.message || 'Cloud sync failed' }));

        if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
        if (!res?.success && res?.error) {
          showToast('Cloud Save Failed: ' + res.error, 'error');
        }
      }
    }

    try {
      window.dispatchEvent(new Event('staff_roster_updated'));
      window.dispatchEvent(new Event('ushina_directory_updated'));
    } catch (e) {}

    return normalized;
  }, [currentUser?.id, normalizeStaffEntry, setStaffRoster, setUshinaDirectory, syncDirectoryWithRoster]);

  const updateUshinaDirectory = useCallback((newList, { syncCloud = true } = {}) => {
    const list = Array.isArray(newList) ? newList.map((u, i) => ({
      id: u?.id || u?.staffId || `ush-${i + 1}`,
      staffId: u?.staffId || null,
      name: u?.name || '',
      category: u?.category || 'Staff & Partner Upad',
      phone: u?.phone || '',
      openingBalance: parseFloat(u?.openingBalance) || 0,
      jamaEntries: Array.isArray(u?.jamaEntries) ? u.jamaEntries : [],
      udharEntries: Array.isArray(u?.udharEntries) ? u.udharEntries : [],
      ...(u?.isLegacyAccount ? { isLegacyAccount: true } : {})
    })) : [];
    setUshinaDirectory(list);
    if (currentUser?.id) {
      setScopedLocalData(currentUser.id, 'pump_ushina_directory', list);
      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(currentUser.id))) {
        upsertUserStationData(currentUser.id, {
          otherAccounts: { ushinaDirectory: list }
        }).then((res) => {
          if (res?.updatedAt) lastSyncedUpdatedAtRef.current = res.updatedAt;
        }).catch(() => {});
      }
    }
    try {
      window.dispatchEvent(new Event('ushina_directory_updated'));
    } catch (e) {}
    return list;
  }, [currentUser?.id, setUshinaDirectory]);

  const updatePumpExpenseCategories = useCallback((newList) => {
    const list = Array.isArray(newList) ? newList.map((e, i) => ({
      id: e?.id || `exp-cat-${i + 1}`,
      name: e?.name || '',
      category: e?.category || 'Daily Operations',
      entries: Array.isArray(e?.entries) ? e.entries : []
    })) : [];
    setPumpExpenseCategories(list);
    if (currentUser?.id) {
      setScopedLocalData(currentUser.id, 'pump_expense_categories', list);
      if (cloudHydratedRef.current || isUserCloudHydrated(currentUser.id)) {
        upsertUserStationData(currentUser.id, {
          otherAccounts: { pumpExpenses: list }
        }).catch(() => {});
      }
    }
    try {
      window.dispatchEvent(new Event('pump_expense_categories_updated'));
    } catch (e) {}
  }, [currentUser?.id]);

  useEffect(() => {
    let isMounted = true;
    const handleOaSync = () => {
      if (!isMounted || !currentUser?.id) return;
      const savedUsh = getScopedLocalData(currentUser.id, 'pump_ushina_directory', null);
      if (Array.isArray(savedUsh)) {
        setUshinaDirectory(prev => (JSON.stringify(prev) === JSON.stringify(savedUsh) ? prev : savedUsh));
      }
      const savedExp = getScopedLocalData(currentUser.id, 'pump_expense_categories', null);
      if (Array.isArray(savedExp)) {
        setPumpExpenseCategories(prev => (JSON.stringify(prev) === JSON.stringify(savedExp) ? prev : savedExp));
      }
    };
    window.addEventListener('ushina_directory_updated', handleOaSync);
    window.addEventListener('pump_expense_categories_updated', handleOaSync);
    return () => {
      isMounted = false;
      window.removeEventListener('ushina_directory_updated', handleOaSync);
      window.removeEventListener('pump_expense_categories_updated', handleOaSync);
    };
  }, [currentUser?.id]);

  // --- GLOBAL PRODUCT CATALOG STATE ---
  const [productCatalog, setProductCatalog] = useState(DEFAULT_PRODUCT_CATALOG);

  // --- GLOBAL BANK ACCOUNTS MASTER STATE ---
  const [bankAccountsMaster, setBankAccountsMasterState] = useState(DEFAULT_BANK_ACCOUNTS);
  const bankAccountsMasterRef = useRef(DEFAULT_BANK_ACCOUNTS);
  const setBankAccountsMaster = useCallback((valOrUpdater) => {
    setBankAccountsMasterState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safe = Array.isArray(next) ? deepClone(next) : [];
      bankAccountsMasterRef.current = safe;
      return safe;
    });
  }, []);

  // Listen for real-time bank update events across components
  useEffect(() => {
    let isMounted = true;
    const handleSync = () => {
      if (!isMounted) return;
      const current = getMasterBankAccounts(currentUser?.id);
      setBankAccountsMaster(prev => (JSON.stringify(prev) === JSON.stringify(current) ? prev : current));
    };

    window.addEventListener('bank_accounts_updated', handleSync);
    return () => {
      isMounted = false;
      window.removeEventListener('bank_accounts_updated', handleSync);
    };
  }, [currentUser?.id]);

  // --- STATION PROFILE & BUSINESS SETTINGS (PURE SUPABASE CLOUD) ---
  const [stationProfile, setStationProfile] = useState(DEFAULT_STATION_PROFILE);

  // --- GLOBAL OPENING SHREE SILAK & DATE-KEYED RECORDS / PDF VAULT ---
  const [openingShreeSilak, setOpeningShreeSilak] = useState(0);

  const [recordsByDate, setRecordsByDate] = useState({});
  const recordsByDateRef = useRef(recordsByDate);
  recordsByDateRef.current = recordsByDate;

  const [pdfArchive, setPdfArchive] = useState([]);
  const pdfArchiveRef = useRef(pdfArchive);
  pdfArchiveRef.current = pdfArchive;

  const [tankConfigs, setTankConfigs] = useState(DEFAULT_TANK_CONFIGS);
  const tankConfigsRef = useRef(tankConfigs);
  tankConfigsRef.current = tankConfigs;

  const [mpdConfigs, setMpdConfigsState] = useState(DEFAULT_MPD_CONFIGS);
  const mpdConfigsRef = useRef(mpdConfigs);
  mpdConfigsRef.current = mpdConfigs;
  const mpdConfigExplicitRef = useRef(false);

  const setMpdConfigs = useCallback((nextListOrUpdater) => {
    mpdConfigExplicitRef.current = true;
    setMpdConfigsState(prev => {
      const raw = typeof nextListOrUpdater === 'function' ? nextListOrUpdater(prev) : nextListOrUpdater;
      const cleaned = normalizeMpdConfigs(raw);
      mpdConfigsRef.current = cleaned;
      return cleaned;
    });
  }, []);

  // Initialize IndexedDB table state only when unauthenticated
  useEffect(() => {
    const loadDbSettings = async () => {
      if (currentUser?.id) {
        scheduleHydrationSettle(150);
        return;
      }
      try {
        const rec = await db.settings.get('station_profile');
        if (rec) {
          const { id, key, ...cleanProfile } = rec;
          setStationProfile(prev => ({
            ...prev,
            ...cleanProfile,
            isOnboarded: Boolean(prev.isOnboarded || cleanProfile.isOnboarded)
          }));
        }

        const catRec = await db.settings.get('pump_product_catalog');
        if (catRec && catRec.data && Array.isArray(catRec.data) && catRec.data.length > 0) {
          setProductCatalog(catRec.data);
        } else {
          setProductCatalog(DEFAULT_PRODUCT_CATALOG);
          await db.settings.put({
            key: 'pump_product_catalog',
            data: DEFAULT_PRODUCT_CATALOG,
            updatedAt: new Date().toISOString()
          });
        }

        const currentMaster = getMasterBankAccounts();
        const bankRec = await db.settings.get('bank_accounts_master');
        const bankHisabRec = await db.settings.get('bank_hisab_store');

        let finalBankAccounts = currentMaster;
        if (bankRec && bankRec.data && Array.isArray(bankRec.data)) {
          finalBankAccounts = bankRec.data;
        } else if (bankHisabRec && bankHisabRec.data && Array.isArray(bankHisabRec.data.bank_accounts)) {
          finalBankAccounts = bankHisabRec.data.bank_accounts;
        }

        setBankAccountsMaster(finalBankAccounts);
        await saveMasterBankAccounts(finalBankAccounts);

        const ushRec = (await db.settings.get('other_accounts_ushina')) || (await db.settings.get('vividh_khata_accounts'));
        if (ushRec && Array.isArray(ushRec.data)) {
          setUshinaDirectory(ushRec.data);
        }

        const expRec = await db.settings.get('pump_direct_expenses');
        if (expRec && Array.isArray(expRec.data)) {
          setPumpExpenseCategories(expRec.data);
        }

        const lastRatesRec = await db.settings.get('pump_last_fuel_rates');
        if (lastRatesRec && lastRatesRec.data && typeof lastRatesRec.data === 'object') {
          setRates(prev => ({ ...prev, ...lastRatesRec.data }));
        }
      } catch (err) {
        console.error('Error loading settings from DB:', err);
      } finally {
        scheduleHydrationSettle(150);
      }
    };
    if (dbReady) {
      isHydratingRef.current = true;
      loadDbSettings();
    }
  }, [dbReady]);

  const updateProductCatalog = async (newCatalog) => {
    setProductCatalog(newCatalog);
    try {
      await db.settings.put({
        key: 'pump_product_catalog',
        data: newCatalog,
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error('Error saving product catalog to DB:', err);
    }
  };

  const updateBankAccountsMaster = async (newAccounts, { syncCloud = true } = {}) => {
    const safeList = Array.isArray(newAccounts) ? deepClone(newAccounts) : [];
    setBankAccountsMaster(safeList);
    await saveMasterBankAccounts(safeList, currentUser?.id);
    if (syncCloud && currentUser?.id && (cloudHydratedRef.current || isUserCloudHydrated(currentUser.id))) {
      const res = await upsertUserStationData(currentUser.id, {
        bankAccountsMaster: safeList,
        bankHisab: safeList
      }).catch(() => null);
      if (res?.updatedAt) {
        lastSyncedUpdatedAtRef.current = res.updatedAt;
      }
    }
  };

  // Update window document title dynamically whenever fuel station name changes
  useEffect(() => {
    const name = stationProfile?.fuelStationName || 'SHITAL PETROL PUMP';
    document.title = `${name} - MY PUMP ERP`;
  }, [stationProfile]);

  const prevUserIdRef = useRef(null);
  const currentLoadedShiftKeyRef = useRef('');

  const resetAllWorkspaceStatesClean = useCallback(async (clearSharedDbTables = false, wipeUserId = null) => {
    setSelectedDateState(getYesterdayISO());
    setStationProfile(DEFAULT_STATION_PROFILE);
    setOpeningShreeSilak(0);
    setRates({ 'Motor Spirit (Petrol)': 0, 'High Speed Diesel': 0, 'Speed Petrol': 0, 'CNG': 0 });
    setNozzles([]);
    setDips({ msDipCm: 0, msDipLiters: 0, hsdDipCm: 0, hsdDipLiters: 0, speedDipCm: 0, speedDipLiters: 0 });
    lubricantProductsRef.current = [];
    setLubricantProducts([]);
    setStaffRoster([]);
    setUshinaDirectory([]);
    setPumpExpenseCategories([]);
    setOtherIncomeRegister([]);
    setTestingsEntries([]);
    setTestingsShowSpeed(false);
    setDensityLogs([]);
    setDsrRecords({});
    setBankDigitalLedger({ upi: [], atm: [], smartMoney: [] });
    setBankAccountsMaster([]);
    setCustomerList([]);
    setLedgerEntries([]);
    setCustomerLedgerState([]);
    setFuelStockState({
      'PETROL (MS)': { openingStock: 0, receivedStock: 0, salesLitres: 0, totalStock: 0, closingStock: 0 },
      'DIESEL (HSD)': { openingStock: 0, receivedStock: 0, salesLitres: 0, totalStock: 0, closingStock: 0 },
      'SMART FUEL': { openingStock: 0, receivedStock: 0, salesLitres: 0, totalStock: 0, closingStock: 0 }
    });
    const yesterdayStr = getYesterdayISO();
    setStockLedgerHistory({
      'PETROL (MS)': [{ id: 'ms-init', date: yesterdayStr, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }],
      'DIESEL (HSD)': [{ id: 'hsd-init', date: yesterdayStr, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }],
      'SMART FUEL': [{ id: 'smart-init', date: yesterdayStr, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }]
    });
    setSellPatrakLiveFeed({
      'PETROL (MS)': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 },
      'DIESEL (HSD)': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 },
      'SMART FUEL': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 }
    });
    setCngDispensedLive(0);
    setProductCatalog(DEFAULT_PRODUCT_CATALOG);
    recordsByDateRef.current = {};
    setRecordsByDate({});
    pdfArchiveRef.current = [];
    setPdfArchive([]);
    tankConfigsRef.current = DEFAULT_TANK_CONFIGS;
    setTankConfigs(DEFAULT_TANK_CONFIGS);
    mpdConfigExplicitRef.current = false;
    mpdConfigsRef.current = DEFAULT_MPD_CONFIGS;
    setMpdConfigsState(DEFAULT_MPD_CONFIGS);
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
    setHasUnsavedChanges(false);
    hasUnsavedChangesRef.current = false;
    hasUserEditedRef.current = false;
    activeLoadedDateRef.current = null;
    moduleDirtyRef.current = false;
    currentLoadedShiftKeyRef.current = '';
    cloudHydratedRef.current = false;
    setCloudHydrated(false);
    lastSyncedUpdatedAtRef.current = null;

    clearMemoryCloudStore(wipeUserId || undefined);

    if (clearSharedDbTables && dbReady) {
      try {
        await Promise.all([
          db.dailySnapshots?.clear(),
          db.nozzleReadings?.clear(),
          db.lubricants?.clear(),
          db.debitEntries?.clear(),
          db.jamaEntries?.clear(),
          db.otherIncome?.clear(),
          db.expenses?.clear(),
          db.upiLogs?.clear(),
          db.bankDeposits?.clear(),
          db.cashDenominations?.clear(),
          db.tanks?.clear(),
          db.tankLedger?.clear(),
          db.customers?.clear(),
          db.ledgerEntries?.clear(),
          db.settings?.clear()
        ].filter(Boolean));
      } catch (e) {
        console.warn('[AppContext] Shared IndexedDB clear warning:', e);
      }
    }
  }, [dbReady]);

  // Enterprise Supabase Cloud-Only Data Hydration & Strict Isolation on Sign-In / Sign-Out / Account Switch
  const hydrateFromCloudRow = useCallback((stationRow, uid, isNew = false, { allowOverwrite = false, skipShiftWorkingFields = false } = {}) => {
    if (!stationRow || typeof stationRow !== 'object') return;
    if (!allowOverwrite && (hasUserEditedRef.current || hasUnsavedChangesRef.current)) {
      return;
    }

    if (stationRow.updated_at) {
      lastSyncedUpdatedAtRef.current = stationRow.updated_at;
    }

    if (stationRow.station_profile && typeof stationRow.station_profile === 'object') {
      const hasOnboardedFlag = Boolean(
        stationRow.station_profile?.isOnboarded || !isNew
      );
      const mergedProfile = {
        ...DEFAULT_STATION_PROFILE,
        ...stationRow.station_profile,
        isOnboarded: hasOnboardedFlag
      };
      setStationProfile(prev => ({
        ...DEFAULT_STATION_PROFILE,
        ...prev,
        ...mergedProfile,
        isOnboarded: hasOnboardedFlag
      }));
      setScopedLocalData(uid, 'station_profile', mergedProfile);
      setScopedLocalData(uid, 'onboarded', hasOnboardedFlag ? 'true' : 'false');
    }

    const defaultRates = { 'Motor Spirit (Petrol)': 0, 'High Speed Diesel': 0, 'Speed Petrol': 0, 'CNG': 0 };
    if (stationRow.fuel_rates && typeof stationRow.fuel_rates === 'object' && (!isNew || Object.keys(stationRow.fuel_rates).length > 0)) {
      const mergedRates = { ...defaultRates, ...stationRow.fuel_rates };
      setRates(mergedRates);
      setScopedLocalData(uid, 'pump_last_fuel_rates', mergedRates);
      setScopedLocalData(uid, 'locked_fuel_rates', mergedRates);
    } else if (isNew) {
      setRates(defaultRates);
    }

    if (Array.isArray(stationRow.nozzle_config)) {
      const cleanNozzles = stationRow.nozzle_config.map((n, idx) => ({
        ...n,
        nozzleId: String(n?.nozzleId || `N${idx + 1}`).replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '').trim()
      }));
      if (!skipShiftWorkingFields) {
        setNozzles(deepClone(cleanNozzles));
      }
      setScopedLocalData(uid, 'pump_nozzle_master_config', cleanNozzles);
    } else if (isNew && !skipShiftWorkingFields) {
      setNozzles([]);
    }

    const cloudMpdConfig =
      (Array.isArray(stationRow.mpd_config) ? stationRow.mpd_config : null) ??
      (Array.isArray(stationRow.station_data?.mpd_config) ? stationRow.station_data.mpd_config : null) ??
      (Array.isArray(stationRow.other_accounts?.mpdConfig) ? stationRow.other_accounts.mpdConfig : null);
    if (Array.isArray(cloudMpdConfig)) {
      const normMpds = normalizeMpdConfigs(cloudMpdConfig);
      mpdConfigExplicitRef.current = true;
      mpdConfigsRef.current = normMpds;
      setMpdConfigsState(normMpds);
      setScopedLocalData(uid, 'mpd_config', normMpds);
    } else if (!isNew && Array.isArray(stationRow.nozzle_config) && stationRow.nozzle_config.length > 0) {
      const derivedMpds = normalizeMpdConfigs(
        stationRow.nozzle_config.map((n, idx) => resolveNozzleMpdId(n, idx))
      );
      mpdConfigExplicitRef.current = true;
      mpdConfigsRef.current = derivedMpds;
      setMpdConfigsState(derivedMpds);
      setScopedLocalData(uid, 'mpd_config', derivedMpds);
    } else if (isNew) {
      mpdConfigExplicitRef.current = false;
      mpdConfigsRef.current = DEFAULT_MPD_CONFIGS;
      setMpdConfigsState(DEFAULT_MPD_CONFIGS);
    }

    const defaultDips = { msDipCm: 0, msDipLiters: 0, hsdDipCm: 0, hsdDipLiters: 0, speedDipCm: 0, speedDipLiters: 0 };
    if (stationRow.dip_levels && typeof stationRow.dip_levels === 'object') {
      const mergedDips = { ...defaultDips, ...stationRow.dip_levels };
      if (!skipShiftWorkingFields) {
        setDips(deepClone(mergedDips));
      }
      setScopedLocalData(uid, 'pump_last_dip_levels', mergedDips);
    } else if (isNew && !skipShiftWorkingFields) {
      setDips(defaultDips);
    }

    const cloudUshina = Array.isArray(stationRow.other_accounts?.ushinaDirectory)
      ? stationRow.other_accounts.ushinaDirectory
      : (isNew ? [] : ushinaDirectoryRef.current);
    if (Array.isArray(stationRow.other_accounts?.ushinaDirectory)) {
      setUshinaDirectory(stationRow.other_accounts.ushinaDirectory);
      setScopedLocalData(uid, 'pump_ushina_directory', stationRow.other_accounts.ushinaDirectory);
    } else if (isNew) {
      setUshinaDirectory([]);
    }

    if (Array.isArray(stationRow.other_accounts?.pumpExpenses)) {
      setPumpExpenseCategories(stationRow.other_accounts.pumpExpenses);
      setScopedLocalData(uid, 'pump_expense_categories', stationRow.other_accounts.pumpExpenses);
    } else if (isNew) {
      setPumpExpenseCategories([]);
    }

    if (Array.isArray(stationRow.bank_hisab)) {
      const clonedBanks = deepClone(stationRow.bank_hisab);
      setBankAccountsMaster(clonedBanks);
      setScopedLocalData(uid, 'pump_bank_accounts', clonedBanks);
      setScopedLocalData(uid, 'pump_bank_accounts_master', clonedBanks);
    } else if (isNew) {
      setBankAccountsMaster([]);
    }

    const cloudOtherIncome =
      (Array.isArray(stationRow.other_income_entries) ? stationRow.other_income_entries : null) ??
      (Array.isArray(stationRow.other_accounts?.otherIncomeEntries) ? stationRow.other_accounts.otherIncomeEntries : null) ??
      (isNew ? [] : null);
    if (Array.isArray(cloudOtherIncome)) {
      const clonedInc = deepClone(cloudOtherIncome);
      setOtherIncomeRegister(clonedInc);
      setScopedLocalData(uid, 'other_income_entries', clonedInc);
    }

    const cloudTestings =
      (Array.isArray(stationRow.testings_entries) ? stationRow.testings_entries : null) ??
      (Array.isArray(stationRow.other_accounts?.testingsEntries) ? stationRow.other_accounts.testingsEntries : null) ??
      (isNew ? [] : null);
    if (Array.isArray(cloudTestings)) {
      const clonedTest = deepClone(cloudTestings);
      setTestingsEntries(clonedTest);
      setScopedLocalData(uid, 'testings_entries', clonedTest);
    }
    if (stationRow.testings_show_speed !== undefined || stationRow.other_accounts?.testingsShowSpeed !== undefined) {
      setTestingsShowSpeed(Boolean(stationRow.testings_show_speed ?? stationRow.other_accounts?.testingsShowSpeed));
    }

    const cloudDensityLogs =
      (Array.isArray(stationRow.density_logs) ? stationRow.density_logs : null) ??
      (Array.isArray(stationRow.other_accounts?.densityLogs) ? stationRow.other_accounts.densityLogs : null) ??
      (isNew ? [] : null);
    if (Array.isArray(cloudDensityLogs)) {
      const clonedDen = deepClone(cloudDensityLogs);
      setDensityLogs(clonedDen);
      setScopedLocalData(uid, 'density_logs', clonedDen);
    }

    const cloudDsrRecords =
      (stationRow.dsr_records && typeof stationRow.dsr_records === 'object' ? stationRow.dsr_records : null) ??
      (stationRow.station_data?.dsr_records && typeof stationRow.station_data.dsr_records === 'object' ? stationRow.station_data.dsr_records : null) ??
      (stationRow.other_accounts?.dsrRecords && typeof stationRow.other_accounts.dsrRecords === 'object' ? stationRow.other_accounts.dsrRecords : null) ??
      (isNew ? {} : null);
    if (cloudDsrRecords && !Array.isArray(cloudDsrRecords)) {
      const clonedDsr = deepClone(cloudDsrRecords);
      setDsrRecords(clonedDsr);
      setScopedLocalData(uid, 'dsr_records', clonedDsr);
    }

    const cloudBankDigital =
      (stationRow.bank_hisab_digital && typeof stationRow.bank_hisab_digital === 'object' ? stationRow.bank_hisab_digital : null) ??
      (stationRow.other_accounts?.bankHisabDigital && typeof stationRow.other_accounts.bankHisabDigital === 'object' ? stationRow.other_accounts.bankHisabDigital : null) ??
      (isNew ? { upi: [], atm: [], smartMoney: [] } : null);
    if (cloudBankDigital) {
      const clonedDigital = {
        upi: Array.isArray(cloudBankDigital.upi) ? deepClone(cloudBankDigital.upi) : [],
        atm: Array.isArray(cloudBankDigital.atm) ? deepClone(cloudBankDigital.atm) : [],
        smartMoney: Array.isArray(cloudBankDigital.smartMoney) ? deepClone(cloudBankDigital.smartMoney) : []
      };
      setBankDigitalLedger(clonedDigital);
      setScopedLocalData(uid, 'bank_hisab_digital', clonedDigital);
    }

    const cloudParties =
      (Array.isArray(stationRow.debit_credit_ledger?.parties) ? stationRow.debit_credit_ledger.parties : null) ??
      (Array.isArray(stationRow.other_accounts?.parties) ? stationRow.other_accounts.parties : null) ??
      (isNew ? [] : null);
    const cloudLedgerEntries =
      (Array.isArray(stationRow.debit_credit_ledger?.entries) ? stationRow.debit_credit_ledger.entries : null) ??
      (isNew ? [] : null);

    if (Array.isArray(cloudParties)) {
      const clonedParties = deepClone(cloudParties);
      setCustomerList(clonedParties);
      setScopedLocalData(uid, 'parties', clonedParties);
      saveMasterParties(clonedParties, uid);
    }
    if (Array.isArray(cloudLedgerEntries)) {
      const clonedEntries = deepClone(cloudLedgerEntries);
      setLedgerEntries(clonedEntries);
      setScopedLocalData(uid, 'debit_credit_ledger', {
        parties: Array.isArray(cloudParties) ? deepClone(cloudParties) : customerListRef.current,
        entries: clonedEntries
      });
    }
    if (Array.isArray(cloudParties) || Array.isArray(cloudLedgerEntries)) {
      try {
        window.dispatchEvent(new Event('pump_parties_updated'));
        window.dispatchEvent(new Event('ledger_updated'));
      } catch (e) {}
    }

    const cloudStaff =
      (stationRow.staff_attendance && typeof stationRow.staff_attendance === 'object' ? stationRow.staff_attendance : null) ||
      (stationRow.other_accounts?.staffAttendance && typeof stationRow.other_accounts.staffAttendance === 'object' ? stationRow.other_accounts.staffAttendance : null);
    if (cloudStaff) {
      const mergedStaff = {
        roster: [],
        attendanceRecords: {},
        attendanceByMonth: {},
        advancesByMonth: {},
        ...cloudStaff
      };
      const cleanRoster = Array.isArray(mergedStaff.roster)
        ? mergedStaff.roster.map((emp, idx) => normalizeStaffEntry(emp, idx)).filter(emp => emp.name.length > 0)
        : [];
      setStaffRoster(cleanRoster);
      const syncedDir = syncDirectoryWithRoster(cleanRoster, Array.isArray(cloudUshina) ? cloudUshina : []);
      setUshinaDirectory(syncedDir);
      setScopedLocalData(uid, 'pump_ushina_directory', syncedDir);
      setScopedLocalData(uid, 'staff_attendance', { ...mergedStaff, roster: cleanRoster });
      setScopedLocalData(uid, 'staff_roster', cleanRoster);
      try {
        window.dispatchEvent(new Event('staff_attendance_updated'));
        window.dispatchEvent(new Event('staff_roster_updated'));
      } catch (e) {}
    } else if (isNew) {
      setStaffRoster([]);
    }

    const cloudDailyRecords =
      (stationRow.daily_records && typeof stationRow.daily_records === 'object' ? stationRow.daily_records : null) ||
      (stationRow.other_accounts?.dailyRecords && typeof stationRow.other_accounts.dailyRecords === 'object' ? stationRow.other_accounts.dailyRecords : null);
    if (cloudDailyRecords) {
      const mergedRecords = deepClone(cloudDailyRecords);
      recordsByDateRef.current = mergedRecords;
      setRecordsByDate(mergedRecords);
      setScopedLocalData(uid, 'records_by_date', mergedRecords);
    }

    const cloudPdfArchive =
      (Array.isArray(stationRow.pdf_archive) && stationRow.pdf_archive.length > 0 ? stationRow.pdf_archive : null) ||
      (Array.isArray(stationRow.other_accounts?.pdfArchive) && stationRow.other_accounts.pdfArchive.length > 0 ? stationRow.other_accounts.pdfArchive : null) ||
      (Array.isArray(stationRow.pdf_archive) ? stationRow.pdf_archive : null);
    if (Array.isArray(cloudPdfArchive)) {
      const sortedPdf = [...cloudPdfArchive].sort((a, b) => new Date(b?.generatedAt || 0) - new Date(a?.generatedAt || 0));
      pdfArchiveRef.current = sortedPdf;
      setPdfArchive(sortedPdf);
      setScopedLocalData(uid, 'pdf_archive', sortedPdf);
    }

    const cloudTankConfigs =
      (Array.isArray(stationRow.tank_configs) && stationRow.tank_configs.length > 0 ? stationRow.tank_configs : null) ||
      (Array.isArray(stationRow.other_accounts?.tankConfigs) ? stationRow.other_accounts.tankConfigs : null) ||
      (Array.isArray(stationRow.tank_configs) ? stationRow.tank_configs : null);
    if (Array.isArray(cloudTankConfigs)) {
      const normCloudTanks = normalizeTankConfigs(cloudTankConfigs);
      tankConfigsRef.current = normCloudTanks;
      setTankConfigs(normCloudTanks);
      setScopedLocalData(uid, 'tank_configs', normCloudTanks);
    } else if (isNew) {
      tankConfigsRef.current = DEFAULT_TANK_CONFIGS;
      setTankConfigs(DEFAULT_TANK_CONFIGS);
    }

    const cloudLubeProducts =
      (Array.isArray(stationRow.lubricants_data) && stationRow.lubricants_data.length > 0 ? stationRow.lubricants_data : null) ||
      (Array.isArray(stationRow.lubricants_products) && stationRow.lubricants_products.length > 0 ? stationRow.lubricants_products : null) ||
      (Array.isArray(stationRow.other_accounts?.lubricantsStock?.products) ? stationRow.other_accounts.lubricantsStock.products : null) ||
      (Array.isArray(stationRow.lubricants_data) ? stationRow.lubricants_data : []);
    if (Array.isArray(cloudLubeProducts)) {
      lubricantProductsRef.current = cloudLubeProducts;
      setLubricantProducts(cloudLubeProducts);
      setScopedLocalData(uid, 'lubricants_products', cloudLubeProducts);
      setScopedLocalData(uid, 'lubricant_products', cloudLubeProducts);
      try { window.dispatchEvent(new Event('lubricant_matrix_updated')); } catch (e) {}
    }
  }, []);

  useEffect(() => {
    const prevUid = prevUserIdRef.current;
    const nextUid = currentUser?.id || null;
    const userChanged = prevUid !== nextUid;
    prevUserIdRef.current = nextUid;

    if (!nextUid) {
      cloudHydratedRef.current = false;
      setCloudHydrated(false);
      setCloudBootLoading(false);
      lastSyncedUpdatedAtRef.current = null;
      resetAllWorkspaceStatesClean(Boolean(prevUid), prevUid);
      return;
    }

    let isMounted = true;
    isHydratingRef.current = true;
    cloudHydratedRef.current = false;
    setCloudHydrated(false);
    setCloudBootLoading(true);
    lastSyncedUpdatedAtRef.current = null;

    const initAndHydrate = async () => {
      if (userChanged && prevUid && prevUid !== nextUid) {
        await resetAllWorkspaceStatesClean(true, prevUid);
      } else {
        await resetAllWorkspaceStatesClean(false);
      }

      if (!isMounted) return;

      const meta = currentUser || {};
      if ((meta.fuelStationName || meta.ownerName || meta.mobile || meta.gstin) && !hasUserEditedRef.current) {
        setStationProfile(prev => ({
          ...prev,
          fuelStationName: meta.fuelStationName || prev.fuelStationName,
          ownerName: meta.ownerName || prev.ownerName,
          mobile: meta.mobile || prev.mobile,
          gstin: meta.gstin || prev.gstin,
          address: meta.address || prev.address,
          openingShreeSilak: meta.openingShreeSilak !== undefined ? meta.openingShreeSilak : prev.openingShreeSilak
        }));
      }

      // Pure Online Supabase Cloud Fetch from pump_station_data under user_id
      let hydratedOk = false;
      let loadedInitialDate = false;
      try {
        const { data: stationRow, isNew, error } = await fetchUserStationData(nextUid, {
          fuelStationName: currentUser.fuelStationName,
          ownerName: currentUser.ownerName,
          mobile: currentUser.mobile,
          email: currentUser.email
        });

        if (!isMounted) return;

        if (error) {
          showToast('Cloud Connection Error: ' + error, 'error');
        } else if (stationRow && typeof stationRow === 'object') {
          if (!hasUserEditedRef.current && !hasUnsavedChangesRef.current) {
            hydrateFromCloudRow(stationRow, nextUid, isNew);
          }
          hydratedOk = true;
        }

        if (dbReady && hydratedOk && !hasUserEditedRef.current && !hasUnsavedChangesRef.current) {
          const targetD = workingStateRef.current.selectedDate || getYesterdayISO();
          const targetS = workingStateRef.current.activeShift || 'Day Shift (Morning 6am - 6pm)';
          currentLoadedShiftKeyRef.current = `${targetD}_${targetS}`;
          await loadDateSnapshot(targetD, targetS, { skipCloudFetch: true });
          loadedInitialDate = true;
        }
      } catch (err) {
        console.warn('Could not hydrate cloud data:', err);
        showToast('Cloud Connection Error: ' + (err?.message || 'Unable to load station data'), 'error');
      } finally {
        if (isMounted) {
          cloudHydratedRef.current = hydratedOk;
          setCloudHydrated(hydratedOk);
          if (!hydratedOk || loadedInitialDate) {
            setCloudBootLoading(false);
          }
          scheduleHydrationSettle(200);
        }
      }
    };

    const bootSafetyTimer = setTimeout(() => {
      if (isMounted) setCloudBootLoading(false);
    }, 6000);

    initAndHydrate();
    return () => {
      isMounted = false;
      clearTimeout(bootSafetyTimer);
    };
  }, [currentUser?.id]);

  const updateStationProfile = async (newProfile) => {
    const isNowOnboarded = Boolean(
      newProfile.isOnboarded !== undefined ? newProfile.isOnboarded : stationProfile.isOnboarded
    );

    const updated = {
      ...stationProfile,
      ...newProfile,
      fuelStationName: (newProfile.fuelStationName || newProfile.stationName || stationProfile.fuelStationName || '').trim(),
      ownerName: (newProfile.ownerName || stationProfile.ownerName || '').trim(),
      phone: (newProfile.phone || newProfile.mobile || stationProfile.phone || '').trim(),
      gstin: (newProfile.gstin || stationProfile.gstin || '').trim(),
      address: (newProfile.address || stationProfile.address || '').trim(),
      email: (newProfile.email || stationProfile.email || '').trim(),
      openingShreeSilak: newProfile.openingShreeSilak !== undefined ? parseFloat(newProfile.openingShreeSilak) || 0 : stationProfile.openingShreeSilak,
      isOnboarded: isNowOnboarded
    };
    setStationProfile(updated);

    if (currentUser?.id) {
      setScopedLocalData(currentUser.id, 'station_profile', updated);
      setScopedLocalData(currentUser.id, 'onboarded', isNowOnboarded ? 'true' : 'false');

      const cloudRes = await upsertUserStationData(currentUser.id, {
        stationProfile: updated,
        rates,
        nozzles,
        dips,
        tankConfigs: tankConfigsRef.current
      });
      if (!cloudRes?.success) {
        showToast('Cloud Save Failed: ' + (cloudRes?.error || 'Check network connection'), 'error');
        return updated;
      }

      try {
        await supabase.auth.updateUser({
          data: {
            fuelStationName: updated.fuelStationName,
            station_name: updated.fuelStationName,
            ownerName: updated.ownerName,
            owner_name: updated.ownerName,
            mobile: updated.phone,
            gstin: updated.gstin,
            address: updated.address,
            openingShreeSilak: updated.openingShreeSilak
          }
        });
      } catch (err) {
        console.warn('supabase.auth.updateUser error:', err);
      }

      if (typeof setCurrentUser === 'function') {
        setCurrentUser(prev => ({
          ...(prev || {}),
          ownerName: updated.ownerName || '',
          fuelStationName: updated.fuelStationName || prev?.fuelStationName || '',
          mobile: updated.phone || prev?.mobile || '',
          gstin: updated.gstin || prev?.gstin || '',
          address: updated.address || prev?.address || '',
          openingShreeSilak: updated.openingShreeSilak
        }));
      }
    }
    markWorkspaceClean({ stationProfile: updated });
    showToast('Station Profile Saved to Cloud Successfully!', 'success');
    return updated;
  };

  // --- GLOBAL REACTIVE SHIFT STATE ---
  const [dips, setDips] = useState({
    msDipCm: 0,
    msDipLiters: 0,
    hsdDipCm: 0,
    hsdDipLiters: 0,
    speedDipCm: 0,
    speedDipLiters: 0
  });

  const [rates, setRates] = useState({
    'Motor Spirit (Petrol)': 0,
    'High Speed Diesel': 0,
    'Speed Petrol': 0,
    'CNG': 0
  });

  const lockFuelRates = async (newRates) => {
    const parseVal = (v) => {
      if (v === undefined || v === null || v === '') return 0;
      const n = parseFloat(v);
      return Number.isNaN(n) ? 0 : Math.max(0, n);
    };
    const cleanRates = {
      'Motor Spirit (Petrol)': parseVal(newRates['Motor Spirit (Petrol)']),
      'High Speed Diesel': parseVal(newRates['High Speed Diesel']),
      'Speed Petrol': parseVal(newRates['Speed Petrol'] ?? newRates['XP Premium Petrol']),
      'CNG': parseVal(newRates['CNG'])
    };
    setRates(cleanRates);

    if (currentUser?.id) {
      setScopedLocalData(currentUser.id, 'locked_fuel_rates', cleanRates);
      setScopedLocalData(currentUser.id, 'pump_last_fuel_rates', cleanRates);
      if (cloudHydratedRef.current || isUserCloudHydrated(currentUser.id)) {
        const res = await upsertUserStationData(currentUser.id, {
          fuel_rates: cleanRates,
          rates: cleanRates,
          nozzles,
          dips,
          stationProfile
        });
        if (!res?.success) {
          showToast('Cloud Save Failed: ' + (res?.error || 'Check internet connection'), 'error');
        } else if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
      }
    }
    markWorkspaceClean({ rates: cleanRates });
    return cleanRates;
  };

  const [nozzles, setNozzles] = useState([]);

  // Working draft state for nozzles/rates/dips: only persisted upon explicit Save (Ctrl+S) / Apply Rates / Yes prompt.

  const [lubricants, setLubricants] = useState([]);

  const [expenseEntries, setExpenseEntries] = useState([]);
  const [otherIncomeEntries, setOtherIncomeEntries] = useState([]);
  const [debitEntries, setDebitEntries] = useState([]);
  const [jamaEntries, setJamaEntries] = useState([]);
  const [bankEntries, setBankEntries] = useState([]);
  const [smartBalanceEntries, setSmartBalanceEntries] = useState([]);

  const [digitalPayEntries, setDigitalPayEntries] = useState([]);

  const [smartMoneyEntries, setSmartMoneyEntries] = useState([]);

  const [denominations, setDenominations] = useState({
    n2000: 0, n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0
  });

  const [customerList, setCustomerListState] = useState([]);
  const customerListRef = useRef([]);
  const setCustomerList = useCallback((valOrUpdater) => {
    setCustomerListState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safe = Array.isArray(next) ? deepClone(next) : [];
      customerListRef.current = safe;
      return safe;
    });
  }, []);

  const [ledgerEntries, setLedgerEntriesState] = useState([]);
  const ledgerEntriesRef = useRef([]);
  const setLedgerEntries = useCallback((valOrUpdater) => {
    setLedgerEntriesState(prev => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      const safe = Array.isArray(next) ? deepClone(next) : [];
      ledgerEntriesRef.current = safe;
      return safe;
    });
  }, []);

  const updateDebitCreditLedger = useCallback(async (nextParties, nextEntries, { syncCloud = true } = {}) => {
    const uid = currentUser?.id;
    const safeParties = Array.isArray(nextParties) ? deepClone(nextParties) : deepClone(customerListRef.current);
    const safeEntries = Array.isArray(nextEntries) ? deepClone(nextEntries) : deepClone(ledgerEntriesRef.current);

    setCustomerList(safeParties);
    setLedgerEntries(safeEntries);

    if (uid) {
      setScopedLocalData(uid, 'parties', safeParties);
      setScopedLocalData(uid, 'debit_credit_ledger', { parties: safeParties, entries: safeEntries });
    }
    try {
      await saveMasterParties(safeParties, uid);
    } catch (e) {}

    if (syncCloud && uid && (cloudHydratedRef.current || isUserCloudHydrated(uid))) {
      const res = await upsertUserStationData(uid, {
        debitCreditLedger: { parties: safeParties, entries: safeEntries },
        customerList: safeParties,
        ledgerEntries: safeEntries
      }).catch((err) => ({ success: false, error: err?.message || 'Cloud save failed' }));
      if (res?.updatedAt) {
        lastSyncedUpdatedAtRef.current = res.updatedAt;
      }
      if (!res?.success && res?.error) {
        showToast('Cloud Save Failed: ' + res.error, 'error');
      }
      return res;
    }

    return { success: true };
  }, [currentUser?.id, setCustomerList, setLedgerEntries, showToast]);

  // --- INITIAL SEED & RECTIFICATION ---
  useEffect(() => {
    let settled = false;
    const finishReady = () => {
      if (settled) return;
      settled = true;
      setDbReady(true);
    };
    const safetyTimer = setTimeout(finishReady, 3000);

    try {
      seedSampleData()
        .then(() => {
          finishReady();
          loadCustomerList();
        })
        .catch((err) => {
          console.error('DB Seed Error:', err);
          finishReady();
        });
    } catch (err) {
      console.error('DB Seed Init Error:', err);
      finishReady();
    }

    return () => clearTimeout(safetyTimer);
  }, []);

  const loadCustomerList = async () => {
    try {
      const uid = currentUser?.id;
      const scopedLedger = uid ? getScopedLocalData(uid, 'debit_credit_ledger', null) : null;
      if (Array.isArray(scopedLedger?.parties) && scopedLedger.parties.length > 0) {
        setCustomerList(scopedLedger.parties);
        return;
      }
      const dbCusts = await db.customers.toArray();
      const masterParties = getMasterParties(uid);
      
      const mergedMap = new Map();
      for (const p of masterParties) {
        if (p && (p.id || p.name)) {
          mergedMap.set(p.name, p);
        }
      }
      for (const c of dbCusts) {
        if (c && (c.id || c.name)) {
          mergedMap.set(c.name, { ...mergedMap.get(c.name), ...c });
        }
      }
      const finalParties = Array.from(mergedMap.values());
      setCustomerList(finalParties);
    } catch (err) {
      setCustomerList(getMasterParties(currentUser?.id));
    }
  };

  useEffect(() => {
    let isMounted = true;
    const syncParties = () => {
      if (!isMounted || !currentUser?.id) return;
      const scopedLedger = getScopedLocalData(currentUser.id, 'debit_credit_ledger', null);
      const scopedParties = getScopedLocalData(currentUser.id, 'parties', null);
      const current = Array.isArray(scopedParties)
        ? scopedParties
        : (Array.isArray(scopedLedger?.parties) ? scopedLedger.parties : null);
      if (Array.isArray(current)) {
        setCustomerList(prev => (JSON.stringify(prev) === JSON.stringify(current) ? prev : current));
      }
    };

    window.addEventListener('pump_parties_updated', syncParties);
    return () => {
      isMounted = false;
      window.removeEventListener('pump_parties_updated', syncParties);
    };
  }, [currentUser?.id]);

  useEffect(() => {
    document.documentElement.classList.remove('dark');
    document.documentElement.setAttribute('data-theme', 'light');
  }, []);

  const toggleTheme = () => {};

  // --- HELPER: FIND PREVIOUS SAVED DATE/SHIFT'S CLOSING SHREE SILAK FOR CARRY-FORWARD ---
  const findPreviousClosingSilak = useCallback(async (targetDate, targetShift) => {
    try {
      const targetTag = normalizeShiftTag(targetShift);
      const map = recordsByDateRef.current || {};
      const candidates = [];

      Object.entries(map).forEach(([dateKey, dayObj]) => {
        if (!dayObj || typeof dayObj !== 'object') return;
        ['dayShift', 'nightShift'].forEach((sKey) => {
          const rec = dayObj[sKey];
          if (!rec || typeof rec !== 'object') return;
          const entryTag = sKey === 'nightShift' ? 'NIGHT' : 'DAY';
          const isStrictlyBefore =
            dateKey < targetDate ||
            (dateKey === targetDate && targetTag === 'NIGHT' && entryTag === 'DAY');
          if (isStrictlyBefore) {
            const cVal = rec.closingSilak ?? rec.closingShreeSilak ?? rec.closing_cash;
            if (cVal !== undefined && cVal !== null && !Number.isNaN(Number(cVal))) {
              candidates.push({
                sortKey: `${dateKey}_${entryTag === 'DAY' ? '0' : '1'}`,
                closingSilak: Number(cVal)
              });
            }
          }
        });
      });

      if (candidates.length > 0) {
        candidates.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        return candidates[candidates.length - 1].closingSilak;
      }

      const prevSnapshot = await getLatestPreviousShiftSnapshot(targetDate, targetShift);
      if (prevSnapshot) {
        const cVal = prevSnapshot.closingShreeSilak ?? prevSnapshot.closingSilak ?? prevSnapshot.closing_cash;
        if (cVal !== undefined && cVal !== null && !Number.isNaN(Number(cVal))) {
          return Number(cVal);
        }
      }
    } catch (e) {}
    return parseFloat(stationProfile?.openingShreeSilak) || 0;
  }, [stationProfile?.openingShreeSilak]);

  // --- HELPER: SAVE DATE-INDEXED RECORD (dateRecords[activeWorkingDate]) ---
  const saveDateRecordForDate = useCallback(async (targetDate, targetShift, shiftPayload = {}, extraDateFields = {}, { syncCloud = true } = {}) => {
    const dateKey = targetDate || workingStateRef.current.selectedDate || getYesterdayISO();
    const shiftKey = getShiftRecordKey(targetShift || workingStateRef.current.activeShift);
    const s = workingStateRef.current;

    const cleanShiftEntry = {
      nozzles: cloneSafe(shiftPayload.nozzles ?? s.nozzles ?? []),
      tanks: cloneSafe(shiftPayload.tanks ?? shiftPayload.dips ?? s.dips ?? {}),
      dips: cloneSafe(shiftPayload.dips ?? shiftPayload.tanks ?? s.dips ?? {}),
      rates: cloneSafe(shiftPayload.rates ?? s.rates ?? {}),
      secB: cloneSafe(shiftPayload.secB ?? shiftPayload.lubricants ?? s.lubricants ?? []),
      lubricants: cloneSafe(shiftPayload.lubricants ?? shiftPayload.secB ?? s.lubricants ?? []),
      secC: cloneSafe(shiftPayload.secC ?? shiftPayload.jamaEntries ?? s.jamaEntries ?? []),
      jamaEntries: cloneSafe(shiftPayload.jamaEntries ?? shiftPayload.secC ?? s.jamaEntries ?? []),
      secD: cloneSafe(shiftPayload.secD ?? shiftPayload.otherIncomeEntries ?? s.otherIncomeEntries ?? []),
      otherIncomeEntries: cloneSafe(shiftPayload.otherIncomeEntries ?? shiftPayload.secD ?? s.otherIncomeEntries ?? []),
      secE: cloneSafe(shiftPayload.secE ?? shiftPayload.debitEntries ?? s.debitEntries ?? []),
      debitEntries: cloneSafe(shiftPayload.debitEntries ?? shiftPayload.secE ?? s.debitEntries ?? []),
      secF: {
        digitalPayEntries: cloneSafe(shiftPayload.digitalPayEntries ?? shiftPayload.secF?.digitalPayEntries ?? s.digitalPayEntries ?? []),
        smartMoneyEntries: cloneSafe(shiftPayload.smartMoneyEntries ?? shiftPayload.secF?.smartMoneyEntries ?? s.smartMoneyEntries ?? []),
        smartBalanceEntries: cloneSafe(shiftPayload.smartBalanceEntries ?? shiftPayload.secF?.smartBalanceEntries ?? s.smartBalanceEntries ?? [])
      },
      digitalPayEntries: cloneSafe(shiftPayload.digitalPayEntries ?? shiftPayload.secF?.digitalPayEntries ?? s.digitalPayEntries ?? []),
      smartMoneyEntries: cloneSafe(shiftPayload.smartMoneyEntries ?? shiftPayload.secF?.smartMoneyEntries ?? s.smartMoneyEntries ?? []),
      smartBalanceEntries: cloneSafe(shiftPayload.smartBalanceEntries ?? shiftPayload.secF?.smartBalanceEntries ?? s.smartBalanceEntries ?? []),
      secG: cloneSafe(shiftPayload.secG ?? shiftPayload.expenseEntries ?? s.expenseEntries ?? []),
      expenseEntries: cloneSafe(shiftPayload.expenseEntries ?? shiftPayload.secG ?? s.expenseEntries ?? []),
      secH: cloneSafe(shiftPayload.secH ?? shiftPayload.bankEntries ?? s.bankEntries ?? []),
      bankEntries: cloneSafe(shiftPayload.bankEntries ?? shiftPayload.secH ?? s.bankEntries ?? []),
      denominations: cloneSafe(shiftPayload.denominations ?? s.denominations ?? {}),
      openingSilak: Number(shiftPayload.openingSilak ?? shiftPayload.openingShreeSilak ?? s.openingShreeSilak ?? 0),
      closingSilak: Number(shiftPayload.closingSilak ?? shiftPayload.closingShreeSilak ?? 0),
      status: shiftPayload.status || (isLocked ? 'LOCKED' : 'DRAFT'),
      savedAt: shiftPayload.savedAt || new Date().toISOString()
    };

    const currentMap = recordsByDateRef.current || {};
    const prevDateObj = (currentMap[dateKey] && typeof currentMap[dateKey] === 'object') ? currentMap[dateKey] : {};
    const updatedDateObj = {
      ...deepClone(prevDateObj),
      [shiftKey]: deepClone({ ...cleanShiftEntry, date: dateKey }),
      ...(extraDateFields.otherAccounts !== undefined ? { otherAccounts: deepClone(extraDateFields.otherAccounts) } : {}),
      ...(extraDateFields.bankHisab !== undefined ? { bankHisab: deepClone(extraDateFields.bankHisab) } : {}),
      ...(extraDateFields.staffAttendance !== undefined ? { staffAttendance: deepClone(extraDateFields.staffAttendance) } : {}),
      ...(extraDateFields.lubricantsDaily !== undefined ? { lubricantsDaily: deepClone(extraDateFields.lubricantsDaily) } : {})
    };

    const nextMap = {
      ...currentMap,
      [dateKey]: updatedDateObj
    };
    recordsByDateRef.current = nextMap;
    setRecordsByDate(nextMap);
    activeLoadedDateRef.current = dateKey;

    if (currentUser?.id) {
      setScopedLocalData(currentUser.id, 'records_by_date', nextMap);
      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(currentUser.id))) {
        const res = await upsertUserStationData(currentUser.id, {
          dailyRecords: nextMap,
          pdfArchive: pdfArchiveRef.current
        });
        if (!res?.success) {
          showToast('Cloud Save Failed: ' + (res?.error || 'Check network connection'), 'error');
        } else if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
      }
    }

    return nextMap;
  }, [currentUser?.id, isLocked]);

  // --- HELPER: PERMANENT SHIFT PDF ARCHIVE VAULT ---
  const addPdfArchiveEntry = useCallback(async (snapshotData, { forceNew = false, syncCloud = true } = {}) => {
    if (!snapshotData) return null;
    const shiftDate = snapshotData.date || snapshotData.shiftDate || workingStateRef.current.selectedDate || getYesterdayISO();
    const rawShift = snapshotData.shiftType || workingStateRef.current.activeShift || 'Day Shift (Morning 6am - 6pm)';
    const shiftType = formatShortShiftLabel(rawShift);
    const fileName = buildShiftReportFileName(shiftDate, rawShift);
    const generatedAt = snapshotData.savedAt || new Date().toISOString();

    const pLitres = Number(snapshotData.nozzleTotals?.petrolLitres || 0);
    const dLitres = Number(snapshotData.nozzleTotals?.dieselLitres || 0);
    const sLitres = Number(snapshotData.nozzleTotals?.speedLitres || 0);
    const cngKg = Number(snapshotData.totalCngKgCombined ?? snapshotData.nozzleTotals?.cngKg ?? 0);
    const totalFuelLitres = Number((pLitres + dLitres + sLitres + cngKg).toFixed(2));
    const totalFuelRevenue = Number(parseFloat(snapshotData.totalFuelSalesAmount) || 0);
    const lubricantsRevenue = Number(parseFloat(snapshotData.totalOilCngAmount) || 0);
    const totalJama = Number(parseFloat(snapshotData.totalJamaRecovered) || 0);
    const totalOtherInc = Number(parseFloat(snapshotData.totalOtherIncome) || 0);
    const totalCollections = Number((lubricantsRevenue + totalJama + totalOtherInc).toFixed(2));
    const totalDeductions = Number(parseFloat(snapshotData.totalOutflowDeductions) || 0);
    const openingSilak = Number(parseFloat(snapshotData.openingShreeSilak ?? snapshotData.openingSilak) || 0);
    const closingSilak = Number(parseFloat(snapshotData.closingShreeSilak ?? snapshotData.closingSilak) || 0);

    const generatedId = snapshotData.pdfArchiveId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

    const archiveEntry = {
      id: generatedId,
      shiftDate,
      shiftType,
      rawShiftType: rawShift,
      generatedAt,
      fileName,
      summaryMetrics: {
        totalFuelLitres,
        totalFuelRevenue,
        lubricantsRevenue,
        totalCollections,
        totalDeductions,
        openingSilak,
        closingSilak
      },
      fullSnapshotData: cloneSafe({
        ...snapshotData,
        date: shiftDate,
        pdfArchiveId: generatedId
      })
    };

    const currentList = Array.isArray(pdfArchiveRef.current) ? [...pdfArchiveRef.current] : [];
    const existingIdx = forceNew
      ? currentList.findIndex(item => item?.id === generatedId)
      : currentList.findIndex(item => item?.id === generatedId || item?.shiftDate === shiftDate);

    let nextArchive;
    if (existingIdx >= 0) {
      nextArchive = [...currentList];
      nextArchive[existingIdx] = archiveEntry;
    } else {
      nextArchive = [archiveEntry, ...currentList];
    }
    nextArchive.sort((a, b) => new Date(b?.generatedAt || 0) - new Date(a?.generatedAt || 0));

    pdfArchiveRef.current = nextArchive;
    setPdfArchive(nextArchive);

    if (currentUser?.id) {
      setScopedLocalData(currentUser.id, 'pdf_archive', nextArchive);
      if (syncCloud && (cloudHydratedRef.current || isUserCloudHydrated(currentUser.id))) {
        const res = await upsertUserStationData(currentUser.id, {
          pdfArchive: nextArchive,
          dailyRecords: recordsByDateRef.current
        });
        if (!res?.success || res?.error) {
          showToast('Cloud Save Failed: ' + (res?.error || 'Could not sync Historical PDF archive'), 'error');
        } else if (res?.updatedAt) {
          lastSyncedUpdatedAtRef.current = res.updatedAt;
        }
      }
    }

    return archiveEntry;
  }, [currentUser?.id, showToast]);

  // --- DATE-BASED CLOUD-FIRST HISTORICAL RETRIEVAL & STRICT D-1 CARRY-FORWARD ENGINE ---
  const loadDateSnapshot = useCallback(async (targetDate, targetShift, { skipCloudFetch = false, force = false } = {}) => {
    if (!dbReady) return;
    if (!force && (hasUserEditedRef.current || hasUnsavedChangesRef.current)) {
      return;
    }
    const loadSeq = ++dateLoadSeqRef.current;
    activeLoadedDateRef.current = null;
    isHydratingRef.current = true;

    try {
      // Cloud-Only Fetch on date change so any device immediately reflects Supabase pump_station_data
      if (currentUser?.id && !skipCloudFetch) {
        const { data: stationRow, isNew, error } = await fetchUserStationData(
          currentUser.id,
          {
            fuelStationName: currentUser.fuelStationName,
            ownerName: currentUser.ownerName,
            mobile: currentUser.mobile,
            email: currentUser.email
          },
          { createIfMissing: false }
        );
        if (dateLoadSeqRef.current !== loadSeq) return;
        if (!force && (hasUserEditedRef.current || hasUnsavedChangesRef.current)) {
          return;
        }
        if (error) {
          showToast('Cloud Sync Error: ' + error, 'error');
        } else if (stationRow) {
          hydrateFromCloudRow(stationRow, currentUser.id, isNew, {
            allowOverwrite: force,
            skipShiftWorkingFields: true
          });
          cloudHydratedRef.current = true;
          setCloudHydrated(true);
        }
      }

      if (dateLoadSeqRef.current !== loadSeq) return;
      if (!force && (hasUserEditedRef.current || hasUnsavedChangesRef.current)) {
        return;
      }

      const shiftKey = getShiftRecordKey(targetShift);
      const dateRecordShift = recordsByDateRef.current?.[targetDate]?.[shiftKey] || null;

      // 1. Check Supabase daily_records[targetDate][shiftKey] first, then offline snapshot fallback
      let exactSnapshot = dateRecordShift ? deepClone(dateRecordShift) : null;
      if (!exactSnapshot) {
        const { snapshot: rawSnapshot, isExact } = await getShiftSnapshotForDate(targetDate, targetShift);
        const archivedSnap = rawSnapshot?.snapshot || rawSnapshot;
        if (isExact && archivedSnap) {
          exactSnapshot = deepClone(archivedSnap);
        }
      }

      if (dateLoadSeqRef.current !== loadSeq) return;

      if (exactSnapshot) {
        // Hydrate full state from strict deep-cloned exact date record / archived shift snapshot
        const rawNozzles = exactSnapshot.sectionA_Nozzles || exactSnapshot.nozzles || exactSnapshot.nozzle_readings || [];
        if (Array.isArray(rawNozzles) && rawNozzles.length > 0) {
          const sanitizedNozzles = rawNozzles.map((n, idx) => {
            let safeMpdId = (n?.mpdId && typeof n.mpdId === 'string' && n.mpdId.startsWith('MPD-')) ? n.mpdId : null;
            if (!safeMpdId && n?.nozzleId) {
              const m = n.nozzleId.match(/N(\d+)/i);
              if (m) {
                const nNum = parseInt(m[1], 10);
                safeMpdId = `MPD-${Math.max(1, Math.ceil(nNum / 4))}`;
              }
            }
            if (!safeMpdId) safeMpdId = `MPD-${Math.max(1, Math.floor(idx / 4) + 1)}`;

            return {
              ...deepClone(n),
              date: targetDate,
              mpdId: safeMpdId,
              nozzleId: String(n?.nozzleId || n?.id || `N${idx + 1}`).replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '').trim(),
              productName: n?.productName || 'Motor Spirit (Petrol)',
              openingReading: parseFloat(n?.openingReading ?? n?.openingMeter) || 0,
              closingReading: parseFloat(n?.closingReading ?? n?.closingMeter) || 0,
              testingLitres: parseFloat(n?.testingLitres) || 0,
              salesLitres: parseFloat(n?.salesLitres) || 0,
              rate: parseFloat(n?.rate) || 0,
              totalAmount: parseFloat(n?.totalAmount) || 0
            };
          });
          setNozzles(sanitizedNozzles);
        } else {
          setNozzles([]);
        }

        const dipVal = exactSnapshot.tankDips || exactSnapshot.tank_stocks || exactSnapshot.tanks || exactSnapshot.dips;
        setDips({
          msDipCm: 0,
          msDipLiters: 0,
          hsdDipCm: 0,
          hsdDipLiters: 0,
          speedDipCm: 0,
          speedDipLiters: 0,
          ...(typeof dipVal === 'object' && dipVal !== null ? deepClone(dipVal) : {})
        });

        const rateVal = exactSnapshot.fuelRates || exactSnapshot.fuel_rates || exactSnapshot.rates;
        if (rateVal && typeof rateVal === 'object') {
          setRates(prev => ({
            ...prev,
            ...deepClone(rateVal)
          }));
        }

        const lubeList = exactSnapshot.sectionB_Lubricants || exactSnapshot.secB || exactSnapshot.lubricants || exactSnapshot.lubricants_sold || [];
        const registeredLubeNames = new Set(
          (Array.isArray(lubricantProductsRef.current) ? lubricantProductsRef.current : [])
            .map(p => (p?.name || '').trim().toLowerCase())
            .filter(Boolean)
        );
        const sanitizedLubeList = Array.isArray(lubeList)
          ? lubeList
              .map((l, idx) => ({
                id: l?.id || `lube-${idx}`,
                productName: l?.productName || '',
                litreVolume: parseFloat(l?.litreVolume ?? l?.volume) || 0,
                volume: parseFloat(l?.volume ?? l?.litreVolume) || 0,
                soldQty: parseFloat(l?.soldQty ?? l?.soldCount) || 0,
                soldCount: parseFloat(l?.soldCount ?? l?.soldQty) || 0,
                unitPrice: parseFloat(l?.unitPrice ?? l?.rate) || 0,
                rate: parseFloat(l?.rate ?? l?.unitPrice) || 0,
                totalAmount: parseFloat(l?.totalAmount) || 0
              }))
              .filter(l => {
                const nameKey = (l.productName || '').trim().toLowerCase();
                const isRegistered = nameKey && registeredLubeNames.has(nameKey);
                const hasQtyOrTotal = (parseFloat(l.soldQty) || 0) > 0 || (parseFloat(l.totalAmount) || 0) > 0;
                const isLegacyDefault = nameKey === '2t engine oil (pouches/bottles)' || !nameKey;
                if (!hasQtyOrTotal && (isLegacyDefault || registeredLubeNames.size === 0) && !isRegistered) {
                  return false;
                }
                return true;
              })
          : [];
        setLubricants(deepClone(sanitizedLubeList));

        const jamaList = exactSnapshot.sectionC_Crediters || exactSnapshot.secC || exactSnapshot.jamaEntries || exactSnapshot.customer_transactions?.sectionC_jamaRecoveries;
        const normalizedJamaList = Array.isArray(jamaList)
          ? deepClone(jamaList).map((j, idx) => {
              const rowId = j?.id ?? j?.syncId ?? `jama-load-${targetDate}-${idx}`;
              return { ...j, id: rowId, syncId: j?.syncId || rowId };
            })
          : [];
        setJamaEntries(normalizedJamaList);

        const incList = exactSnapshot.sectionD_OtherIncome || exactSnapshot.secD || exactSnapshot.otherIncomeEntries || exactSnapshot.digital_settlements?.otherIncomeEntries;
        setOtherIncomeEntries(Array.isArray(incList) ? deepClone(incList) : []);

        const debitList = exactSnapshot.sectionE_Debiters || exactSnapshot.secE || exactSnapshot.debitEntries || exactSnapshot.customer_transactions?.sectionE_debitSlips;
        setDebitEntries(Array.isArray(debitList) ? deepClone(debitList) : []);

        const digitalPayList = exactSnapshot.digitalPayEntries || exactSnapshot.secF?.digitalPayEntries || exactSnapshot.digital_settlements?.digitalPayEntries || [];
        setDigitalPayEntries(Array.isArray(digitalPayList) ? deepClone(digitalPayList) : []);

        const smartBalList = exactSnapshot.sectionF_DigitalPay || exactSnapshot.secF?.smartBalanceEntries || exactSnapshot.smartBalanceEntries || exactSnapshot.digital_settlements?.smartBalanceEntries || digitalPayList;
        setSmartBalanceEntries(Array.isArray(smartBalList) ? deepClone(smartBalList) : []);

        const smList = exactSnapshot.smartMoneyEntries || exactSnapshot.secF?.smartMoneyEntries || exactSnapshot.digital_settlements?.smartMoneyEntries;
        setSmartMoneyEntries(Array.isArray(smList) ? deepClone(smList) : []);

        const expList = exactSnapshot.sectionG_Expenses || exactSnapshot.secG || exactSnapshot.expenseEntries || exactSnapshot.expense_records;
        setExpenseEntries(Array.isArray(expList) ? deepClone(expList) : []);

        const bankList = exactSnapshot.sectionH_BankHisab || exactSnapshot.secH || exactSnapshot.bankEntries || exactSnapshot.bank_records;
        setBankEntries(Array.isArray(bankList) ? deepClone(bankList) : []);

        const denoms = exactSnapshot.denominations || exactSnapshot.cash_denominations;
        setDenominations({
          n2000: 0, n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0,
          ...(typeof denoms === 'object' && denoms !== null ? deepClone(denoms) : {})
        });

        const snapOpening = exactSnapshot.openingSilak ?? exactSnapshot.openingShreeSilak ?? exactSnapshot.opening_cash;
        if (snapOpening !== undefined && snapOpening !== null && !Number.isNaN(Number(snapOpening))) {
          setOpeningShreeSilak(Number(snapOpening));
        } else {
          const carriedOpening = await findPreviousClosingSilak(targetDate, targetShift);
          setOpeningShreeSilak(carriedOpening);
        }

        activeLoadedDateRef.current = targetDate;
        setIsLocked(false);
        return;
      }

      // 2. Check individual IndexedDB tables ONLY if there are direct targetDate records (resetting untouched arrays cleanly)
      const nozzleRecs = await db.nozzleReadings.where('date').equals(targetDate).toArray();
      const dipRec = await db.tankDips.where('date').equals(targetDate).first();
      const expRecs = await db.expenses.where('date').equals(targetDate).toArray();
      const incRecs = await db.otherIncome.where('date').equals(targetDate).toArray();
      const bankRecs = await db.bankDeposits.where('date').equals(targetDate).toArray();
      const jamaRecs = await db.jamaEntries.where('date').equals(targetDate).toArray();
      const debitRecs = await db.debitEntries.where('date').equals(targetDate).toArray();
      const cashRec = await db.cashDenominations.where('date').equals(targetDate).first();

      const hasDirectDbData = (nozzleRecs && nozzleRecs.length > 0) || dipRec || (expRecs && expRecs.length > 0) || (debitRecs && debitRecs.length > 0) || (incRecs && incRecs.length > 0) || (jamaRecs && jamaRecs.length > 0) || (bankRecs && bankRecs.length > 0);

      if (hasDirectDbData) {
        if (nozzleRecs && nozzleRecs.length > 0) {
          setNozzles(nozzleRecs.map((n, idx) => {
            let safeMpdId = (n?.mpdId && typeof n.mpdId === 'string' && n.mpdId.startsWith('MPD-')) ? n.mpdId : null;
            if (!safeMpdId && n?.nozzleId) {
              const m = n.nozzleId.match(/N(\d+)/i);
              if (m) {
                const nNum = parseInt(m[1], 10);
                safeMpdId = `MPD-${Math.max(1, Math.ceil(nNum / 4))}`;
              }
            }
            if (!safeMpdId) safeMpdId = `MPD-${Math.max(1, Math.floor(idx / 4) + 1)}`;

            return {
              ...deepClone(n),
              date: targetDate,
              mpdId: safeMpdId,
              nozzleId: String(n?.nozzleId || `N${idx + 1}`).replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '').trim(),
              productName: n?.productName || 'Motor Spirit (Petrol)',
              openingReading: parseFloat(n?.openingReading) || 0,
              closingReading: parseFloat(n?.closingReading) || 0,
              testingLitres: parseFloat(n?.testingLitres) || 0,
              salesLitres: parseFloat(n?.salesLitres) || 0,
              rate: parseFloat(n?.rate) || 0,
              totalAmount: parseFloat(n?.totalAmount) || 0
            };
          }));
        } else {
          // Strict D - 1 nozzle carry-forward even when partial non-nozzle rows exist
          setNozzles([]);
        }

        if (dipRec) {
          setDips({
            msDipCm: dipRec.msDipCm !== undefined ? dipRec.msDipCm : 0,
            msDipLiters: dipRec.msDipLiters !== undefined ? dipRec.msDipLiters : 0,
            hsdDipCm: dipRec.hsdDipCm !== undefined ? dipRec.hsdDipCm : 0,
            hsdDipLiters: dipRec.hsdDipLiters !== undefined ? dipRec.hsdDipLiters : 0,
            speedDipCm: dipRec.speedDipCm !== undefined ? dipRec.speedDipCm : 0,
            speedDipLiters: dipRec.speedDipLiters !== undefined ? dipRec.speedDipLiters : 0,
          });
        } else {
          setDips({ msDipCm: 0, msDipLiters: 0, hsdDipCm: 0, hsdDipLiters: 0, speedDipCm: 0, speedDipLiters: 0 });
        }

        // Explicitly reset EVERY operational array for this date so zero stale previous-date entries survive
        setLubricants([]);
        setDigitalPayEntries([]);
        setSmartMoneyEntries([]);
        setSmartBalanceEntries([]);
        setExpenseEntries(Array.isArray(expRecs) ? deepClone(expRecs) : []);
        setOtherIncomeEntries(Array.isArray(incRecs) ? deepClone(incRecs) : []);
        setBankEntries(Array.isArray(bankRecs) ? deepClone(bankRecs) : []);
        setJamaEntries(
          Array.isArray(jamaRecs)
            ? deepClone(jamaRecs).map((j, idx) => {
                const rowId = j?.id ?? j?.syncId ?? `jama-db-${targetDate}-${idx}`;
                return { ...j, id: rowId, syncId: j?.syncId || rowId };
              })
            : []
        );
        setDebitEntries(Array.isArray(debitRecs) ? deepClone(debitRecs) : []);
        if (cashRec) {
          setDenominations({
            n2000: cashRec.n2000 || 0,
            n500: cashRec.n500 || 0,
            n200: cashRec.n200 || 0,
            n100: cashRec.n100 || 0,
            n50: cashRec.n50 || 0,
            n20: cashRec.n20 || 0,
            n10: cashRec.n10 || 0,
            coins: cashRec.coins || 0,
          });
        } else {
          setDenominations({ n2000: 0, n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0 });
        }
        const carriedOpening = await findPreviousClosingSilak(targetDate, targetShift);
        setOpeningShreeSilak(carriedOpening);
        activeLoadedDateRef.current = targetDate;
        setIsLocked(false);
        return;
      }

      // 3. Fresh / New Date with no saved snapshot -> Strict D - 1 (prevDate) Closing -> Opening Carry-Forward
      const prevDateStr = getPreviousCalendarDateStr(targetDate);
      const prevDayObj = recordsByDateRef.current?.[prevDateStr];
      let prevDaySnapshot = (prevDayObj && typeof prevDayObj === 'object')
        ? (prevDayObj[shiftKey] || prevDayObj.nightShift || prevDayObj.dayShift || null)
        : null;

      if (!prevDaySnapshot) {
        const { snapshot: rawPrevSnap, isExact: prevExact } = await getShiftSnapshotForDate(prevDateStr, targetShift);
        const archPrev = rawPrevSnap?.snapshot || rawPrevSnap;
        if (prevExact && archPrev) {
          prevDaySnapshot = archPrev;
        }
      }

      if (!force && (hasUserEditedRef.current || hasUnsavedChangesRef.current)) {
        return;
      }

      // Check user-scoped cloud master configured nozzles & explicit MPD filter
      const hasExplicitMpdConfig = mpdConfigExplicitRef.current && Array.isArray(mpdConfigsRef.current);
      const allowedMpdSet = hasExplicitMpdConfig ? new Set(mpdConfigsRef.current) : null;
      const filterToAllowedMpds = (list) => {
        if (!Array.isArray(list)) return [];
        if (!allowedMpdSet) return list;
        return list.filter((n, idx) => allowedMpdSet.has(resolveNozzleMpdId(n, idx)));
      };

      let masterConfigNozzles = Array.isArray(workingStateRef.current?.nozzles) && workingStateRef.current.nozzles.length > 0
        ? workingStateRef.current.nozzles
        : [];
      if (masterConfigNozzles.length === 0 && currentUser?.id) {
        const scopedCfg = getScopedLocalData(currentUser.id, 'pump_nozzle_master_config', null);
        if (Array.isArray(scopedCfg) && scopedCfg.length > 0) masterConfigNozzles = scopedCfg;
      }
      masterConfigNozzles = filterToAllowedMpds(masterConfigNozzles);

      // Strict D - 1 lookup map matched by normalized Nozzle ID (N1, N2, etc.)
      const prevNozzleList = prevDaySnapshot
        ? (prevDaySnapshot.sectionA_Nozzles || prevDaySnapshot.nozzles || prevDaySnapshot.nozzle_readings || [])
        : [];
      const hasPrevDayRecord = Boolean(prevDaySnapshot);
      const prevByNozzleId = new Map();
      if (hasPrevDayRecord && Array.isArray(prevNozzleList)) {
        prevNozzleList.forEach((pn, pIdx) => {
          const cleanId = String(pn?.nozzleId || pn?.id || `N${pIdx + 1}`)
            .replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '')
            .trim()
            .toUpperCase();
          if (cleanId) prevByNozzleId.set(cleanId, pn);
        });
      }

      const filteredPrevNozzles = filterToAllowedMpds(prevNozzleList);
      const baseNozzles = masterConfigNozzles.length > 0 ? masterConfigNozzles : filteredPrevNozzles;

      if (baseNozzles.length > 0) {
        const carriedNozzles = baseNozzles.map((n, idx) => {
          const cleanNozzleId = String(n?.nozzleId || n?.id || `N${idx + 1}`)
            .replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '')
            .trim();
          const matchedPrev = hasPrevDayRecord ? prevByNozzleId.get(cleanNozzleId.toUpperCase()) : null;

          let nextOpening = '';
          if (matchedPrev) {
            const rawClosing = matchedPrev.closingReading ?? matchedPrev.closingMeter;
            const hasNumericClosing =
              rawClosing !== undefined &&
              rawClosing !== null &&
              rawClosing !== '' &&
              !Number.isNaN(Number(rawClosing));
            nextOpening = hasNumericClosing ? Number(rawClosing) : '';
          }

          return {
            ...n,
            nozzleId: cleanNozzleId || n.nozzleId,
            date: targetDate,
            openingReading: nextOpening,
            closingReading: '',
            testingLitres: 0,
            salesLitres: 0,
            totalAmount: 0
          };
        });
        setNozzles(carriedNozzles);
      } else if (hasExplicitMpdConfig) {
        // Explicit MPD config exists (e.g., user deleted MPDs or cleared all nozzles): never re-inject hardcoded default4
        setNozzles([]);
      } else {
        const msRate = rates['Motor Spirit (Petrol)'] || 0;
        const hsdRate = rates['High Speed Diesel'] || 0;
        const default4 = [
          { date: targetDate, mpdId: 'MPD-1', nozzleId: 'N1', productName: 'Motor Spirit (Petrol)', openingReading: '', closingReading: '', testingLitres: 0, salesLitres: 0, rate: msRate, totalAmount: 0 },
          { date: targetDate, mpdId: 'MPD-1', nozzleId: 'N2', productName: 'Motor Spirit (Petrol)', openingReading: '', closingReading: '', testingLitres: 0, salesLitres: 0, rate: msRate, totalAmount: 0 },
          { date: targetDate, mpdId: 'MPD-1', nozzleId: 'N3', productName: 'High Speed Diesel', openingReading: '', closingReading: '', testingLitres: 0, salesLitres: 0, rate: hsdRate, totalAmount: 0 },
          { date: targetDate, mpdId: 'MPD-1', nozzleId: 'N4', productName: 'High Speed Diesel', openingReading: '', closingReading: '', testingLitres: 0, salesLitres: 0, rate: hsdRate, totalAmount: 0 }
        ];
        setNozzles(default4);
      }

      // Carry forward tank dips only if strict D - 1 snapshot exists
      const prevDips = prevDaySnapshot ? (prevDaySnapshot.tankDips || prevDaySnapshot.dips || prevDaySnapshot.tanks) : null;
      if (prevDips && typeof prevDips === 'object') {
        setDips(prevDips);
      }

      // Preserve active cloud fuel rates for the user
      if (currentUser?.id) {
        const savedRates =
          getScopedLocalData(currentUser.id, 'locked_fuel_rates', null) ||
          getScopedLocalData(currentUser.id, 'pump_last_fuel_rates', null);
        if (savedRates && typeof savedRates === 'object') {
          const parseRate = (val) => {
            if (val === undefined || val === null || val === '') return 0;
            const n = parseFloat(val);
            return Number.isNaN(n) ? 0 : Math.max(0, n);
          };
          setRates({
            'Motor Spirit (Petrol)': parseRate(savedRates['Motor Spirit (Petrol)']),
            'High Speed Diesel': parseRate(savedRates['High Speed Diesel']),
            'Speed Petrol': parseRate(savedRates['Speed Petrol'] ?? savedRates['XP Premium Petrol']),
            'CNG': parseRate(savedRates['CNG'])
          });
        } else if (prevDaySnapshot && prevDaySnapshot.fuelRates) {
          setRates(prevDaySnapshot.fuelRates);
        }
      } else if (prevDaySnapshot && prevDaySnapshot.fuelRates) {
        setRates(prevDaySnapshot.fuelRates);
      }

      // Operational Tables reset to clean 100% Zero-State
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
      const carriedOpeningSilak = await findPreviousClosingSilak(targetDate, targetShift);
      setOpeningShreeSilak(carriedOpeningSilak);
      activeLoadedDateRef.current = targetDate;
      setIsLocked(false);

    } catch (err) {
      console.error('Error loading date snapshot:', err);
    } finally {
      scheduleHydrationSettle(150);
    }
  }, [dbReady, currentUser?.id, findPreviousClosingSilak, hydrateFromCloudRow]);

  useEffect(() => {
    if (!dbReady || !currentUser?.id || !cloudHydrated) return;
    const shiftKey = `${selectedDate}_${activeShift}`;
    if (currentLoadedShiftKeyRef.current === shiftKey) return;
    const isInitialDateHydration = currentLoadedShiftKeyRef.current === '';
    currentLoadedShiftKeyRef.current = shiftKey;
    loadDateSnapshot(selectedDate, activeShift, {
      skipCloudFetch: isInitialDateHydration,
      force: !isInitialDateHydration
    }).finally(() => {
      setCloudBootLoading(false);
    });
  }, [dbReady, currentUser?.id, cloudHydrated, selectedDate, activeShift, loadDateSnapshot]);

  // --- CROSS-DEVICE REAL-TIME & TAB-FOCUS SYNC (STRICT user.id SCOPING) ---
  useEffect(() => {
    const uid = currentUser?.id;
    if (!uid) return;

    let isMounted = true;
    let lastFocusSyncAt = 0;

    const refreshFromCloudIfSafe = async (reason = 'focus') => {
      if (!isMounted || !uid) return;
      if (hasUserEditedRef.current || hasUnsavedChangesRef.current || isHydratingRef.current) return;
      const now = Date.now();
      if (now - lastFocusSyncAt < 2000) return;
      lastFocusSyncAt = now;

      try {
        const { data: stationRow, isNew, error } = await fetchUserStationData(
          uid,
          {
            fuelStationName: currentUser.fuelStationName,
            ownerName: currentUser.ownerName,
            mobile: currentUser.mobile,
            email: currentUser.email
          },
          { createIfMissing: false }
        );
        if (!isMounted || error || !stationRow) return;

        const incomingTs = stationRow.updated_at || null;
        if (
          cloudHydratedRef.current &&
          incomingTs &&
          lastSyncedUpdatedAtRef.current &&
          incomingTs === lastSyncedUpdatedAtRef.current
        ) {
          return;
        }
        if (
          cloudHydratedRef.current &&
          incomingTs &&
          incomingTs === getLastConfirmedWriteTimestamp() &&
          lastSyncedUpdatedAtRef.current === incomingTs
        ) {
          return;
        }

        if (hasUserEditedRef.current || hasUnsavedChangesRef.current) return;
        isHydratingRef.current = true;
        hydrateFromCloudRow(stationRow, uid, isNew);
        cloudHydratedRef.current = true;
        setCloudHydrated(true);

        if (dbReady && !hasUserEditedRef.current && !hasUnsavedChangesRef.current) {
          const targetD = workingStateRef.current.selectedDate || getYesterdayISO();
          const targetS = workingStateRef.current.activeShift || 'Day Shift (Morning 6am - 6pm)';
          currentLoadedShiftKeyRef.current = `${targetD}_${targetS}`;
          await loadDateSnapshot(targetD, targetS, { skipCloudFetch: true });
        }
        scheduleHydrationSettle(150);
      } catch (err) {
        console.warn(`[AppContext] Cross-device ${reason} refresh warning:`, err);
      }
    };

    const handleWindowFocus = () => {
      refreshFromCloudIfSafe('focus');
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refreshFromCloudIfSafe('visibility');
      }
    };

    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let realtimeChannel = null;
    try {
      realtimeChannel = supabase
        .channel(`pump-station-sync-${uid}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'pump_station_data',
            filter: `user_id=eq.${uid}`
          },
          async (pgPayload) => {
            if (!isMounted || !pgPayload?.new) return;
            if (pgPayload.new.user_id && pgPayload.new.user_id !== uid) return;

            const incomingUpdatedAt = pgPayload.new.updated_at || null;
            const lastWriteTs = getLastConfirmedWriteTimestamp();
            if (incomingUpdatedAt && lastWriteTs && incomingUpdatedAt === lastWriteTs) {
              lastSyncedUpdatedAtRef.current = incomingUpdatedAt;
              return;
            }
            if (
              incomingUpdatedAt &&
              lastSyncedUpdatedAtRef.current &&
              incomingUpdatedAt === lastSyncedUpdatedAtRef.current
            ) {
              return;
            }
            if (hasUserEditedRef.current || hasUnsavedChangesRef.current || isHydratingRef.current) {
              return;
            }

            try {
              const unpacked = unpackStationRow(pgPayload.new);
              if (!unpacked) return;
              if (hasUserEditedRef.current || hasUnsavedChangesRef.current) return;
              setScopedLocalData(uid, 'data', unpacked);
              if (unpacked.staff_attendance) {
                setScopedLocalData(uid, 'staff_attendance', unpacked.staff_attendance);
                if (Array.isArray(unpacked.staff_attendance.roster)) {
                  setScopedLocalData(uid, 'staff_roster', unpacked.staff_attendance.roster);
                }
              }

              isHydratingRef.current = true;
              hydrateFromCloudRow(unpacked, uid, false);
              cloudHydratedRef.current = true;
              setCloudHydrated(true);

              if (dbReady && !hasUserEditedRef.current && !hasUnsavedChangesRef.current) {
                const targetD = workingStateRef.current.selectedDate || getYesterdayISO();
                const targetS = workingStateRef.current.activeShift || 'Day Shift (Morning 6am - 6pm)';
                currentLoadedShiftKeyRef.current = `${targetD}_${targetS}`;
                await loadDateSnapshot(targetD, targetS, { skipCloudFetch: true });
              }
              scheduleHydrationSettle(150);
            } catch (rtErr) {
              console.warn('[AppContext] Realtime sync apply warning:', rtErr);
              scheduleHydrationSettle(100);
            }
          }
        )
        .subscribe();
    } catch (subErr) {
      console.warn('[AppContext] Realtime subscription warning:', subErr);
    }

    return () => {
      isMounted = false;
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (realtimeChannel) {
        try {
          supabase.removeChannel(realtimeChannel);
        } catch (remErr) {}
      }
    };
  }, [currentUser?.id, dbReady, hydrateFromCloudRow, loadDateSnapshot]);

  // --- EXCEL-STYLE SNAPSHOT, DIRTY CHECK, EXPLICIT COMMIT & GUARDED NAVIGATION ---
  const cloneSafe = (val) => {
    try {
      return JSON.parse(JSON.stringify(val));
    } catch {
      return val;
    }
  };

  workingStateRef.current = {
    selectedDate,
    activeShift,
    openingShreeSilak,
    dips,
    rates,
    nozzles,
    lubricants,
    expenseEntries,
    otherIncomeEntries,
    debitEntries,
    jamaEntries,
    bankEntries,
    smartBalanceEntries,
    digitalPayEntries,
    smartMoneyEntries,
    denominations,
    stationProfile,
    ushinaDirectory,
    pumpExpenseCategories,
    bankAccountsMaster,
    fuelStockState,
    stockLedgerHistory,
    mpdConfigs
  };

  const buildWorkspaceSnapshot = useCallback((overrides = {}) => {
    const s = { ...workingStateRef.current, ...overrides };
    return {
      selectedDate: s.selectedDate,
      activeShift: s.activeShift,
      openingShreeSilak: Number(s.openingShreeSilak) || 0,
      dips: cloneSafe(s.dips),
      rates: cloneSafe(s.rates),
      nozzles: cloneSafe(s.nozzles),
      lubricants: cloneSafe(s.lubricants),
      expenseEntries: cloneSafe(s.expenseEntries),
      otherIncomeEntries: cloneSafe(s.otherIncomeEntries),
      debitEntries: cloneSafe(s.debitEntries),
      jamaEntries: cloneSafe(s.jamaEntries),
      bankEntries: cloneSafe(s.bankEntries),
      smartBalanceEntries: cloneSafe(s.smartBalanceEntries),
      digitalPayEntries: cloneSafe(s.digitalPayEntries),
      smartMoneyEntries: cloneSafe(s.smartMoneyEntries),
      denominations: cloneSafe(s.denominations),
      stationProfile: cloneSafe(s.stationProfile),
      ushinaDirectory: cloneSafe(s.ushinaDirectory),
      pumpExpenseCategories: cloneSafe(s.pumpExpenseCategories),
      bankAccountsMaster: cloneSafe(s.bankAccountsMaster),
      fuelStockState: cloneSafe(s.fuelStockState),
      stockLedgerHistory: cloneSafe(s.stockLedgerHistory),
      mpdConfigs: cloneSafe(s.mpdConfigs)
    };
  }, []);

  const markWorkspaceClean = useCallback((overrides = {}, { preserveUserEdits = false } = {}) => {
    if (hydrateSettleTimerRef.current) {
      clearTimeout(hydrateSettleTimerRef.current);
      hydrateSettleTimerRef.current = null;
    }
    if (preserveUserEdits && (hasUserEditedRef.current || hasUnsavedChangesRef.current)) {
      isDirtyCheckReadyRef.current = true;
      isHydratingRef.current = false;
      return lastSavedSnapshotRef.current;
    }
    const snap = buildWorkspaceSnapshot(overrides);
    lastSavedSnapshotRef.current = snap;
    setLastSavedSnapshot(snap);
    hasUserEditedRef.current = false;
    activeLoadedDateRef.current = null;
    moduleDirtyRef.current = false;
    setHasUnsavedChanges(false);
    isDirtyCheckReadyRef.current = true;
    isHydratingRef.current = false;
    return snap;
  }, [buildWorkspaceSnapshot]);

  function scheduleHydrationSettle(delayMs = 150) {
    if (hydrateSettleTimerRef.current) clearTimeout(hydrateSettleTimerRef.current);
    hydrateSettleTimerRef.current = setTimeout(() => {
      markWorkspaceClean({}, { preserveUserEdits: true });
    }, delayMs);
  }

  useEffect(() => {
    return () => {
      if (hydrateSettleTimerRef.current) clearTimeout(hydrateSettleTimerRef.current);
    };
  }, []);

  const markDirty = useCallback(() => {
    hasUserEditedRef.current = true;
    moduleDirtyRef.current = true;
    setHasUnsavedChanges(true);
  }, []);

  const registerModuleHandlers = useCallback(({ onSave = null, onDiscard = null } = {}) => {
    moduleHandlersRef.current = { onSave, onDiscard };
    return () => {
      if (moduleHandlersRef.current.onSave === onSave && moduleHandlersRef.current.onDiscard === onDiscard) {
        moduleHandlersRef.current = { onSave: null, onDiscard: null };
      }
    };
  }, []);

  // Automatically compare working shift state against lastSavedSnapshot (after initial hydration settles)
  useEffect(() => {
    if (isHydratingRef.current || !isDirtyCheckReadyRef.current || !lastSavedSnapshotRef.current) return;

    const saved = lastSavedSnapshotRef.current;
    const comparableKeys = [
      'openingShreeSilak',
      'dips',
      'rates',
      'nozzles',
      'lubricants',
      'expenseEntries',
      'otherIncomeEntries',
      'debitEntries',
      'jamaEntries',
      'bankEntries',
      'smartBalanceEntries',
      'digitalPayEntries',
      'smartMoneyEntries',
      'denominations',
      'mpdConfigs'
    ];

    let changed = false;
    for (const k of comparableKeys) {
      if (JSON.stringify(workingStateRef.current[k]) !== JSON.stringify(saved[k])) {
        changed = true;
        break;
      }
    }

    if (changed) {
      hasUserEditedRef.current = true;
      setHasUnsavedChanges(true);
    } else if (!moduleDirtyRef.current) {
      setHasUnsavedChanges(false);
    }
  }, [
    openingShreeSilak,
    dips,
    rates,
    nozzles,
    lubricants,
    expenseEntries,
    otherIncomeEntries,
    debitEntries,
    jamaEntries,
    bankEntries,
    smartBalanceEntries,
    digitalPayEntries,
    smartMoneyEntries,
    denominations,
    mpdConfigs
  ]);

  const persistWorkspaceSnapshotToStorage = useCallback(async () => {
    const s = workingStateRef.current;
    if (activeLoadedDateRef.current && activeLoadedDateRef.current !== s.selectedDate) {
      console.warn('[AppContext] Blocked saving stale workspace buffers from another date:', activeLoadedDateRef.current, 'vs', s.selectedDate);
      return;
    }
    try {
      try {
        await db.transaction('rw', [
          db.nozzleReadings,
          db.expenses,
          db.bankDeposits,
          db.jamaEntries,
          db.cashDenominations,
          db.tankDips,
          db.lubricants,
          db.otherIncome,
          db.settings
        ].filter(Boolean), async () => {
          const oldN = await db.nozzleReadings.where('date').equals(s.selectedDate).toArray();
          for (const o of oldN) await db.nozzleReadings.delete(o.id);
          for (const n of (s.nozzles || [])) {
            const { id, _localId, ...clean } = n;
            await db.nozzleReadings.add({ ...clean, date: s.selectedDate, shiftId: s.activeShift });
          }

          if (s.dips) {
            const oldD = await db.tankDips.where('date').equals(s.selectedDate).toArray();
            for (const od of oldD) await db.tankDips.delete(od.id);
            await db.tankDips.add({ date: s.selectedDate, shiftId: s.activeShift, ...s.dips });
          }

          const oldE = await db.expenses.where('date').equals(s.selectedDate).toArray();
          for (const oe of oldE) await db.expenses.delete(oe.id);
          for (const e of (s.expenseEntries || [])) {
            if (parseFloat(e.amount) > 0) {
              await db.expenses.add({
                date: s.selectedDate,
                shiftId: s.activeShift,
                category: e.category,
                description: e.description || e.category,
                amount: parseFloat(e.amount) || 0,
                paymentMode: 'Cash Drawer',
                recordedBy: 'Shift Manager'
              });
            }
          }

          const oldInc = await db.otherIncome.where('date').equals(s.selectedDate).toArray();
          for (const oi of oldInc) await db.otherIncome.delete(oi.id);
          for (const inc of (s.otherIncomeEntries || [])) {
            if (parseFloat(inc.amount) > 0) {
              await db.otherIncome.add({
                date: s.selectedDate,
                shiftId: s.activeShift,
                category: inc.category || inc.partyName || '',
                description: inc.description || 'Other Income',
                amount: parseFloat(inc.amount) || 0
              });
            }
          }

          const oldB = await db.bankDeposits.where('date').equals(s.selectedDate).toArray();
          for (const ob of oldB) await db.bankDeposits.delete(ob.id);
          for (const b of (s.bankEntries || [])) {
            if (parseFloat(b.amount) > 0) {
              await db.bankDeposits.add({
                date: s.selectedDate,
                bankName: b.bankName,
                accountNumber: b.accountNumber || '13495',
                slipNo: b.slipNo || 'DEP-AUTO',
                amount: parseFloat(b.amount) || 0,
                depositedBy: b.depositedBy || 'Shift Manager'
              });
            }
          }

          await syncSectionBToLubricants(s.selectedDate, s.lubricants || []);
        });

        if (s.rates && typeof s.rates === 'object') {
          if (currentUser?.id) {
            setScopedLocalData(currentUser.id, 'pump_last_fuel_rates', s.rates);
          }
          await db.settings.put({ key: 'pump_last_fuel_rates', data: s.rates, updatedAt: new Date().toISOString() });
        }
        if (Array.isArray(s.nozzles) && s.nozzles.length > 0) {
          if (currentUser?.id) {
            setScopedLocalData(currentUser.id, 'pump_nozzle_master_config', s.nozzles);
          }
          await db.settings.put({ key: 'pump_nozzle_master_config', data: s.nozzles, updatedAt: new Date().toISOString() });
        }
        if (s.dips && typeof s.dips === 'object') {
          if (currentUser?.id) {
            setScopedLocalData(currentUser.id, 'pump_last_dip_levels', s.dips);
          }
        }
      } catch (idbErr) {
        console.warn('[AppContext] IndexedDB mirror skipped during save:', idbErr);
      }

      const fuelSalesSum = (s.nozzles || []).reduce((acc, n) => acc + (parseFloat(n.totalAmount) || 0), 0);
      const lubeSalesSum = (s.lubricants || []).reduce((acc, l) => {
        const qty = parseFloat(l.soldQty ?? l.soldCount) || 0;
        const unitP = parseFloat(l.unitPrice ?? l.rate) || 0;
        return acc + (qty * unitP);
      }, 0);
      const jamaSum = (s.jamaEntries || []).reduce((acc, j) => acc + (parseFloat(j.amount) || 0), 0);
      const otherIncSum = (s.otherIncomeEntries || []).reduce((acc, o) => acc + (parseFloat(o.amount) || 0), 0);
      const debitSum = (s.debitEntries || []).reduce((acc, d) => acc + (parseFloat(d.amount) || 0), 0);
      const digiSum = (s.digitalPayEntries || []).reduce((acc, d) => acc + (parseFloat(d.amount) || 0), 0) +
        (s.smartMoneyEntries || []).reduce((acc, m) => acc + (parseFloat(m.amount) || 0), 0);
      const expSum = (s.expenseEntries || []).reduce((acc, e) => acc + (parseFloat(e.amount) || 0), 0);
      const bankSum = (s.bankEntries || []).reduce((acc, b) => acc + (parseFloat(b.amount) || 0), 0);
      const openSilakNum = parseFloat(s.openingShreeSilak) || 0;
      const computedClosingSilak = Number(((openSilakNum + fuelSalesSum + lubeSalesSum + jamaSum + otherIncSum) - (debitSum + digiSum + expSum + bankSum)).toFixed(2));

      try {
        await saveShiftSnapshotToArchive({
          date: s.selectedDate,
          shiftType: s.activeShift,
          status: isLocked ? 'LOCKED' : 'DRAFT',
          dips: s.dips,
          rates: s.rates,
          nozzles: s.nozzles,
          lubricants: s.lubricants,
          expenseEntries: s.expenseEntries,
          otherIncomeEntries: s.otherIncomeEntries,
          debitEntries: s.debitEntries,
          jamaEntries: s.jamaEntries,
          bankEntries: s.bankEntries,
          smartBalanceEntries: s.smartBalanceEntries,
          digitalPayEntries: s.digitalPayEntries,
          smartMoneyEntries: s.smartMoneyEntries,
          denominations: s.denominations,
          openingShreeSilak: openSilakNum,
          closingShreeSilak: computedClosingSilak,
          savedAt: new Date().toISOString()
        });
      } catch (archErr) {
        console.warn('[AppContext] Local archive snapshot skipped:', archErr);
      }

      const updatedRecordsMap = await saveDateRecordForDate(
        s.selectedDate,
        s.activeShift,
        {
          nozzles: s.nozzles,
          tanks: s.dips,
          dips: s.dips,
          rates: s.rates,
          lubricants: s.lubricants,
          jamaEntries: s.jamaEntries,
          otherIncomeEntries: s.otherIncomeEntries,
          debitEntries: s.debitEntries,
          digitalPayEntries: s.digitalPayEntries,
          smartMoneyEntries: s.smartMoneyEntries,
          smartBalanceEntries: s.smartBalanceEntries,
          expenseEntries: s.expenseEntries,
          bankEntries: s.bankEntries,
          denominations: s.denominations,
          openingSilak: openSilakNum,
          closingSilak: computedClosingSilak,
          status: isLocked ? 'LOCKED' : 'DRAFT'
        },
        {},
        { syncCloud: false }
      );

      try {
        await syncDailyEntryToModules(s.selectedDate, s.activeShift, {
          lubricants: s.lubricants,
          nozzles: s.nozzles,
          debitEntries: s.debitEntries,
          jamaEntries: s.jamaEntries,
          otherIncomeEntries: s.otherIncomeEntries,
          expenseEntries: s.expenseEntries,
          smartBalanceEntries: s.smartBalanceEntries,
          digitalPayEntries: s.digitalPayEntries,
          smartMoneyEntries: s.smartMoneyEntries,
          bankEntries: s.bankEntries,
          customerList,
          rates: s.rates
        });
      } catch (syncModErr) {
        console.warn('[AppContext] Module sync mirror skipped:', syncModErr);
      }

      if (currentUser?.id) {
        const cloudRes = await upsertUserStationData(currentUser.id, {
          stationProfile: s.stationProfile,
          nozzles: s.nozzles,
          rates: s.rates,
          dips: s.dips,
          tankConfigs: tankConfigsRef.current,
          mpdConfigs: mpdConfigsRef.current,
          lubricantProducts: lubricantProductsRef.current,
          dailyRecords: updatedRecordsMap,
          pdfArchive: pdfArchiveRef.current,
          dailyShifts: [
            {
              date: s.selectedDate,
              shiftType: s.activeShift,
              status: isLocked ? 'LOCKED' : 'DRAFT',
              savedAt: new Date().toISOString()
            }
          ],
          otherAccounts: {
            ushinaDirectory: s.ushinaDirectory,
            pumpExpenses: s.pumpExpenseCategories,
            tankConfigs: tankConfigsRef.current,
            parties: Array.isArray(customerListRef.current) ? customerListRef.current : []
          },
          debitCreditLedger: {
            parties: Array.isArray(customerListRef.current) ? customerListRef.current : [],
            entries: Array.isArray(ledgerEntriesRef.current) ? ledgerEntriesRef.current : []
          },
          customerList: Array.isArray(customerListRef.current) ? customerListRef.current : [],
          ledgerEntries: Array.isArray(ledgerEntriesRef.current) ? ledgerEntriesRef.current : [],
          otherIncomeRegister: Array.isArray(otherIncomeRegisterRef.current) ? otherIncomeRegisterRef.current : [],
          testingsEntries: Array.isArray(testingsEntriesRef.current) ? testingsEntriesRef.current : [],
          testingsShowSpeed: Boolean(testingsShowSpeedRef.current),
          densityLogs: Array.isArray(densityLogsRef.current) ? densityLogsRef.current : [],
          dsrRecords: dsrRecordsRef.current,
          bankDigitalLedger: bankDigitalLedgerRef.current,
          bankAccountsMaster: Array.isArray(bankAccountsMasterRef.current) ? bankAccountsMasterRef.current : [],
          bankHisab: Array.isArray(bankAccountsMasterRef.current) ? bankAccountsMasterRef.current : []
        });
        if (!cloudRes?.success) {
          console.error('[AppContext] Cloud upsert error on Save:', cloudRes?.error);
          throw new Error(cloudRes?.error || 'Cloud Save Failed. Please check your internet connection.');
        }
        if (cloudRes?.updatedAt) {
          lastSyncedUpdatedAtRef.current = cloudRes.updatedAt;
        }
      }
    } catch (err) {
      console.error('Explicit save error:', err);
      throw err;
    }
  }, [currentUser?.id, customerList, isLocked, saveDateRecordForDate]);

  const commitAllChanges = useCallback(async ({ silent = false } = {}) => {
    try {
      if (typeof moduleHandlersRef.current?.onSave === 'function') {
        await moduleHandlersRef.current.onSave({ fromGlobalSave: true, silent });
      } else {
        await persistWorkspaceSnapshotToStorage();
        if (!silent) {
          showToast('Saved to Cloud Successfully!', 'success');
        }
      }
      markWorkspaceClean();
      return { success: true };
    } catch (err) {
      console.error('[commitAllChanges] Failed:', err);
      if (!silent) {
        showToast('Cloud Save Failed: ' + (err?.message || String(err)), 'error');
      }
      return { success: false, error: err };
    }
  }, [persistWorkspaceSnapshotToStorage, markWorkspaceClean]);

  const discardAllChanges = useCallback(async () => {
    isHydratingRef.current = true;
    const snap = lastSavedSnapshotRef.current;
    if (snap) {
      if (snap.openingShreeSilak !== undefined) setOpeningShreeSilak(Number(snap.openingShreeSilak) || 0);
      if (snap.dips) setDips(cloneSafe(snap.dips));
      if (snap.rates) setRates(cloneSafe(snap.rates));
      if (snap.nozzles) setNozzles(cloneSafe(snap.nozzles));
      if (snap.lubricants) setLubricants(cloneSafe(snap.lubricants));
      if (snap.expenseEntries) setExpenseEntries(cloneSafe(snap.expenseEntries));
      if (snap.otherIncomeEntries) setOtherIncomeEntries(cloneSafe(snap.otherIncomeEntries));
      if (snap.debitEntries) setDebitEntries(cloneSafe(snap.debitEntries));
      if (snap.jamaEntries) setJamaEntries(cloneSafe(snap.jamaEntries));
      if (snap.bankEntries) setBankEntries(cloneSafe(snap.bankEntries));
      if (snap.smartBalanceEntries) setSmartBalanceEntries(cloneSafe(snap.smartBalanceEntries));
      if (snap.digitalPayEntries) setDigitalPayEntries(cloneSafe(snap.digitalPayEntries));
      if (snap.smartMoneyEntries) setSmartMoneyEntries(cloneSafe(snap.smartMoneyEntries));
      if (snap.denominations) setDenominations(cloneSafe(snap.denominations));
      if (snap.stationProfile) setStationProfile(cloneSafe(snap.stationProfile));
      if (snap.ushinaDirectory) setUshinaDirectory(cloneSafe(snap.ushinaDirectory));
      if (snap.pumpExpenseCategories) setPumpExpenseCategories(cloneSafe(snap.pumpExpenseCategories));
      if (snap.bankAccountsMaster) setBankAccountsMaster(cloneSafe(snap.bankAccountsMaster));
      if (snap.fuelStockState) setFuelStockState(cloneSafe(snap.fuelStockState));
      if (snap.stockLedgerHistory) setStockLedgerHistory(cloneSafe(snap.stockLedgerHistory));
      if (Array.isArray(snap.mpdConfigs)) {
        mpdConfigsRef.current = snap.mpdConfigs;
        setMpdConfigsState(snap.mpdConfigs);
      }
    }

    if (typeof moduleHandlersRef.current?.onDiscard === 'function') {
      try {
        await moduleHandlersRef.current.onDiscard(snap);
      } catch (err) {
        console.warn('[discardAllChanges] Module discard warning:', err);
      }
    }

    hasUserEditedRef.current = false;
    activeLoadedDateRef.current = null;
    moduleDirtyRef.current = false;
    setHasUnsavedChanges(false);
    isHydratingRef.current = false;
    scheduleHydrationSettle(100);
    setTimeout(() => {
      isHydratingRef.current = false;
    }, 100);
  }, []);

  const executeTransition = useCallback(async (transition) => {
    if (!transition) return;
    if (transition.type === 'tab') {
      setActiveTabState(transition.targetTab);
    } else if (transition.type === 'logout') {
      if (typeof logout === 'function') {
        await logout(transition.targetMode || 'signin');
      }
    } else if (transition.type === 'date') {
      activeLoadedDateRef.current = null;
      isHydratingRef.current = true;
      setSelectedDateState(transition.targetDate);
    } else if (transition.type === 'shift') {
      activeLoadedDateRef.current = null;
      isHydratingRef.current = true;
      setActiveShiftState(transition.targetShift);
    }
  }, [logout]);

  const setActiveTab = useCallback((nextTab) => {
    if (!nextTab || nextTab === workingStateRef.current.activeTab && nextTab === activeTab) return;
    if (hasUnsavedChangesRef.current) {
      setPendingTransition({ type: 'tab', targetTab: nextTab });
      return;
    }
    setActiveTabState(nextTab);
  }, [activeTab]);

  const setSelectedDate = useCallback((nextDate) => {
    if (!nextDate || nextDate === selectedDate) return;
    if (hasUnsavedChangesRef.current) {
      setPendingTransition({ type: 'date', targetDate: nextDate });
      return;
    }
    activeLoadedDateRef.current = null;
    isHydratingRef.current = true;
    setSelectedDateState(nextDate);
  }, [selectedDate]);

  const setActiveShift = useCallback((nextShift) => {
    if (!nextShift || nextShift === activeShift) return;
    if (hasUnsavedChangesRef.current) {
      setPendingTransition({ type: 'shift', targetShift: nextShift });
      return;
    }
    activeLoadedDateRef.current = null;
    isHydratingRef.current = true;
    setActiveShiftState(nextShift);
  }, [activeShift]);

  const requestProtectedLogout = useCallback(async (targetMode = 'signin') => {
    if (hasUnsavedChangesRef.current) {
      setPendingTransition({ type: 'logout', targetMode });
      return;
    }
    if (typeof logout === 'function') {
      await logout(targetMode);
    }
  }, [logout]);

  const confirmSaveAndProceed = useCallback(async () => {
    const result = await commitAllChanges();
    if (result?.success !== false) {
      const next = pendingTransition;
      setPendingTransition(null);
      await executeTransition(next);
    }
  }, [commitAllChanges, pendingTransition, executeTransition]);

  const discardAndProceed = useCallback(async () => {
    await discardAllChanges();
    const next = pendingTransition;
    setPendingTransition(null);
    await executeTransition(next);
  }, [discardAllChanges, pendingTransition, executeTransition]);

  const cancelPendingTransition = useCallback(() => {
    setPendingTransition(null);
  }, []);

  // --- PURE IN-MEMORY SHIFT ADVANCEMENT SIMULATION ---
  const simulateSaveToNextShift = useCallback(() => {
    const currentDate = selectedDate || getYesterdayISO();
    const [cy, cm, cd] = currentDate.slice(0, 10).split('-').map(Number);
    const d = new Date(cy || new Date().getFullYear(), (cm || 1) - 1, cd || 1);
    d.setDate(d.getDate() + 1);
    const nextDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    // 1. Shift Handover in StockManagement:
    // Freeze current day's row with closing stock; create next day's row where:
    // openingStock = previousDay.closingStock, receivedStock = 0, salesLitres = 0, closingStock = previousDay.closingStock.
    setStockLedgerHistory(prev => {
      const next = { ...prev };
      ['PETROL (MS)', 'DIESEL (HSD)', 'SMART FUEL'].forEach(k => {
        const rows = next[k] ? [...next[k]] : [];
        let curRow = rows.find(r => r.date === currentDate);
        if (!curRow && rows.length > 0) {
          curRow = rows[rows.length - 1];
        }
        const closingVal = curRow ? (parseFloat(curRow.closingStock) || 0) : (fuelStockState[k]?.closingStock || 10000);

        if (curRow) {
          curRow.isFinalized = true;
        }

        const nextRowData = {
          id: `${k}-${nextDate}`,
          date: nextDate,
          openingStock: closingVal, // Pure carry forward!
          receiveStock: 0,
          totalStock: closingVal,
          sellStock: 0,
          closingStock: closingVal,
          isFinalized: false
        };

        const nextIdx = rows.findIndex(r => r.date === nextDate);
        if (nextIdx >= 0) {
          rows[nextIdx] = nextRowData;
        } else {
          rows.push(nextRowData);
        }
        next[k] = rows;
      });
      return next;
    });

    setFuelStockState(prev => {
      const next = { ...prev };
      ['PETROL (MS)', 'DIESEL (HSD)', 'SMART FUEL'].forEach(k => {
        const prevClosing = prev[k]?.closingStock || 10000;
        next[k] = {
          openingStock: prevClosing,
          receivedStock: 0,
          salesLitres: 0,
          totalStock: prevClosing,
          closingStock: prevClosing
        };
      });
      return next;
    });

    // 2. Rollover Section A Nozzle Readings in MasterDailySheet:
    setNozzles(prevNozzles => {
      return prevNozzles.map(nz => {
        const prevClosing = parseFloat(nz.closingReading) || 0;
        const prevOpening = parseFloat(nz.openingReading) || 0;
        const newOpening = prevClosing > 0 ? prevClosing : prevOpening;
        return {
          ...nz,
          openingReading: newOpening,
          closingReading: 0,
          testingLitres: 0,
          salesLitres: 0,
          totalAmount: 0
        };
      });
    });

    // Reset operational entries smoothly in clean zero-state
    setLubricants([]);
    setJamaEntries([]);
    setCustomerLedgerState([]);
    setSellPatrakLiveFeed({
      'PETROL (MS)': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 },
      'DIESEL (HSD)': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 },
      'SMART FUEL': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 }
    });
    setOtherIncomeEntries([]);
    setDebitEntries([]);
    setDigitalPayEntries([]);
    setSmartMoneyEntries([]);
    setSmartBalanceEntries([]);
    setExpenseEntries([]);
    setBankEntries([]);
    setDenominations({ n2000: 0, n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0 });

    // 3. Preserve activeWorkingDate cleanly without jumping to future dates or triggering unsaved prompt
    isHydratingRef.current = true;
    scheduleHydrationSettle(150);

    // 4. Show confirmation toast
    showToast(`Shift Saved Successfully! Data committed for ${currentDate}.`, 'success');

    // 5. Safely bypass DB sync errors
    try {
      window.dispatchEvent(new Event('stock_patrak_updated'));
      window.dispatchEvent(new Event('pump_product_catalog_updated'));
      window.dispatchEvent(new Event('lubricant_matrix_updated'));
      window.dispatchEvent(new Event('sell_patrak_updated'));
      window.dispatchEvent(new Event('ledger_updated'));
    } catch (e) {}
  }, [selectedDate, fuelStockState, showToast]);

  const loadArchiveReportIntoRojmel = useCallback(async (archiveEntry) => {
    if (!archiveEntry) return;
    const targetDate = archiveEntry.shiftDate || archiveEntry.fullSnapshotData?.date || selectedDate;
    const targetShift = archiveEntry.rawShiftType || archiveEntry.fullSnapshotData?.shiftType || activeShift;
    if (hasUnsavedChangesRef.current) {
      setPendingTransition({ type: 'date', targetDate });
      return;
    }
    if (archiveEntry.fullSnapshotData && targetDate) {
      await saveDateRecordForDate(
        targetDate,
        targetShift,
        {
          ...archiveEntry.fullSnapshotData,
          openingSilak: archiveEntry.summaryMetrics?.openingSilak ?? archiveEntry.fullSnapshotData?.openingShreeSilak ?? 0,
          closingSilak: archiveEntry.summaryMetrics?.closingSilak ?? archiveEntry.fullSnapshotData?.closingShreeSilak ?? 0
        },
        {},
        { syncCloud: false }
      );
    }
    currentLoadedShiftKeyRef.current = '';
    activeLoadedDateRef.current = null;
    isHydratingRef.current = true;
    setSelectedDateState(targetDate);
    setActiveShiftState(targetShift);
    setActiveTabState('master-sheet');
    if (dbReady) {
      await loadDateSnapshot(targetDate, targetShift, { force: true });
    }
  }, [selectedDate, activeShift, dbReady, saveDateRecordForDate, loadDateSnapshot]);

  return (
    <AppContext.Provider
      value={{
        activeTab,
        setActiveTab,
        // Excel-Style Unsaved Changes Guard
        hasUnsavedChanges,
        hasUserEditedRef,
        setHasUnsavedChanges,
        lastSavedSnapshot,
        markDirty,
        markWorkspaceClean,
        registerModuleHandlers,
        commitAllChanges,
        discardAllChanges,
        pendingTransition,
        requestProtectedLogout,
        confirmSaveAndProceed,
        discardAndProceed,
        cancelPendingTransition,
        isDarkMode,
        toggleTheme,
        selectedDate,
        setSelectedDate,
        activeWorkingDate: selectedDate,
        setActiveWorkingDate: setSelectedDate,
        activeShift,
        setActiveShift,
        openingShreeSilak,
        setOpeningShreeSilak,
        recordsByDate,
        saveDateRecordForDate,
        pdfArchive,
        pdfArchiveRef,
        addPdfArchiveEntry,
        loadArchiveReportIntoRojmel,
        dbReady,
        cloudHydrated,
        isCloudHydrated: cloudHydrated,
        cloudBootLoading,
        showToast,
        toastMessage,
        isLocked,
        setIsLocked,
        // In-Memory Stock Patrak State & Simulation
        fuelStockState,
        setFuelStockState,
        stockLedgerHistory,
        setStockLedgerHistory,
        updateLiveFuelSales,
        updateReceivedStock,
        simulateSaveToNextShift,
        // In-Memory Customer Ledger State & Sync
        customerLedgerState,
        setCustomerLedgerState,
        syncCreditorPayment,
        // In-Memory Sell Patrak Live Feed
        sellPatrakLiveFeed,
        setSellPatrakLiveFeed,
        updateSellPatrakFeed,
        // Global Bank Accounts Master State
        bankAccountsMaster,
        setBankAccountsMaster,
        updateBankAccountsMaster,
        bankAccounts: bankAccountsMaster,
        setBankAccounts: updateBankAccountsMaster,
        // Station Profile & Business Settings
        stationProfile,
        setStationProfile: updateStationProfile,
        updateStationProfile,
        // Global Product Catalog
        productCatalog,
        setProductCatalog,
        updateProductCatalog,
        // Shared Lubricants Master
        lubricantProducts,
        setLubricantProducts,
        updateLubricantProducts,
        addLubricantProduct,
        deleteLubricantProduct,
        // Live CNG Volume Sync
        cngDispensedLive,
        setCngDispensedLive,
        updateCngDispensedLive,
        // Shared Other Accounts & Staff Roster Masters
        staffRoster,
        setStaffRoster,
        updateStaffRoster,
        ushinaDirectory,
        setUshinaDirectory,
        updateUshinaDirectory,
        ushinaDirectoryList: ushinaDirectory,
        setUshinaDirectoryList: setUshinaDirectory,
        updateUshinaDirectoryList: updateUshinaDirectory,
        staffHisabDirectory: ushinaDirectory,
        updateStaffHisabDirectory: updateUshinaDirectory,
        pumpExpenseCategories,
        setPumpExpenseCategories,
        updatePumpExpenseCategories,
        otherIncomeRegister,
        setOtherIncomeRegister,
        updateOtherIncomeRegister,
        testingsEntries,
        setTestingsEntries,
        updateTestingsEntries,
        testingsShowSpeed,
        setTestingsShowSpeed,
        updateTestingsShowSpeed,
        densityLogs,
        setDensityLogs,
        updateDensityLogs,
        dsrRecords,
        setDsrRecords,
        updateDsrRecords,
        bankDigitalLedger,
        setBankDigitalLedger,
        updateBankDigitalLedger,
        // Reactive Shift State
        dips, setDips,
        rates, setRates,
        fuelRates: rates,
        lockFuelRates,
        nozzles, setNozzles,
        lubricants, setLubricants,
        expenseEntries, setExpenseEntries,
        otherIncomeEntries, setOtherIncomeEntries,
        debitEntries, setDebitEntries,
        jamaEntries, setJamaEntries,
        bankEntries, setBankEntries,
        smartBalanceEntries, setSmartBalanceEntries,
        digitalPayEntries, setDigitalPayEntries,
        smartMoneyEntries, setSmartMoneyEntries,
        denominations, setDenominations,
        customerList, setCustomerList,
        ledgerEntries, setLedgerEntries,
        updateDebitCreditLedger,
        activeLoadedDateRef,
        loadDateSnapshot,
        mpdConfigs,
        setMpdConfigs,
        tankConfigs,
        updateTankConfigs: async (nextList) => {
          const cleaned = normalizeTankConfigs(nextList);
          tankConfigsRef.current = cleaned;
          setTankConfigs(cleaned);
          if (currentUser?.id) {
            setScopedLocalData(currentUser.id, 'tank_configs', cleaned);
          }
          try {
            if (dbReady) {
              await db.settings.put({
                key: 'pump_tank_configs',
                data: cleaned,
                updatedAt: new Date().toISOString()
              });
              // Sync configured tanks & capacities (KL * 1000 L) into Stock Patrak db.tanks
              const existingTanks = await db.tanks.toArray();
              const syncedIds = new Set();
              for (let i = 0; i < cleaned.length; i++) {
                const cfg = cleaned[i];
                const stockProdKey = toStockPatrakProductKey(cfg.fuelProduct);
                const tankDisplayName = `${cfg.label} - ${stockProdKey}`;
                const match =
                  existingTanks.find(t => t.configId === cfg.id) ||
                  existingTanks[i];
                const payload = {
                  configId: cfg.id,
                  tankName: tankDisplayName,
                  productType: cfg.fuelProduct,
                  company: cfg.company,
                  size: cfg.size,
                  capacityKL: cfg.capacityKL,
                  capacityLitres: cfg.capacityLitres,
                  initialCapacity: match?.initialCapacity ?? 0
                };
                if (match?.id) {
                  await db.tanks.update(match.id, payload);
                  syncedIds.add(match.id);
                } else {
                  const newId = await db.tanks.add(payload);
                  syncedIds.add(newId);
                }
              }
              for (const oldTank of existingTanks) {
                if (oldTank?.id && !syncedIds.has(oldTank.id)) {
                  await db.tanks.delete(oldTank.id);
                }
              }
              window.dispatchEvent(new Event('stock_patrak_updated'));
              window.dispatchEvent(new Event('tank_configs_updated'));
            }
          } catch (err) {
            console.warn('[updateTankConfigs] IndexedDB sync warning:', err);
          }

          if (currentUser?.id && (cloudHydratedRef.current || isUserCloudHydrated(currentUser.id))) {
            const tankRes = await upsertUserStationData(currentUser.id, {
              tankConfigs: cleaned
            });
            if (!tankRes?.success) {
              throw new Error(tankRes?.error || 'Failed to save tanks to Supabase Cloud.');
            }
            if (tankRes?.updatedAt) {
              lastSyncedUpdatedAtRef.current = tankRes.updatedAt;
            }
          }
          return cleaned;
        }
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    console.warn('useApp must be used within an AppProvider context');
    return {
      stationProfile: DEFAULT_STATION_PROFILE,
      setStationProfile: async () => {},
      updateStationProfile: async () => {},
      productCatalog: DEFAULT_PRODUCT_CATALOG,
      setProductCatalog: () => {},
      updateProductCatalog: async () => {},
      lubricantProducts: [],
      setLubricantProducts: () => {},
      updateLubricantProducts: () => {},
      addLubricantProduct: () => {},
      deleteLubricantProduct: () => {},
      cngDispensedLive: 0,
      setCngDispensedLive: () => {},
      updateCngDispensedLive: () => {},
      staffRoster: [],
      setStaffRoster: () => {},
      updateStaffRoster: async () => [],
      ushinaDirectory: DEFAULT_USHINA_DIRECTORY,
      ushinaDirectoryList: DEFAULT_USHINA_DIRECTORY,
      setUshinaDirectory: () => {},
      setUshinaDirectoryList: () => {},
      updateUshinaDirectory: () => {},
      updateUshinaDirectoryList: () => {},
      staffHisabDirectory: DEFAULT_USHINA_DIRECTORY,
      updateStaffHisabDirectory: () => {},
      pumpExpenseCategories: DEFAULT_PUMP_EXPENSE_CATEGORIES,
      setPumpExpenseCategories: () => {},
      updatePumpExpenseCategories: () => {},
      otherIncomeRegister: [],
      setOtherIncomeRegister: () => {},
      updateOtherIncomeRegister: async () => ({ success: true }),
      testingsEntries: [],
      setTestingsEntries: () => {},
      updateTestingsEntries: async () => ({ success: true }),
      testingsShowSpeed: false,
      setTestingsShowSpeed: () => {},
      updateTestingsShowSpeed: async () => ({ success: true }),
      densityLogs: [],
      setDensityLogs: () => {},
      updateDensityLogs: async () => ({ success: true }),
      dsrRecords: {},
      setDsrRecords: () => {},
      updateDsrRecords: async () => ({ success: true }),
      bankDigitalLedger: { upi: [], atm: [], smartMoney: [] },
      setBankDigitalLedger: () => {},
      updateBankDigitalLedger: async () => ({ success: true }),
      bankAccountsMaster: DEFAULT_BANK_ACCOUNTS,
      setBankAccountsMaster: () => {},
      updateBankAccountsMaster: async () => {},
      bankAccounts: DEFAULT_BANK_ACCOUNTS,
      setBankAccounts: () => {},
      showToast: () => {},
      isDarkMode: false,
      toggleTheme: () => {},
      selectedDate: getYesterdayISO(),
      setSelectedDate: () => {},
      activeWorkingDate: getYesterdayISO(),
      setActiveWorkingDate: () => {},
      activeShift: 'Day Shift (Morning 6am - 6pm)',
      setActiveShift: () => {},
      openingShreeSilak: 0,
      setOpeningShreeSilak: () => {},
      recordsByDate: {},
      saveDateRecordForDate: async () => ({}),
      pdfArchive: [],
      addPdfArchiveEntry: async () => null,
      loadArchiveReportIntoRojmel: async () => {},
      dbReady: true,
      cloudHydrated: true,
      cloudBootLoading: false,
      isLocked: false,
      setIsLocked: () => {},
      fuelStockState: {
        'PETROL (MS)': { openingStock: 10000, receivedStock: 0, salesLitres: 0, totalStock: 10000, closingStock: 10000 },
        'DIESEL (HSD)': { openingStock: 10000, receivedStock: 0, salesLitres: 0, totalStock: 10000, closingStock: 10000 },
        'SMART FUEL': { openingStock: 10000, receivedStock: 0, salesLitres: 0, totalStock: 10000, closingStock: 10000 }
      },
      setFuelStockState: () => {},
      stockLedgerHistory: {},
      setStockLedgerHistory: () => {},
      updateLiveFuelSales: () => {},
      updateReceivedStock: () => {},
      simulateSaveToNextShift: () => {},
      customerLedgerState: [],
      setCustomerLedgerState: () => {},
      syncCreditorPayment: () => {},
      sellPatrakLiveFeed: {
        'PETROL (MS)': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 },
        'DIESEL (HSD)': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 },
        'SMART FUEL': { totalDispensed: 0, debitLitres: 0, cashLitres: 0 }
      },
      setSellPatrakLiveFeed: () => {},
      updateSellPatrakFeed: () => {},
      dips: { msDipCm: 0, hsdDipCm: 0, speedDipCm: 0 },
      setDips: () => {},
      rates: { 'Motor Spirit (Petrol)': 0, 'High Speed Diesel': 0, 'Speed Petrol': 0, 'CNG': 0 },
      fuelRates: { 'Motor Spirit (Petrol)': 0, 'High Speed Diesel': 0, 'Speed Petrol': 0, 'CNG': 0 },
      setRates: () => {},
      lockFuelRates: async () => {},
      nozzles: [],
      setNozzles: () => {},
      lubricants: [],
      setLubricants: () => {},
      expenseEntries: [],
      setExpenseEntries: () => {},
      otherIncomeEntries: [],
      setOtherIncomeEntries: () => {},
      debitEntries: [],
      setDebitEntries: () => {},
      jamaEntries: [],
      setJamaEntries: () => {},
      bankEntries: [],
      setBankEntries: () => {},
      smartBalanceEntries: [],
      setSmartBalanceEntries: () => {},
      digitalPayEntries: [],
      setDigitalPayEntries: () => {},
      smartMoneyEntries: [],
      setSmartMoneyEntries: () => {},
      denominations: { n2000: 0, n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0 },
      setDenominations: () => {},
      customerList: [],
      setCustomerList: () => {},
      ledgerEntries: [],
      setLedgerEntries: () => {},
      updateDebitCreditLedger: async () => ({ success: true }),
      activeLoadedDateRef: { current: null },
      loadDateSnapshot: async () => {},
      hasUnsavedChanges: false,
      hasUserEditedRef: { current: false },
      isCloudHydrated: false,
      setHasUnsavedChanges: () => {},
      lastSavedSnapshot: null,
      markDirty: () => {},
      markWorkspaceClean: () => {},
      registerModuleHandlers: () => () => {},
      commitAllChanges: async () => ({ success: true }),
      discardAllChanges: async () => {},
      pendingTransition: null,
      requestProtectedLogout: async () => {},
      confirmSaveAndProceed: async () => {},
      discardAndProceed: async () => {},
      cancelPendingTransition: () => {},
      tankConfigs: DEFAULT_TANK_CONFIGS,
      updateTankConfigs: async () => DEFAULT_TANK_CONFIGS,
      mpdConfigs: DEFAULT_MPD_CONFIGS,
      setMpdConfigs: () => {}
    };
  }
  return context;
}
