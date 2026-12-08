import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { db, seedSampleData } from '../db/database';
import { syncSectionBToLubricants, getShiftSnapshotForDate, getLatestPreviousShiftSnapshot, saveShiftSnapshotToArchive, syncDailyEntryToModules } from '../db/storageService';
import { getMasterBankAccounts, saveMasterBankAccounts, DEFAULT_PUMP_BANKS } from '../utils/bankMaster';
import { getMasterParties, saveMasterParties } from '../utils/partyMaster';
import { useAuth } from './AuthContext';
import { syncStationDataToCloud, pullStationDataFromCloud } from '../services/supabaseSyncService';
import { fetchUserStationData, upsertUserStationData } from '../services/dbStorageService';
import { supabase } from '../lib/supabaseClient';
import { getTodayDateStr, getShiftRecordKey, normalizeShiftTag, formatShortShiftLabel } from '../utils/dateUtils';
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

export function AppProvider({ children }) {
  // AuthContext is available here because AppProvider is nested inside AuthProvider
  const { currentUser, setCurrentUser, logout } = useAuth();
  const [activeTab, setActiveTabState] = useState('master-sheet');
  const isDarkMode = false;
  const [selectedDate, setSelectedDateState] = useState(getTodayDateStr);
  const [activeShift, setActiveShiftState] = useState('Day Shift (Morning 6am - 6pm)');
  const [dbReady, setDbReady] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);
  const [isLocked, setIsLocked] = useState(false);

  // --- EXCEL-STYLE UNSAVED CHANGES GUARD STATE ---
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSavedSnapshot, setLastSavedSnapshot] = useState(null);
  const [pendingTransition, setPendingTransition] = useState(null);

  const hasUnsavedChangesRef = useRef(false);
  hasUnsavedChangesRef.current = hasUnsavedChanges;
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
    const today = new Date().toISOString().split('T')[0];
    return {
      'PETROL (MS)': [
        { id: 'ms-init', date: today, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }
      ],
      'DIESEL (HSD)': [
        { id: 'hsd-init', date: today, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }
      ],
      'SMART FUEL': [
        { id: 'smart-init', date: today, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }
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
          id: `live-jama-${j.customerId || j.customerName}-${idx}`,
          customerId: j.customerId,
          partyId: j.customerId,
          customerName: j.customerName,
          date: selectedDate,
          type: 'CREDIT',
          amount: parseFloat(j.amount) || 0,
          litres: 0,
          rate: 0,
          vehicleNo: displayMode,
          paymentMode: displayMode,
          notes: `${displayMode} - Shift Collection (${selectedDate})`,
          isLive: true
        };
      });

    setCustomerLedgerState(prev => {
      if (JSON.stringify(prev) === JSON.stringify(formatted)) return prev;
      try {
        window.dispatchEvent(new CustomEvent('live_customer_ledger_update', {
          detail: { date: selectedDate, entries: formatted }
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

  // --- SHARED LUBRICANTS PRODUCTS MASTER (STRICTLY PER-USER STATION MASTER) ---
  const readUserLubricantProducts = useCallback((uid) => {
    if (!uid) return [];
    try {
      const scopedNew = localStorage.getItem(`mypump_${uid}_lubricants_products`);
      if (scopedNew) {
        const parsed = JSON.parse(scopedNew);
        if (Array.isArray(parsed)) return parsed;
      }
      const scoped = localStorage.getItem(`mypump_${uid}_lubricant_products`);
      if (scoped) {
        const parsed = JSON.parse(scoped);
        if (Array.isArray(parsed)) return parsed;
      }
      const userLubes = localStorage.getItem(`mypump_${uid}_lubricants`);
      if (userLubes) {
        const parsedLubes = JSON.parse(userLubes);
        if (Array.isArray(parsedLubes?.products)) return parsedLubes.products;
      }
    } catch (e) {}
    return [];
  }, []);

  const persistUserLubricantProducts = useCallback((nextProducts, uid = currentUser?.id) => {
    const safeList = Array.isArray(nextProducts) ? nextProducts : [];
    try {
      if (uid) {
        localStorage.setItem(`mypump_${uid}_lubricants_products`, JSON.stringify(safeList));
        localStorage.setItem(`mypump_${uid}_lubricant_products`, JSON.stringify(safeList));
        let prevLubes = {};
        try {
          const raw = localStorage.getItem(`mypump_${uid}_lubricants`);
          if (raw) prevLubes = JSON.parse(raw) || {};
        } catch (e) {}
        const updatedLubes = {
          ...prevLubes,
          products: safeList,
          updatedAt: new Date().toISOString()
        };
        localStorage.setItem(`mypump_${uid}_lubricants`, JSON.stringify(updatedLubes));
        upsertUserStationData(uid, {
          lubricantProducts: safeList,
          otherAccounts: { lubricantsStock: updatedLubes }
        }).catch(err => console.warn('[AppContext] Cloud lubricant products sync warning:', err));
      }
      localStorage.setItem('pump_lubricant_monthly_matrix', JSON.stringify(safeList));
      window.dispatchEvent(new Event('lubricant_matrix_updated'));
    } catch (e) {}
  }, [currentUser?.id]);

  const [lubricantProducts, setLubricantProducts] = useState(() => {
    try {
      const activeUser = localStorage.getItem('mypump_current_user');
      const userId = activeUser ? JSON.parse(activeUser)?.id : null;
      if (!userId) return [];
      const savedNew = localStorage.getItem(`mypump_${userId}_lubricants_products`);
      if (savedNew) {
        const parsed = JSON.parse(savedNew);
        if (Array.isArray(parsed)) return parsed;
      }
      const saved = localStorage.getItem(`mypump_${userId}_lubricant_products`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
      const userLubes = localStorage.getItem(`mypump_${userId}_lubricants`);
      if (userLubes) {
        const parsedLubes = JSON.parse(userLubes);
        if (Array.isArray(parsedLubes?.products)) return parsedLubes.products;
      }
    } catch (e) {}
    return [];
  });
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

  // --- SHARED OTHER ACCOUNTS MASTERS (USHINA KHATA & DAILY PUMP EXPENSES) ---
  const [ushinaDirectory, setUshinaDirectory] = useState(() => {
    try {
      const saved = localStorage.getItem('ushina_accounts') || localStorage.getItem('pump_ushina_directory');
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((u, i) => ({
            id: u?.id || `ush-${i + 1}`,
            name: u?.name || '',
            category: u?.category || 'Staff & Partner Upad',
            phone: u?.phone || '',
            openingBalance: parseFloat(u?.openingBalance) || 0,
            jamaEntries: Array.isArray(u?.jamaEntries) ? u.jamaEntries : [],
            udharEntries: Array.isArray(u?.udharEntries) ? u.udharEntries : []
          }));
        }
      }
    } catch (e) {}
    return DEFAULT_USHINA_DIRECTORY;
  });

  const [pumpExpenseCategories, setPumpExpenseCategories] = useState(() => {
    try {
      const saved = localStorage.getItem('expense_categories') || localStorage.getItem('pump_expense_categories');
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((e, i) => ({
            id: e?.id || `exp-cat-${i + 1}`,
            name: e?.name || '',
            category: e?.category || 'Daily Operations',
            entries: Array.isArray(e?.entries) ? e.entries : []
          }));
        }
      }
    } catch (e) {}
    return DEFAULT_PUMP_EXPENSE_CATEGORIES;
  });

  const updateUshinaDirectory = useCallback((newList) => {
    const list = Array.isArray(newList) ? newList.map((u, i) => ({
      id: u?.id || `ush-${i + 1}`,
      name: u?.name || '',
      category: u?.category || 'Staff & Partner Upad',
      phone: u?.phone || '',
      openingBalance: parseFloat(u?.openingBalance) || 0,
      jamaEntries: Array.isArray(u?.jamaEntries) ? u.jamaEntries : [],
      udharEntries: Array.isArray(u?.udharEntries) ? u.udharEntries : []
    })) : [];
    setUshinaDirectory(list);
    try {
      localStorage.setItem('ushina_accounts', JSON.stringify(list));
      localStorage.setItem('pump_ushina_directory', JSON.stringify(list));
      window.dispatchEvent(new Event('ushina_directory_updated'));
    } catch (e) {}
  }, []);

  const updatePumpExpenseCategories = useCallback((newList) => {
    const list = Array.isArray(newList) ? newList.map((e, i) => ({
      id: e?.id || `exp-cat-${i + 1}`,
      name: e?.name || '',
      category: e?.category || 'Daily Operations',
      entries: Array.isArray(e?.entries) ? e.entries : []
    })) : [];
    setPumpExpenseCategories(list);
    try {
      localStorage.setItem('expense_categories', JSON.stringify(list));
      localStorage.setItem('pump_expense_categories', JSON.stringify(list));
      window.dispatchEvent(new Event('pump_expense_categories_updated'));
    } catch (e) {}
  }, []);

  useEffect(() => {
    let isMounted = true;
    const handleOaSync = () => {
      if (!isMounted) return;
      try {
        const savedUsh = localStorage.getItem('ushina_accounts') || localStorage.getItem('pump_ushina_directory');
        if (savedUsh !== null) {
          const parsed = JSON.parse(savedUsh);
          if (Array.isArray(parsed)) {
            const sanitized = parsed.map((u, i) => ({
              id: u?.id || `ush-${i + 1}`,
              name: u?.name || '',
              category: u?.category || 'Staff & Partner Upad',
              phone: u?.phone || '',
              openingBalance: parseFloat(u?.openingBalance) || 0,
              jamaEntries: Array.isArray(u?.jamaEntries) ? u.jamaEntries : [],
              udharEntries: Array.isArray(u?.udharEntries) ? u.udharEntries : []
            }));
            setUshinaDirectory(prev => (JSON.stringify(prev) === JSON.stringify(sanitized) ? prev : sanitized));
          }
        }
        const savedExp = localStorage.getItem('expense_categories') || localStorage.getItem('pump_expense_categories');
        if (savedExp !== null) {
          const parsed = JSON.parse(savedExp);
          if (Array.isArray(parsed)) {
            const sanitized = parsed.map((e, i) => ({
              id: e?.id || `exp-cat-${i + 1}`,
              name: e?.name || '',
              category: e?.category || 'Daily Operations',
              entries: Array.isArray(e?.entries) ? e.entries : []
            }));
            setPumpExpenseCategories(prev => (JSON.stringify(prev) === JSON.stringify(sanitized) ? prev : sanitized));
          }
        }
      } catch (e) {}
    };
    window.addEventListener('ushina_directory_updated', handleOaSync);
    window.addEventListener('pump_expense_categories_updated', handleOaSync);
    window.addEventListener('storage', handleOaSync);
    return () => {
      isMounted = false;
      window.removeEventListener('ushina_directory_updated', handleOaSync);
      window.removeEventListener('pump_expense_categories_updated', handleOaSync);
      window.removeEventListener('storage', handleOaSync);
    };
  }, []);

  // --- GLOBAL PRODUCT CATALOG STATE ---
  const [productCatalog, setProductCatalog] = useState(DEFAULT_PRODUCT_CATALOG);

  // --- GLOBAL BANK ACCOUNTS MASTER STATE ---
  const [bankAccountsMaster, setBankAccountsMaster] = useState(() => getMasterBankAccounts());

  // Listen for real-time bank update events across components and browser windows
  useEffect(() => {
    let isMounted = true;
    const handleSync = () => {
      if (!isMounted) return;
      const current = getMasterBankAccounts();
      setBankAccountsMaster(prev => (JSON.stringify(prev) === JSON.stringify(current) ? prev : current));
    };

    window.addEventListener('bank_accounts_updated', handleSync);
    window.addEventListener('storage', handleSync);

    return () => {
      isMounted = false;
      window.removeEventListener('bank_accounts_updated', handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, []);

  // --- STATION PROFILE & BUSINESS SETTINGS (STRICTLY SCOPED BY AUTH USER) ---
  const [stationProfile, setStationProfile] = useState(() => {
    try {
      const activeUser = localStorage.getItem('mypump_current_user');
      const userId = activeUser ? JSON.parse(activeUser)?.id : null;
      if (!userId) return DEFAULT_STATION_PROFILE;
      const saved = localStorage.getItem(`mypump_${userId}_station_profile`);
      const isOnboarded = localStorage.getItem(`mypump_${userId}_onboarded`) === 'true';
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          return { ...DEFAULT_STATION_PROFILE, ...parsed, isOnboarded: isOnboarded || Boolean(parsed.isOnboarded) };
        }
      }
      if (isOnboarded) {
        return { ...DEFAULT_STATION_PROFILE, isOnboarded: true };
      }
    } catch (e) {}
    return DEFAULT_STATION_PROFILE;
  });

  // --- GLOBAL OPENING SHREE SILAK & DATE-KEYED RECORDS / PDF VAULT ---
  const [openingShreeSilak, setOpeningShreeSilak] = useState(() => {
    return parseFloat(stationProfile?.openingShreeSilak) || 0;
  });

  const [recordsByDate, setRecordsByDate] = useState(() => {
    try {
      const activeUser = localStorage.getItem('mypump_current_user');
      const userId = activeUser ? JSON.parse(activeUser)?.id : null;
      if (userId) {
        const raw = localStorage.getItem(`mypump_${userId}_records_by_date`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      }
    } catch (e) {}
    return {};
  });
  const recordsByDateRef = useRef(recordsByDate);
  recordsByDateRef.current = recordsByDate;

  const [pdfArchive, setPdfArchive] = useState(() => {
    try {
      const activeUser = localStorage.getItem('mypump_current_user');
      const userId = activeUser ? JSON.parse(activeUser)?.id : null;
      if (userId) {
        const raw = localStorage.getItem(`mypump_${userId}_pdf_archive`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch (e) {}
    return [];
  });
  const pdfArchiveRef = useRef(pdfArchive);
  pdfArchiveRef.current = pdfArchive;

  const [tankConfigs, setTankConfigs] = useState(() => {
    try {
      const activeUser = localStorage.getItem('mypump_current_user');
      const userId = activeUser ? JSON.parse(activeUser)?.id : null;
      if (userId) {
        const raw = localStorage.getItem(`mypump_${userId}_tank_configs`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return normalizeTankConfigs(parsed);
        }
      }
    } catch (e) {}
    return DEFAULT_TANK_CONFIGS;
  });
  const tankConfigsRef = useRef(tankConfigs);
  tankConfigsRef.current = tankConfigs;

  // Load local IndexedDB fallback ONLY when unauthenticated; authenticated accounts hydrate strictly from Supabase & mypump_${user.id}_*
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
          setStationProfile(prev => {
            const onboarded = Boolean(
              prev.isOnboarded ||
              cleanProfile.isOnboarded ||
              (currentUser?.id && localStorage.getItem(`mypump_${currentUser.id}_onboarded`) === 'true') ||
              localStorage.getItem('mypump_onboarded') === 'true'
            );
            return { ...prev, ...cleanProfile, isOnboarded: onboarded };
          });
          localStorage.setItem('station_profile', JSON.stringify(cleanProfile));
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

        // Load Ushina Directory from DB if available
        const ushRec = (await db.settings.get('other_accounts_ushina')) || (await db.settings.get('vividh_khata_accounts'));
        if (ushRec && Array.isArray(ushRec.data)) {
          setUshinaDirectory(ushRec.data);
          localStorage.setItem('pump_ushina_directory', JSON.stringify(ushRec.data));
          localStorage.setItem('ushina_accounts', JSON.stringify(ushRec.data));
        }

        // Load Direct Expenses Categories from DB if available
        const expRec = await db.settings.get('pump_direct_expenses');
        if (expRec && Array.isArray(expRec.data)) {
          setPumpExpenseCategories(expRec.data);
          localStorage.setItem('pump_expense_categories', JSON.stringify(expRec.data));
          localStorage.setItem('expense_categories', JSON.stringify(expRec.data));
        }

        // Load Other Expenses from DB if available
        const otherExpRec = await db.settings.get('pump_other_expenses');
        if (otherExpRec && Array.isArray(otherExpRec.data)) {
          localStorage.setItem('pump_other_expenses', JSON.stringify(otherExpRec.data));
        }

        // Load Last Fuel Rates from DB if available
        const lastRatesRec = await db.settings.get('pump_last_fuel_rates');
        if (lastRatesRec && lastRatesRec.data && typeof lastRatesRec.data === 'object') {
          setRates(prev => ({ ...prev, ...lastRatesRec.data }));
          localStorage.setItem('pump_last_fuel_rates', JSON.stringify(lastRatesRec.data));
        }

        // Load Master Nozzle Config from DB if available
        const nozzleCfgRec = await db.settings.get('pump_nozzle_master_config');
        if (nozzleCfgRec && Array.isArray(nozzleCfgRec.data) && nozzleCfgRec.data.length > 0) {
          localStorage.setItem('pump_nozzle_master_config', JSON.stringify(nozzleCfgRec.data));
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

  const updateBankAccountsMaster = async (newAccounts) => {
    setBankAccountsMaster(newAccounts);
    await saveMasterBankAccounts(newAccounts);
  };

  // Update window document title dynamically whenever fuel station name changes
  useEffect(() => {
    const name = stationProfile?.fuelStationName || 'SHITAL PETROL PUMP';
    document.title = `${name} - MY PUMP ERP`;
  }, [stationProfile]);

  const prevUserIdRef = useRef(null);
  const currentLoadedShiftKeyRef = useRef('');

  const resetAllWorkspaceStatesClean = useCallback(async (clearSharedDbTables = false, wipeUserId = null) => {
    setStationProfile(DEFAULT_STATION_PROFILE);
    setOpeningShreeSilak(0);
    setRates({ 'Motor Spirit (Petrol)': 0, 'High Speed Diesel': 0, 'Speed Petrol': 0, 'CNG': 0 });
    setNozzles([]);
    setDips({ msDipCm: 0, msDipLiters: 0, hsdDipCm: 0, hsdDipLiters: 0, speedDipCm: 0, speedDipLiters: 0 });
    lubricantProductsRef.current = [];
    setLubricantProducts([]);
    setUshinaDirectory([]);
    setPumpExpenseCategories([]);
    setBankAccountsMaster([]);
    setCustomerList([]);
    setCustomerLedgerState([]);
    setFuelStockState({
      'PETROL (MS)': { openingStock: 0, receivedStock: 0, salesLitres: 0, totalStock: 0, closingStock: 0 },
      'DIESEL (HSD)': { openingStock: 0, receivedStock: 0, salesLitres: 0, totalStock: 0, closingStock: 0 },
      'SMART FUEL': { openingStock: 0, receivedStock: 0, salesLitres: 0, totalStock: 0, closingStock: 0 }
    });
    const todayStr = new Date().toISOString().split('T')[0];
    setStockLedgerHistory({
      'PETROL (MS)': [{ id: 'ms-init', date: todayStr, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }],
      'DIESEL (HSD)': [{ id: 'hsd-init', date: todayStr, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }],
      'SMART FUEL': [{ id: 'smart-init', date: todayStr, openingStock: 0, receiveStock: 0, totalStock: 0, sellStock: 0, closingStock: 0, isFinalized: false }]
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
    moduleDirtyRef.current = false;
    currentLoadedShiftKeyRef.current = '';

    const unscopedKeys = [
      'station_profile',
      'mypump_onboarded',
      'mypump_mpd_list',
      'pump_last_fuel_rates',
      'pump_nozzle_master_config',
      'pump_last_dip_levels',
      'pump_ushina_directory',
      'ushina_accounts',
      'pump_expense_categories',
      'expense_categories',
      'pump_other_expenses',
      'pump_lubricant_monthly_matrix',
      'lube_removed_products',
      'staff_roster',
      'pump_attendance_records',
      'pump_bank_accounts_master',
      'my_pump_master_bank_accounts',
      'my_pump_master_parties_list',
      'my_pump_daily_shifts_archive'
    ];
    unscopedKeys.forEach(k => {
      try { localStorage.removeItem(k); } catch (_) {}
    });

    if (wipeUserId) {
      try {
        const prefix = `mypump_${wipeUserId}_`;
        Object.keys(localStorage).forEach((k) => {
          if (k.startsWith(prefix)) {
            localStorage.removeItem(k);
          }
        });
      } catch (_) {}
    }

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

  // Enterprise Supabase Cloud-First Data Hydration & Strict Isolation on Sign-In / Sign-Out / Account Switch
  const hydrateFromCloudRow = useCallback((stationRow, uid, isNew = false, fromCache = false) => {
    if (!stationRow || typeof stationRow !== 'object') return;

    if (stationRow.station_profile) {
      const hasOnboardedFlag = Boolean(
        stationRow.station_profile?.isOnboarded ||
        (!fromCache && !isNew) ||
        localStorage.getItem(`mypump_${uid}_onboarded`) === 'true'
      );
      const mergedProfile = {
        ...stationRow.station_profile,
        isOnboarded: hasOnboardedFlag
      };
      setStationProfile(prev => ({
        ...prev,
        ...mergedProfile,
        isOnboarded: hasOnboardedFlag
      }));
      try {
        localStorage.setItem(`mypump_${uid}_station_profile`, JSON.stringify(mergedProfile));
        localStorage.setItem(`mypump_${uid}_onboarded`, hasOnboardedFlag ? 'true' : 'false');
      } catch (e) {}
    }

    if (stationRow.fuel_rates && typeof stationRow.fuel_rates === 'object' && (!isNew || Object.keys(stationRow.fuel_rates).length > 0)) {
      setRates(stationRow.fuel_rates);
      try {
        localStorage.setItem(`mypump_${uid}_pump_last_fuel_rates`, JSON.stringify(stationRow.fuel_rates));
        localStorage.setItem(`mypump_${uid}_locked_fuel_rates`, JSON.stringify(stationRow.fuel_rates));
      } catch (e) {}
    } else if (isNew) {
      const zeroRates = { 'Motor Spirit (Petrol)': 0, 'High Speed Diesel': 0, 'Speed Petrol': 0, 'CNG': 0 };
      setRates(zeroRates);
    }

    if (Array.isArray(stationRow.nozzle_config)) {
      const cleanNozzles = stationRow.nozzle_config.map((n, idx) => ({
        ...n,
        nozzleId: String(n?.nozzleId || `N${idx + 1}`).replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '').trim()
      }));
      setNozzles(cleanNozzles);
      try {
        localStorage.setItem(`mypump_${uid}_pump_nozzle_master_config`, JSON.stringify(cleanNozzles));
      } catch (e) {}
    } else if (isNew) {
      setNozzles([]);
    }

    if (stationRow.dip_levels) {
      setDips(stationRow.dip_levels);
      try {
        localStorage.setItem(`mypump_${uid}_pump_last_dip_levels`, JSON.stringify(stationRow.dip_levels));
      } catch (e) {}
    } else if (isNew) {
      setDips({ msDipCm: 0, msDipLiters: 0, hsdDipCm: 0, hsdDipLiters: 0, speedDipCm: 0, speedDipLiters: 0 });
    }

    if (Array.isArray(stationRow.other_accounts?.ushinaDirectory)) {
      setUshinaDirectory(stationRow.other_accounts.ushinaDirectory);
      try {
        localStorage.setItem(`mypump_${uid}_pump_ushina_directory`, JSON.stringify(stationRow.other_accounts.ushinaDirectory));
      } catch (e) {}
    } else if (isNew) {
      setUshinaDirectory([]);
    }

    if (Array.isArray(stationRow.other_accounts?.pumpExpenses)) {
      setPumpExpenseCategories(stationRow.other_accounts.pumpExpenses);
      try {
        localStorage.setItem(`mypump_${uid}_pump_expense_categories`, JSON.stringify(stationRow.other_accounts.pumpExpenses));
      } catch (e) {}
    } else if (isNew) {
      setPumpExpenseCategories([]);
    }

    if (Array.isArray(stationRow.bank_hisab)) {
      setBankAccountsMaster(stationRow.bank_hisab);
      try {
        localStorage.setItem(`mypump_${uid}_pump_bank_accounts`, JSON.stringify(stationRow.bank_hisab));
      } catch (e) {}
    } else if (isNew) {
      setBankAccountsMaster([]);
    }

    if (Array.isArray(stationRow.other_accounts?.parties)) {
      setCustomerList(stationRow.other_accounts.parties);
      try {
        localStorage.setItem(`mypump_${uid}_parties`, JSON.stringify(stationRow.other_accounts.parties));
      } catch (e) {}
    }

    const cloudDailyRecords =
      (stationRow.daily_records && typeof stationRow.daily_records === 'object' ? stationRow.daily_records : null) ||
      (stationRow.other_accounts?.dailyRecords && typeof stationRow.other_accounts.dailyRecords === 'object' ? stationRow.other_accounts.dailyRecords : null);
    if (cloudDailyRecords) {
      recordsByDateRef.current = cloudDailyRecords;
      setRecordsByDate(cloudDailyRecords);
      try {
        localStorage.setItem(`mypump_${uid}_records_by_date`, JSON.stringify(cloudDailyRecords));
      } catch (e) {}
    }

    const cloudPdfArchive =
      (Array.isArray(stationRow.pdf_archive) ? stationRow.pdf_archive : null) ||
      (Array.isArray(stationRow.other_accounts?.pdfArchive) ? stationRow.other_accounts.pdfArchive : null);
    if (cloudPdfArchive) {
      const sortedPdf = [...cloudPdfArchive].sort((a, b) => new Date(b?.generatedAt || 0) - new Date(a?.generatedAt || 0));
      pdfArchiveRef.current = sortedPdf;
      setPdfArchive(sortedPdf);
      try {
        localStorage.setItem(`mypump_${uid}_pdf_archive`, JSON.stringify(sortedPdf));
      } catch (e) {}
    }

    const cloudTankConfigs =
      (Array.isArray(stationRow.tank_configs) && stationRow.tank_configs.length > 0 ? stationRow.tank_configs : null) ||
      (Array.isArray(stationRow.other_accounts?.tankConfigs) ? stationRow.other_accounts.tankConfigs : null) ||
      (Array.isArray(stationRow.tank_configs) ? stationRow.tank_configs : null);
    if (Array.isArray(cloudTankConfigs)) {
      const normCloudTanks = normalizeTankConfigs(cloudTankConfigs);
      tankConfigsRef.current = normCloudTanks;
      setTankConfigs(normCloudTanks);
      try {
        localStorage.setItem(`mypump_${uid}_tank_configs`, JSON.stringify(normCloudTanks));
      } catch (e) {}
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
      try {
        localStorage.setItem(`mypump_${uid}_lubricants_products`, JSON.stringify(cloudLubeProducts));
        localStorage.setItem(`mypump_${uid}_lubricant_products`, JSON.stringify(cloudLubeProducts));
        localStorage.setItem('pump_lubricant_monthly_matrix', JSON.stringify(cloudLubeProducts));
        window.dispatchEvent(new Event('lubricant_matrix_updated'));
      } catch (e) {}
    }
  }, []);

  useEffect(() => {
    const prevUid = prevUserIdRef.current;
    const nextUid = currentUser?.id || null;
    const userChanged = prevUid !== nextUid;
    prevUserIdRef.current = nextUid;

    if (!nextUid) {
      resetAllWorkspaceStatesClean(Boolean(prevUid), prevUid);
      return;
    }

    isHydratingRef.current = true;

    const initAndHydrate = async () => {
      // If switching accounts on the same PC, hard-wipe previous user's React state, cache & IndexedDB first
      if (userChanged && prevUid && prevUid !== nextUid) {
        await resetAllWorkspaceStatesClean(true, prevUid);
      } else {
        await resetAllWorkspaceStatesClean(false);
      }

      // 1. Seed initial metadata for brand new user if needed before cloud fetch resolves
      const meta = currentUser || {};
      if (meta.fuelStationName || meta.ownerName || meta.mobile || meta.gstin) {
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

      // 2. Cloud-Only Truth Fetch from Supabase pump_station_data under user_id
      try {
        const { data: stationRow, isNew, fromCache } = await fetchUserStationData(nextUid, {
          fuelStationName: currentUser.fuelStationName,
          ownerName: currentUser.ownerName,
          mobile: currentUser.mobile,
          email: currentUser.email
        });

        if (stationRow && typeof stationRow === 'object') {
          hydrateFromCloudRow(stationRow, nextUid, isNew, fromCache);
        } else {
          // Offline fallback only when Supabase returns no row and no data object
          try {
            const cachedLubeProducts = readUserLubricantProducts(nextUid);
            lubricantProductsRef.current = cachedLubeProducts;
            setLubricantProducts(cachedLubeProducts);
            const cachedRecs = localStorage.getItem(`mypump_${nextUid}_records_by_date`);
            if (cachedRecs) {
              const parsedRecs = JSON.parse(cachedRecs);
              if (parsedRecs && typeof parsedRecs === 'object') {
                recordsByDateRef.current = parsedRecs;
                setRecordsByDate(parsedRecs);
              }
            }
          } catch (e) {}
        }

        if (dbReady) {
          const targetD = workingStateRef.current.selectedDate || getTodayDateStr();
          const targetS = workingStateRef.current.activeShift || 'Day Shift (Morning 6am - 6pm)';
          currentLoadedShiftKeyRef.current = `${targetD}_${targetS}`;
          await loadDateSnapshot(targetD, targetS, { skipCloudFetch: true });
        }
      } catch (err) {
        console.warn('Could not hydrate cloud data:', err);
      } finally {
        scheduleHydrationSettle(200);
      }
    };

    initAndHydrate();
  }, [currentUser?.id]);

  const updateStationProfile = async (newProfile) => {
    const isNowOnboarded = Boolean(
      newProfile.isOnboarded !== undefined ? newProfile.isOnboarded : (
        stationProfile.isOnboarded ||
        (currentUser?.id && localStorage.getItem(`mypump_${currentUser.id}_onboarded`) === 'true') ||
        localStorage.getItem('mypump_onboarded') === 'true'
      )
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
    try {
      localStorage.setItem('station_profile', JSON.stringify(updated));
      if (currentUser?.id) {
        localStorage.setItem(`mypump_${currentUser.id}_station_profile`, JSON.stringify(updated));
        if (isNowOnboarded) {
          localStorage.setItem(`mypump_${currentUser.id}_onboarded`, 'true');
        }
      }
      if (isNowOnboarded) {
        localStorage.setItem('mypump_onboarded', 'true');
      }
      await db.settings.put({ key: 'station_profile', id: 'station_profile', ...updated });
    } catch (e) {}

    // Sync to Supabase Cloud strictly scoped to authenticated user
    if (currentUser?.id) {
      try {
        await upsertUserStationData(currentUser.id, {
          stationProfile: updated,
          rates,
          nozzles,
          dips,
          tankConfigs: tankConfigsRef.current
        });
      } catch (err) {
        console.warn('upsertUserStationData error:', err);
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

      // Sync React AuthContext state (currentUser) so header badge updates immediately without reload
      try {
        const savedUser = localStorage.getItem('mypump_current_user');
        const baseUser = savedUser ? JSON.parse(savedUser) : {};
        const syncedUser = {
          ...baseUser,
          ownerName: updated.ownerName || '',
          fuelStationName: updated.fuelStationName || baseUser.fuelStationName || '',
          mobile: updated.phone || baseUser.mobile || '',
          gstin: updated.gstin || baseUser.gstin || '',
          address: updated.address || baseUser.address || '',
          openingShreeSilak: updated.openingShreeSilak
        };
        localStorage.setItem('mypump_current_user', JSON.stringify(syncedUser));
        if (typeof setCurrentUser === 'function') {
          setCurrentUser(prev => ({ ...prev, ...syncedUser }));
        }
      } catch (e) {}
    }
    markWorkspaceClean({ stationProfile: updated });
    showToast('Fuel Station Profile saved & synced to cloud!', 'success');
    return updated;
  };

  // --- GLOBAL REACTIVE SHIFT STATE ---
  const [dips, setDips] = useState(() => {
    try {
      const activeUser = localStorage.getItem('mypump_current_user');
      const userId = activeUser ? JSON.parse(activeUser)?.id : null;
      const key = userId ? `mypump_${userId}_pump_last_dip_levels` : 'pump_last_dip_levels';
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (e) {}
    return {
      msDipCm: 0,
      msDipLiters: 0,
      hsdDipCm: 0,
      hsdDipLiters: 0,
      speedDipCm: 0,
      speedDipLiters: 0
    };
  });

  const [rates, setRates] = useState(() => {
    try {
      const activeUser = localStorage.getItem('mypump_current_user');
      const userId = activeUser ? JSON.parse(activeUser)?.id : null;
      const lockedKey = userId ? `mypump_${userId}_locked_fuel_rates` : null;
      const key = userId ? `mypump_${userId}_pump_last_fuel_rates` : 'pump_last_fuel_rates';
      const saved = (lockedKey ? localStorage.getItem(lockedKey) : null) || localStorage.getItem(key) || localStorage.getItem('pump_last_fuel_rates');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          const parseRate = (val) => {
            if (val === undefined || val === null || val === '') return 0;
            const n = parseFloat(val);
            return Number.isNaN(n) ? 0 : Math.max(0, n);
          };
          return {
            'Motor Spirit (Petrol)': parseRate(parsed['Motor Spirit (Petrol)']),
            'High Speed Diesel': parseRate(parsed['High Speed Diesel']),
            'Speed Petrol': parseRate(parsed['Speed Petrol'] ?? parsed['XP Premium Petrol']),
            'CNG': parseRate(parsed['CNG'])
          };
        }
      }
    } catch (e) {}
    return {
      'Motor Spirit (Petrol)': 0,
      'High Speed Diesel': 0,
      'Speed Petrol': 0,
      'CNG': 0,
    };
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
      'CNG': parseVal(newRates['CNG']),
    };
    setRates(cleanRates);
    try {
      localStorage.setItem('pump_last_fuel_rates', JSON.stringify(cleanRates));
      if (currentUser?.id) {
        localStorage.setItem(`mypump_${currentUser.id}_locked_fuel_rates`, JSON.stringify(cleanRates));
        localStorage.setItem(`mypump_${currentUser.id}_pump_last_fuel_rates`, JSON.stringify(cleanRates));
      }
      if (dbReady) {
        await db.settings.put({
          key: 'pump_last_fuel_rates',
          data: cleanRates,
          updatedAt: new Date().toISOString()
        });
      }
    } catch (e) {
      console.warn('[lockFuelRates] Local save warning:', e);
    }

    if (currentUser?.id) {
      try {
        await upsertUserStationData(currentUser.id, {
          fuel_rates: cleanRates,
          rates: cleanRates,
          nozzles,
          dips,
          stationProfile
        });
      } catch (err) {
        console.warn('[lockFuelRates] Cloud upsert error:', err);
      }
    }
    markWorkspaceClean({ rates: cleanRates });
    return cleanRates;
  };

  const [nozzles, setNozzles] = useState(() => {
    try {
      const activeUser = localStorage.getItem('mypump_current_user');
      const userId = activeUser ? JSON.parse(activeUser)?.id : null;
      const key = userId ? `mypump_${userId}_pump_nozzle_master_config` : 'pump_nozzle_master_config';
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {
      console.error(e);
    }
    return [];
  });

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

  const [customerList, setCustomerList] = useState([]);

  // --- INITIAL SEED & RECTIFICATION ---
  useEffect(() => {
    seedSampleData()
      .then(() => {
        setDbReady(true);
        loadCustomerList();
      })
      .catch((err) => {
        console.error('DB Seed Error:', err);
        setDbReady(true);
      });
  }, []);

  const loadCustomerList = async () => {
    try {
      const dbCusts = await db.customers.toArray();
      const masterParties = getMasterParties();
      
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
      localStorage.setItem('my_pump_master_parties_list', JSON.stringify(finalParties));
    } catch (err) {
      setCustomerList(getMasterParties());
    }
  };

  useEffect(() => {
    let isMounted = true;
    const syncParties = () => {
      if (!isMounted) return;
      const current = getMasterParties();
      setCustomerList(prev => (JSON.stringify(prev) === JSON.stringify(current) ? prev : current));
    };

    window.addEventListener('storage', syncParties);
    window.addEventListener('pump_parties_updated', syncParties);
    return () => {
      isMounted = false;
      window.removeEventListener('storage', syncParties);
      window.removeEventListener('pump_parties_updated', syncParties);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.remove('dark');
    document.documentElement.setAttribute('data-theme', 'light');
    try { localStorage.setItem('mypump_theme', 'light'); } catch (e) {}
  }, []);

  const showToast = (message, type = 'info') => {
    setToastMessage({ message, type });
    setTimeout(() => setToastMessage(null), 3500);
  };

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
    const dateKey = targetDate || workingStateRef.current.selectedDate || getTodayDateStr();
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
      ...prevDateObj,
      [shiftKey]: cleanShiftEntry,
      ...(extraDateFields.otherAccounts !== undefined ? { otherAccounts: extraDateFields.otherAccounts } : {}),
      ...(extraDateFields.bankHisab !== undefined ? { bankHisab: extraDateFields.bankHisab } : {}),
      ...(extraDateFields.staffAttendance !== undefined ? { staffAttendance: extraDateFields.staffAttendance } : {}),
      ...(extraDateFields.lubricantsDaily !== undefined ? { lubricantsDaily: extraDateFields.lubricantsDaily } : {})
    };

    const nextMap = {
      ...currentMap,
      [dateKey]: updatedDateObj
    };
    recordsByDateRef.current = nextMap;
    setRecordsByDate(nextMap);

    if (currentUser?.id) {
      try {
        localStorage.setItem(`mypump_${currentUser.id}_records_by_date`, JSON.stringify(nextMap));
      } catch (e) {}

      if (syncCloud) {
        upsertUserStationData(currentUser.id, {
          dailyRecords: nextMap,
          pdfArchive: pdfArchiveRef.current
        }).catch(() => {});
      }
    }

    return nextMap;
  }, [currentUser?.id, isLocked]);

  // --- HELPER: PERMANENT SHIFT PDF ARCHIVE VAULT ---
  const addPdfArchiveEntry = useCallback(async (snapshotData, { forceNew = false } = {}) => {
    if (!snapshotData) return null;
    const shiftDate = snapshotData.date || snapshotData.shiftDate || workingStateRef.current.selectedDate || getTodayDateStr();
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
      ? currentList.findIndex(item => item.id === generatedId)
      : currentList.findIndex(item => item.id === generatedId || (item.shiftDate === shiftDate && item.shiftType === shiftType));

    let nextArchive;
    if (existingIdx >= 0) {
      nextArchive = [...currentList];
      nextArchive[existingIdx] = archiveEntry;
    } else {
      nextArchive = [archiveEntry, ...currentList];
    }
    nextArchive.sort((a, b) => new Date(b.generatedAt || 0) - new Date(a.generatedAt || 0));

    pdfArchiveRef.current = nextArchive;
    setPdfArchive(nextArchive);

    if (currentUser?.id) {
      try {
        localStorage.setItem(`mypump_${currentUser.id}_pdf_archive`, JSON.stringify(nextArchive));
      } catch (e) {}

      upsertUserStationData(currentUser.id, {
        pdfArchive: nextArchive,
        dailyRecords: recordsByDateRef.current
      }).catch(() => {});
    }

    return archiveEntry;
  }, [currentUser?.id]);

  // --- DATE-BASED CLOUD-FIRST HISTORICAL RETRIEVAL & CARRY-FORWARD ENGINE ---
  const loadDateSnapshot = useCallback(async (targetDate, targetShift, { skipCloudFetch = false } = {}) => {
    if (!dbReady) return;
    isHydratingRef.current = true;

    try {
      // Cloud-First Fetch on date change so any PC immediately reflects Supabase pump_station_data
      if (currentUser?.id && !skipCloudFetch) {
        try {
          const { data: stationRow, isNew, fromCache } = await fetchUserStationData(
            currentUser.id,
            {
              fuelStationName: currentUser.fuelStationName,
              ownerName: currentUser.ownerName,
              mobile: currentUser.mobile,
              email: currentUser.email
            },
            { createIfMissing: false }
          );
          if (stationRow && !fromCache) {
            hydrateFromCloudRow(stationRow, currentUser.id, isNew, false);
          }
        } catch (cloudErr) {
          console.warn('[loadDateSnapshot] Cloud fetch skipped (offline fallback):', cloudErr);
        }
      }

      const shiftKey = getShiftRecordKey(targetShift);
      const dateRecordShift = recordsByDateRef.current?.[targetDate]?.[shiftKey] || null;

      // 1. Check Supabase daily_records[targetDate][shiftKey] first, then offline snapshot fallback
      let exactSnapshot = dateRecordShift || null;
      if (!exactSnapshot) {
        const { snapshot: rawSnapshot, isExact } = await getShiftSnapshotForDate(targetDate, targetShift);
        const archivedSnap = rawSnapshot?.snapshot || rawSnapshot;
        if (isExact && archivedSnap) {
          exactSnapshot = archivedSnap;
        }
      }

      if (exactSnapshot) {
        // Hydrate full state from exact date record / archived shift snapshot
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
              ...n,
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
          ...(typeof dipVal === 'object' && dipVal !== null ? dipVal : {})
        });

        const rateVal = exactSnapshot.fuelRates || exactSnapshot.fuel_rates || exactSnapshot.rates;
        if (rateVal && typeof rateVal === 'object') {
          setRates(prev => ({
            ...prev,
            ...rateVal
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
                // Remove legacy zero-qty 2T placeholder rows or zero-qty rows when not registered
                if (!hasQtyOrTotal && (isLegacyDefault || registeredLubeNames.size === 0) && !isRegistered) {
                  return false;
                }
                return true;
              })
          : [];
        setLubricants(sanitizedLubeList);

        const jamaList = exactSnapshot.sectionC_Crediters || exactSnapshot.secC || exactSnapshot.jamaEntries || exactSnapshot.customer_transactions?.sectionC_jamaRecoveries;
        setJamaEntries(Array.isArray(jamaList) ? jamaList : []);

        const incList = exactSnapshot.sectionD_OtherIncome || exactSnapshot.secD || exactSnapshot.otherIncomeEntries || exactSnapshot.digital_settlements?.otherIncomeEntries;
        setOtherIncomeEntries(Array.isArray(incList) ? incList : []);

        const debitList = exactSnapshot.sectionE_Debiters || exactSnapshot.secE || exactSnapshot.debitEntries || exactSnapshot.customer_transactions?.sectionE_debitSlips;
        setDebitEntries(Array.isArray(debitList) ? debitList : []);

        const digitalPayList = exactSnapshot.digitalPayEntries || exactSnapshot.secF?.digitalPayEntries || exactSnapshot.digital_settlements?.digitalPayEntries || [];
        setDigitalPayEntries(Array.isArray(digitalPayList) ? digitalPayList : []);

        const smartBalList = exactSnapshot.sectionF_DigitalPay || exactSnapshot.secF?.smartBalanceEntries || exactSnapshot.smartBalanceEntries || exactSnapshot.digital_settlements?.smartBalanceEntries || digitalPayList;
        setSmartBalanceEntries(Array.isArray(smartBalList) ? smartBalList : []);

        const smList = exactSnapshot.smartMoneyEntries || exactSnapshot.secF?.smartMoneyEntries || exactSnapshot.digital_settlements?.smartMoneyEntries;
        setSmartMoneyEntries(Array.isArray(smList) ? smList : []);

        const expList = exactSnapshot.sectionG_Expenses || exactSnapshot.secG || exactSnapshot.expenseEntries || exactSnapshot.expense_records;
        setExpenseEntries(Array.isArray(expList) ? expList : []);

        const bankList = exactSnapshot.sectionH_BankHisab || exactSnapshot.secH || exactSnapshot.bankEntries || exactSnapshot.bank_records;
        setBankEntries(Array.isArray(bankList) ? bankList : []);

        const denoms = exactSnapshot.denominations || exactSnapshot.cash_denominations;
        setDenominations({
          n2000: 0, n500: 0, n200: 0, n100: 0, n50: 0, n20: 0, n10: 0, coins: 0,
          ...(typeof denoms === 'object' && denoms !== null ? denoms : {})
        });

        const snapOpening = exactSnapshot.openingSilak ?? exactSnapshot.openingShreeSilak ?? exactSnapshot.opening_cash;
        if (snapOpening !== undefined && snapOpening !== null && !Number.isNaN(Number(snapOpening))) {
          setOpeningShreeSilak(Number(snapOpening));
        } else {
          const carriedOpening = await findPreviousClosingSilak(targetDate, targetShift);
          setOpeningShreeSilak(carriedOpening);
        }

        setIsLocked(false);
        return;
      }

      // 2. Check individual IndexedDB tables for direct targetDate records
      const nozzleRecs = await db.nozzleReadings.where('date').equals(targetDate).toArray();
      const dipRec = await db.tankDips.where('date').equals(targetDate).first();
      const expRecs = await db.expenses.where('date').equals(targetDate).toArray();
      const incRecs = await db.otherIncome.where('date').equals(targetDate).toArray();
      const bankRecs = await db.bankDeposits.where('date').equals(targetDate).toArray();
      const jamaRecs = await db.jamaEntries.where('date').equals(targetDate).toArray();
      const debitRecs = await db.debitEntries.where('date').equals(targetDate).toArray();
      const cashRec = await db.cashDenominations.where('date').equals(targetDate).first();

      const hasDirectDbData = (nozzleRecs && nozzleRecs.length > 0) || dipRec || (expRecs && expRecs.length > 0) || (debitRecs && debitRecs.length > 0) || (incRecs && incRecs.length > 0) || (jamaRecs && jamaRecs.length > 0);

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
              ...n,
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
        }
        if (dipRec) {
          setDips({
            msDipCm: dipRec.msDipCm !== undefined ? dipRec.msDipCm : 145,
            msDipLiters: dipRec.msDipLiters !== undefined ? dipRec.msDipLiters : 10875,
            hsdDipCm: dipRec.hsdDipCm !== undefined ? dipRec.hsdDipCm : 160,
            hsdDipLiters: dipRec.hsdDipLiters !== undefined ? dipRec.hsdDipLiters : 16000,
            speedDipCm: dipRec.speedDipCm !== undefined ? dipRec.speedDipCm : 120,
            speedDipLiters: dipRec.speedDipLiters !== undefined ? dipRec.speedDipLiters : 9000,
          });
        }
        setExpenseEntries(Array.isArray(expRecs) ? expRecs : []);
        setOtherIncomeEntries(Array.isArray(incRecs) ? incRecs : []);
        setBankEntries(Array.isArray(bankRecs) ? bankRecs : []);
        setJamaEntries(Array.isArray(jamaRecs) ? jamaRecs : []);
        setDebitEntries(Array.isArray(debitRecs) ? debitRecs : []);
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
        }
        // Keep backdated / saved dates unlocked & editable
        setIsLocked(false);
        return;
      }

      // 3. Fresh / New Date with no saved snapshot -> Carry Forward opening values from latest prior cloud shift (or local fallback)
      let cloudPrevShift = null;
      try {
        const targetTag = normalizeShiftTag(targetShift);
        const map = recordsByDateRef.current || {};
        const prevCandidates = [];
        Object.entries(map).forEach(([dKey, dayObj]) => {
          if (!dayObj || typeof dayObj !== 'object') return;
          ['dayShift', 'nightShift'].forEach((sKey) => {
            const rec = dayObj[sKey];
            if (!rec || typeof rec !== 'object') return;
            const entryTag = sKey === 'nightShift' ? 'NIGHT' : 'DAY';
            if (dKey < targetDate || (dKey === targetDate && targetTag === 'NIGHT' && entryTag === 'DAY')) {
              prevCandidates.push({ sortKey: `${dKey}_${entryTag === 'DAY' ? '0' : '1'}`, rec });
            }
          });
        });
        if (prevCandidates.length > 0) {
          prevCandidates.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
          cloudPrevShift = prevCandidates[prevCandidates.length - 1].rec;
        }
      } catch (e) {}

      const prevSnapshot = cloudPrevShift || await getLatestPreviousShiftSnapshot(targetDate, targetShift);

      // Check user-scoped master configured nozzles / active cloud nozzles first
      let masterConfigNozzles = Array.isArray(workingStateRef.current?.nozzles) && workingStateRef.current.nozzles.length > 0
        ? workingStateRef.current.nozzles
        : [];
      if (masterConfigNozzles.length === 0) {
        try {
          const scopedCfg = currentUser?.id ? localStorage.getItem(`mypump_${currentUser.id}_pump_nozzle_master_config`) : null;
          const savedCfg = scopedCfg || localStorage.getItem('pump_nozzle_master_config');
          if (savedCfg) {
            const parsedCfg = JSON.parse(savedCfg);
            if (Array.isArray(parsedCfg) && parsedCfg.length > 0) masterConfigNozzles = parsedCfg;
          }
        } catch (e) {}
      }

      // Carry forward nozzle opening readings
      const allDbNozzles = await db.nozzleReadings.toArray();
      const prevNozzleList = prevSnapshot?.sectionA_Nozzles || prevSnapshot?.nozzles || prevSnapshot?.nozzle_readings;
      const prevNozzles = (Array.isArray(prevNozzleList) && prevNozzleList.length > 0)
        ? prevNozzleList
        : (masterConfigNozzles.length > 0 ? masterConfigNozzles : (allDbNozzles.length > 0 ? allDbNozzles.slice(-masterConfigNozzles.length || -4) : []));

      if (prevNozzles.length > 0) {
        const carriedNozzles = prevNozzles.map(n => {
          const closing = parseFloat(n.closingReading) || parseFloat(n.openingReading) || 0;
          return {
            ...n,
            date: targetDate,
            openingReading: closing,
            closingReading: 0,
            testingLitres: 0,
            salesLitres: 0,
            totalAmount: 0
          };
        });
        setNozzles(carriedNozzles);
      } else if (masterConfigNozzles.length > 0) {
        setNozzles(masterConfigNozzles.map(n => ({
          ...n,
          date: targetDate,
          openingReading: parseFloat(n.openingReading) || 0,
          closingReading: 0,
          testingLitres: 0,
          salesLitres: 0,
          totalAmount: 0
        })));
      } else {
        const msRate = rates['Motor Spirit (Petrol)'] || 0;
        const hsdRate = rates['High Speed Diesel'] || 0;
        const default4 = [
          { date: targetDate, mpdId: 'MPD-1', nozzleId: 'N1', productName: 'Motor Spirit (Petrol)', openingReading: 0, closingReading: 0, testingLitres: 0, salesLitres: 0, rate: msRate, totalAmount: 0 },
          { date: targetDate, mpdId: 'MPD-1', nozzleId: 'N2', productName: 'Motor Spirit (Petrol)', openingReading: 0, closingReading: 0, testingLitres: 0, salesLitres: 0, rate: msRate, totalAmount: 0 },
          { date: targetDate, mpdId: 'MPD-1', nozzleId: 'N3', productName: 'High Speed Diesel', openingReading: 0, closingReading: 0, testingLitres: 0, salesLitres: 0, rate: hsdRate, totalAmount: 0 },
          { date: targetDate, mpdId: 'MPD-1', nozzleId: 'N4', productName: 'High Speed Diesel', openingReading: 0, closingReading: 0, testingLitres: 0, salesLitres: 0, rate: hsdRate, totalAmount: 0 }
        ];
        setNozzles(default4);
      }

      // Carry forward tank dips
      const prevDips = prevSnapshot?.tankDips || prevSnapshot?.dips || prevSnapshot?.tanks;
      if (prevDips && typeof prevDips === 'object') {
        setDips(prevDips);
      }

      // Carry forward or preserve active locked fuel rates
      try {
        const activeUser = localStorage.getItem('mypump_current_user');
        const userId = activeUser ? JSON.parse(activeUser)?.id : null;
        const lockedKey = userId ? `mypump_${userId}_locked_fuel_rates` : null;
        const userKey = userId ? `mypump_${userId}_pump_last_fuel_rates` : null;
        const saved = (lockedKey ? localStorage.getItem(lockedKey) : null) ||
                      (userKey ? localStorage.getItem(userKey) : null) ||
                      localStorage.getItem('pump_last_fuel_rates');
        if (saved) {
          const parsedRates = JSON.parse(saved);
          if (parsedRates && typeof parsedRates === 'object') {
            const parseRate = (val) => {
              if (val === undefined || val === null || val === '') return 0;
              const n = parseFloat(val);
              return Number.isNaN(n) ? 0 : Math.max(0, n);
            };
            setRates({
              'Motor Spirit (Petrol)': parseRate(parsedRates['Motor Spirit (Petrol)']),
              'High Speed Diesel': parseRate(parsedRates['High Speed Diesel']),
              'Speed Petrol': parseRate(parsedRates['Speed Petrol'] ?? parsedRates['XP Premium Petrol']),
              'CNG': parseRate(parsedRates['CNG'])
            });
          }
        } else if (prevSnapshot && prevSnapshot.fuelRates) {
          setRates(prevSnapshot.fuelRates);
        }
      } catch (e) {}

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
      setIsLocked(false);

    } catch (err) {
      console.error('Error loading date snapshot:', err);
    } finally {
      scheduleHydrationSettle(150);
    }
  }, [dbReady, currentUser?.id, findPreviousClosingSilak, hydrateFromCloudRow]);

  useEffect(() => {
    if (!dbReady || !currentUser?.id) return;
    const shiftKey = `${selectedDate}_${activeShift}`;
    if (currentLoadedShiftKeyRef.current === shiftKey) return;
    currentLoadedShiftKeyRef.current = shiftKey;
    loadDateSnapshot(selectedDate, activeShift);
  }, [dbReady, currentUser?.id, selectedDate, activeShift, loadDateSnapshot]);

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
    stockLedgerHistory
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
      stockLedgerHistory: cloneSafe(s.stockLedgerHistory)
    };
  }, []);

  const markWorkspaceClean = useCallback((overrides = {}) => {
    if (hydrateSettleTimerRef.current) {
      clearTimeout(hydrateSettleTimerRef.current);
      hydrateSettleTimerRef.current = null;
    }
    const snap = buildWorkspaceSnapshot(overrides);
    lastSavedSnapshotRef.current = snap;
    setLastSavedSnapshot(snap);
    moduleDirtyRef.current = false;
    setHasUnsavedChanges(false);
    isDirtyCheckReadyRef.current = true;
    isHydratingRef.current = false;
    return snap;
  }, [buildWorkspaceSnapshot]);

  function scheduleHydrationSettle(delayMs = 150) {
    if (hydrateSettleTimerRef.current) clearTimeout(hydrateSettleTimerRef.current);
    hydrateSettleTimerRef.current = setTimeout(() => {
      markWorkspaceClean();
    }, delayMs);
  }

  useEffect(() => {
    return () => {
      if (hydrateSettleTimerRef.current) clearTimeout(hydrateSettleTimerRef.current);
    };
  }, []);

  const markDirty = useCallback(() => {
    if (isHydratingRef.current || !isDirtyCheckReadyRef.current) return;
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
      'denominations'
    ];

    let changed = false;
    for (const k of comparableKeys) {
      if (JSON.stringify(workingStateRef.current[k]) !== JSON.stringify(saved[k])) {
        changed = true;
        break;
      }
    }

    if (changed) {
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
    denominations
  ]);

  const persistWorkspaceSnapshotToStorage = useCallback(async () => {
    const s = workingStateRef.current;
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
        localStorage.setItem('pump_last_fuel_rates', JSON.stringify(s.rates));
        if (currentUser?.id) {
          localStorage.setItem(`mypump_${currentUser.id}_pump_last_fuel_rates`, JSON.stringify(s.rates));
        }
        await db.settings.put({ key: 'pump_last_fuel_rates', data: s.rates, updatedAt: new Date().toISOString() });
      }
      if (Array.isArray(s.nozzles) && s.nozzles.length > 0) {
        localStorage.setItem('pump_nozzle_master_config', JSON.stringify(s.nozzles));
        if (currentUser?.id) {
          localStorage.setItem(`mypump_${currentUser.id}_pump_nozzle_master_config`, JSON.stringify(s.nozzles));
        }
        await db.settings.put({ key: 'pump_nozzle_master_config', data: s.nozzles, updatedAt: new Date().toISOString() });
      }
      if (s.dips && typeof s.dips === 'object') {
        localStorage.setItem('pump_last_dip_levels', JSON.stringify(s.dips));
        if (currentUser?.id) {
          localStorage.setItem(`mypump_${currentUser.id}_pump_last_dip_levels`, JSON.stringify(s.dips));
        }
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
      const computedClosingSilak = (openSilakNum + fuelSalesSum + lubeSalesSum + jamaSum + otherIncSum) - (debitSum + digiSum + expSum + bankSum);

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

      if (currentUser?.id) {
        const cloudRes = await upsertUserStationData(currentUser.id, {
          stationProfile: s.stationProfile,
          nozzles: s.nozzles,
          rates: s.rates,
          dips: s.dips,
          tankConfigs: tankConfigsRef.current,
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
            parties: Array.isArray(customerList) ? customerList : []
          },
          bankEntries: s.bankEntries
        });
        if (!cloudRes?.success) {
          console.error('[AppContext] Cloud upsert error on Save:', cloudRes?.error);
          showToast('Saved locally, but Cloud Sync failed: ' + (cloudRes?.error || 'Check network or Supabase policy'), 'error');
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
          showToast('All Station Data Saved Successfully!', 'success');
        }
      }
      markWorkspaceClean();
      return { success: true };
    } catch (err) {
      console.error('[commitAllChanges] Failed:', err);
      if (!silent) {
        showToast('Error saving changes: ' + (err?.message || String(err)), 'error');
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
    }

    if (typeof moduleHandlersRef.current?.onDiscard === 'function') {
      try {
        await moduleHandlersRef.current.onDiscard(snap);
      } catch (err) {
        console.warn('[discardAllChanges] Module discard warning:', err);
      }
    }

    moduleDirtyRef.current = false;
    setHasUnsavedChanges(false);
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
      setSelectedDateState(transition.targetDate);
    } else if (transition.type === 'shift') {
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
    setSelectedDateState(nextDate);
  }, [selectedDate]);

  const setActiveShift = useCallback((nextShift) => {
    if (!nextShift || nextShift === activeShift) return;
    if (hasUnsavedChangesRef.current) {
      setPendingTransition({ type: 'shift', targetShift: nextShift });
      return;
    }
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
    const currentDate = selectedDate;
    const d = new Date(currentDate);
    d.setDate(d.getDate() + 1);
    const nextDate = d.toISOString().split('T')[0];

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
    setSelectedDateState(targetDate);
    setActiveShiftState(targetShift);
    setActiveTabState('master-sheet');
    if (dbReady) {
      await loadDateSnapshot(targetDate, targetShift);
    }
  }, [selectedDate, activeShift, dbReady, saveDateRecordForDate, loadDateSnapshot]);

  return (
    <AppContext.Provider
      value={{
        activeTab,
        setActiveTab,
        // Excel-Style Unsaved Changes Guard
        hasUnsavedChanges,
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
        addPdfArchiveEntry,
        loadArchiveReportIntoRojmel,
        dbReady,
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
        // Shared Other Accounts Masters
        ushinaDirectory,
        setUshinaDirectory,
        updateUshinaDirectory,
        ushinaDirectoryList: ushinaDirectory,
        setUshinaDirectoryList: setUshinaDirectory,
        updateUshinaDirectoryList: updateUshinaDirectory,
        pumpExpenseCategories,
        setPumpExpenseCategories,
        updatePumpExpenseCategories,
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
        loadDateSnapshot,
        tankConfigs,
        updateTankConfigs: async (nextList) => {
          const cleaned = normalizeTankConfigs(nextList);
          tankConfigsRef.current = cleaned;
          setTankConfigs(cleaned);
          if (currentUser?.id) {
            try {
              localStorage.setItem(`mypump_${currentUser.id}_tank_configs`, JSON.stringify(cleaned));
            } catch (e) {}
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

          if (currentUser?.id) {
            await upsertUserStationData(currentUser.id, {
              tankConfigs: cleaned
            }).catch(() => {});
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
      ushinaDirectory: DEFAULT_USHINA_DIRECTORY,
      ushinaDirectoryList: DEFAULT_USHINA_DIRECTORY,
      setUshinaDirectory: () => {},
      setUshinaDirectoryList: () => {},
      updateUshinaDirectory: () => {},
      updateUshinaDirectoryList: () => {},
      pumpExpenseCategories: DEFAULT_PUMP_EXPENSE_CATEGORIES,
      setPumpExpenseCategories: () => {},
      updatePumpExpenseCategories: () => {},
      bankAccountsMaster: DEFAULT_BANK_ACCOUNTS,
      setBankAccountsMaster: () => {},
      updateBankAccountsMaster: async () => {},
      bankAccounts: DEFAULT_BANK_ACCOUNTS,
      setBankAccounts: () => {},
      showToast: () => {},
      isDarkMode: false,
      toggleTheme: () => {},
      selectedDate: getTodayDateStr(),
      setSelectedDate: () => {},
      activeWorkingDate: getTodayDateStr(),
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
      loadDateSnapshot: async () => {},
      hasUnsavedChanges: false,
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
      updateTankConfigs: async () => DEFAULT_TANK_CONFIGS
    };
  }
  return context;
}
