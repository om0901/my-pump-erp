import React, { useState, useEffect, useMemo } from 'react';
import { useApp, DEFAULT_USHINA_DIRECTORY } from '../../context/AppContext';
import { db } from '../../db/database';
import { formatDateDDMMYYYY, getYesterdayISO } from '../../utils/dateUtils';
import {
  Receipt,
  Plus,
  Trash2,
  Calendar,
  Tag,
  Wallet,
  Search,
  Printer,
  Download,
  Phone,
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  FolderPlus,
  UserCheck,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
  Save,
  CreditCard,
  Banknote,
  DollarSign,
  FileText,
  TrendingUp,
  FlaskConical,
  Droplets
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import NumericInput from '../common/NumericInput';

// Default Staff Hisab (Dual Jama-Udhar) Accounts
const DEFAULT_USHINA_ACCOUNTS = [];

// Default Daily Pump Expenses (Single-Sided Expense Log) Categories (100% Zero-State for new users)
const DEFAULT_EXPENSE_CATEGORIES = [];

export const sanitizeUshinaList = (list) => {
  if (!Array.isArray(list)) return DEFAULT_USHINA_ACCOUNTS;
  return list.map((acc, idx) => ({
    id: acc?.id || acc?.staffId || `ush-${idx}-${Date.now()}`,
    staffId: acc?.staffId || null,
    name: acc?.name || 'Unnamed Staff',
    category: acc?.category || acc?.role || 'Staff',
    phone: acc?.phone || acc?.mobile || '',
    openingBalance: parseFloat(acc?.openingBalance) || 0,
    jamaEntries: Array.isArray(acc?.jamaEntries) ? acc.jamaEntries : [],
    udharEntries: Array.isArray(acc?.udharEntries) ? acc.udharEntries : [],
    ...(acc?.isLegacyAccount ? { isLegacyAccount: true } : {})
  }));
};

export const sanitizeExpenseCategoryList = (list) => {
  if (!Array.isArray(list)) return DEFAULT_EXPENSE_CATEGORIES;
  return list.map((cat, idx) => ({
    id: cat?.id || `exp-cat-${idx}-${Date.now()}`,
    name: cat?.name || 'General Expense',
    category: cat?.category || 'Daily Operations',
    entries: Array.isArray(cat?.entries) ? cat.entries : []
  }));
};

const normalizeRojmelText = (val) =>
  String(val || '')
    .replace(/^Rojmel\s+(?:Shift\s+)?Upad\s*\([^)]*\)\s*-\s*/i, '')
    .replace(/^Rojmel\s+(?:Shift\s+)?Upad\s*\([^)]*\)$/i, '')
    .replace(/^Rojmel\s+Other\s+(?:Income|Expense)\s*\([^)]*\)$/i, '')
    .replace(/^Daily\s+Entry\s+Shift\s+Expense\s*\([^)]*\)$/i, '')
    .replace(/\s*\(Rojmel\s+(?:Other Income|Jama|Expense)\)\s*$/i, '')
    .trim()
    .toLowerCase();

const isShiftSyncedEntry = (entry) =>
  Boolean(
    entry?.fromDailyShift ||
      entry?.entrySource === 'daily_shift' ||
      String(entry?.id || '').includes('-shift-') ||
      String(entry?.id || '').startsWith('oe-shift-') ||
      String(entry?.id || '').startsWith('jama-shift-') ||
      String(entry?.id || '').startsWith('udhar-shift-') ||
      String(entry?.id || '').startsWith('dpe-shift-')
  );

const mergeDeduplicatedEntries = (persistedList = [], liveList = [], historicalList = [], { scope = '' } = {}) => {
  const safePersisted = [];
  const seenExactIds = new Set();

  for (const item of Array.isArray(persistedList) ? persistedList : []) {
    if (!item) continue;
    const itemId = item.id ? String(item.id) : '';
    if (itemId && seenExactIds.has(itemId)) continue;
    if (itemId) seenExactIds.add(itemId);
    safePersisted.push(item);
  }

  // 1-to-1 consumable pool for persisted entries so saved shift entries never duplicate live items,
  // while two legitimate distinct entries of identical amount on the same date stay preserved.
  const savedPool = safePersisted.map((item) => ({
    consumed: false,
    sourceId: item.sourceId !== undefined && item.sourceId !== null ? String(item.sourceId) : '',
    rawId: item.id ? String(item.id) : '',
    isShift: isShiftSyncedEntry(item),
    dateStr: String(item.date || '').slice(0, 10),
    amt: Math.round((parseFloat(item.amount) || 0) * 100) / 100,
    txt: normalizeRojmelText(item.description || item.remarks || '')
  }));

  const nonDuplicateLive = [];
  for (const live of Array.isArray(liveList) ? liveList : []) {
    if (!live) continue;
    const lDate = String(live.date || '').slice(0, 10);
    const lAmt = Math.round((parseFloat(live.amount) || 0) * 100) / 100;
    const lSrc = live.sourceId !== undefined && live.sourceId !== null ? String(live.sourceId) : '';
    const lTxt = normalizeRojmelText(live.description || live.remarks || '');

    const matchIdx = savedPool.findIndex((p) => {
      if (p.consumed || p.dateStr !== lDate) return false;
      if (lSrc && (p.sourceId === lSrc || p.rawId.endsWith(`-${lSrc}`))) return true;
      if (p.amt === lAmt && (p.isShift || p.txt === lTxt || !lTxt || !p.txt)) {
        if (scope === 'pump_expense' || p.isShift || p.txt === lTxt || !lTxt || !p.txt) return true;
      }
      return false;
    });

    if (matchIdx >= 0) {
      savedPool[matchIdx].consumed = true;
      continue;
    }
    nonDuplicateLive.push(live);
  }

  const persistedDates = new Set(
    safePersisted.filter((p) => p?.date).map((p) => String(p.date).slice(0, 10))
  );
  const safeHistorical = (Array.isArray(historicalList) ? historicalList : []).filter(
    (h) => h?.date && !persistedDates.has(String(h.date).slice(0, 10))
  );

  return [...nonDuplicateLive, ...safePersisted, ...safeHistorical].sort((a, b) =>
    String(b?.date || '').localeCompare(String(a?.date || ''))
  );
};

const filterEntriesByDate = (list, dateFilter) => {
  const safe = Array.isArray(list) ? list : [];
  if (!dateFilter) return safe;
  return safe.filter((item) => String(item?.date || '').slice(0, 10) === dateFilter);
};

export default function ExpenseTracker() {
  const {
    selectedDate,
    showToast,
    stationProfile,
    staffRoster = [],
    updateStaffRoster,
    ushinaDirectory = [],
    ushinaDirectoryList = ushinaDirectory,
    updateUshinaDirectory = () => { },
    updateUshinaDirectoryList = updateUshinaDirectory,
    pumpExpenseCategories = [],
    updatePumpExpenseCategories = () => { },
    expenseEntries = [],
    otherIncomeEntries = [],
    otherIncomeRegister = [],
    updateOtherIncomeRegister = () => {},
    testingsEntries = [],
    updateTestingsEntries = async () => ({ success: true }),
    testingsShowSpeed = false,
    updateTestingsShowSpeed = async () => ({ success: true }),
    rates = {},
    recordsByDate = {}
  } = useApp();
  const [loading, setLoading] = useState(true);

  // Active Sub-Tab: 'ushina' (Staff Hisab Dual Ledger) vs 'expenses' (Daily Pump Expenses Single Ledger)
  const [activeSubTab, setActiveSubTab] = useState('ushina');

  // --- TAB 1: STAFF HISAB STATE ---
  const [ushinaAccounts, setUshinaAccounts] = useState(() => {
    const list = Array.isArray(ushinaDirectoryList) && ushinaDirectoryList.length > 0 ? ushinaDirectoryList : ushinaDirectory;
    return sanitizeUshinaList(list);
  });
  const [selectedUshinaId, setSelectedUshinaId] = useState(() => {
    if (Array.isArray(staffRoster) && staffRoster.length > 0) return staffRoster[0]?.id || null;
    const list = Array.isArray(ushinaDirectoryList) && ushinaDirectoryList.length > 0 ? ushinaDirectoryList : ushinaDirectory;
    if (Array.isArray(list) && list.length > 0) return list[0]?.id || null;
    return null;
  });
  const [ushinaSearch, setUshinaSearch] = useState('');
  const [ushinaDateFilter, setUshinaDateFilter] = useState('');

  // --- TAB 2: PUMP EXPENSES STATE ---
  const [expenseCategories, setExpenseCategories] = useState(() => {
    if (Array.isArray(pumpExpenseCategories) && pumpExpenseCategories.length > 0) return sanitizeExpenseCategoryList(pumpExpenseCategories);
    return sanitizeExpenseCategoryList(DEFAULT_EXPENSE_CATEGORIES);
  });
  const [selectedExpenseCatId, setSelectedExpenseCatId] = useState(() => {
    if (Array.isArray(pumpExpenseCategories) && pumpExpenseCategories.length > 0) return pumpExpenseCategories[0]?.id || null;
    return null;
  });
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseDateFilter, setExpenseDateFilter] = useState('');

  // --- TAB 3: OTHER EXPENSES STATE ---
  const [otherExpenses, setOtherExpenses] = useState([]);
  const [otherExpSearch, setOtherExpSearch] = useState('');
  const [otherExpDateFilter, setOtherExpDateFilter] = useState('');
  const [showOtherExpModal, setShowOtherExpModal] = useState(false);
  const [otherExpDate, setOtherExpDate] = useState(selectedDate || getYesterdayISO());
  const [otherExpAmount, setOtherExpAmount] = useState('');
  const [otherExpRemarks, setOtherExpRemarks] = useState('');

  // --- TAB 4: OTHER INCOME STATE ---
  const [otherIncomeSearch, setOtherIncomeSearch] = useState('');
  const [otherIncomeDateFilter, setOtherIncomeDateFilter] = useState('');
  const [showOtherIncomeModal, setShowOtherIncomeModal] = useState(false);
  const [otherIncDate, setOtherIncDate] = useState(selectedDate || getYesterdayISO());
  const [otherIncCategory, setOtherIncCategory] = useState('Other Income');
  const [otherIncAmount, setOtherIncAmount] = useState('');
  const [otherIncRemarks, setOtherIncRemarks] = useState('');

  // --- TAB 5: TESTINGS STATE ---
  const [testingsSearch, setTestingsSearch] = useState('');
  const [testingsDateFilter, setTestingsDateFilter] = useState('');
  const [testingsFuelFilter, setTestingsFuelFilter] = useState('ALL');
  const [showTestingModal, setShowTestingModal] = useState(false);
  const [testingDate, setTestingDate] = useState(selectedDate || getYesterdayISO());
  const [testingFuelType, setTestingFuelType] = useState('HSD (Diesel)');
  const [testingLitres, setTestingLitres] = useState('');
  const [testingRate, setTestingRate] = useState('');
  const [testingRemarks, setTestingRemarks] = useState('');

  // Common Modals State
  const [showNewAccountModal, setShowNewAccountModal] = useState(false);
  const [showNewExpenseCatModal, setShowNewExpenseCatModal] = useState(false);
  const [showJamaModal, setShowJamaModal] = useState(false);
  const [showUdharModal, setShowUdharModal] = useState(false);
  const [showAddExpenseModal, setShowAddExpenseModal] = useState(false);

  // Forms State (creates a unified staff_roster profile + Staff Hisab ledger)
  const [newAccount, setNewAccount] = useState({
    name: '',
    role: '',
    phone: '',
    shift: 'Day Shift',
    openingBalance: 0,
    dailyRate: ''
  });

  const [newExpenseCat, setNewExpenseCat] = useState({
    name: '',
    category: 'Daily Operations'
  });

  const [entryDate, setEntryDate] = useState(selectedDate || getYesterdayISO());
  const [entryAmount, setEntryAmount] = useState('');
  const [entryRemarks, setEntryRemarks] = useState('');
  const [entryPaymentMode, setEntryPaymentMode] = useState('Cash');

  useEffect(() => {
    loadAllStores();
  }, []);

  useEffect(() => {
    const activeList = Array.isArray(ushinaDirectoryList) ? ushinaDirectoryList : ushinaDirectory;
    if (Array.isArray(activeList)) {
      setUshinaAccounts(prev => {
        const prevList = Array.isArray(prev) && prev.length > 0 ? prev : [];

        const merged = activeList.map(activeAcc => {
          const activeCleanName = (activeAcc.name || '').trim().toLowerCase();
          const activeStaffId = activeAcc.staffId ? String(activeAcc.staffId) : '';
          const existingInPrev = prevList.find(p =>
            (activeStaffId && (String(p.staffId) === activeStaffId || String(p.id) === activeStaffId)) ||
            p.id === activeAcc.id ||
            (p.name && p.name.trim().toLowerCase() === activeCleanName)
          );

          const prevJama = Array.isArray(existingInPrev?.jamaEntries) && existingInPrev.jamaEntries.length > 0 ? existingInPrev.jamaEntries : [];
          const activeJama = Array.isArray(activeAcc.jamaEntries) && activeAcc.jamaEntries.length > 0 ? activeAcc.jamaEntries : [];
          const bestJama = activeJama.length >= prevJama.length ? activeJama : prevJama;

          const prevUdhar = Array.isArray(existingInPrev?.udharEntries) && existingInPrev.udharEntries.length > 0 ? existingInPrev.udharEntries : [];
          const activeUdhar = Array.isArray(activeAcc.udharEntries) && activeAcc.udharEntries.length > 0 ? activeAcc.udharEntries : [];
          const bestUdhar = activeUdhar.length >= prevUdhar.length ? activeUdhar : prevUdhar;

          return {
            ...activeAcc,
            openingBalance: activeAcc.openingBalance !== undefined ? activeAcc.openingBalance : (existingInPrev?.openingBalance ?? 0),
            jamaEntries: bestJama,
            udharEntries: bestUdhar
          };
        });
        return merged;
      });
    }
  }, [ushinaDirectoryList, ushinaDirectory]);

  useEffect(() => {
    if (Array.isArray(pumpExpenseCategories)) {
      setExpenseCategories(pumpExpenseCategories);
      if (pumpExpenseCategories.length === 0) {
        setSelectedExpenseCatId(null);
      } else if (!selectedExpenseCatId || !pumpExpenseCategories.some(c => c.id === selectedExpenseCatId)) {
        setSelectedExpenseCatId(pumpExpenseCategories[0].id);
      }
    }
  }, [pumpExpenseCategories]);

  useEffect(() => {
    if (selectedDate) {
      setEntryDate(selectedDate);
      setOtherExpDate(selectedDate);
    }
  }, [selectedDate]);

  useEffect(() => {
    const handleOaSync = async () => {
      try {
        const otherRec = await db.settings.get('pump_other_expenses');
        if (otherRec && Array.isArray(otherRec.data)) setOtherExpenses(otherRec.data);
        const ushRec = (await db.settings.get('other_accounts_ushina')) || (await db.settings.get('vividh_khata_accounts'));
        if (ushRec && Array.isArray(ushRec.data)) setUshinaAccounts(sanitizeUshinaList(ushRec.data));
      } catch (e) { }
    };
    window.addEventListener('pump_oa_sync', handleOaSync);
    return () => window.removeEventListener('pump_oa_sync', handleOaSync);
  }, []);

  const loadAllStores = async () => {
    setLoading(true);
    try {
      // 1. Load Ushina Khata Accounts (prefer AppContext Cloud state)
      let ushRec = await db.settings.get('other_accounts_ushina');
      if (!ushRec) {
        ushRec = await db.settings.get('vividh_khata_accounts');
      }
      const ctxUsh = Array.isArray(ushinaDirectoryList) && ushinaDirectoryList.length > 0 ? ushinaDirectoryList : ushinaDirectory;

      if (Array.isArray(ctxUsh) && ctxUsh.length > 0) {
        const sanitizedUsh = sanitizeUshinaList(ctxUsh);
        setUshinaAccounts(sanitizedUsh);
        setSelectedUshinaId(sanitizedUsh[0].id);
        await saveUshinaAccountsToDb(sanitizedUsh);
      } else if (ushRec && Array.isArray(ushRec.data)) {
        const sanitizedUsh = sanitizeUshinaList(ushRec.data);
        setUshinaAccounts(sanitizedUsh);
        setSelectedUshinaId(sanitizedUsh.length > 0 ? sanitizedUsh[0].id : null);
        if (typeof updateUshinaDirectoryList === 'function') updateUshinaDirectoryList(sanitizedUsh);
        else if (typeof updateUshinaDirectory === 'function') updateUshinaDirectory(sanitizedUsh);
      } else {
        const defaultUsh = sanitizeUshinaList(DEFAULT_USHINA_ACCOUNTS);
        setUshinaAccounts(defaultUsh);
        setSelectedUshinaId(defaultUsh[0]?.id || null);
        if (typeof updateUshinaDirectoryList === 'function') updateUshinaDirectoryList(defaultUsh);
        else if (typeof updateUshinaDirectory === 'function') updateUshinaDirectory(defaultUsh);
        await saveUshinaAccountsToDb(defaultUsh);
      }

      // 1b. Reconcile saved DB other income and expenses into Ushina accounts
      try {
        const allDbInc = await db.otherIncome.toArray();
        const allDbExp = await db.expenses.toArray();
        if ((allDbInc && allDbInc.length > 0) || (allDbExp && allDbExp.length > 0)) {
          setUshinaAccounts(prev => {
            const list = Array.isArray(prev) ? prev : [];
            let changed = false;
            const updated = list.map((acc, aIdx) => {
              const accName = (acc.name || '').trim().toLowerCase();
              const accId = (acc.id || '').trim().toLowerCase();
              let newJama = [...(acc.jamaEntries || [])];
              let newUdhar = [...(acc.udharEntries || [])];

              // Reconcile db.otherIncome into Jama (skip standalone Other Income)
              (allDbInc || []).forEach(inc => {
                const amt = parseFloat(inc.amount) || 0;
                if (amt <= 0) return;
                let cat = (inc.category || '').trim().toLowerCase();
                if (cat === 'other income' || inc.isStandaloneOtherIncome) return;
                const desc = (inc.description || '').trim().toLowerCase();
                const pName = (inc.partyName || '').trim().toLowerCase();
                const incAccId = (inc.accountId || '').trim().toLowerCase();
                const incStaffId = (inc.staffId || '').trim().toLowerCase();
                const accStaffId = (acc.staffId || acc.id || '').trim().toLowerCase();

                const isDirectMatch =
                  cat === accName ||
                  pName === accName ||
                  (incAccId && incAccId === accId) ||
                  (incStaffId && accStaffId && incStaffId === accStaffId);
                const isDescMatch = desc === accName;
                const isGenericCategoryMatch = (
                  (cat === 'staff hisab' || cat === 'ushina khata' || cat === 'ushina') &&
                  (desc === accName || (!desc && (aIdx === 0 || list.length === 1)))
                );

                if (isDirectMatch || isDescMatch || isGenericCategoryMatch) {
                  const incDateStr = String(inc.date || '').slice(0, 10);
                  const entryKey = `jama-shift-${inc.date}-${inc.shiftId || 'Day'}-${inc.id}`;
                  const alreadyExists = newJama.some(
                    j =>
                      j.id === entryKey ||
                      (String(j.date || '').slice(0, 10) === incDateStr &&
                        Math.abs((parseFloat(j.amount) || 0) - amt) < 0.01 &&
                        isShiftSyncedEntry(j))
                  );
                  if (!alreadyExists) {
                    newJama.push({
                      id: entryKey,
                      sourceId: inc.id,
                      date: inc.date,
                      amount: amt,
                      remarks: inc.description ? `${inc.description} (Rojmel Jama)` : `Rojmel Other Income (${formatDateDDMMYYYY(inc.date)})`,
                      fromDailyShift: true
                    });
                    changed = true;
                  }
                }
              });

              // Reconcile db.expenses into Udhar / Upad
              (allDbExp || []).forEach(exp => {
                const amt = parseFloat(exp.amount) || 0;
                if (amt <= 0) return;
                const cat = (exp.category || '').trim().toLowerCase();
                const desc = (exp.description || '').trim().toLowerCase();
                const expStaffId = (exp.staffId || '').trim().toLowerCase();
                const accStaffId = (acc.staffId || acc.id || '').trim().toLowerCase();
                const isStaffCat = cat === 'staff hisab' || cat === 'ushina khata' || cat === 'ushina';
                if (isStaffCat && ((expStaffId && accStaffId && expStaffId === accStaffId) || desc === accName || (!desc && (aIdx === 0 || list.length === 1)))) {
                  const expDateStr = String(exp.date || '').slice(0, 10);
                  const entryKey = `udhar-shift-${exp.date}-${exp.shiftId || 'Day'}-${exp.id}`;
                  const alreadyExists = newUdhar.some(
                    u =>
                      u.id === entryKey ||
                      (String(u.date || '').slice(0, 10) === expDateStr &&
                        Math.abs((parseFloat(u.amount) || 0) - amt) < 0.01 &&
                        isShiftSyncedEntry(u))
                  );
                  if (!alreadyExists) {
                    newUdhar.push({
                      id: entryKey,
                      sourceId: exp.id,
                      date: exp.date,
                      amount: amt,
                      description: exp.description ? `Rojmel Shift Upad (${formatDateDDMMYYYY(exp.date)}) - ${exp.description}` : `Rojmel Shift Upad (${formatDateDDMMYYYY(exp.date)})`,
                      fromDailyShift: true
                    });
                    changed = true;
                  }
                }
              });

              return { ...acc, jamaEntries: newJama, udharEntries: newUdhar };
            });

            if (changed) {
              saveUshinaAccountsToDb(updated);
            }
            return changed ? updated : prev;
          });
        }
      } catch (reconcileErr) {
        console.error('Error auto-reconciling DB other income/expenses with Ushina:', reconcileErr);
      }

      // 2. Load Pump Direct Expenses Categories
      const expRec = await db.settings.get('pump_direct_expenses');

      if (Array.isArray(pumpExpenseCategories) && pumpExpenseCategories.length > 0) {
        const sanitizedExp = sanitizeExpenseCategoryList(pumpExpenseCategories);
        setExpenseCategories(sanitizedExp);
        setSelectedExpenseCatId(sanitizedExp[0].id);
        await saveExpenseCategoriesToDb(sanitizedExp);
      } else if (expRec && Array.isArray(expRec.data)) {
        const sanitizedExp = sanitizeExpenseCategoryList(expRec.data);
        setExpenseCategories(sanitizedExp);
        setSelectedExpenseCatId(sanitizedExp.length > 0 ? sanitizedExp[0].id : null);
        if (typeof updatePumpExpenseCategories === 'function') updatePumpExpenseCategories(sanitizedExp);
      } else {
        const defaultExp = sanitizeExpenseCategoryList(DEFAULT_EXPENSE_CATEGORIES);
        setExpenseCategories(defaultExp);
        setSelectedExpenseCatId(defaultExp[0]?.id || null);
        if (typeof updatePumpExpenseCategories === 'function') updatePumpExpenseCategories(defaultExp);
        await saveExpenseCategoriesToDb(defaultExp);
      }

      // 3. Load Other Expenses Register
      const otherExpRec = await db.settings.get('pump_other_expenses');
      if (otherExpRec && Array.isArray(otherExpRec.data)) {
        setOtherExpenses(otherExpRec.data);
      }
    } catch (err) {
      console.error('Error loading other accounts modules:', err);
    } finally {
      setLoading(false);
    }
  };

  const saveUshinaAccountsToDb = async (updatedList) => {
    try {
      const list = Array.isArray(updatedList) ? updatedList : [];
      window.dispatchEvent(new Event('pump_oa_sync'));
      await db.settings.put({
        key: 'other_accounts_ushina',
        data: list,
        updatedAt: new Date().toISOString()
      });
      await db.settings.put({
        key: 'vividh_khata_accounts',
        data: list,
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error('Error saving ushina accounts:', err);
    }
  };

  const saveExpenseCategoriesToDb = async (updatedList) => {
    try {
      const list = Array.isArray(updatedList) ? updatedList : [];
      window.dispatchEvent(new Event('pump_oa_sync'));
      await db.settings.put({
        key: 'pump_direct_expenses',
        data: list,
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error('Error saving expense categories:', err);
    }
  };

  const saveOtherExpensesToDb = async (updatedList) => {
    try {
      const list = Array.isArray(updatedList) ? updatedList : [];
      window.dispatchEvent(new Event('pump_oa_sync'));
      await db.settings.put({
        key: 'pump_other_expenses',
        data: list,
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error('Error saving other expenses:', err);
    }
  };

  // --- UNIFIED STAFF ROSTER + STAFF HISAB MERGE + REAL-TIME SYNC FROM ROJMEL ---
  const unifiedStaffAccounts = useMemo(() => {
    const ledgerList = Array.isArray(ushinaAccounts) ? ushinaAccounts : [];
    const rosterList = Array.isArray(staffRoster) ? staffRoster : [];
    const matchedLedgerIndices = new Set();

    const rosterDerived = rosterList
      .filter(emp => (emp?.name || '').trim().length > 0)
      .map((emp, idx) => {
        const empId = String(emp.id || `emp-${idx + 1}`);
        const empNormName = String(emp.name || '').trim().toLowerCase();
        const matchIdx = ledgerList.findIndex((u, uIdx) => {
          if (matchedLedgerIndices.has(uIdx)) return false;
          const uStaffId = u?.staffId ? String(u.staffId) : '';
          const uId = u?.id ? String(u.id) : '';
          const uName = String(u?.name || '').trim().toLowerCase();
          return (uStaffId && uStaffId === empId) || uId === empId || (uName && uName === empNormName);
        });
        const matched = matchIdx >= 0 ? ledgerList[matchIdx] : null;
        if (matchIdx >= 0) matchedLedgerIndices.add(matchIdx);

        return {
          id: empId,
          staffId: empId,
          ledgerId: matched?.id || empId,
          name: String(emp.name || '').trim(),
          category: String(emp.role || matched?.category || 'Staff').trim(),
          role: String(emp.role || matched?.category || 'Staff').trim(),
          phone: String(emp.mobile || emp.phone || matched?.phone || '').trim(),
          openingBalance: emp.openingBalance !== undefined && emp.openingBalance !== null
            ? (Number(emp.openingBalance) || 0)
            : (Number(matched?.openingBalance) || 0),
          jamaEntries: Array.isArray(matched?.jamaEntries) ? matched.jamaEntries : [],
          udharEntries: Array.isArray(matched?.udharEntries) ? matched.udharEntries : [],
          isFromRoster: true
        };
      });

    // Backward compatibility: retain any legacy Ushina records not yet in staff_roster
    const unmatchedLegacy = ledgerList
      .filter((_, uIdx) => !matchedLedgerIndices.has(uIdx))
      .map(acc => ({
        ...acc,
        isLegacyAccount: true
      }))
      .filter(acc => (acc?.name || '').trim().length > 0);

    return [...rosterDerived, ...unmatchedLegacy];
  }, [staffRoster, ushinaAccounts]);

  const effectiveUshinaAccounts = useMemo(() => {
    const baseList = Array.isArray(unifiedStaffAccounts) ? unifiedStaffAccounts : [];
    if (baseList.length === 0) return [];

    return baseList.map((acc, accIdx) => {
      const accNameClean = (acc.name || '').trim().toLowerCase();
      const accIdClean = (acc.id || '').trim().toLowerCase();
      const accStaffIdClean = (acc.staffId || acc.id || '').trim().toLowerCase();

      // 1. Live UDHAR / UPAD from active Rojmel Daily Expenses
      const liveUdharEntries = (Array.isArray(expenseEntries) ? expenseEntries : [])
        .filter(exp => {
          const amt = parseFloat(exp.amount) || 0;
          if (amt <= 0) return false;
          const cat = (exp.category || '').trim().toLowerCase();
          if (cat !== 'staff hisab' && cat !== 'ushina khata' && cat !== 'ushina') return false;
          const desc = (exp.description || '').trim().toLowerCase();
          const expStaffId = (exp.staffId || '').trim().toLowerCase();
          return (
            (expStaffId && accStaffIdClean && expStaffId === accStaffIdClean) ||
            desc === accNameClean ||
            (!desc && (accIdx === 0 || baseList.length === 1))
          );
        })
        .map((exp, idx) => ({
          id: `live-secg-ushina-${exp.id !== undefined ? exp.id : idx}`,
          sourceId: exp.id ?? idx,
          date: exp.date || selectedDate,
          amount: parseFloat(exp.amount) || 0,
          description: exp.description
            ? `Rojmel Upad (${formatDateDDMMYYYY(selectedDate)}) - ${exp.description}`
            : `Rojmel Upad (${formatDateDDMMYYYY(selectedDate)})`,
          fromDailyShift: true,
          isLive: true
        }));

      // 2. Live JAMA from active Rojmel Other Income (standalone "Other Income" NEVER routes to Staff Hisab)
      const liveJamaEntries = (Array.isArray(otherIncomeEntries) ? otherIncomeEntries : [])
        .filter(inc => {
          const amt = parseFloat(inc.amount) || 0;
          if (amt <= 0) return false;
          const cat = (inc.category || '').trim().toLowerCase();
          if (cat === 'other income' || inc.isStandaloneOtherIncome) return false;
          const desc = (inc.description || '').trim().toLowerCase();
          const pName = (inc.partyName || '').trim().toLowerCase();
          const accId = (inc.accountId || '').trim().toLowerCase();
          const incStaffId = (inc.staffId || '').trim().toLowerCase();

          const isDirectMatch = (
            (incStaffId && accStaffIdClean && incStaffId === accStaffIdClean) ||
            cat === accNameClean ||
            pName === accNameClean ||
            (accId && accId === accIdClean)
          );
          const isDescMatch = desc === accNameClean;
          const isCategoryMatch = (
            (cat === 'staff hisab' || cat === 'ushina khata' || cat === 'ushina') &&
            (desc === accNameClean || (!desc && (accIdx === 0 || baseList.length === 1)))
          );

          return isDirectMatch || isDescMatch || isCategoryMatch;
        })
        .map((inc, idx) => ({
          id: `live-secd-ushina-${inc.id !== undefined ? inc.id : idx}`,
          sourceId: inc.id ?? idx,
          date: inc.date || selectedDate,
          amount: parseFloat(inc.amount) || 0,
          remarks: inc.description
            ? `${inc.description} (Rojmel Other Income)`
            : `Rojmel Other Income (${formatDateDDMMYYYY(selectedDate)})`,
          fromDailyShift: true,
          isLive: true
        }));

      const manualUdhar = (acc.udharEntries || []).filter(u => !u.isLive && !String(u.id).startsWith('live-secg-ushina-'));
      const manualJama = (acc.jamaEntries || []).filter(j => !j.isLive && !String(j.id).startsWith('live-secd-ushina-'));

      return {
        ...acc,
        jamaEntries: mergeDeduplicatedEntries(manualJama, liveJamaEntries, [], { scope: 'staff_jama' }),
        udharEntries: mergeDeduplicatedEntries(manualUdhar, liveUdharEntries, [], { scope: 'staff_udhar' })
      };
    });
  }, [unifiedStaffAccounts, expenseEntries, otherIncomeEntries, selectedDate]);

  const effectiveExpenseCategories = useMemo(() => {
    const baseList = Array.isArray(expenseCategories) ? expenseCategories : [];
    if (baseList.length === 0) return [];

    return baseList.map(cat => {
      const catNameLower = String(cat?.name || '').trim().toLowerCase();

      // Active Rojmel Daily Pump Expenses
      const liveEntries = (Array.isArray(expenseEntries) ? expenseEntries : [])
        .filter(
          exp =>
            exp.category === 'Daily Pump Expenses' &&
            String(exp.description || '').trim().toLowerCase() === catNameLower &&
            (parseFloat(exp.amount) || 0) > 0
        )
        .map((exp, idx) => ({
          id: `live-secg-cat-${exp.id !== undefined ? exp.id : idx}`,
          sourceId: exp.id ?? idx,
          date: exp.date || selectedDate,
          amount: parseFloat(exp.amount) || 0,
          description: `Daily Entry Shift Expense (${formatDateDDMMYYYY(selectedDate)})`,
          paymentMode: 'Cash / Shift Drawer',
          fromDailyShift: true,
          isLive: true
        }));

      // Backward-compatible historical recordsByDate extraction for dates != selectedDate
      const historicalEntries = [];
      if (recordsByDate && typeof recordsByDate === 'object') {
        Object.entries(recordsByDate).forEach(([dateKey, dateNode]) => {
          if (!dateKey || dateKey === selectedDate) return;
          ['dayShift', 'nightShift'].forEach((shiftKey) => {
            const entries = Array.isArray(dateNode?.[shiftKey]?.expenseEntries)
              ? dateNode[shiftKey].expenseEntries
              : [];
            entries.forEach((exp, idx) => {
              const amt = parseFloat(exp?.amount) || 0;
              if (
                amt > 0 &&
                exp?.category === 'Daily Pump Expenses' &&
                String(exp?.description || '').trim().toLowerCase() === catNameLower
              ) {
                historicalEntries.push({
                  id: `hist-secg-cat-${dateKey}-${shiftKey}-${exp?.id ?? idx}`,
                  sourceId: exp?.id ?? idx,
                  date: dateKey,
                  amount: amt,
                  description: `Daily Entry Shift Expense (${formatDateDDMMYYYY(dateKey)})`,
                  paymentMode: 'Cash / Shift Drawer',
                  fromDailyShift: true,
                  isLive: false,
                  isHistoricalFallback: true
                });
              }
            });
          });
        });
      }

      const manualEntries = (cat.entries || []).filter(e => !e.isLive && !String(e.id).startsWith('live-secg-cat-'));

      return {
        ...cat,
        entries: mergeDeduplicatedEntries(manualEntries, liveEntries, historicalEntries, { scope: 'pump_expense' })
      };
    });
  }, [expenseCategories, expenseEntries, recordsByDate, selectedDate]);

  // --- TAB 1 COMPUTATIONS (STAFF HISAB) ---
  const filteredUshinaAccounts = useMemo(() => {
    if (!ushinaSearch.trim()) return effectiveUshinaAccounts;
    const q = ushinaSearch.toLowerCase();
    return effectiveUshinaAccounts.filter(
      acc =>
        (acc?.name || '').toLowerCase().includes(q) ||
        (acc?.category || '').toLowerCase().includes(q) ||
        (acc?.phone || '').includes(q)
    );
  }, [effectiveUshinaAccounts, ushinaSearch]);

  // Keep selected staff selection valid as staffRoster / unifiedAccounts change
  useEffect(() => {
    if (effectiveUshinaAccounts.length === 0) {
      if (selectedUshinaId !== null) setSelectedUshinaId(null);
      return;
    }
    const stillExists = selectedUshinaId && effectiveUshinaAccounts.some(a =>
      a.id === selectedUshinaId || a.staffId === selectedUshinaId
    );
    if (!stillExists) {
      setSelectedUshinaId(effectiveUshinaAccounts[0].id);
    }
  }, [effectiveUshinaAccounts, selectedUshinaId]);

  const selectedUshina = useMemo(() => {
    if (!effectiveUshinaAccounts || effectiveUshinaAccounts.length === 0 || !selectedUshinaId) return null;
    return effectiveUshinaAccounts.find(a => a.id === selectedUshinaId || a.staffId === selectedUshinaId) || null;
  }, [effectiveUshinaAccounts, selectedUshinaId]);

  const displayedJamaEntries = useMemo(
    () => filterEntriesByDate(selectedUshina?.jamaEntries, ushinaDateFilter),
    [selectedUshina?.jamaEntries, ushinaDateFilter]
  );

  const displayedUdharEntries = useMemo(
    () => filterEntriesByDate(selectedUshina?.udharEntries, ushinaDateFilter),
    [selectedUshina?.udharEntries, ushinaDateFilter]
  );

  const ushinaStats = useMemo(() => {
    if (!selectedUshina) return { totalJama: 0, totalUdhar: 0, netBalance: 0, openingBal: 0 };
    const totalJama = displayedJamaEntries.reduce((sum, j) => sum + (parseFloat(j.amount) || 0), 0);
    const openingBal = ushinaDateFilter ? 0 : (parseFloat(selectedUshina.openingBalance) || 0);
    const totalUdhar = openingBal + displayedUdharEntries.reduce((sum, u) => sum + (parseFloat(u.amount) || 0), 0);
    const netBalance = totalJama - totalUdhar;
    return { totalJama, totalUdhar, netBalance, openingBal };
  }, [selectedUshina, displayedJamaEntries, displayedUdharEntries, ushinaDateFilter]);

  // --- TAB 2 COMPUTATIONS (DAILY PUMP EXPENSES) ---
  const filteredExpenseCategories = useMemo(() => {
    if (!expenseSearch.trim()) return effectiveExpenseCategories;
    const q = expenseSearch.toLowerCase();
    return effectiveExpenseCategories.filter(
      cat => (cat?.name || '').toLowerCase().includes(q) || (cat?.category || '').toLowerCase().includes(q)
    );
  }, [effectiveExpenseCategories, expenseSearch]);

  const selectedExpenseCat = useMemo(() => {
    if (!effectiveExpenseCategories || effectiveExpenseCategories.length === 0 || !selectedExpenseCatId) return null;
    return effectiveExpenseCategories.find(c => c.id === selectedExpenseCatId) || null;
  }, [effectiveExpenseCategories, selectedExpenseCatId]);

  const displayedExpenseEntries = useMemo(
    () => filterEntriesByDate(selectedExpenseCat?.entries, expenseDateFilter),
    [selectedExpenseCat?.entries, expenseDateFilter]
  );

  const expenseCatStats = useMemo(() => {
    if (!selectedExpenseCat) return { totalAmount: 0, count: 0 };
    const totalAmount = displayedExpenseEntries.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
    return { totalAmount, count: displayedExpenseEntries.length };
  }, [selectedExpenseCat, displayedExpenseEntries]);

  // --- TAB 3 COMPUTATIONS (OTHER EXPENSES) ---
  const effectiveOtherExpenses = useMemo(() => {
    const baseList = Array.isArray(otherExpenses) ? otherExpenses : [];

    // Live entries from active Rojmel Expenses where category === 'Other Expenses'
    const liveEntries = (Array.isArray(expenseEntries) ? expenseEntries : [])
      .filter(exp => {
        const amt = parseFloat(exp.amount) || 0;
        if (amt <= 0) return false;
        const cat = (exp.category || '').trim().toLowerCase();
        return cat === 'other expenses' || cat === 'other expense';
      })
      .map((exp, idx) => ({
        id: `live-secg-otherexp-${exp.id !== undefined ? exp.id : idx}`,
        sourceId: exp.id ?? idx,
        date: exp.date || selectedDate,
        remarks: exp.description ? `${exp.description} (Rojmel Expense)` : `Rojmel Other Expense (${formatDateDDMMYYYY(selectedDate)})`,
        amount: parseFloat(exp.amount) || 0,
        fromDailyShift: true,
        isLive: true
      }));

    // Backward-compatible historical recordsByDate extraction for dates != selectedDate
    const historicalEntries = [];
    if (recordsByDate && typeof recordsByDate === 'object') {
      Object.entries(recordsByDate).forEach(([dateKey, dateNode]) => {
        if (!dateKey || dateKey === selectedDate) return;
        ['dayShift', 'nightShift'].forEach((shiftKey) => {
          const entries = Array.isArray(dateNode?.[shiftKey]?.expenseEntries)
            ? dateNode[shiftKey].expenseEntries
            : [];
          entries.forEach((exp, idx) => {
            const amt = parseFloat(exp?.amount) || 0;
            const cat = (exp?.category || '').trim().toLowerCase();
            if (amt > 0 && (cat === 'other expenses' || cat === 'other expense')) {
              historicalEntries.push({
                id: `hist-otherexp-${dateKey}-${shiftKey}-${exp?.id ?? idx}`,
                sourceId: exp?.id ?? idx,
                date: dateKey,
                remarks: exp?.description ? `${exp.description} (Rojmel Expense)` : `Rojmel Other Expense (${formatDateDDMMYYYY(dateKey)})`,
                amount: amt,
                fromDailyShift: true,
                isLive: false,
                isHistoricalFallback: true
              });
            }
          });
        });
      });
    }

    const manualEntries = baseList.filter(e => !e.isLive && !String(e.id).startsWith('live-secg-otherexp-'));
    return mergeDeduplicatedEntries(manualEntries, liveEntries, historicalEntries, { scope: 'other_expense' });
  }, [otherExpenses, expenseEntries, recordsByDate, selectedDate]);

  const filteredOtherExpenses = useMemo(() => {
    return effectiveOtherExpenses.filter(e => {
      if (otherExpDateFilter && String(e?.date || '').slice(0, 10) !== otherExpDateFilter) return false;
      if (!otherExpSearch.trim()) return true;
      const q = otherExpSearch.toLowerCase();
      return (
        (e.remarks || '').toLowerCase().includes(q) ||
        (e.date || '').toLowerCase().includes(q) ||
        String(formatDateDDMMYYYY(e.date) || '').toLowerCase().includes(q) ||
        String(e.amount || '').includes(q)
      );
    });
  }, [effectiveOtherExpenses, otherExpSearch, otherExpDateFilter]);

  const otherExpensesStats = useMemo(() => {
    const totalAmount = filteredOtherExpenses.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
    const currentShiftTotal = effectiveOtherExpenses
      .filter(e => e.date === selectedDate)
      .reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
    return {
      totalAmount,
      currentShiftTotal,
      count: filteredOtherExpenses.length
    };
  }, [filteredOtherExpenses, effectiveOtherExpenses, selectedDate]);

  // --- STAFF HISAB HANDLERS (UNIFIED WITH STAFF ATTENDANCE ROSTER) ---
  const upsertLedgerRecord = (targetAcc, transformFn) => {
    const targetId = String(targetAcc?.id || '');
    const targetStaffId = String(targetAcc?.staffId || targetAcc?.id || '');
    const targetNormName = String(targetAcc?.name || '').trim().toLowerCase();
    const list = Array.isArray(ushinaAccounts) ? ushinaAccounts : [];
    const matchIdx = list.findIndex(acc =>
      (targetStaffId && (String(acc.staffId) === targetStaffId || String(acc.id) === targetStaffId)) ||
      (targetId && String(acc.id) === targetId) ||
      (targetNormName && String(acc.name || '').trim().toLowerCase() === targetNormName)
    );

    if (matchIdx >= 0) {
      return list.map((acc, idx) => (idx === matchIdx ? transformFn({
        ...acc,
        staffId: acc.staffId || targetAcc.staffId || null,
        name: targetAcc.name || acc.name,
        category: targetAcc.category || acc.category,
        phone: targetAcc.phone || acc.phone
      }) : acc));
    }

    const createdAcc = transformFn({
      id: targetAcc.id || `ush-${Date.now()}`,
      staffId: targetAcc.staffId || (targetAcc.isFromRoster ? targetAcc.id : null),
      name: targetAcc.name || 'Staff Member',
      category: targetAcc.category || targetAcc.role || 'Staff',
      phone: targetAcc.phone || '',
      openingBalance: Number(targetAcc.openingBalance) || 0,
      jamaEntries: [],
      udharEntries: []
    });
    return [...list, createdAcc];
  };

  const handleCreateUshinaAccount = async (e) => {
    e.preventDefault();
    if (!newAccount.name.trim()) return;

    const cleanName = newAccount.name.trim();
    const cleanRole = (newAccount.role || '').trim();
    const cleanPhone = (newAccount.phone || '').trim();
    const cleanOpening = parseFloat(newAccount.openingBalance) || 0;
    const cleanRate = parseFloat(newAccount.dailyRate) || 0;
    const existingMatch = (Array.isArray(staffRoster) ? staffRoster : []).find(
      emp => (emp?.name || '').trim().toLowerCase() === cleanName.toLowerCase()
    );

    if (existingMatch) {
      setSelectedUshinaId(existingMatch.id);
      setShowNewAccountModal(false);
      setNewAccount({ name: '', role: '', phone: '', shift: 'Day Shift', openingBalance: 0, dailyRate: '' });
      showToast(`${existingMatch.name} already exists in Staff Roster.`, 'info');
      return;
    }

    const newStaffId = `emp-${Date.now()}`;
    const staffObj = {
      id: newStaffId,
      name: cleanName,
      role: cleanRole || 'Staff',
      shift: newAccount.shift || 'Day Shift',
      mobile: cleanPhone,
      aadhaarNumber: '',
      address: '',
      openingBalance: cleanOpening,
      salaryType: 'daily',
      dailyRate: cleanRate,
      monthlySalary: 0
    };

    const nextRoster = [...(Array.isArray(staffRoster) ? staffRoster : []), staffObj];
    if (typeof updateStaffRoster === 'function') {
      await updateStaffRoster(nextRoster);
    }

    const updated = upsertLedgerRecord(
      {
        id: newStaffId,
        staffId: newStaffId,
        name: cleanName,
        category: cleanRole || 'Staff',
        phone: cleanPhone,
        openingBalance: cleanOpening,
        isFromRoster: true
      },
      (acc) => acc
    );
    setUshinaAccounts(updated);
    if (typeof updateUshinaDirectoryList === 'function') updateUshinaDirectoryList(updated);
    else if (typeof updateUshinaDirectory === 'function') updateUshinaDirectory(updated);
    setSelectedUshinaId(newStaffId);
    setShowNewAccountModal(false);
    setNewAccount({ name: '', role: '', phone: '', shift: 'Day Shift', openingBalance: 0, dailyRate: '' });

    await saveUshinaAccountsToDb(updated);
    showToast(`Added ${cleanName} to Staff Roster & Staff Hisab!`, 'success');
  };

  const handleDeleteUshinaAccount = async (accOrId, e) => {
    if (e) e.stopPropagation();
    const targetAcc = typeof accOrId === 'object' && accOrId !== null
      ? accOrId
      : effectiveUshinaAccounts.find(a => a.id === accOrId || a.staffId === accOrId);
    if (!targetAcc) return;

    const confirmed = typeof window !== 'undefined' && window.confirm
      ? window.confirm(`Remove "${targetAcc.name}" from Staff Roster & Staff Hisab?`)
      : true;
    if (!confirmed) return;

    const targetId = String(targetAcc.id || '');
    const targetStaffId = String(targetAcc.staffId || '');
    const targetNormName = String(targetAcc.name || '').trim().toLowerCase();

    const updatedLedger = (Array.isArray(ushinaAccounts) ? ushinaAccounts : []).filter(a => {
      const aId = String(a.id || '');
      const aStaffId = String(a.staffId || '');
      const aName = String(a.name || '').trim().toLowerCase();
      return !(
        (targetId && aId === targetId) ||
        (targetStaffId && (aStaffId === targetStaffId || aId === targetStaffId)) ||
        (targetNormName && aName === targetNormName)
      );
    });

    setUshinaAccounts(updatedLedger);

    if (targetAcc.isFromRoster && Array.isArray(staffRoster) && typeof updateStaffRoster === 'function') {
      const updatedRoster = staffRoster.filter(emp => String(emp.id) !== targetStaffId && String(emp.id) !== targetId);
      await updateStaffRoster(updatedRoster);
    } else {
      if (typeof updateUshinaDirectoryList === 'function') updateUshinaDirectoryList(updatedLedger);
      else if (typeof updateUshinaDirectory === 'function') updateUshinaDirectory(updatedLedger);
    }

    await saveUshinaAccountsToDb(updatedLedger);
    showToast(`Removed ${targetAcc.name} from Staff Hisab`, 'info');
  };

  const handleAddJamaEntry = async (e) => {
    e.preventDefault();
    if (!selectedUshina) return;
    const amt = parseFloat(entryAmount) || 0;
    if (amt <= 0) return;

    const jamaObj = {
      id: `j-${Date.now()}`,
      date: entryDate || selectedDate,
      amount: amt,
      remarks: entryRemarks.trim() || 'Payment Received',
      staffId: selectedUshina.staffId || selectedUshina.id || null
    };

    const updated = upsertLedgerRecord(selectedUshina, (acc) => ({
      ...acc,
      jamaEntries: [...(acc.jamaEntries || []), jamaObj]
    }));

    setUshinaAccounts(updated);
    if (typeof updateUshinaDirectory === 'function') updateUshinaDirectory(updated);
    setShowJamaModal(false);
    setEntryAmount('');
    setEntryRemarks('');

    await saveUshinaAccountsToDb(updated);
    showToast(`Recorded Jama of ₹${amt.toLocaleString('en-IN')}`, 'success');
  };

  const handleAddUdharEntry = async (e) => {
    e.preventDefault();
    if (!selectedUshina) return;
    const amt = parseFloat(entryAmount) || 0;
    if (amt <= 0) return;

    const udharObj = {
      id: `u-${Date.now()}`,
      date: entryDate || selectedDate,
      amount: amt,
      description: entryRemarks.trim() || 'Upad / Advance',
      staffId: selectedUshina.staffId || selectedUshina.id || null
    };

    const updated = upsertLedgerRecord(selectedUshina, (acc) => ({
      ...acc,
      udharEntries: [...(acc.udharEntries || []), udharObj]
    }));

    setUshinaAccounts(updated);
    if (typeof updateUshinaDirectory === 'function') updateUshinaDirectory(updated);
    setShowUdharModal(false);
    setEntryAmount('');
    setEntryRemarks('');

    await saveUshinaAccountsToDb(updated);
    showToast(`Recorded Upad / Udhar of ₹${amt.toLocaleString('en-IN')}`, 'success');
  };

  const handleDeleteJama = async (jamaId) => {
    if (!selectedUshina) return;
    if (String(jamaId).startsWith('live-secd-ushina-')) {
      showToast('This entry is live synced from Rojmel Other Income. Remove it from Rojmel.', 'info');
      return;
    }
    const updated = upsertLedgerRecord(selectedUshina, (acc) => ({
      ...acc,
      jamaEntries: (acc.jamaEntries || []).filter(j => j.id !== jamaId)
    }));
    setUshinaAccounts(updated);
    if (typeof updateUshinaDirectory === 'function') updateUshinaDirectory(updated);
    await saveUshinaAccountsToDb(updated);
    showToast('Deleted Jama entry', 'info');
  };

  const handleDeleteUdhar = async (udharId) => {
    if (!selectedUshina) return;
    if (String(udharId).startsWith('live-secg-ushina-')) {
      showToast('This entry is live synced from Rojmel Expenses. Remove it from Rojmel.', 'info');
      return;
    }
    const updated = upsertLedgerRecord(selectedUshina, (acc) => ({
      ...acc,
      udharEntries: (acc.udharEntries || []).filter(u => u.id !== udharId)
    }));
    setUshinaAccounts(updated);
    if (typeof updateUshinaDirectory === 'function') updateUshinaDirectory(updated);
    await saveUshinaAccountsToDb(updated);
    showToast('Deleted Udhar entry', 'info');
  };

  // --- DAILY EXPENSES HANDLERS ---
  const handleCreateExpenseCategory = async (e) => {
    e.preventDefault();
    if (!newExpenseCat.name.trim()) return;

    const catObj = {
      id: `exp-cat-${Date.now()}`,
      name: newExpenseCat.name.trim(),
      category: newExpenseCat.category || 'Daily Operations',
      entries: []
    };

    const updated = [...expenseCategories, catObj];
    setExpenseCategories(updated);
    if (typeof updatePumpExpenseCategories === 'function') updatePumpExpenseCategories(updated);
    setSelectedExpenseCatId(catObj.id);
    setShowNewExpenseCatModal(false);
    setNewExpenseCat({ name: '', category: 'Daily Operations' });

    await saveExpenseCategoriesToDb(updated);
    showToast(`Added Expense Category: ${catObj.name}`, 'success');
  };

  const handleDeleteExpenseCategory = async (id, e) => {
    if (e) e.stopPropagation();
    const updated = expenseCategories.filter(c => c.id !== id);
    setExpenseCategories(updated);
    if (typeof updatePumpExpenseCategories === 'function') updatePumpExpenseCategories(updated);
    if (selectedExpenseCatId === id || updated.length === 0) {
      setSelectedExpenseCatId(updated.length > 0 ? updated[0].id : null);
    }
    await saveExpenseCategoriesToDb(updated);
    showToast('Deleted Expense Category', 'info');
  };

  const handleAddDirectExpenseEntry = async (e) => {
    e.preventDefault();
    if (!selectedExpenseCat) return;
    const amt = parseFloat(entryAmount) || 0;
    if (amt <= 0) return;

    const expObj = {
      id: `e-${Date.now()}`,
      date: entryDate || selectedDate,
      amount: amt,
      description: entryRemarks.trim() || selectedExpenseCat.name,
      paymentMode: entryPaymentMode || 'Cash'
    };

    const updated = expenseCategories.map(cat => {
      if (cat.id === selectedExpenseCat.id) {
        return { ...cat, entries: [...(cat.entries || []), expObj] };
      }
      return cat;
    });

    setExpenseCategories(updated);
    if (typeof updatePumpExpenseCategories === 'function') updatePumpExpenseCategories(updated);
    setShowAddExpenseModal(false);
    setEntryAmount('');
    setEntryRemarks('');

    await saveExpenseCategoriesToDb(updated);
    showToast(`Recorded Expense of ₹${amt.toLocaleString('en-IN')}`, 'success');
  };

  const handleDeleteExpenseEntry = async (expId) => {
    if (!selectedExpenseCat) return;
    if (String(expId).startsWith('live-secg-cat-')) {
      showToast('This entry is live synced from Rojmel Expenses. Remove it from Rojmel.', 'info');
      return;
    }
    if (String(expId).startsWith('hist-secg-cat-')) {
      showToast('This entry comes from a saved Rojmel date record. Edit & re-save that date in Rojmel.', 'info');
      return;
    }
    const updated = expenseCategories.map(cat => {
      if (cat.id === selectedExpenseCat.id) {
        return { ...cat, entries: (cat.entries || []).filter(e => e.id !== expId) };
      }
      return cat;
    });
    setExpenseCategories(updated);
    if (typeof updatePumpExpenseCategories === 'function') updatePumpExpenseCategories(updated);
    await saveExpenseCategoriesToDb(updated);
    showToast('Deleted expense entry', 'info');
  };

  // --- TAB 3: OTHER EXPENSES HANDLERS ---
  const handleAddOtherExpense = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const amt = parseFloat(otherExpAmount) || 0;
    if (amt <= 0) {
      showToast('Please enter a valid expense amount', 'warning');
      return;
    }

    const newEntry = {
      id: `oe-${Date.now()}`,
      date: otherExpDate || selectedDate || getYesterdayISO(),
      remarks: otherExpRemarks.trim() || 'General Station Expense',
      amount: amt
    };

    const updated = [newEntry, ...otherExpenses];
    setOtherExpenses(updated);
    await saveOtherExpensesToDb(updated);
    setShowOtherExpModal(false);
    setOtherExpAmount('');
    setOtherExpRemarks('');
    showToast(`Recorded Other Expense of ₹${amt.toLocaleString('en-IN')}`, 'success');
  };

  const handleDeleteOtherExpense = async (id) => {
    if (String(id).startsWith('live-secg-otherexp-')) {
      showToast('This entry is live synced from Rojmel Expenses. Remove it from Rojmel.', 'info');
      return;
    }
    if (String(id).startsWith('hist-otherexp-')) {
      showToast('This entry comes from a saved Rojmel date record. Edit & re-save that date in Rojmel.', 'info');
      return;
    }
    const updated = otherExpenses.filter(e => e.id !== id);
    setOtherExpenses(updated);
    await saveOtherExpensesToDb(updated);
    showToast('Deleted expense entry', 'info');
  };

  const handlePrintOtherExpensesPDF = () => {
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();

      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(stationProfile?.fuelStationName || 'SHITAL PETROL PUMP', pageWidth / 2, 12, { align: 'center' });

      doc.setFontSize(11);
      doc.text('OTHER EXPENSES REGISTER', pageWidth / 2, 18, { align: 'center' });

      const body = filteredOtherExpenses.map((e, i) => [
        i + 1,
        formatDateDDMMYYYY(e.date) || e.date,
        e.remarks || '-',
        `Rs. ${parseFloat(e.amount || 0).toLocaleString('en-IN')}`
      ]);
      body.push(['TOTAL OTHER EXPENSES', '', '', `Rs. ${otherExpensesStats.totalAmount.toLocaleString('en-IN')}`]);

      autoTable(doc, {
        startY: 25,
        head: [['#', 'DATE', 'REMARKS / DESCRIPTION', 'AMOUNT (Rs.)']],
        body: body,
        theme: 'grid',
        headStyles: { fillColor: [124, 58, 237], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
        styles: { fontSize: 8 }
      });

      doc.save(`OTHER_EXPENSES_REGISTER.pdf`);
      showToast(`Generated Other Expenses PDF!`, 'success');
    } catch (err) {
      showToast('Error printing other expenses PDF: ' + err.message, 'error');
    }
  };

  // --- TAB 4: OTHER INCOME COMPUTATIONS & HANDLERS (DATE-WISE SYNC FROM ROJMEL + CLOUD) ---
  const effectiveOtherIncome = useMemo(() => {
    const persisted = Array.isArray(otherIncomeRegister) ? otherIncomeRegister : [];
    const shiftPersistedDates = new Set(
      persisted
        .filter(item => item?.entrySource === 'daily_shift' && item?.date)
        .map(item => String(item.date))
    );

    const liveItems = (Array.isArray(otherIncomeEntries) ? otherIncomeEntries : [])
      .filter(item => (parseFloat(item?.amount) || 0) > 0)
      .map((item, idx) => ({
        id: `live-otherinc-${item?.id || idx}`,
        date: selectedDate,
        category: String(item?.source || item?.category || 'Other Income').trim() || 'Other Income',
        remarks: String(item?.remarks || item?.description || item?.source || 'Other Income').trim(),
        amount: parseFloat(item?.amount) || 0,
        entrySource: 'daily_shift',
        isLive: true
      }));

    // Keep persisted non-active-date daily_shift items plus all manual items (even on selectedDate)
    const persistedFiltered = persisted
      .filter(item => !(item?.entrySource === 'daily_shift' && item?.date === selectedDate))
      .map((item, idx) => ({
        id: item?.id || `oi-saved-${idx}`,
        date: item?.date || selectedDate,
        category: String(item?.category || item?.source || 'Other Income').trim() || 'Other Income',
        remarks: String(item?.remarks || item?.description || '-').trim(),
        amount: parseFloat(item?.amount) || 0,
        entrySource: item?.entrySource || 'manual',
        isLive: false
      }));

    // Backward compatibility: surface historical saved Rojmel recordsByDate entries not yet mirrored in otherIncomeRegister
    const historicalFallback = [];
    if (recordsByDate && typeof recordsByDate === 'object') {
      Object.entries(recordsByDate).forEach(([dateKey, dateNode]) => {
        if (!dateKey || dateKey === selectedDate || shiftPersistedDates.has(dateKey)) return;
        ['dayShift', 'nightShift'].forEach((shiftKey) => {
          const shiftData = dateNode?.[shiftKey];
          const entries = Array.isArray(shiftData?.otherIncomeEntries) ? shiftData.otherIncomeEntries : [];
          entries.forEach((item, idx) => {
            const amt = parseFloat(item?.amount) || 0;
            if (amt > 0) {
              historicalFallback.push({
                id: `hist-otherinc-${dateKey}-${shiftKey}-${item?.id || idx}`,
                date: dateKey,
                category: String(item?.source || item?.category || 'Other Income').trim() || 'Other Income',
                remarks: String(item?.remarks || item?.description || item?.source || 'Other Income').trim(),
                amount: amt,
                entrySource: 'historical_record',
                isLive: false,
                isHistoricalFallback: true
              });
            }
          });
        });
      });
    }

    return [...liveItems, ...persistedFiltered, ...historicalFallback].sort((a, b) =>
      String(b?.date || '').localeCompare(String(a?.date || ''))
    );
  }, [otherIncomeRegister, otherIncomeEntries, recordsByDate, selectedDate]);

  const filteredOtherIncome = useMemo(() => {
    return effectiveOtherIncome.filter((item) => {
      if (otherIncomeDateFilter && item.date !== otherIncomeDateFilter) return false;
      if (!otherIncomeSearch.trim()) return true;
      const q = otherIncomeSearch.toLowerCase();
      return (
        String(item.category || '').toLowerCase().includes(q) ||
        String(item.remarks || '').toLowerCase().includes(q) ||
        String(item.date || '').toLowerCase().includes(q) ||
        String(formatDateDDMMYYYY(item.date) || '').toLowerCase().includes(q) ||
        String(item.amount || '').toLowerCase().includes(q)
      );
    });
  }, [effectiveOtherIncome, otherIncomeSearch, otherIncomeDateFilter]);

  const otherIncomeStats = useMemo(() => {
    const totalAmount = filteredOtherIncome.reduce((sum, e) => sum + (parseFloat(e?.amount) || 0), 0);
    const currentShiftTotal = effectiveOtherIncome
      .filter(e => e?.date === selectedDate)
      .reduce((sum, e) => sum + (parseFloat(e?.amount) || 0), 0);
    return {
      totalAmount,
      currentShiftTotal,
      count: filteredOtherIncome.length
    };
  }, [filteredOtherIncome, effectiveOtherIncome, selectedDate]);

  const handleAddOtherIncome = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const amt = parseFloat(otherIncAmount) || 0;
    if (amt <= 0) {
      showToast('Please enter a valid income amount', 'warning');
      return;
    }

    const newEntry = {
      id: `oi-${Date.now()}`,
      date: otherIncDate || selectedDate || getYesterdayISO(),
      category: String(otherIncCategory || 'Other Income').trim() || 'Other Income',
      remarks: otherIncRemarks.trim() || 'General Station Income',
      amount: amt,
      entrySource: 'manual'
    };

    const updated = [newEntry, ...(Array.isArray(otherIncomeRegister) ? otherIncomeRegister : [])];
    await updateOtherIncomeRegister(updated, { syncCloud: true });
    setShowOtherIncomeModal(false);
    setOtherIncAmount('');
    setOtherIncRemarks('');
    showToast(`Recorded Other Income of ₹${amt.toLocaleString('en-IN')}`, 'success');
  };

  const handleDeleteOtherIncome = async (entry) => {
    if (!entry) return;
    if (entry.isLive || String(entry.id).startsWith('live-otherinc-')) {
      showToast('This entry is live synced from Rojmel Other Income. Remove it from Rojmel.', 'info');
      return;
    }
    if (entry.isHistoricalFallback) {
      showToast('This entry comes from a saved Rojmel date record. Edit & re-save that date in Rojmel.', 'info');
      return;
    }
    const updated = (Array.isArray(otherIncomeRegister) ? otherIncomeRegister : []).filter(e => e?.id !== entry.id);
    await updateOtherIncomeRegister(updated, { syncCloud: true });
    showToast('Deleted other income entry', 'info');
  };

  const handlePrintOtherIncomePDF = () => {
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();

      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(stationProfile?.fuelStationName || 'SHITAL PETROL PUMP', pageWidth / 2, 12, { align: 'center' });

      doc.setFontSize(11);
      doc.text('OTHER INCOME REGISTER', pageWidth / 2, 18, { align: 'center' });

      const body = filteredOtherIncome.map((e, i) => [
        i + 1,
        formatDateDDMMYYYY(e.date) || e.date,
        e.category || 'Other Income',
        e.remarks || '-',
        `Rs. ${parseFloat(e.amount || 0).toLocaleString('en-IN')}`
      ]);
      body.push(['TOTAL OTHER INCOME', '', '', '', `Rs. ${otherIncomeStats.totalAmount.toLocaleString('en-IN')}`]);

      autoTable(doc, {
        startY: 25,
        head: [['#', 'DATE', 'CATEGORY / HEAD', 'REMARKS / DESCRIPTION', 'AMOUNT (Rs.)']],
        body: body,
        theme: 'grid',
        headStyles: { fillColor: [5, 150, 105], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
        styles: { fontSize: 8 }
      });

      doc.save(`OTHER_INCOME_REGISTER.pdf`);
      showToast(`Generated Other Income PDF!`, 'success');
    } catch (err) {
      showToast('Error printing other income PDF: ' + err.message, 'error');
    }
  };

  // --- TAB 5: TESTINGS COMPUTATIONS & HANDLERS (DATE-WISE SYNC FROM ROJMEL + CLOUD) ---
  const normalizeTestingFuel = (val) => {
    const s = String(val || '').trim().toLowerCase();
    if (s.includes('speed') || s.includes('xp')) return 'Speed (Petrol)';
    if (s.includes('ms') || s.includes('petrol')) return 'MS (Petrol)';
    return 'HSD (Diesel)';
  };

  const getActiveRateForTestingFuel = (fuelType) => {
    const norm = normalizeTestingFuel(fuelType);
    const r = rates || {};
    if (norm === 'HSD (Diesel)') return Number(r['High Speed Diesel']) || 0;
    if (norm === 'Speed (Petrol)') return Number(r['Speed Petrol'] ?? r['XP Premium Petrol']) || 0;
    return Number(r['Motor Spirit (Petrol)']) || 0;
  };

  const effectiveTestings = useMemo(() => {
    const persisted = Array.isArray(testingsEntries) ? testingsEntries : [];

    const liveItems = (Array.isArray(expenseEntries) ? expenseEntries : [])
      .filter((item) => item?.category === 'Testings' && ((parseFloat(item?.litres) || 0) > 0 || (parseFloat(item?.amount) || 0) > 0))
      .map((item, idx) => {
        const fType = normalizeTestingFuel(item?.fuelType || item?.description);
        const lVal = parseFloat(item?.litres) || 0;
        const rVal = parseFloat(item?.rate) || getActiveRateForTestingFuel(fType);
        const amtVal = parseFloat(item?.amount) || Number((lVal * rVal).toFixed(2));
        return {
          id: `live-test-${item?.id || idx}`,
          sourceId: item?.id ?? idx,
          date: selectedDate,
          fuelType: fType,
          litres: lVal,
          rate: rVal,
          amount: amtVal,
          remarks: String(item?.remarks || item?.description || `${fType} Testing (${lVal} L)`).trim(),
          entrySource: 'daily_shift',
          isLive: true
        };
      });

    const persistedNorm = persisted.map((item, idx) => ({
      id: item?.id || `test-saved-${idx}`,
      sourceId: item?.sourceId,
      date: item?.date || selectedDate,
      fuelType: normalizeTestingFuel(item?.fuelType || item?.description),
      litres: parseFloat(item?.litres) || 0,
      rate: parseFloat(item?.rate) || 0,
      amount: parseFloat(item?.amount) || 0,
      remarks: String(item?.remarks || item?.description || '-').trim(),
      entrySource: item?.entrySource || 'manual',
      fromDailyShift: Boolean(item?.fromDailyShift),
      isLive: false
    }));

    const historicalFallback = [];
    if (recordsByDate && typeof recordsByDate === 'object') {
      Object.entries(recordsByDate).forEach(([dateKey, dateNode]) => {
        if (!dateKey || dateKey === selectedDate) return;
        ['dayShift', 'nightShift'].forEach((shiftKey) => {
          const shiftData = dateNode?.[shiftKey];
          const entries = Array.isArray(shiftData?.expenseEntries) ? shiftData.expenseEntries : [];
          entries.forEach((item, idx) => {
            if (item?.category !== 'Testings') return;
            const lVal = parseFloat(item?.litres) || 0;
            const amtVal = parseFloat(item?.amount) || 0;
            if (lVal <= 0 && amtVal <= 0) return;
            const fType = normalizeTestingFuel(item?.fuelType || item?.description);
            const rVal = parseFloat(item?.rate) || 0;
            historicalFallback.push({
              id: `hist-test-${dateKey}-${shiftKey}-${item?.id || idx}`,
              sourceId: item?.id ?? idx,
              date: dateKey,
              fuelType: fType,
              litres: lVal,
              rate: rVal,
              amount: amtVal,
              remarks: String(item?.remarks || item?.description || `${fType} Testing (${lVal} L)`).trim(),
              entrySource: 'historical_record',
              isLive: false,
              isHistoricalFallback: true
            });
          });
        });
      });
    }

    return mergeDeduplicatedEntries(persistedNorm, liveItems, historicalFallback);
  }, [testingsEntries, expenseEntries, recordsByDate, selectedDate, rates]);

  const hasAnySpeedTesting = useMemo(
    () => effectiveTestings.some((item) => item.fuelType === 'Speed (Petrol)'),
    [effectiveTestings]
  );

  const filteredTestings = useMemo(() => {
    return effectiveTestings.filter((item) => {
      if (testingsDateFilter && String(item.date || '').slice(0, 10) !== testingsDateFilter) return false;
      if (testingsFuelFilter !== 'ALL' && item.fuelType !== testingsFuelFilter) return false;
      if (!testingsSearch.trim()) return true;
      const q = testingsSearch.toLowerCase();
      return (
        String(item.fuelType || '').toLowerCase().includes(q) ||
        String(item.remarks || '').toLowerCase().includes(q) ||
        String(item.date || '').toLowerCase().includes(q) ||
        String(formatDateDDMMYYYY(item.date) || '').toLowerCase().includes(q) ||
        String(item.litres || '').toLowerCase().includes(q) ||
        String(item.amount || '').toLowerCase().includes(q)
      );
    });
  }, [effectiveTestings, testingsDateFilter, testingsFuelFilter, testingsSearch]);

  const testingsStats = useMemo(() => {
    return filteredTestings.reduce(
      (acc, item) => {
        const l = parseFloat(item?.litres) || 0;
        const amt = parseFloat(item?.amount) || 0;
        acc.totalLitres += l;
        acc.totalAmount += amt;
        acc.count += 1;
        if (item.fuelType === 'HSD (Diesel)') acc.hsdLitres += l;
        else if (item.fuelType === 'MS (Petrol)') acc.msLitres += l;
        else if (item.fuelType === 'Speed (Petrol)') acc.speedLitres += l;
        return acc;
      },
      { totalLitres: 0, totalAmount: 0, count: 0, hsdLitres: 0, msLitres: 0, speedLitres: 0 }
    );
  }, [filteredTestings]);

  const handleAddTesting = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const lVal = parseFloat(testingLitres) || 0;
    const rVal = parseFloat(testingRate) || 0;
    const amtVal = Number((lVal * rVal).toFixed(2));
    if (lVal <= 0) {
      showToast('Please enter valid testing Litres (L)', 'warning');
      return;
    }

    const fType = normalizeTestingFuel(testingFuelType);
    const newEntry = {
      id: `test-${Date.now()}`,
      date: testingDate || selectedDate || getYesterdayISO(),
      fuelType: fType,
      litres: lVal,
      rate: rVal,
      amount: amtVal,
      remarks: testingRemarks.trim() || `${fType} Testing (${lVal} L)`,
      entrySource: 'manual'
    };

    const updated = [newEntry, ...(Array.isArray(testingsEntries) ? testingsEntries : [])];
    await updateTestingsEntries(updated, { syncCloud: true });
    setShowTestingModal(false);
    setTestingLitres('');
    setTestingRemarks('');
    showToast(`Recorded ${fType} Testing: ${lVal} L (₹${amtVal.toLocaleString('en-IN')})`, 'success');
  };

  const handleDeleteTesting = async (entry) => {
    if (!entry) return;
    if (entry.isLive || String(entry.id).startsWith('live-test-')) {
      showToast('This entry is live synced from Rojmel Daily Expenses. Remove it from Rojmel.', 'info');
      return;
    }
    if (entry.isHistoricalFallback) {
      showToast('This entry comes from a saved Rojmel date record. Edit & re-save that date in Rojmel.', 'info');
      return;
    }
    const updated = (Array.isArray(testingsEntries) ? testingsEntries : []).filter((e) => e?.id !== entry.id);
    await updateTestingsEntries(updated, { syncCloud: true });
    showToast('Deleted testing entry', 'info');
  };

  const handlePrintTestingsPDF = () => {
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();

      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(stationProfile?.fuelStationName || 'SHITAL PETROL PUMP', pageWidth / 2, 12, { align: 'center' });

      doc.setFontSize(11);
      doc.text('TESTINGS REGISTER', pageWidth / 2, 18, { align: 'center' });

      const body = filteredTestings.map((e, i) => [
        i + 1,
        formatDateDDMMYYYY(e.date) || e.date,
        e.fuelType,
        `${(parseFloat(e.litres) || 0).toFixed(2)} L`,
        `Rs. ${(parseFloat(e.rate) || 0).toFixed(2)}`,
        `Rs. ${(parseFloat(e.amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        e.remarks || '-'
      ]);
      body.push([
        'TOTAL TESTINGS',
        '',
        '',
        `${testingsStats.totalLitres.toFixed(2)} L`,
        '',
        `Rs. ${testingsStats.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        ''
      ]);

      autoTable(doc, {
        startY: 25,
        head: [['#', 'DATE', 'FUEL TYPE', 'LITRES (L)', 'RATE (Rs./L)', 'AMOUNT (Rs.)', 'REMARKS']],
        body,
        theme: 'grid',
        headStyles: { fillColor: [11, 37, 69], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
        styles: { fontSize: 8 }
      });

      doc.save('TESTINGS_REGISTER.pdf');
      showToast('Generated Testings Register PDF!', 'success');
    } catch (err) {
      showToast('Error printing testings PDF: ' + err.message, 'error');
    }
  };

  // --- PDF PRINT & CSV EXPORTS ---
  const handlePrintUshinaPDF = () => {
    if (!selectedUshina) return;
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();

      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(stationProfile?.fuelStationName || 'SHITAL PETROL PUMP', pageWidth / 2, 12, { align: 'center' });

      doc.setFontSize(11);
      doc.text(`STAFF HISAB STATEMENT — ${selectedUshina.name.toUpperCase()}`, pageWidth / 2, 18, { align: 'center' });

      const jamaBody = displayedJamaEntries.map((j, i) => [i + 1, formatDateDDMMYYYY(j.date) || j.date, `Rs. ${parseFloat(j.amount || 0).toLocaleString('en-IN')}`, j.remarks || '-']);
      if (jamaBody.length === 0) jamaBody.push(['-', '-', 'Rs. 0', 'No Jama entries']);
      jamaBody.push(['TOTAL JAMA', '', `Rs. ${ushinaStats.totalJama.toLocaleString('en-IN')}`, '']);

      const udharBody = [];
      if (ushinaStats.openingBal > 0) {
        udharBody.push(['Opening Bal', '-', `Rs. ${ushinaStats.openingBal.toLocaleString('en-IN')}`, 'Previous Udhar Carryforward']);
      }
      displayedUdharEntries.forEach((u, i) => {
        udharBody.push([i + 1, formatDateDDMMYYYY(u.date) || u.date, `Rs. ${parseFloat(u.amount || 0).toLocaleString('en-IN')}`, u.description || '-']);
      });
      if (udharBody.length === 0) udharBody.push(['-', '-', 'Rs. 0', 'No Upad / Udhar entries']);
      udharBody.push(['TOTAL UDHAR / UPAD', '', `Rs. ${ushinaStats.totalUdhar.toLocaleString('en-IN')}`, '']);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(4, 120, 87);
      doc.text('JAMA (CREDIT / RECEIVED):', 14, 28);
      autoTable(doc, {
        startY: 30,
        head: [['#', 'DATE', 'AMOUNT (Rs.)', 'REMARKS']],
        body: jamaBody,
        theme: 'grid',
        headStyles: { fillColor: [30, 30, 36], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 },
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak' }
      });

      const nextY = doc.lastAutoTable.finalY + 8;
      doc.setTextColor(190, 18, 60);
      doc.text('UDHAR / UPAD (DEBIT / ADVANCE):', 14, nextY);
      autoTable(doc, {
        startY: nextY + 2,
        head: [['#', 'DATE', 'AMOUNT (Rs.)', 'DESCRIPTION']],
        body: udharBody,
        theme: 'grid',
        headStyles: { fillColor: [30, 30, 36], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 },
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak' }
      });

      const finalY = doc.lastAutoTable.finalY + 10;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      if (ushinaStats.netBalance >= 0) {
        doc.setTextColor(4, 120, 87);
        doc.text(`NET CREDIT BALANCE (CHUKTI RAKAM): Rs. ${ushinaStats.netBalance.toLocaleString('en-IN')}`, 14, finalY);
      } else {
        doc.setTextColor(190, 18, 60);
        doc.text(`NET DEBIT BALANCE (BAKI UDHAR): Rs. ${Math.abs(ushinaStats.netBalance).toLocaleString('en-IN')}`, 14, finalY);
      }

      doc.save(`STAFF_HISAB_${selectedUshina.name.replace(/\s+/g, '_')}.pdf`);
      showToast(`Generated Statement PDF for ${selectedUshina.name}!`, 'success');
    } catch (err) {
      showToast('Error printing statement: ' + err.message, 'error');
    }
  };

  const handlePrintExpensePDF = () => {
    if (!selectedExpenseCat) return;
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();

      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(stationProfile?.fuelStationName || 'SHITAL PETROL PUMP', pageWidth / 2, 12, { align: 'center' });

      doc.setFontSize(11);
      doc.text(`DAILY PUMP EXPENSE REGISTER — ${selectedExpenseCat.name.toUpperCase()}`, pageWidth / 2, 18, { align: 'center' });

      const expBody = displayedExpenseEntries.map((e, i) => [
        i + 1,
        formatDateDDMMYYYY(e.date) || e.date,
        `Rs. ${parseFloat(e.amount || 0).toLocaleString('en-IN')}`,
        e.description || '-',
        e.paymentMode || 'Cash'
      ]);
      expBody.push(['TOTAL EXPENSES', '', `Rs. ${expenseCatStats.totalAmount.toLocaleString('en-IN')}`, '', '']);

      autoTable(doc, {
        startY: 25,
        head: [['#', 'DATE', 'AMOUNT (Rs.)', 'DESCRIPTION / REASON', 'PAYMENT MODE']],
        body: expBody,
        theme: 'grid',
        headStyles: { fillColor: [190, 18, 60], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
        styles: { fontSize: 8 }
      });

      doc.save(`DAILY_EXPENSE_${selectedExpenseCat.name.replace(/\s+/g, '_')}.pdf`);
      showToast(`Generated Expense PDF for ${selectedExpenseCat.name}!`, 'success');
    } catch (err) {
      showToast('Error printing expense PDF: ' + err.message, 'error');
    }
  };

  if (loading) return <div className="p-8 text-center text-sm font-semibold text-slate-700">Loading Other Accounts...</div>;

  return (
    <div className="p-4 space-y-3.5 animate-fadeIn bg-[#E0F2FE]/45 min-h-screen select-text font-sans text-slate-900">
      {/* Top Header Bar */}
      <div className="card-header-dark bg-[#0B2545] p-3 rounded-2xl border border-[#163A63] shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-white">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-[#10325C] text-[#38BDF8] border border-[#1E4B80]">
            <Receipt className="w-4 h-4" />
          </div>
          <div>
            <h1 className="font-bold text-xs text-white flex items-center gap-2 tracking-wide">
              <span>Other Accounts (Vividh Khata Workspace)</span>
            </h1>
            <p className="text-[11px] text-[#BAE6FD] font-medium">
              Dual Jama-Udhar Staff Hisab & Daily Pump Direct Expense Registers
            </p>
          </div>
        </div>
      </div>

      {/* TOP SUB-TABS SWITCHER BAR */}
      <div className="flex items-center gap-2 border-b border-sky-200 pb-2.5">
        <button type="button"
          onClick={() => setActiveSubTab('ushina')}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${activeSubTab === 'ushina'
            ? 'bg-sky-50 text-[#0369A1] border border-sky-200 border-l-4 border-l-[#0284C7] shadow-xs'
            : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
        >
          <span>🤝 Staff Hisab (Dual Jama-Udhar)</span>
          <span className="text-[10px] bg-white text-[#0369A1] font-mono font-bold px-1.5 py-0.5 rounded border border-sky-200">
            {Array.isArray(staffRoster) ? staffRoster.length : 0}
          </span>
        </button>

        <button type="button"
          onClick={() => setActiveSubTab('expenses')}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${activeSubTab === 'expenses'
            ? 'bg-sky-50 text-[#0369A1] border border-sky-200 border-l-4 border-l-[#0284C7] shadow-xs'
            : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
        >
          <span>💸 Daily Pump Expenses (Kharach Khata)</span>
          <span className="text-[10px] bg-white text-rose-700 font-mono font-bold px-1.5 py-0.5 rounded border border-rose-200">
            {expenseCategories.length}
          </span>
        </button>

        <button type="button"
          onClick={() => setActiveSubTab('other_expenses')}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${activeSubTab === 'other_expenses'
            ? 'bg-sky-50 text-[#0369A1] border border-sky-200 border-l-4 border-l-[#0284C7] shadow-xs'
            : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
        >
          <span>📑 Other Expenses</span>
          <span className="text-[10px] bg-white text-indigo-700 font-mono font-bold px-1.5 py-0.5 rounded border border-indigo-200">
            {effectiveOtherExpenses.length}
          </span>
        </button>

        <button type="button"
          onClick={() => setActiveSubTab('other_income')}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${activeSubTab === 'other_income'
            ? 'bg-sky-50 text-[#0369A1] border border-sky-200 border-l-4 border-l-[#0284C7] shadow-xs'
            : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
        >
          <span>💰 Other Income</span>
          <span className="text-[10px] bg-white text-emerald-700 font-mono font-bold px-1.5 py-0.5 rounded border border-emerald-200">
            {effectiveOtherIncome.length}
          </span>
        </button>

        <button type="button"
          onClick={() => setActiveSubTab('testings')}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${activeSubTab === 'testings'
            ? 'bg-sky-50 text-[#0369A1] border border-sky-200 border-l-4 border-l-[#0284C7] shadow-xs'
            : 'text-slate-700 hover:text-slate-900 hover:bg-white'
            }`}
        >
          <span>🧪 Testings</span>
          <span className="text-[10px] bg-white text-[#0369A1] font-mono font-bold px-1.5 py-0.5 rounded border border-sky-200">
            {effectiveTestings.length}
          </span>
        </button>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: STAFF HISAB (DUAL JAMA-UDHAR WORKSPACE) */}
      {/* ========================================================================= */}
      {activeSubTab === 'ushina' && (
        <div className="flex flex-col lg:flex-row gap-4 min-h-[calc(100vh-220px)]">
          {/* 🗂️ LEFT PANEL: STAFF DIRECTORY (~32% Width) */}
          <div className="lg:w-[32%] shrink-0 flex flex-col bg-white rounded-2xl border border-slate-200 shadow-sm p-3.5 space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-xs text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                  <span>🤝 STAFF DIRECTORY</span>
                </span>
                <button type="button"
                  onClick={() => setShowNewAccountModal(true)}
                  className="bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white font-bold text-[11px] px-2.5 py-1 rounded-xl transition-all flex items-center gap-1 cursor-pointer shadow-xs"
                >
                  <Plus className="w-3 h-3" />
                  <span>+ Add Staff</span>
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={ushinaSearch}
                  onChange={(e) => setUshinaSearch(e.target.value)}
                  placeholder="Search staff member name or phone..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-blue-500 focus:bg-white transition-all"
                />
              </div>
            </div>

            {/* Staff Roster List */}
            <div className="flex-1 overflow-y-auto space-y-2 pr-1 max-h-[580px]">
              {effectiveUshinaAccounts.length === 0 ? (
                <div className="p-8 text-center text-xs font-semibold text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                  No staff members added yet. Click <strong className="text-[#0284C7] font-bold cursor-pointer hover:underline" onClick={() => setShowNewAccountModal(true)}>'+ Add Staff'</strong> to add one.
                </div>
              ) : filteredUshinaAccounts.length === 0 ? (
                <div className="p-6 text-center text-xs font-mono text-slate-400">
                  No staff members match search "{ushinaSearch}".
                </div>
              ) : (
                filteredUshinaAccounts.map((acc) => {
                  const isSelected = selectedUshina?.id === acc.id;
                  const jList = filterEntriesByDate(acc.jamaEntries, ushinaDateFilter);
                  const uList = filterEntriesByDate(acc.udharEntries, ushinaDateFilter);
                  const jTotal = jList.reduce((s, j) => s + (parseFloat(j.amount) || 0), 0);
                  const uTotal = (ushinaDateFilter ? 0 : (parseFloat(acc.openingBalance) || 0)) + uList.reduce((s, u) => s + (parseFloat(u.amount) || 0), 0);
                  const bal = jTotal - uTotal;

                  return (
                    <div
                      key={acc.id}
                      onClick={() => setSelectedUshinaId(acc.id)}
                      className={`p-3 rounded-xl border transition-all cursor-pointer select-none space-y-2 ${isSelected
                        ? 'border-2 border-blue-500 bg-blue-50/40 shadow-xs ring-1 ring-blue-500'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                        }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5 overflow-hidden">
                          <h4 className="font-extrabold text-xs text-slate-900 truncate">
                            {acc.name}
                          </h4>
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-semibold">
                            <Tag className="w-3 h-3 text-slate-400" />
                            <span>{acc.role || acc.category || 'Staff'}</span>
                            {acc.isLegacyAccount && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9px] font-bold">
                                Legacy
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className={`font-mono font-black text-xs px-2 py-0.5 rounded-full border ${bal >= 0
                            ? 'bg-emerald-100/80 text-emerald-900 border-emerald-300'
                            : 'bg-rose-100/80 text-rose-900 border-rose-300'
                            }`}>
                            ₹ {Math.abs(bal).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                            <span className="text-[9px] ml-0.5">{bal >= 0 ? 'Cr' : 'Dr'}</span>
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteUshinaAccount(acc, e)}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            title="Delete Staff Account"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* ⚖️ RIGHT PANEL: STAFF HISAB JAMA - UDHAR LEDGER WORKSPACE */}
          {selectedUshina && effectiveUshinaAccounts.length > 0 ? (
            <div className="flex-1 flex flex-col bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4 min-w-0">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-black text-slate-900">{selectedUshina.name}</h2>
                    <span className="text-xs font-bold text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                      {selectedUshina.role || selectedUshina.category || 'Staff'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-semibold flex items-center gap-2 mt-0.5">
                    {selectedUshina.phone && (
                      <>
                        <span>Contact: <strong className="text-slate-800 font-mono">{selectedUshina.phone}</strong></span>
                        <span className="text-slate-300">|</span>
                      </>
                    )}
                    <span>Opening Bal: <strong className="text-slate-800 font-mono">₹ {(selectedUshina.openingBalance || 0).toLocaleString('en-IN')}</strong></span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    <input
                      type="date"
                      value={ushinaDateFilter}
                      onChange={(e) => setUshinaDateFilter(e.target.value)}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-[#0284C7] focus:bg-white transition-all"
                      title="Filter Staff Hisab by Date"
                    />
                    {ushinaDateFilter ? (
                      <>
                        <span className="text-[11px] font-mono font-bold text-[#0369A1] bg-sky-50 border border-sky-200 px-2 py-1 rounded-lg">
                          {formatDateDDMMYYYY(ushinaDateFilter)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setUshinaDateFilter('')}
                          className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer"
                          title="Show All Dates"
                        >
                          All Dates
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] font-semibold text-slate-500 px-1.5">All Dates</span>
                    )}
                  </div>

                  <button type="button"
                    onClick={handlePrintUshinaPDF}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-300 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-all active:scale-95 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-slate-600" />
                    <span>Print Statement</span>
                  </button>
                </div>
              </div>

              {/* 3 Summary Badges */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1">
                  <div className="text-[11px] font-extrabold text-emerald-800 uppercase tracking-wider">
                    🟢 TOTAL JAMA (CREDIT)
                  </div>
                  <div className="font-mono text-lg font-black text-emerald-950">
                    ₹ {ushinaStats.totalJama.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 space-y-1">
                  <div className="text-[11px] font-extrabold text-rose-800 uppercase tracking-wider">
                    🔴 TOTAL UDHAAR / UPAD (DEBIT)
                  </div>
                  <div className="font-mono text-lg font-black text-rose-950">
                    ₹ {ushinaStats.totalUdhar.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </div>
                </div>

                <div className={`p-3 rounded-2xl border-2 space-y-1 ${ushinaStats.netBalance >= 0 ? 'bg-emerald-100/60 border-emerald-400 text-emerald-950' : 'bg-rose-100/60 border-rose-400 text-rose-950'
                  }`}>
                  <div className="text-[11px] font-black uppercase tracking-wider">
                    ⚖️ NET BALANCE
                  </div>
                  <div className="font-mono text-xl font-black">
                    ₹ {Math.abs(ushinaStats.netBalance).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </div>
                </div>
              </div>

              {/* 2-Column Split Table */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 flex-1 min-h-0">
                {/* Jama Side */}
                <div className="bg-emerald-50/20 border border-emerald-200/80 rounded-2xl p-3 space-y-2.5 flex flex-col">
                  <div className="flex items-center justify-between bg-emerald-100/80 p-2.5 rounded-xl border border-emerald-200">
                    <span className="font-extrabold text-xs text-emerald-950 uppercase tracking-wide">
                      🟢 JAMA (CREDIT / RECEIVED)
                    </span>
                    <button type="button"
                      onClick={() => { setEntryDate(selectedDate || getYesterdayISO()); setEntryAmount(''); setEntryRemarks(''); setShowJamaModal(true); }}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3 py-1 rounded-lg transition-all cursor-pointer"
                    >
                      + Add Jama
                    </button>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-emerald-200 bg-white flex-1 min-h-[200px]">
                    <table className="w-full text-left border-collapse font-sans text-xs">
                      <thead>
                        <tr className="bg-emerald-100/90 text-emerald-950 text-[11px] font-extrabold uppercase border-b border-emerald-200">
                          <th className="p-2 border-r border-emerald-200 w-8 text-center font-mono">#</th>
                          <th className="p-2 border-r border-emerald-200 w-24">DATE</th>
                          <th className="p-2 border-r border-emerald-200 text-right w-24 font-mono">AMOUNT (₹)</th>
                          <th className="p-2 border-r border-emerald-200">REMARKS</th>
                          <th className="p-2 text-center w-10">ACT</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-emerald-100 font-semibold select-text">
                        {displayedJamaEntries.length === 0 ? (
                          <tr><td colSpan="5" className="p-6 text-center text-emerald-500 font-mono text-xs">{ushinaDateFilter ? `No Jama entries on ${formatDateDDMMYYYY(ushinaDateFilter)}` : 'No Jama entries recorded'}</td></tr>
                        ) : (
                          displayedJamaEntries.map((j, idx) => (
                            <tr key={j.id || idx} className="hover:bg-emerald-50/50">
                              <td className="p-2 text-center font-mono font-bold text-emerald-800 border-r border-emerald-100">{idx + 1}</td>
                              <td className="p-2 font-mono font-bold text-slate-700 border-r border-emerald-100">
                                {formatDateDDMMYYYY(j.date)}
                                {j.isLive && <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">LIVE</span>}
                              </td>
                              <td className="p-2 text-right font-mono font-extrabold text-emerald-950 border-r border-emerald-100">₹ {parseFloat(j.amount || 0).toLocaleString('en-IN')}</td>
                              <td className="p-2 text-slate-800 font-medium border-r border-emerald-100">{j.remarks}</td>
                              <td className="p-2 text-center">
                                <button type="button" onClick={() => handleDeleteJama(j.id)} className="p-1 text-rose-400 hover:text-rose-700"><Trash2 className="w-3.5 h-3.5" /></button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Udhar / Upad Side */}
                <div className="bg-rose-50/20 border border-rose-200/80 rounded-2xl p-3 space-y-2.5 flex flex-col">
                  <div className="flex items-center justify-between bg-rose-100/80 p-2.5 rounded-xl border border-rose-200">
                    <span className="font-extrabold text-xs text-rose-950 uppercase tracking-wide">
                      🔴 UDHAR / UPAD (DEBIT / ADVANCE)
                    </span>
                    <button type="button"
                      onClick={() => { setEntryDate(selectedDate || getYesterdayISO()); setEntryAmount(''); setEntryRemarks(''); setShowUdharModal(true); }}
                      className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs px-3 py-1 rounded-lg transition-all cursor-pointer"
                    >
                      + Add Udhar
                    </button>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-rose-200 bg-white flex-1 min-h-[200px]">
                    <table className="w-full text-left border-collapse font-sans text-xs">
                      <thead>
                        <tr className="bg-rose-100/90 text-rose-950 text-[11px] font-extrabold uppercase border-b border-rose-200">
                          <th className="p-2 border-r border-rose-200 w-8 text-center font-mono">#</th>
                          <th className="p-2 border-r border-rose-200 w-24">DATE</th>
                          <th className="p-2 border-r border-rose-200 text-right w-24 font-mono">AMOUNT (₹)</th>
                          <th className="p-2 border-r border-rose-200">DESCRIPTION</th>
                          <th className="p-2 text-center w-10">ACT</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rose-100 font-semibold select-text">
                        {ushinaStats.openingBal > 0 && (
                          <tr className="bg-amber-50/60 font-bold border-b border-rose-200">
                            <td className="p-1.5 text-center font-mono text-amber-800 border-r border-rose-200">★</td>
                            <td className="p-1.5 border-r border-rose-200 font-mono text-slate-700">Opening Bal</td>
                            <td className="p-1.5 border-r border-rose-200 text-right font-mono font-black text-rose-800">₹ {ushinaStats.openingBal.toLocaleString('en-IN')}</td>
                            <td className="p-1.5 border-r border-rose-200 text-slate-600 text-xs italic">Previous Carryforward</td>
                            <td className="p-1.5 text-center text-slate-400">—</td>
                          </tr>
                        )}
                        {displayedUdharEntries.length === 0 && ushinaStats.openingBal === 0 ? (
                          <tr><td colSpan="5" className="p-6 text-center text-rose-400 font-mono text-xs">{ushinaDateFilter ? `No Upad / Udhar entries on ${formatDateDDMMYYYY(ushinaDateFilter)}` : 'No Upad / Udhar entries recorded'}</td></tr>
                        ) : (
                          displayedUdharEntries.map((u, idx) => (
                            <tr key={u.id || idx} className="hover:bg-rose-50/50">
                              <td className="p-2 text-center font-mono font-bold text-rose-800 border-r border-rose-100">{idx + 1}</td>
                              <td className="p-2 font-mono font-bold text-slate-700 border-r border-rose-100">
                                {formatDateDDMMYYYY(u.date)}
                                {u.isLive && <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">LIVE</span>}
                              </td>
                              <td className="p-2 text-right font-mono font-extrabold text-rose-950 border-r border-rose-100">₹ {parseFloat(u.amount || 0).toLocaleString('en-IN')}</td>
                              <td className="p-2 text-slate-800 font-medium border-r border-rose-100">{u.description}</td>
                              <td className="p-2 text-center">
                                <button type="button" onClick={() => handleDeleteUdhar(u.id)} className="p-1 text-rose-400 hover:text-rose-700"><Trash2 className="w-3.5 h-3.5" /></button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 bg-white rounded-2xl border border-slate-200 flex flex-col items-center justify-center p-8 text-center text-slate-500 shadow-sm min-h-[400px]">
              <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center mb-3 text-slate-400 border border-slate-200">
                <Receipt className="w-8 h-8" />
              </div>
              <h3 className="text-sm font-bold text-slate-700">No Staff Member Selected</h3>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Select a staff member or click '+ Add Staff' to view dual Jama-Udhar ledger.
              </p>
              <button
                type="button"
                onClick={() => setShowNewAccountModal(true)}
                className="mt-4 bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white font-bold text-xs px-3.5 py-1.5 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Add Staff</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: DAILY PUMP EXPENSES (SINGLE-SIDED EXPENSE WORKSPACE) */}
      {/* ========================================================================= */}
      {activeSubTab === 'expenses' && (
        <div className="flex flex-col lg:flex-row gap-4 min-h-[calc(100vh-220px)]">
          {/* 🗂️ LEFT PANEL: EXPENSE CATEGORIES DIRECTORY (~32% Width) */}
          <div className="lg:w-[32%] shrink-0 flex flex-col bg-white rounded-2xl border border-slate-200 shadow-sm p-3.5 space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-xs text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                  <span>💸 EXPENSE CATEGORIES</span>
                </span>
                <button type="button"
                  onClick={() => setShowNewExpenseCatModal(true)}
                  className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] px-2.5 py-1 rounded-lg transition-all flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>+ New Category</span>
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={expenseSearch}
                  onChange={(e) => setExpenseSearch(e.target.value)}
                  placeholder="Search expense category..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-rose-500 focus:bg-white transition-all"
                />
              </div>
            </div>

            {/* Expense Categories Roster List */}
            <div className="flex-1 overflow-y-auto space-y-2 pr-1 max-h-[580px]">
              {expenseCategories.length === 0 ? (
                <div className="p-8 text-center text-xs font-semibold text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                  No expense categories found. Click <strong className="text-rose-600 font-bold cursor-pointer hover:underline" onClick={() => setShowNewExpenseCatModal(true)}>'+ New Category'</strong> to add one.
                </div>
              ) : filteredExpenseCategories.length === 0 ? (
                <div className="p-6 text-center text-xs font-mono text-slate-400">
                  No expense categories match search "{expenseSearch}".
                </div>
              ) : (
                filteredExpenseCategories.map((cat) => {
                  const isSelected = selectedExpenseCat?.id === cat.id;
                  const catTotal = filterEntriesByDate(cat.entries, expenseDateFilter).reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);

                  return (
                    <div
                      key={cat.id}
                      onClick={() => setSelectedExpenseCatId(cat.id)}
                      className={`p-3 rounded-xl border transition-all cursor-pointer select-none space-y-2 ${isSelected
                        ? 'border-2 border-rose-500 bg-rose-50/40 shadow-xs ring-1 ring-rose-500'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                        }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5 overflow-hidden">
                          <h4 className="font-extrabold text-xs text-slate-900 truncate">
                            {cat.name}
                          </h4>
                          <div className="flex items-center gap-1 text-[10px] text-slate-500 font-semibold">
                            <Tag className="w-3 h-3 text-slate-400" />
                            <span>{cat.category}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono font-black text-xs px-2 py-0.5 rounded-full border bg-rose-100/80 text-rose-950 border-rose-300">
                            ₹ {catTotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteExpenseCategory(cat.id, e)}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            title="Delete Category"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 🔴 RIGHT PANEL: SINGLE-SIDED EXPENSE REGISTER WORKSPACE (Flex-1) */}
          {selectedExpenseCat && expenseCategories.length > 0 ? (
            <div className="flex-1 flex flex-col bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4 min-w-0">

              {/* Expense Category Top Header Bar */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-black text-slate-900">{selectedExpenseCat.name}</h2>
                    <span className="text-xs font-bold text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                      {selectedExpenseCat.category}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-semibold mt-0.5">
                    Direct Pump Daily Expense Register (Single-Sided Kharach Khata)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    <input
                      type="date"
                      value={expenseDateFilter}
                      onChange={(e) => setExpenseDateFilter(e.target.value)}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-rose-500 focus:bg-white transition-all"
                      title="Filter Daily Expenses by Date"
                    />
                    {expenseDateFilter ? (
                      <>
                        <span className="text-[11px] font-mono font-bold text-rose-800 bg-rose-50 border border-rose-200 px-2 py-1 rounded-lg">
                          {formatDateDDMMYYYY(expenseDateFilter)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setExpenseDateFilter('')}
                          className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer"
                          title="Show All Dates"
                        >
                          All Dates
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] font-semibold text-slate-500 px-1.5">All Dates</span>
                    )}
                  </div>

                  <button type="button"
                    onClick={handlePrintExpensePDF}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-300 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-all active:scale-95 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-slate-600" />
                    <span>Print Statement</span>
                  </button>
                </div>
              </div>

              {/* 2 Top Financial Summary Badges */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 space-y-1">
                  <div className="text-[11px] font-extrabold text-rose-800 uppercase tracking-wider">
                    🔴 TOTAL EXPENSE AMOUNT
                  </div>
                  <div className="font-mono text-2xl font-black text-rose-950">
                    ₹ {expenseCatStats.totalAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">
                    📝 TOTAL ENTRIES
                  </div>
                  <div className="font-mono text-2xl font-black text-slate-900">
                    {expenseCatStats.count} Recorded Logs
                  </div>
                </div>
              </div>

              {/* Full-Width Single Expense Table */}
              <div className="bg-rose-50/20 border border-rose-200/80 rounded-2xl p-3.5 space-y-3 flex-1 flex flex-col min-h-0">
                <div className="flex items-center justify-between bg-rose-100/80 p-2.5 rounded-xl border border-rose-200 shrink-0">
                  <div className="flex items-center gap-2">
                    <ArrowUpRight className="w-4 h-4 text-rose-700" />
                    <h4 className="font-extrabold text-xs text-rose-950 uppercase tracking-wide">
                      🔴 EXPENSE LOG / KHARACH REGISTER — <span className="text-slate-700 font-normal">{selectedExpenseCat.name}</span>
                    </h4>
                  </div>

                  <button type="button"
                    onClick={() => {
                      setEntryDate(selectedDate || getYesterdayISO());
                      setEntryAmount('');
                      setEntryRemarks('');
                      setEntryPaymentMode('Cash');
                      setShowAddExpenseModal(true);
                    }}
                    className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs px-3.5 py-1.5 rounded-xl shadow-xs transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>+ Add Expense</span>
                  </button>
                </div>

                <div className="overflow-x-auto rounded-xl border border-rose-200 shadow-2xs bg-white flex-1 min-h-[260px]">
                  <table className="w-full text-left border-collapse font-sans text-xs">
                    <thead>
                      <tr className="bg-rose-100/90 text-rose-950 text-[11px] font-extrabold uppercase tracking-wider border-b border-rose-200">
                        <th className="p-2.5 border-r border-rose-200 w-10 text-center font-mono">#</th>
                        <th className="p-2.5 border-r border-rose-200 w-32">DATE</th>
                        <th className="p-2.5 border-r border-rose-200 text-right w-36 font-mono">AMOUNT (₹)</th>
                        <th className="p-2.5 border-r border-rose-200">DESCRIPTION / REASON</th>
                        <th className="p-2.5 border-r border-rose-200 w-32 text-center">PAYMENT MODE</th>
                        <th className="p-2.5 text-center w-12">ACT</th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-rose-100 font-semibold select-text">
                      {displayedExpenseEntries.length === 0 ? (
                        <tr>
                          <td colSpan="6" className="p-8 text-center text-rose-400 font-mono text-xs">
                            {expenseDateFilter
                              ? `No expenses recorded for ${selectedExpenseCat.name} on ${formatDateDDMMYYYY(expenseDateFilter)}.`
                              : <>No expenses recorded for {selectedExpenseCat.name}. Click <strong>&quot;+ Add Expense&quot;</strong> to log an expense.</>}
                          </td>
                        </tr>
                      ) : (
                        displayedExpenseEntries.map((e, idx) => (
                          <tr key={e.id || idx} className="hover:bg-rose-50/50 transition-colors">
                            <td className="p-2.5 text-center bg-rose-50/40 font-mono font-extrabold text-rose-800 border-r border-rose-200">
                              {idx + 1}
                            </td>
                            <td className="p-2.5 font-mono font-bold text-slate-700 border-r border-rose-200">
                              {formatDateDDMMYYYY(e.date)}
                              {e.isLive && <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">LIVE</span>}
                            </td>
                            <td className="p-2.5 text-right font-mono font-extrabold text-rose-950 border-r border-rose-200 bg-rose-50/30">
                              ₹ {parseFloat(e.amount || 0).toLocaleString('en-IN')}
                            </td>
                            <td className="p-2.5 text-slate-900 font-medium border-r border-rose-200">
                              {e.description}
                            </td>
                            <td className="p-2.5 text-center border-r border-rose-200 font-mono font-bold text-xs text-slate-700">
                              <span className="bg-slate-100 border border-slate-300 px-2 py-0.5 rounded-full">
                                {e.paymentMode || 'Cash'}
                              </span>
                            </td>
                            <td className="p-2.5 text-center">
                              <button type="button"
                                onClick={() => handleDeleteExpenseEntry(e.id)}
                                className="p-1 rounded text-rose-400 hover:text-rose-700 hover:bg-rose-100 transition-colors"
                                title="Delete Expense Entry"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>

                    <tfoot className="bg-rose-100/90 border-t-2 border-rose-300 font-mono text-xs select-text">
                      <tr>
                        <td colSpan="2" className="p-2.5 text-right font-black text-rose-950 uppercase font-sans border-r border-rose-300">
                          TOTAL EXPENSES:
                        </td>
                        <td className="p-2.5 text-right font-black text-rose-950 text-sm bg-rose-200/70 border-r border-rose-300">
                          ₹ {expenseCatStats.totalAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                        </td>
                        <td colSpan="3" className="p-2.5"></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 bg-white rounded-2xl border border-slate-200 flex flex-col items-center justify-center p-8 text-center text-slate-500 shadow-sm min-h-[400px]">
              <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center mb-3 text-slate-400 border border-slate-200">
                <Receipt className="w-8 h-8" />
              </div>
              <h3 className="text-sm font-bold text-slate-700">No Category Selected</h3>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Select an expense category or click '+ New Category' to view expense register.
              </p>
              <button
                type="button"
                onClick={() => setShowNewExpenseCatModal(true)}
                className="mt-4 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs px-3.5 py-1.5 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ New Category</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: OTHER EXPENSES REGISTER WORKSPACE */}
      {/* ========================================================================= */}
      {activeSubTab === 'other_expenses' && (
        <div className="flex flex-col bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4 min-h-[calc(100vh-220px)] animate-fadeIn">
          {/* Header Bar */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-purple-600" />
                <h2 className="text-base font-black text-slate-900">Other Expenses Register</h2>
                <span className="text-xs font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-md">
                  General Station Kharch
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium mt-0.5">
                Miscellaneous, ad-hoc, and non-categorized pump operational expenses
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-stretch sm:self-auto">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={otherExpSearch}
                  onChange={(e) => setOtherExpSearch(e.target.value)}
                  placeholder="Search remarks, date, amount..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-purple-500 focus:bg-white transition-all"
                />
              </div>

              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={otherExpDateFilter}
                  onChange={(e) => setOtherExpDateFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-purple-500 focus:bg-white transition-all"
                  title="Filter Other Expenses by Date"
                />
                {otherExpDateFilter ? (
                  <>
                    <span className="text-[11px] font-mono font-bold text-purple-800 bg-purple-50 border border-purple-200 px-2 py-1 rounded-lg">
                      {formatDateDDMMYYYY(otherExpDateFilter)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOtherExpDateFilter('')}
                      className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer"
                      title="Show All Dates"
                    >
                      All Dates
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] font-semibold text-slate-500 px-1.5">All Dates</span>
                )}
              </div>

              <button
                type="button"
                onClick={handlePrintOtherExpensesPDF}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold text-xs px-3 py-2 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Print Other Expenses Register PDF"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600" />
                <span className="hidden md:inline">Print PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOtherExpDate(selectedDate || getYesterdayISO());
                  setOtherExpAmount('');
                  setOtherExpRemarks('');
                  setShowOtherExpModal(true);
                }}
                className="bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs px-3.5 py-2 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Add Expense</span>
              </button>
            </div>
          </div>

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-purple-50/70 border border-purple-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-purple-900">
                TOTAL OTHER EXPENSES
              </span>
              <div className="text-xl font-mono font-black text-purple-950 mt-1">
                ₹ {otherExpensesStats.totalAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                ACTIVE SHIFT ({selectedDate ? formatDateDDMMYYYY(selectedDate) : 'Today'})
              </span>
              <div className="text-xl font-mono font-black text-slate-800 mt-1">
                ₹ {otherExpensesStats.currentShiftTotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                TOTAL ENTRIES
              </span>
              <div className="text-xl font-mono font-black text-slate-800 mt-1">
                {otherExpensesStats.count} <span className="text-xs font-sans font-medium text-slate-500">records</span>
              </div>
            </div>
          </div>

          {/* Data Table */}
          <div className="flex-1 overflow-x-auto rounded-xl border border-slate-200 bg-white min-h-[350px]">
            <table className="w-full text-left border-collapse font-sans text-xs">
              <thead>
                <tr className="bg-purple-100/80 text-purple-950 text-[11px] font-extrabold uppercase border-b border-purple-200">
                  <th className="p-2.5 border-r border-purple-200 w-12 text-center font-mono">#</th>
                  <th className="p-2.5 border-r border-purple-200 w-36">DATE</th>
                  <th className="p-2.5 border-r border-purple-200">REMARKS / DESCRIPTION</th>
                  <th className="p-2.5 border-r border-purple-200 text-right w-36 font-mono">AMOUNT (₹)</th>
                  <th className="p-2.5 text-center w-16">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-semibold select-text">
                {filteredOtherExpenses.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="p-12 text-center text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <FileText className="w-8 h-8 text-slate-300" />
                        <p className="text-xs font-semibold text-slate-500">
                          {otherExpSearch ? `No other expenses matching "${otherExpSearch}"` : 'No other expenses recorded yet.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setOtherExpDate(selectedDate || getYesterdayISO());
                            setOtherExpAmount('');
                            setOtherExpRemarks('');
                            setShowOtherExpModal(true);
                          }}
                          className="mt-2 text-xs font-bold text-purple-600 hover:text-purple-700 underline cursor-pointer"
                        >
                          + Record First Expense
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredOtherExpenses.map((e, idx) => (
                    <tr key={e.id || idx} className="hover:bg-purple-50/40 transition-colors">
                      <td className="p-2.5 text-center font-mono font-bold text-purple-900 border-r border-slate-100">
                        {idx + 1}
                      </td>
                      <td className="p-2.5 font-mono font-bold text-slate-700 border-r border-slate-100 whitespace-nowrap">
                        {formatDateDDMMYYYY(e.date)}
                        {e.isLive && (
                          <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 border border-purple-200">
                            LIVE
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 text-slate-900 font-medium border-r border-slate-100">
                        {e.remarks || e.description || '-'}
                      </td>
                      <td className="p-2.5 text-right font-mono font-black text-rose-700 text-xs sm:text-sm border-r border-slate-100">
                        ₹ {parseFloat(e.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="p-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteOtherExpense(e.id)}
                          className="p-1 rounded text-rose-400 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                          title="Delete Expense Entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              <tfoot className="bg-purple-100/90 border-t-2 border-purple-300 font-mono text-xs select-text">
                <tr>
                  <td colSpan="3" className="p-2.5 text-right font-black text-purple-950 uppercase font-sans border-r border-purple-300">
                    TOTAL OTHER EXPENSES:
                  </td>
                  <td className="p-2.5 text-right font-black text-purple-950 text-sm bg-purple-200/70 border-r border-purple-300">
                    ₹ {otherExpensesStats.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </td>
                  <td className="p-2.5"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 1: ADD STAFF PROFILE (SYNCS DIRECTLY WITH STAFF ATTENDANCE & STAFF HISAB) */}
      {showNewAccountModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn select-text">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-5 h-5 text-[#0284C7]" />
                <h3 className="text-base font-extrabold text-slate-900">Add Staff to Staff Hisab & Attendance</h3>
              </div>
              <button type="button" onClick={() => setShowNewAccountModal(false)} className="text-slate-400 hover:text-slate-600 text-lg font-bold">✕</button>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); handleCreateUshinaAccount(e); }} className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Staff Member Name *</label>
                <input
                  type="text" required placeholder="e.g. Akash Safaikamdar, Rajesh Bhai"
                  value={newAccount.name} onChange={(e) => setNewAccount({ ...newAccount, name: e.target.value })}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-semibold focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Role / Designation</label>
                  <input
                    type="text" placeholder="e.g. Attendant, Cashier"
                    value={newAccount.role} onChange={(e) => setNewAccount({ ...newAccount, role: e.target.value })}
                    className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-bold focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Assigned Shift</label>
                  <select
                    value={newAccount.shift} onChange={(e) => setNewAccount({ ...newAccount, shift: e.target.value })}
                    className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-bold focus:border-blue-500"
                  >
                    <option value="Day Shift">Day Shift</option>
                    <option value="Night Shift">Night Shift</option>
                    <option value="Both Shifts">Both Shifts</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Phone / Mobile Number</label>
                  <input
                    type="tel" maxLength={10} placeholder="e.g. 9876543210"
                    value={newAccount.phone} onChange={(e) => setNewAccount({ ...newAccount, phone: e.target.value.replace(/\D/g, '') })}
                    className="w-full bg-white text-slate-900 font-mono border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-semibold focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Daily Wage Rate (₹)</label>
                  <input
                    type="number" placeholder="0"
                    value={newAccount.dailyRate} onChange={(e) => setNewAccount({ ...newAccount, dailyRate: e.target.value })}
                    className="w-full bg-white text-slate-900 font-mono border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-bold text-right focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Opening Balance (₹) [Udhar Carryforward]</label>
                <input
                  type="number" placeholder="0.00"
                  value={newAccount.openingBalance || ''} onChange={(e) => setNewAccount({ ...newAccount, openingBalance: parseFloat(e.target.value) || 0 })}
                  className="w-full bg-white text-slate-900 font-mono border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-bold text-right focus:border-blue-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowNewAccountModal(false)} className="px-4 py-2 rounded-xl bg-slate-100 border border-slate-300 text-slate-700 font-bold hover:bg-slate-200">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white font-bold shadow-md cursor-pointer">+ Add Staff</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: CREATE NEW EXPENSE CATEGORY */}
      {showNewExpenseCatModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn select-text">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-5 h-5 text-rose-600" />
                <h3 className="text-base font-extrabold text-slate-900">Add New Expense Category</h3>
              </div>
              <button type="button" onClick={() => setShowNewExpenseCatModal(false)} className="text-slate-400 hover:text-slate-600 text-lg font-bold">✕</button>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); handleCreateExpenseCategory(e); }} className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Expense Title / Category Name *</label>
                <input
                  type="text" required placeholder="e.g. Tea & Refreshment, Cleaning Supplies"
                  value={newExpenseCat.name} onChange={(e) => setNewExpenseCat({ ...newExpenseCat, name: e.target.value })}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-semibold focus:border-rose-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Category Type *</label>
                <select
                  value={newExpenseCat.category} onChange={(e) => setNewExpenseCat({ ...newExpenseCat, category: e.target.value })}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-bold focus:border-rose-500"
                >
                  <option value="Daily Operations">Daily Operations</option>
                  <option value="Power & Fuel">Power & Fuel</option>
                  <option value="Utility Bills">Utility Bills</option>
                  <option value="Office Supplies">Office Supplies</option>
                  <option value="Maintenance">Maintenance</option>
                  <option value="Miscellaneous">Miscellaneous</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowNewExpenseCatModal(false)} className="px-4 py-2 rounded-xl bg-slate-100 border border-slate-300 text-slate-700 font-bold hover:bg-slate-200">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold shadow-md cursor-pointer">Add Category</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: ADD JAMA ENTRY */}
      {showJamaModal && selectedUshina && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn select-text">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <ArrowDownLeft className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-extrabold text-slate-900">Add Jama — {selectedUshina.name}</h3>
              </div>
              <button type="button" onClick={() => setShowJamaModal(false)} className="text-slate-400 hover:text-slate-600 text-lg font-bold">✕</button>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); handleAddJamaEntry(e); }} className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Date *</label>
                <input type="date" required value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className="w-full bg-white text-slate-900 font-mono border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-semibold" />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Jama Amount (₹) *</label>
                <NumericInput required step="10" value={entryAmount} onChange={(v) => setEntryAmount(v)} placeholder="0.00" className="w-full bg-white text-emerald-950 font-mono font-extrabold border border-slate-300 rounded-xl px-3.5 py-2 text-base text-right" />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Remarks / Bill / Payment Mode</label>
                <input type="text" placeholder="e.g. Cash payment cleared" value={entryRemarks} onChange={(e) => setEntryRemarks(e.target.value)} className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium" />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowJamaModal(false)} className="px-4 py-2 rounded-xl bg-slate-100 border border-slate-300 text-slate-700 font-bold hover:bg-slate-200">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md cursor-pointer">Save Jama</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: ADD UDHAR ENTRY */}
      {showUdharModal && selectedUshina && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn select-text">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <ArrowUpRight className="w-5 h-5 text-rose-600" />
                <h3 className="text-base font-extrabold text-slate-900">Add Udhar — {selectedUshina.name}</h3>
              </div>
              <button type="button" onClick={() => setShowUdharModal(false)} className="text-slate-400 hover:text-slate-600 text-lg font-bold">✕</button>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); handleAddUdharEntry(e); }} className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Date *</label>
                <input type="date" required value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className="w-full bg-white text-slate-900 font-mono border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-semibold" />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Udhar Amount (₹) *</label>
                <NumericInput required step="10" value={entryAmount} onChange={(v) => setEntryAmount(v)} placeholder="0.00" className="w-full bg-white text-rose-950 font-mono font-extrabold border border-slate-300 rounded-xl px-3.5 py-2 text-base text-right" />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Description / Reason</label>
                <input type="text" placeholder="e.g. Staff daily tea & breakfast" value={entryRemarks} onChange={(e) => setEntryRemarks(e.target.value)} className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium" />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowUdharModal(false)} className="px-4 py-2 rounded-xl bg-slate-100 border border-slate-300 text-slate-700 font-bold hover:bg-slate-200">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold shadow-md cursor-pointer">Save Udhar</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: ADD DIRECT PUMP EXPENSE ENTRY */}
      {showAddExpenseModal && selectedExpenseCat && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn select-text">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Plus className="w-5 h-5 text-rose-600" />
                <h3 className="text-base font-extrabold text-slate-900">Add Expense — {selectedExpenseCat.name}</h3>
              </div>
              <button type="button" onClick={() => setShowAddExpenseModal(false)} className="text-slate-400 hover:text-slate-600 text-lg font-bold">✕</button>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); handleAddDirectExpenseEntry(e); }} className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Expense Date *</label>
                <input type="date" required value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className="w-full bg-white text-slate-900 font-mono border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-semibold" />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Expense Amount (₹) *</label>
                <NumericInput required step="10" value={entryAmount} onChange={(v) => setEntryAmount(v)} placeholder="0.00" className="w-full bg-white text-rose-950 font-mono font-extrabold border border-slate-300 rounded-xl px-3.5 py-2 text-base text-right" />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Description / Reason *</label>
                <input type="text" required placeholder="e.g. Tea & breakfast, Generator diesel refill" value={entryRemarks} onChange={(e) => setEntryRemarks(e.target.value)} className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium" />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Payment Mode</label>
                <select value={entryPaymentMode} onChange={(e) => setEntryPaymentMode(e.target.value)} className="w-full bg-white text-slate-900 font-bold border border-slate-300 rounded-xl px-3.5 py-2 text-xs">
                  <option value="Cash">Cash</option>
                  <option value="Online UPI">Online UPI</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowAddExpenseModal(false)} className="px-4 py-2 rounded-xl bg-slate-100 border border-slate-300 text-slate-700 font-bold hover:bg-slate-200">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold shadow-md cursor-pointer">Save Expense</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* MODAL 6: ADD OTHER EXPENSE */}
      {showOtherExpModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn select-text">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-purple-600" />
                <h3 className="text-base font-extrabold text-slate-900">Record Other Expense</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowOtherExpModal(false)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddOtherExpense} className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Expense Date</label>
                <input
                  type="date"
                  value={otherExpDate}
                  onChange={(e) => setOtherExpDate(e.target.value)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium focus:border-purple-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Amount (₹) *</label>
                <NumericInput
                  placeholder="0.00"
                  value={otherExpAmount}
                  onChange={(val) => setOtherExpAmount(val)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-black font-mono focus:border-purple-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Remarks / Description *</label>
                <input
                  type="text"
                  placeholder="e.g. Nagar Palika Tax, Printer Paper, Tea for Audit Team"
                  value={otherExpRemarks}
                  onChange={(e) => setOtherExpRemarks(e.target.value)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium focus:border-purple-500 outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowOtherExpModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold shadow-md cursor-pointer"
                >
                  Save Expense
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: OTHER INCOME REGISTER WORKSPACE */}
      {/* ========================================================================= */}
      {activeSubTab === 'other_income' && (
        <div className="flex flex-col bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4 min-h-[calc(100vh-220px)] animate-fadeIn">
          {/* Header Bar */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-emerald-600" />
                <h2 className="text-base font-black text-slate-900">Other Income Register</h2>
                <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                  Station Miscellaneous Income
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium mt-0.5">
                Date-wise synced Other Income entries from Rojmel and direct receipts
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-stretch sm:self-auto">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={otherIncomeSearch}
                  onChange={(e) => setOtherIncomeSearch(e.target.value)}
                  placeholder="Search category, remarks, date..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-emerald-500 focus:bg-white transition-all"
                />
              </div>

              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={otherIncomeDateFilter}
                  onChange={(e) => setOtherIncomeDateFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-emerald-500 focus:bg-white transition-all"
                  title="Filter by Date"
                />
                {otherIncomeDateFilter && (
                  <button
                    type="button"
                    onClick={() => setOtherIncomeDateFilter('')}
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-800 px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer"
                    title="Clear date filter"
                  >
                    Clear
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handlePrintOtherIncomePDF}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold text-xs px-3 py-2 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Print Other Income Register PDF"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600" />
                <span className="hidden md:inline">Print PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOtherIncDate(selectedDate || getYesterdayISO());
                  setOtherIncCategory('Other Income');
                  setOtherIncAmount('');
                  setOtherIncRemarks('');
                  setShowOtherIncomeModal(true);
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3.5 py-2 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Add Income</span>
              </button>
            </div>
          </div>

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-900">
                TOTAL OTHER INCOME
              </span>
              <div className="text-xl font-mono font-black text-emerald-950 mt-1">
                ₹ {otherIncomeStats.totalAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                ACTIVE SHIFT ({selectedDate ? formatDateDDMMYYYY(selectedDate) : 'Today'})
              </span>
              <div className="text-xl font-mono font-black text-slate-800 mt-1">
                ₹ {otherIncomeStats.currentShiftTotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                TOTAL ENTRIES
              </span>
              <div className="text-xl font-mono font-black text-slate-800 mt-1">
                {otherIncomeStats.count} <span className="text-xs font-sans font-medium text-slate-500">records</span>
              </div>
            </div>
          </div>

          {/* Data Table */}
          <div className="flex-1 overflow-x-auto rounded-xl border border-slate-200 bg-white min-h-[350px]">
            <table className="w-full text-left border-collapse font-sans text-xs">
              <thead>
                <tr className="bg-emerald-100/80 text-emerald-950 text-[11px] font-extrabold uppercase border-b border-emerald-200">
                  <th className="p-2.5 border-r border-emerald-200 w-12 text-center font-mono">#</th>
                  <th className="p-2.5 border-r border-emerald-200 w-36">DATE</th>
                  <th className="p-2.5 border-r border-emerald-200 w-48">CATEGORY / HEAD</th>
                  <th className="p-2.5 border-r border-emerald-200">REMARKS / DESCRIPTION</th>
                  <th className="p-2.5 border-r border-emerald-200 text-right w-36 font-mono">AMOUNT (₹)</th>
                  <th className="p-2.5 text-center w-16">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-semibold select-text">
                {filteredOtherIncome.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="p-12 text-center text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <TrendingUp className="w-8 h-8 text-slate-300" />
                        <p className="text-xs font-semibold text-slate-500">
                          {otherIncomeSearch || otherIncomeDateFilter
                            ? 'No other income entries match your filter.'
                            : 'No other income entries recorded yet.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setOtherIncDate(selectedDate || getYesterdayISO());
                            setOtherIncCategory('Other Income');
                            setOtherIncAmount('');
                            setOtherIncRemarks('');
                            setShowOtherIncomeModal(true);
                          }}
                          className="mt-2 text-xs font-bold text-emerald-600 hover:text-emerald-700 underline cursor-pointer"
                        >
                          + Record First Income
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredOtherIncome.map((entry, idx) => (
                    <tr key={entry.id || idx} className="hover:bg-emerald-50/40 transition-colors">
                      <td className="p-2.5 text-center font-mono font-bold text-emerald-900 border-r border-slate-100">
                        {idx + 1}
                      </td>
                      <td className="p-2.5 font-mono font-bold text-slate-700 border-r border-slate-100 whitespace-nowrap">
                        {formatDateDDMMYYYY(entry.date)}
                        {entry.isLive && (
                          <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">
                            LIVE
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 text-slate-800 font-bold border-r border-slate-100">
                        {entry.category || 'Other Income'}
                      </td>
                      <td className="p-2.5 text-slate-900 font-medium border-r border-slate-100">
                        {entry.remarks || '-'}
                      </td>
                      <td className="p-2.5 text-right font-mono font-black text-emerald-700 text-xs sm:text-sm border-r border-slate-100">
                        ₹ {parseFloat(entry.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="p-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteOtherIncome(entry)}
                          className="p-1 rounded text-rose-400 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                          title="Delete Income Entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              <tfoot className="bg-emerald-100/90 border-t-2 border-emerald-300 font-mono text-xs select-text">
                <tr>
                  <td colSpan="4" className="p-2.5 text-right font-black text-emerald-950 uppercase font-sans border-r border-emerald-300">
                    TOTAL OTHER INCOME:
                  </td>
                  <td className="p-2.5 text-right font-black text-emerald-950 text-sm bg-emerald-200/70 border-r border-emerald-300">
                    ₹ {otherIncomeStats.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </td>
                  <td className="p-2.5"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 7: ADD OTHER INCOME */}
      {showOtherIncomeModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn select-text">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-extrabold text-slate-900">Record Other Income</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowOtherIncomeModal(false)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddOtherIncome} className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Income Date</label>
                <input
                  type="date"
                  value={otherIncDate}
                  onChange={(e) => setOtherIncDate(e.target.value)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium focus:border-emerald-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Category / Head *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Other Income, Air Machine, Scrap Sale, Rent"
                  value={otherIncCategory}
                  onChange={(e) => setOtherIncCategory(e.target.value)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium focus:border-emerald-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Amount (₹) *</label>
                <NumericInput
                  placeholder="0.00"
                  value={otherIncAmount}
                  onChange={(val) => setOtherIncAmount(val)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-black font-mono focus:border-emerald-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Remarks / Description *</label>
                <input
                  type="text"
                  placeholder="e.g. Empty Drum Sale, Tyre Air Commission"
                  value={otherIncRemarks}
                  onChange={(e) => setOtherIncRemarks(e.target.value)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium focus:border-emerald-500 outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowOtherIncomeModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md cursor-pointer"
                >
                  Save Income
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: TESTINGS REGISTER WORKSPACE */}
      {/* ========================================================================= */}
      {activeSubTab === 'testings' && (
        <div className="flex flex-col bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4 min-h-[calc(100vh-220px)] animate-fadeIn">
          {/* Header Bar */}
          <div className="flex flex-col xl:flex-row items-start xl:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <FlaskConical className="w-5 h-5 text-[#0284C7]" />
                <h2 className="text-base font-black text-slate-900">Testings Register</h2>
                <span className="text-xs font-bold text-[#0369A1] bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-md">
                  Pump Nozzle Testings (Litres &amp; Amount)
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium mt-0.5">
                Date-wise fuel testing entries synced from Rojmel Daily Expenses &amp; direct testing logs
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-stretch xl:self-auto">
              <div className="relative flex-1 sm:w-52">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={testingsSearch}
                  onChange={(e) => setTestingsSearch(e.target.value)}
                  placeholder="Search fuel, litres, date..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-[#0284C7] focus:bg-white transition-all"
                />
              </div>

              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={testingsDateFilter}
                  onChange={(e) => setTestingsDateFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-medium outline-none focus:border-[#0284C7] focus:bg-white transition-all"
                  title="Filter Testings by Date"
                />
                {testingsDateFilter ? (
                  <button
                    type="button"
                    onClick={() => setTestingsDateFilter('')}
                    className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer"
                    title="Show All Dates"
                  >
                    All Dates
                  </button>
                ) : (
                  <span className="text-[10px] font-bold uppercase text-slate-500 px-2 py-1 rounded-lg bg-slate-100">
                    All Dates
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  const next = !testingsShowSpeed;
                  if (!next && testingsFuelFilter === 'Speed (Petrol)') setTestingsFuelFilter('ALL');
                  updateTestingsShowSpeed(next, { syncCloud: true });
                }}
                className={`text-xs font-bold px-3 py-1.5 rounded-xl border transition-all flex items-center gap-1.5 cursor-pointer ${
                  testingsShowSpeed
                    ? 'bg-[#14532D] text-white border-green-900 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
                title="Toggle optional Speed (Petrol) option"
              >
                <Droplets className="w-3.5 h-3.5" />
                <span>{testingsShowSpeed ? 'Hide Speed' : '+ Show Speed'}</span>
              </button>

              <button
                type="button"
                onClick={handlePrintTestingsPDF}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold text-xs px-3 py-1.5 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Print Testings Register PDF"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600" />
                <span className="hidden md:inline">Print PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const defFuel = 'HSD (Diesel)';
                  setTestingDate(selectedDate || getYesterdayISO());
                  setTestingFuelType(defFuel);
                  setTestingLitres('');
                  setTestingRate(String(getActiveRateForTestingFuel(defFuel) || ''));
                  setTestingRemarks('');
                  setShowTestingModal(true);
                }}
                className="bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold text-xs px-3.5 py-1.5 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Add Testing</span>
              </button>
            </div>
          </div>

          {/* 3 Fuel Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTestingsFuelFilter('ALL')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                testingsFuelFilter === 'ALL'
                  ? 'bg-[#0B2545] text-white border-[#0B2545] shadow-xs'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              All Fuels
            </button>
            <button
              type="button"
              onClick={() => setTestingsFuelFilter('HSD (Diesel)')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-1.5 cursor-pointer ${
                testingsFuelFilter === 'HSD (Diesel)'
                  ? 'bg-[#0284C7] text-white border-sky-600 shadow-xs'
                  : 'bg-sky-50 text-sky-800 border-sky-300 hover:bg-sky-100'
              }`}
            >
              <Droplets className="w-3.5 h-3.5" />
              <span>HSD (Diesel)</span>
            </button>
            <button
              type="button"
              onClick={() => setTestingsFuelFilter('MS (Petrol)')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-1.5 cursor-pointer ${
                testingsFuelFilter === 'MS (Petrol)'
                  ? 'bg-emerald-400 text-slate-950 border-emerald-500 shadow-xs'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
              }`}
            >
              <Droplets className="w-3.5 h-3.5" />
              <span>MS (Petrol)</span>
            </button>
            {(testingsShowSpeed || hasAnySpeedTesting) && (
              <button
                type="button"
                onClick={() => setTestingsFuelFilter('Speed (Petrol)')}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all flex items-center gap-1.5 cursor-pointer ${
                  testingsFuelFilter === 'Speed (Petrol)'
                    ? 'bg-[#14532D] text-white border-green-900 shadow-xs'
                    : 'bg-green-100 text-green-950 border-green-700 hover:bg-green-200'
                }`}
              >
                <Droplets className="w-3.5 h-3.5" />
                <span>Speed (Petrol)</span>
              </button>
            )}
          </div>

          {/* Summary KPI Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#0369A1]">
                TOTAL TESTING LITRES (L)
              </span>
              <div className="text-xl font-mono font-black text-slate-900 mt-1">
                {testingsStats.totalLitres.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L
              </div>
              <div className="text-[11px] font-mono font-semibold text-slate-600 mt-1 flex flex-wrap gap-2">
                <span className="text-[#0369A1]">HSD: {testingsStats.hsdLitres.toFixed(2)} L</span>
                <span>|</span>
                <span className="text-emerald-700">MS: {testingsStats.msLitres.toFixed(2)} L</span>
                {(testingsShowSpeed || testingsStats.speedLitres > 0) && (
                  <>
                    <span>|</span>
                    <span className="text-green-900">Speed: {testingsStats.speedLitres.toFixed(2)} L</span>
                  </>
                )}
              </div>
            </div>

            <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-rose-900">
                TOTAL TESTING AMOUNT (₹)
              </span>
              <div className="text-xl font-mono font-black text-rose-700 mt-1">
                ₹ {testingsStats.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                TOTAL ENTRIES
              </span>
              <div className="text-xl font-mono font-black text-slate-800 mt-1">
                {testingsStats.count} <span className="text-xs font-sans font-medium text-slate-500">records</span>
              </div>
            </div>
          </div>

          {/* Data Table */}
          <div className="flex-1 overflow-x-auto rounded-xl border border-slate-200 bg-white min-h-[350px]">
            <table className="w-full text-left border-collapse font-sans text-xs">
              <thead>
                <tr className="bg-[#0B2545] text-white text-[11px] font-extrabold uppercase border-b border-[#163A63]">
                  <th className="p-2.5 border-r border-[#163A63] w-12 text-center font-mono">#</th>
                  <th className="p-2.5 border-r border-[#163A63] w-36">DATE</th>
                  <th className="p-2.5 border-r border-[#163A63] w-40">FUEL TYPE</th>
                  <th className="p-2.5 border-r border-[#163A63] text-right w-28 font-mono">LITRES (L)</th>
                  <th className="p-2.5 border-r border-[#163A63] text-right w-28 font-mono">RATE (₹/L)</th>
                  <th className="p-2.5 border-r border-[#163A63] text-right w-36 font-mono">AMOUNT (₹)</th>
                  <th className="p-2.5 border-r border-[#163A63]">REMARKS</th>
                  <th className="p-2.5 text-center w-16">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-semibold select-text">
                {filteredTestings.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="p-12 text-center text-slate-400">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <FlaskConical className="w-8 h-8 text-slate-300" />
                        <p className="text-xs font-semibold text-slate-500">
                          {testingsSearch || testingsDateFilter || testingsFuelFilter !== 'ALL'
                            ? 'No testing entries match your filter.'
                            : 'No testing entries recorded yet. Add Testings in Rojmel Daily Expenses or click + Add Testing.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredTestings.map((entry, idx) => {
                    const badgeClass =
                      entry.fuelType === 'HSD (Diesel)'
                        ? 'bg-[#0284C7] text-white border-sky-600'
                        : entry.fuelType === 'Speed (Petrol)'
                        ? 'bg-[#14532D] text-white border-green-900'
                        : 'bg-emerald-400 text-slate-950 border-emerald-500';
                    return (
                      <tr key={entry.id || idx} className="hover:bg-sky-50/40 transition-colors">
                        <td className="p-2.5 text-center font-mono font-bold text-slate-700 border-r border-slate-100">
                          {idx + 1}
                        </td>
                        <td className="p-2.5 font-mono font-bold text-slate-700 border-r border-slate-100 whitespace-nowrap">
                          {formatDateDDMMYYYY(entry.date)}
                          {entry.isLive && (
                            <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-[#0369A1] border border-sky-200">
                              LIVE
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 border-r border-slate-100 whitespace-nowrap">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${badgeClass}`}>
                            {entry.fuelType}
                          </span>
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-slate-900 border-r border-slate-100 tabular-nums">
                          {(parseFloat(entry.litres) || 0).toFixed(2)} L
                        </td>
                        <td className="p-2.5 text-right font-mono text-slate-700 border-r border-slate-100 tabular-nums">
                          ₹ {(parseFloat(entry.rate) || 0).toFixed(2)}
                        </td>
                        <td className="p-2.5 text-right font-mono font-black text-rose-700 border-r border-slate-100 tabular-nums">
                          ₹ {(parseFloat(entry.amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="p-2.5 text-slate-800 font-medium border-r border-slate-100">
                          {entry.remarks || '-'}
                        </td>
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteTesting(entry)}
                            className="p-1 rounded text-rose-400 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                            title="Delete Testing Entry"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>

              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-mono text-xs select-text">
                <tr>
                  <td colSpan="3" className="p-2.5 text-right font-black text-slate-900 uppercase font-sans border-r border-slate-300">
                    TOTAL TESTINGS:
                  </td>
                  <td className="p-2.5 text-right font-black text-slate-900 border-r border-slate-300 tabular-nums">
                    {testingsStats.totalLitres.toFixed(2)} L
                  </td>
                  <td className="p-2.5 border-r border-slate-300"></td>
                  <td className="p-2.5 text-right font-black text-rose-700 text-sm bg-rose-50/70 border-r border-slate-300 tabular-nums">
                    ₹ {testingsStats.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </td>
                  <td colSpan="2" className="p-2.5"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 8: ADD TESTING ENTRY */}
      {showTestingModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn select-text">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-5 h-5 text-[#0284C7]" />
                <h3 className="text-base font-extrabold text-slate-900">Record Fuel Testing</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowTestingModal(false)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddTesting} className="space-y-3.5 text-xs font-semibold">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Testing Date</label>
                <input
                  type="date"
                  value={testingDate}
                  onChange={(e) => setTestingDate(e.target.value)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium focus:border-[#0284C7] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Fuel Type *</label>
                <select
                  value={testingFuelType}
                  onChange={(e) => {
                    const nextFuel = e.target.value;
                    setTestingFuelType(nextFuel);
                    setTestingRate(String(getActiveRateForTestingFuel(nextFuel) || ''));
                  }}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-bold focus:border-[#0284C7] outline-none cursor-pointer"
                >
                  <option value="HSD (Diesel)">HSD (Diesel)</option>
                  <option value="MS (Petrol)">MS (Petrol)</option>
                  {(testingsShowSpeed || (Number(getActiveRateForTestingFuel('Speed (Petrol)')) || 0) > 0) && (
                    <option value="Speed (Petrol)">Speed (Petrol)</option>
                  )}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Litres (L) *</label>
                  <NumericInput
                    step="0.01"
                    placeholder="0.00"
                    value={testingLitres}
                    onChange={(val) => setTestingLitres(val)}
                    className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-black font-mono focus:border-[#0284C7] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Rate (₹/L) *</label>
                  <NumericInput
                    step="0.01"
                    placeholder="0.00"
                    value={testingRate}
                    onChange={(val) => setTestingRate(val)}
                    className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-black font-mono focus:border-[#0284C7] outline-none"
                  />
                </div>
              </div>

              <div className="bg-sky-50 border border-sky-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-[#0369A1]">Auto Amount (₹):</span>
                <span className="text-sm font-mono font-black text-rose-700">
                  ₹ {((parseFloat(testingLitres) || 0) * (parseFloat(testingRate) || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Remarks</label>
                <input
                  type="text"
                  placeholder="e.g. Nozzle calibration test (5L measure)"
                  value={testingRemarks}
                  onChange={(e) => setTestingRemarks(e.target.value)}
                  className="w-full bg-white text-slate-900 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-medium focus:border-[#0284C7] outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowTestingModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold shadow-md cursor-pointer"
                >
                  Save Testing
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
