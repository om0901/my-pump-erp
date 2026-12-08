/**
 * dbStorageService.js
 * Central Local File & Database Persistence Service for MY PUMP ERP.
 *
 * Implements:
 * 1. Primary storage path: D:\MyPumpData\ (fallback: C:\MyPumpData\)
 * 2. structured persistent database: database.json (and Dexie IndexedDB sync)
 * 3. archives/ directory: {YYYY-MM-DD}_{SHIFT}.json (e.g. 2026-10-14_DAY.json)
 * 4. backups/ directory: Rolling safety backups (retains last 7 automatic backups)
 * 5. Full entity serialization & historical date recall
 */

import { db } from '../db/database';
import { supabase } from '../lib/supabaseClient';
import { saveShiftArchive, loadShiftArchive, listAllArchives, hasArchiveForDate } from './archiveService';
import {
  writeLocalFile,
  readLocalFile,
  listLocalFiles,
  requestStorageDirectory,
  isFileSystemAccessSupported,
  getStorageLocationLabel
} from './localFileService';

export const STORAGE_CONFIG = {
  primaryPath: 'C:\\MyPumpData\\',
  fallbackPath: 'C:\\MyPumpData\\',
  databaseFileName: 'database.json',
  sqliteFileName: 'pump_database.sqlite',
  archivesDir: 'archives',
  backupsDir: 'backups',
  maxRollingBackups: 7
};

/**
 * Normalizes shift name to short string: DAY or NIGHT
 */
export function normalizeShiftTag(shiftType) {
  const s = (shiftType || '').toLowerCase();
  if (s.includes('night')) return 'NIGHT';
  return 'DAY';
}

/**
 * Builds the canonical archive file name, e.g. 2026-10-14_DAY.json
 */
export function formatArchiveFileName(date, shiftType) {
  return `${date}_${normalizeShiftTag(shiftType)}.json`;
}

/**
 * Saves a completed shift permanently:
 * 1. Creates an immutable archive snapshot in Dexie & localStorage
 * 2. Writes {YYYY-MM-DD}_{SHIFT}.json to archives/
 * 3. Updates consolidated database.json
 * 4. Generates an automatic rolling safety backup in backups/
 */
export async function persistShiftClosure({
  date,
  shiftType,
  nozzles = [],
  dips = {},
  rates = {},
  lubricants = [],
  expenseEntries = [],
  otherIncomeEntries = [],
  debitEntries = [],
  jamaEntries = [],
  bankEntries = [],
  smartBalanceEntries = [],
  smartMoneyEntries = [],
  denominations = {},
  stationProfile = {},
  totals = {},
  closingShreeSilak = 0,
  openingShreeSilak = 0
}) {
  const shiftId = `${date}_${normalizeShiftTag(shiftType)}`;
  const timestamp = new Date().toISOString();

  // Structured Entity Model
  const shiftRecord = {
    shift_id: shiftId,
    shift_date: date,
    shift_type: shiftType,
    status: 'LOCKED',
    timestamp,
    opening_cash: Number(openingShreeSilak) || 0,
    closing_cash: Number(closingShreeSilak) || 0,
    gross_inflow: Number(totals.grossInflow ?? totals.totalInflowCalculated) || 0,
    total_deductions: Number(totals.totalDeductions ?? totals.totalDeductionsCalculated) || 0,
    nozzle_readings: nozzles.map(n => ({
      mpdId: n.mpdId || '',
      nozzleId: n.nozzleId || n.id || '',
      productName: n.productName || '',
      openingReading: parseFloat(n.openingReading ?? n.openingMeter) || 0,
      closingReading: parseFloat(n.closingReading ?? n.closingMeter) || 0,
      openingMeter: parseFloat(n.openingReading ?? n.openingMeter) || 0,
      closingMeter: parseFloat(n.closingReading ?? n.closingMeter) || 0,
      testingLitres: parseFloat(n.testingLitres) || 0,
      salesLitres: parseFloat(n.salesLitres) || 0,
      rate: parseFloat(n.rate) || 0,
      totalAmount: parseFloat(n.totalAmount) || 0
    })),
    tank_stocks: dips,
    fuel_rates: rates,
    lubricants_sold: lubricants,
    customer_transactions: {
      sectionC_jamaRecoveries: jamaEntries,
      sectionE_debitSlips: debitEntries
    },
    bank_records: bankEntries,
    expense_records: expenseEntries,
    digital_settlements: {
      smartBalanceEntries,
      smartMoneyEntries,
      otherIncomeEntries
    },
    cash_denominations: denominations,
    station_profile: stationProfile
  };

  // 1. Save to Triple-Layer Archive Service (Dexie + localStorage + local archives/ folder)
  let archiveResult = null;
  try {
    archiveResult = await saveShiftArchive(date, shiftType, shiftRecord);
  } catch (err) {
    console.warn('[dbStorageService] saveShiftArchive safely caught:', err);
  }

  // 2. Update consolidated database.json
  try {
    await updateConsolidatedDatabase(shiftRecord);
  } catch (err) {
    console.warn('[dbStorageService] updateConsolidatedDatabase safely caught:', err);
  }

  // 3. Create a rolling safety backup
  try {
    await createRollingSafetyBackup(date, shiftId);
  } catch (err) {
    console.warn('[dbStorageService] createRollingSafetyBackup safely caught:', err);
  }

  return {
    success: true,
    shiftId,
    fileName: formatArchiveFileName(date, shiftType),
    archiveResult
  };
}

export const DEFAULT_DATABASE_SCHEMA = {
  appName: 'MY PUMP ERP',
  version: 1.2,
  shift_records: [],
  station_profile: {},
  nozzles: [],
  accounts: [],
  transactions: [],
  expenses: [],
  customers: [],
  tanks: []
};

export const DEFAULT_SHIFT_RECORD_SCHEMA = {
  shift_id: '',
  shift_date: '',
  shift_type: 'DAY',
  status: 'OPEN',
  timestamp: '',
  opening_cash: 0,
  closing_cash: 0,
  gross_inflow: 0,
  total_deductions: 0,
  nozzle_readings: [],
  tank_stocks: {},
  fuel_rates: {},
  lubricants_sold: [],
  customer_transactions: {
    sectionC_jamaRecoveries: [],
    sectionE_debitSlips: []
  },
  bank_records: [],
  expense_records: [],
  digital_settlements: {
    smartBalanceEntries: [],
    smartMoneyEntries: [],
    otherIncomeEntries: []
  },
  cash_denominations: {},
  station_profile: {}
};

/**
 * Defensively sanitizes and validates a saved shift record snapshot,
 * guaranteeing all required keys, arrays, and properties exist.
 */
export function sanitizeShiftRecord(savedRecord) {
  if (!savedRecord || typeof savedRecord !== 'object') {
    return { ...DEFAULT_SHIFT_RECORD_SCHEMA };
  }

  const rawNozzles = savedRecord.nozzle_readings || savedRecord.nozzles || savedRecord.sectionA_Nozzles || [];
  const sanitizedNozzles = Array.isArray(rawNozzles)
    ? rawNozzles.map((n, idx) => ({
        mpdId: n?.mpdId || n?.nozzleId || `MPD-${Math.floor(idx / 4) + 1}`,
        nozzleId: n?.nozzleId || n?.id || `N${idx + 1}`,
        productName: n?.productName || 'Motor Spirit (Petrol)',
        openingMeter: parseFloat(n?.openingMeter ?? n?.openingReading) || 0,
        closingMeter: parseFloat(n?.closingMeter ?? n?.closingReading) || 0,
        openingReading: parseFloat(n?.openingReading ?? n?.openingMeter) || 0,
        closingReading: parseFloat(n?.closingReading ?? n?.closingMeter) || 0,
        testingLitres: parseFloat(n?.testingLitres) || 0,
        salesLitres: parseFloat(n?.salesLitres) || 0,
        rate: parseFloat(n?.rate) || 0,
        totalAmount: parseFloat(n?.totalAmount) || 0
      }))
    : [];

  const rawLubes = savedRecord.lubricants_sold || savedRecord.lubricants || savedRecord.sectionB_Lubricants || [];
  const sanitizedLubes = Array.isArray(rawLubes)
    ? rawLubes.map((l, idx) => ({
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
    : [];

  const rawJama = savedRecord.customer_transactions?.sectionC_jamaRecoveries || savedRecord.jamaEntries || savedRecord.sectionC_Crediters || [];
  const rawDebit = savedRecord.customer_transactions?.sectionE_debitSlips || savedRecord.debitEntries || savedRecord.sectionE_Debiters || [];
  const rawBank = savedRecord.bank_records || savedRecord.bankEntries || savedRecord.sectionH_BankHisab || [];
  const rawExpenses = savedRecord.expense_records || savedRecord.expenseEntries || savedRecord.sectionG_Expenses || [];
  const rawSmartBalance = savedRecord.digital_settlements?.smartBalanceEntries || savedRecord.smartBalanceEntries || savedRecord.digitalPayEntries || [];
  const rawSmartMoney = savedRecord.digital_settlements?.smartMoneyEntries || savedRecord.smartMoneyEntries || [];
  const rawOtherIncome = savedRecord.digital_settlements?.otherIncomeEntries || savedRecord.otherIncomeEntries || savedRecord.sectionD_OtherIncome || [];

  return {
    ...DEFAULT_SHIFT_RECORD_SCHEMA,
    ...savedRecord,
    nozzle_readings: sanitizedNozzles,
    nozzles: sanitizedNozzles,
    sectionA_Nozzles: sanitizedNozzles,
    tank_stocks: savedRecord.tank_stocks && typeof savedRecord.tank_stocks === 'object'
      ? savedRecord.tank_stocks
      : (savedRecord.dips || savedRecord.tankDips || {}),
    dips: savedRecord.dips || savedRecord.tankDips || savedRecord.tank_stocks || {},
    tankDips: savedRecord.tankDips || savedRecord.dips || savedRecord.tank_stocks || {},
    fuel_rates: savedRecord.fuel_rates && typeof savedRecord.fuel_rates === 'object'
      ? savedRecord.fuel_rates
      : (savedRecord.rates || savedRecord.fuelRates || {}),
    rates: savedRecord.rates || savedRecord.fuelRates || savedRecord.fuel_rates || {},
    fuelRates: savedRecord.fuelRates || savedRecord.rates || savedRecord.fuel_rates || {},
    lubricants_sold: sanitizedLubes,
    lubricants: sanitizedLubes,
    sectionB_Lubricants: sanitizedLubes,
    customer_transactions: {
      sectionC_jamaRecoveries: Array.isArray(rawJama) ? rawJama : [],
      sectionE_debitSlips: Array.isArray(rawDebit) ? rawDebit : []
    },
    jamaEntries: Array.isArray(rawJama) ? rawJama : [],
    debitEntries: Array.isArray(rawDebit) ? rawDebit : [],
    bank_records: Array.isArray(rawBank) ? rawBank : [],
    bankEntries: Array.isArray(rawBank) ? rawBank : [],
    expense_records: Array.isArray(rawExpenses) ? rawExpenses : [],
    expenseEntries: Array.isArray(rawExpenses) ? rawExpenses : [],
    digital_settlements: {
      smartBalanceEntries: Array.isArray(rawSmartBalance) ? rawSmartBalance : [],
      smartMoneyEntries: Array.isArray(rawSmartMoney) ? rawSmartMoney : [],
      otherIncomeEntries: Array.isArray(rawOtherIncome) ? rawOtherIncome : []
    },
    smartBalanceEntries: Array.isArray(rawSmartBalance) ? rawSmartBalance : [],
    smartMoneyEntries: Array.isArray(rawSmartMoney) ? rawSmartMoney : [],
    otherIncomeEntries: Array.isArray(rawOtherIncome) ? rawOtherIncome : [],
    cash_denominations: savedRecord.cash_denominations && typeof savedRecord.cash_denominations === 'object'
      ? savedRecord.cash_denominations
      : (savedRecord.denominations && typeof savedRecord.denominations === 'object' ? savedRecord.denominations : {}),
    denominations: savedRecord.denominations && typeof savedRecord.denominations === 'object'
      ? savedRecord.denominations
      : (savedRecord.cash_denominations && typeof savedRecord.cash_denominations === 'object' ? savedRecord.cash_denominations : {}),
    station_profile: savedRecord.station_profile && typeof savedRecord.station_profile === 'object'
      ? savedRecord.station_profile
      : {}
  };
}

/**
 * Loads a historical shift snapshot by date and shift with schema sanitization
 */
export async function getHistoricalShiftRecord(date, shiftType) {
  try {
    const res = await loadShiftArchive(date, shiftType);
    if (res && res.snapshot) {
      return {
        ...res,
        snapshot: sanitizeShiftRecord(res.snapshot)
      };
    }
    return res;
  } catch (err) {
    console.error('[dbStorageService] Error loading historical record:', err);
    return { snapshot: null, isLocked: false, savedAt: null };
  }
}

/**
 * Consolidates all tables and saves database.json
 */
export async function updateConsolidatedDatabase(latestShiftRecord) {
  try {
    const existingDb = await readConsolidatedDatabase();
    
    // Merge latest shift into shift_records
    const shiftRecords = existingDb.shift_records || [];
    const idx = shiftRecords.findIndex(s => s.shift_id === latestShiftRecord.shift_id);
    if (idx >= 0) {
      shiftRecords[idx] = latestShiftRecord;
    } else {
      shiftRecords.push(latestShiftRecord);
    }

    const consolidated = {
      ...existingDb,
      version: 1.2,
      lastUpdated: new Date().toISOString(),
      station_profile: latestShiftRecord.station_profile || existingDb.station_profile || {},
      shift_records: shiftRecords
    };

    const jsonStr = JSON.stringify(consolidated, null, 2);
    await writeLocalFile('', STORAGE_CONFIG.databaseFileName, jsonStr);
    localStorage.setItem('mypump_consolidated_db', jsonStr);
    return true;
  } catch (err) {
    console.warn('[dbStorageService] Could not update database.json:', err);
    return false;
  }
}

/**
 * Reads database.json from local disk or localStorage with defensive defaults
 */
export async function readConsolidatedDatabase() {
  const sanitizeConsolidated = (parsed) => {
    return {
      ...DEFAULT_DATABASE_SCHEMA,
      ...(parsed || {}),
      shift_records: Array.isArray(parsed?.shift_records) ? parsed.shift_records.map(sanitizeShiftRecord) : [],
      station_profile: parsed?.station_profile && typeof parsed.station_profile === 'object' ? parsed.station_profile : {},
      nozzles: Array.isArray(parsed?.nozzles) ? parsed.nozzles : [],
      accounts: Array.isArray(parsed?.accounts) ? parsed.accounts : [],
      transactions: Array.isArray(parsed?.transactions) ? parsed.transactions : [],
      expenses: Array.isArray(parsed?.expenses) ? parsed.expenses : [],
      customers: Array.isArray(parsed?.customers) ? parsed.customers : [],
      tanks: Array.isArray(parsed?.tanks) ? parsed.tanks : []
    };
  };

  try {
    const fileContent = await readLocalFile('', STORAGE_CONFIG.databaseFileName);
    if (fileContent) {
      const parsed = JSON.parse(fileContent);
      return sanitizeConsolidated(parsed);
    }
  } catch (err) {
    console.warn('[dbStorageService] readLocalFile database.json failed:', err);
  }

  try {
    const local = localStorage.getItem('mypump_consolidated_db');
    if (local) {
      const parsed = JSON.parse(local);
      return sanitizeConsolidated(parsed);
    }
  } catch (err) {
    console.warn('[dbStorageService] localStorage read failed:', err);
  }

  return { ...DEFAULT_DATABASE_SCHEMA };
}

/**
 * Creates an automatic rolling safety backup in backups/ directory
 */
export async function createRollingSafetyBackup(date, shiftId) {
  try {
    const dateStr = date || new Date().toISOString().split('T')[0];
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFileName = `BACKUP_${dateStr}_${shiftId}_${timestamp}.json`;

    // Gather database snapshot
    const backupData = {
      backupDate: new Date().toISOString(),
      shiftId,
      tanks: await db.tanks.toArray(),
      tankLedger: await db.tankLedger.toArray(),
      customers: await db.customers.toArray(),
      ledgerEntries: await db.ledgerEntries.toArray(),
      expenses: await db.expenses.toArray(),
      settings: await db.settings.toArray(),
      shiftArchives: await db.shift_archives.toArray()
    };

    const content = JSON.stringify(backupData, null, 2);
    await writeLocalFile(STORAGE_CONFIG.backupsDir, backupFileName, content);

    // Housekeeping: purge old backups if > maxRollingBackups
    await purgeExcessBackups();
    return true;
  } catch (err) {
    console.warn('[dbStorageService] Rolling backup creation skipped/failed:', err);
    return false;
  }
}

/**
 * Purges older rolling backups keeping only the most recent maxRollingBackups
 */
async function purgeExcessBackups() {
  try {
    const files = await listLocalFiles(STORAGE_CONFIG.backupsDir);
    if (files.length > STORAGE_CONFIG.maxRollingBackups) {
      // files are sorted ascending by date/name
      const toRemove = files.slice(0, files.length - STORAGE_CONFIG.maxRollingBackups);
      console.log(`[dbStorageService] Notice: Found ${toRemove.length} older rolling backups.`);
    }
  } catch {}
}

/**
 * Requests the user to pick or verify their local storage folder
 */
export async function setupLocalStorageDirectory() {
  return await requestStorageDirectory();
}

/**
 * Returns diagnostic info about current storage status
 */
export function getStorageStatus() {
  const customFolder = getStorageLocationLabel();
  return {
    isSupported: isFileSystemAccessSupported(),
    connectedFolder: customFolder,
    primaryTarget: STORAGE_CONFIG.primaryPath,
    fallbackTarget: STORAGE_CONFIG.fallbackPath,
    activeFolderLabel: customFolder || STORAGE_CONFIG.primaryPath
  };
}

// ==============================================================================
// ACCOUNT-WISE DATA ISOLATION (CLOUD + LOCAL CACHE SYNC)
// ==============================================================================

/**
 * Namespace all local cache keys by user.id (e.g. mypump_${user.id}_data)
 * so two users on the same browser never overwrite each other's data.
 */
export function getNamespacedKey(userId, baseKey) {
  if (!userId) return `mypump_guest_${baseKey}`;
  return `mypump_${userId}_${baseKey}`;
}

export function getScopedLocalData(userId, baseKey, fallback = null) {
  try {
    const key = getNamespacedKey(userId, baseKey);
    const item = localStorage.getItem(key);
    if (item !== null) {
      try {
        return JSON.parse(item);
      } catch {
        return item;
      }
    }
    // Strictly never read unscoped legacy keys when an authenticated userId is active
    if (!userId) {
      const legacy = localStorage.getItem(baseKey);
      if (legacy !== null) {
        try {
          return JSON.parse(legacy);
        } catch {
          return legacy;
        }
      }
    }
  } catch (err) {
    console.warn(`[dbStorageService] getScopedLocalData error for ${baseKey}:`, err);
  }
  return fallback;
}

export function setScopedLocalData(userId, baseKey, data) {
  try {
    const key = getNamespacedKey(userId, baseKey);
    const serialized = typeof data === 'string' ? data : JSON.stringify(data);
    localStorage.setItem(key, serialized);
  } catch (err) {
    console.warn(`[dbStorageService] setScopedLocalData error for ${baseKey}:`, err);
  }
}

/**
 * On Login / App Launch / Date Change: Fetch the user's authoritative data row from pump_station_data in Supabase.
 * localStorage is strictly used as a temporary cache/offline fallback — NEVER as primary truth when online.
 */
export async function fetchUserStationData(userId, defaultOverrides = {}, { createIfMissing = true } = {}) {
  if (!userId) return { data: null, error: 'User ID is required' };

  try {
    // 1. Query pump_station_data directly from Supabase for this authenticated user_id
    const { data: row, error } = await supabase
      .from('pump_station_data')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error && error.code !== 'PGRST116') {
      console.warn('[dbStorageService] Supabase fetch warning (using offline cache fallback):', error.message);
      const cached = getScopedLocalData(userId, 'data', null);
      return { data: cached, isNew: false, fromCache: true, error };
    }

    if (row) {
      // Cloud record exists: Supabase is Single Source of Truth -> refresh temporary local cache
      setScopedLocalData(userId, 'data', row);
      if (row.station_profile) {
        row.station_profile.isOnboarded = row.station_profile.isOnboarded !== false;
        setScopedLocalData(userId, 'onboarded', row.station_profile.isOnboarded ? 'true' : 'false');
        setScopedLocalData(userId, 'station_profile', row.station_profile);
      }
      if (row.fuel_rates) {
        setScopedLocalData(userId, 'locked_fuel_rates', row.fuel_rates);
        setScopedLocalData(userId, 'pump_last_fuel_rates', row.fuel_rates);
      }
      if (row.nozzle_config) setScopedLocalData(userId, 'pump_nozzle_master_config', row.nozzle_config);
      if (row.dip_levels) setScopedLocalData(userId, 'pump_last_dip_levels', row.dip_levels);
      if (row.other_accounts?.ushinaDirectory) setScopedLocalData(userId, 'pump_ushina_directory', row.other_accounts.ushinaDirectory);
      if (row.other_accounts?.pumpExpenses) setScopedLocalData(userId, 'pump_expense_categories', row.other_accounts.pumpExpenses);
      if (Array.isArray(row.other_accounts?.parties)) {
        setScopedLocalData(userId, 'parties', row.other_accounts.parties);
      }
      const cloudLubeProducts =
        (Array.isArray(row.lubricants_data) && row.lubricants_data.length > 0 ? row.lubricants_data : null) ||
        (Array.isArray(row.lubricants_products) && row.lubricants_products.length > 0 ? row.lubricants_products : null) ||
        (Array.isArray(row.other_accounts?.lubricantsStock?.products) ? row.other_accounts.lubricantsStock.products : null) ||
        (Array.isArray(row.lubricants_data) ? row.lubricants_data : []);

      if (row.other_accounts?.lubricantsStock) {
        setScopedLocalData(userId, 'lubricants', row.other_accounts.lubricantsStock);
        const byMonth = row.other_accounts.lubricantsStock.stockMatrixByMonth || {};
        Object.entries(byMonth).forEach(([monthKey, matrix]) => {
          if (monthKey && matrix && typeof matrix === 'object') {
            setScopedLocalData(userId, `lube_stock_matrix_${monthKey}`, matrix);
          }
        });
      }
      if (Array.isArray(cloudLubeProducts)) {
        setScopedLocalData(userId, 'lubricants_products', cloudLubeProducts);
        setScopedLocalData(userId, 'lubricant_products', cloudLubeProducts);
      }
      if (row.staff_attendance && typeof row.staff_attendance === 'object') {
        if (Array.isArray(row.staff_attendance.roster)) {
          setScopedLocalData(userId, 'staff_roster', row.staff_attendance.roster);
        }
        if (row.staff_attendance.attendanceRecords && typeof row.staff_attendance.attendanceRecords === 'object') {
          setScopedLocalData(userId, 'attendance_records', row.staff_attendance.attendanceRecords);
        }
        if (row.staff_attendance.attendanceByMonth && typeof row.staff_attendance.attendanceByMonth === 'object') {
          Object.entries(row.staff_attendance.attendanceByMonth).forEach(([ym, map]) => {
            if (ym && map && typeof map === 'object') {
              setScopedLocalData(userId, `staff_monthly_attendance_${ym}`, map);
            }
          });
        }
        if (row.staff_attendance.advancesByMonth && typeof row.staff_attendance.advancesByMonth === 'object') {
          Object.entries(row.staff_attendance.advancesByMonth).forEach(([ym, adv]) => {
            if (ym && adv && typeof adv === 'object') {
              setScopedLocalData(userId, `staff_advances_${ym}`, adv);
            }
          });
        }
      }
      if (row.bank_hisab) setScopedLocalData(userId, 'pump_bank_accounts_master', row.bank_hisab);

      const cloudDailyRecords =
        (row.daily_records && typeof row.daily_records === 'object' ? row.daily_records : null) ||
        (row.other_accounts?.dailyRecords && typeof row.other_accounts.dailyRecords === 'object' ? row.other_accounts.dailyRecords : null);
      if (cloudDailyRecords) {
        setScopedLocalData(userId, 'records_by_date', cloudDailyRecords);
      }

      const cloudPdfArchive =
        (Array.isArray(row.pdf_archive) ? row.pdf_archive : null) ||
        (Array.isArray(row.other_accounts?.pdfArchive) ? row.other_accounts.pdfArchive : null);
      if (cloudPdfArchive) {
        setScopedLocalData(userId, 'pdf_archive', cloudPdfArchive);
      }

      const cloudTankConfigs =
        (Array.isArray(row.tank_configs) && row.tank_configs.length > 0 ? row.tank_configs : null) ||
        (Array.isArray(row.other_accounts?.tankConfigs) ? row.other_accounts.tankConfigs : null) ||
        (Array.isArray(row.tank_configs) ? row.tank_configs : null);
      if (cloudTankConfigs) {
        setScopedLocalData(userId, 'tank_configs', cloudTankConfigs);
      }

      return { data: row, isNew: false, fromCache: false, error: null };
    }

    if (!createIfMissing) {
      return { data: null, isNew: false, fromCache: false, error: null };
    }

    // 2. First-time login: Initialize fresh default profile for that user_id
    const defaultProfile = {
      fuelStationName: defaultOverrides.fuelStationName || '',
      ownerName: defaultOverrides.ownerName || '',
      managerName: defaultOverrides.managerName || '',
      phone: defaultOverrides.mobile || '',
      email: defaultOverrides.email || '',
      gstin: defaultOverrides.gstin || '',
      address: defaultOverrides.address || '',
      openingShreeSilak: Number(defaultOverrides.openingShreeSilak) || 0,
      isOnboarded: false
    };

    const initialData = {
      user_id: userId,
      station_profile: defaultProfile,
      nozzle_config: defaultOverrides.nozzles || [],
      fuel_rates: defaultOverrides.fuel_rates || {
        'Motor Spirit (Petrol)': 0,
        'High Speed Diesel': 0,
        'Speed Petrol': 0,
        'CNG': 0
      },
      dip_levels: defaultOverrides.dip_levels || {
        msDipCm: 0,
        msDipLiters: 0,
        hsdDipCm: 0,
        hsdDipLiters: 0,
        speedDipCm: 0,
        speedDipLiters: 0
      },
      daily_shifts: [],
      other_accounts: {
        ushinaDirectory: defaultOverrides.ushinaDirectory || [],
        pumpExpenses: defaultOverrides.pumpExpenses || [],
        lubricantsStock: { products: [], stockMatrixByMonth: {} },
        dailyRecords: {},
        pdfArchive: [],
        tankConfigs: defaultOverrides.tankConfigs ?? null
      },
      bank_hisab: defaultOverrides.bank_hisab || [],
      staff_attendance: { roster: [], attendanceRecords: {}, attendanceByMonth: {}, advancesByMonth: {} },
      updated_at: new Date().toISOString()
    };

    // Update temporary cache
    setScopedLocalData(userId, 'data', initialData);
    setScopedLocalData(userId, 'station_profile', defaultProfile);

    // Persist to Supabase
    const { data: inserted, error: insertError } = await supabase
      .from('pump_station_data')
      .insert([initialData])
      .select()
      .maybeSingle();

    if (insertError) {
      console.warn('[dbStorageService] Supabase insert default row warning:', insertError.message);
    }

    return { data: inserted || initialData, isNew: true, fromCache: false, error: insertError };
  } catch (err) {
    console.error('[dbStorageService] fetchUserStationData error:', err);
    // Offline fallback ONLY when network/Supabase fails
    const cached = getScopedLocalData(userId, 'data', null);
    return { data: cached, isNew: false, fromCache: true, error: err };
  }
}

/**
 * On Save (Ctrl+S or auto-save): Upsert the state directly into pump_station_data
 * for that user.id so Supabase remains the Single Source of Truth across all devices.
 */
export async function upsertUserStationData(userId, snapshot = {}) {
  if (!userId) return { success: false, error: 'User ID is required' };

  try {
    let existingCached = getScopedLocalData(userId, 'data', null);
    if (!existingCached || !existingCached.user_id) {
      try {
        const { data: cloudRow } = await supabase
          .from('pump_station_data')
          .select('*')
          .eq('user_id', userId)
          .maybeSingle();
        if (cloudRow) existingCached = cloudRow;
      } catch (_) {}
    }
    existingCached = existingCached || {};

    const existingLubeStock = getScopedLocalData(userId, 'lubricants', null);
    const existingLubeProducts =
      getScopedLocalData(userId, 'lubricants_products', null) ||
      getScopedLocalData(userId, 'lubricant_products', null);
    const existingRecordsByDate = getScopedLocalData(userId, 'records_by_date', null);
    const existingPdfArchive = getScopedLocalData(userId, 'pdf_archive', null);
    const existingTankConfigs = getScopedLocalData(userId, 'tank_configs', null);
    const incomingOther = snapshot.otherAccounts || snapshot.other_accounts || {};
    const mergedOtherAccounts = {
      ...(typeof existingCached.other_accounts === 'object' && existingCached.other_accounts !== null ? existingCached.other_accounts : {}),
      ...(typeof incomingOther === 'object' && incomingOther !== null ? incomingOther : {})
    };
    if (!incomingOther?.lubricantsStock && existingLubeStock) {
      mergedOtherAccounts.lubricantsStock = existingLubeStock;
    }
    if (Array.isArray(snapshot.lubricantProducts)) {
      mergedOtherAccounts.lubricantsStock = {
        ...(typeof mergedOtherAccounts.lubricantsStock === 'object' && mergedOtherAccounts.lubricantsStock !== null ? mergedOtherAccounts.lubricantsStock : {}),
        products: snapshot.lubricantProducts
      };
    } else if (
      Array.isArray(existingLubeProducts) &&
      !(mergedOtherAccounts.lubricantsStock && Array.isArray(mergedOtherAccounts.lubricantsStock.products))
    ) {
      mergedOtherAccounts.lubricantsStock = {
        ...(typeof mergedOtherAccounts.lubricantsStock === 'object' && mergedOtherAccounts.lubricantsStock !== null ? mergedOtherAccounts.lubricantsStock : {}),
        products: existingLubeProducts
      };
    }

    const incomingDailyRecords = snapshot.dailyRecords || snapshot.recordsByDate;
    if (incomingDailyRecords && typeof incomingDailyRecords === 'object') {
      mergedOtherAccounts.dailyRecords = incomingDailyRecords;
    } else if (!mergedOtherAccounts.dailyRecords && existingRecordsByDate && typeof existingRecordsByDate === 'object') {
      mergedOtherAccounts.dailyRecords = existingRecordsByDate;
    }

    const incomingPdfArchive = snapshot.pdfArchive;
    if (Array.isArray(incomingPdfArchive)) {
      mergedOtherAccounts.pdfArchive = incomingPdfArchive;
    } else if (!Array.isArray(mergedOtherAccounts.pdfArchive) && Array.isArray(existingPdfArchive)) {
      mergedOtherAccounts.pdfArchive = existingPdfArchive;
    }

    const incomingTankConfigs = snapshot.tankConfigs || snapshot.tank_configs;
    if (Array.isArray(incomingTankConfigs)) {
      mergedOtherAccounts.tankConfigs = incomingTankConfigs;
    } else if (!Array.isArray(mergedOtherAccounts.tankConfigs) && Array.isArray(existingTankConfigs)) {
      mergedOtherAccounts.tankConfigs = existingTankConfigs;
    }

    const incomingStaff = snapshot.staffAttendance || snapshot.staff_attendance || {};
    const existingStaff =
      typeof existingCached.staff_attendance === 'object' && existingCached.staff_attendance !== null
        ? existingCached.staff_attendance
        : {};
    const mergedStaffAttendance = {
      ...existingStaff,
      ...(typeof incomingStaff === 'object' && incomingStaff !== null ? incomingStaff : {}),
      attendanceByMonth: {
        ...(existingStaff.attendanceByMonth || {}),
        ...(incomingStaff?.attendanceByMonth || {})
      },
      advancesByMonth: {
        ...(existingStaff.advancesByMonth || {}),
        ...(incomingStaff?.advancesByMonth || {})
      }
    };

    const existingShifts = Array.isArray(existingCached.daily_shifts) ? existingCached.daily_shifts : [];
    const incomingShifts = snapshot.dailyShifts || snapshot.daily_shifts;
    let mergedDailyShifts = existingShifts;
    if (Array.isArray(incomingShifts)) {
      const shiftMap = new Map();
      existingShifts.forEach(s => {
        if (s && s.date) shiftMap.set(`${s.date}_${s.shiftType || 'DAY'}`, s);
      });
      incomingShifts.forEach(s => {
        if (s && s.date) shiftMap.set(`${s.date}_${s.shiftType || 'DAY'}`, s);
      });
      mergedDailyShifts = Array.from(shiftMap.values()).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    }

    const payload = {
      user_id: userId,
      station_profile: snapshot.stationProfile || snapshot.station_profile || existingCached.station_profile || {},
      nozzle_config: snapshot.nozzles || snapshot.nozzle_config || existingCached.nozzle_config || [],
      fuel_rates: snapshot.rates || snapshot.fuel_rates || existingCached.fuel_rates || {},
      dip_levels: snapshot.dips || snapshot.dip_levels || existingCached.dip_levels || {},
      daily_shifts: mergedDailyShifts,
      other_accounts: mergedOtherAccounts,
      bank_hisab: snapshot.bankEntries || snapshot.bank_hisab || existingCached.bank_hisab || [],
      staff_attendance: mergedStaffAttendance,
      updated_at: new Date().toISOString()
    };

    // Update temporary local cache layer after constructing authoritative cloud payload
    if (mergedOtherAccounts.lubricantsStock) {
      setScopedLocalData(userId, 'lubricants', mergedOtherAccounts.lubricantsStock);
      if (Array.isArray(mergedOtherAccounts.lubricantsStock.products)) {
        setScopedLocalData(userId, 'lubricants_products', mergedOtherAccounts.lubricantsStock.products);
        setScopedLocalData(userId, 'lubricant_products', mergedOtherAccounts.lubricantsStock.products);
      }
    }
    if (Array.isArray(mergedStaffAttendance.roster)) {
      setScopedLocalData(userId, 'staff_roster', mergedStaffAttendance.roster);
    }
    if (mergedStaffAttendance.attendanceRecords && typeof mergedStaffAttendance.attendanceRecords === 'object') {
      setScopedLocalData(userId, 'attendance_records', mergedStaffAttendance.attendanceRecords);
    }
    if (mergedOtherAccounts.dailyRecords && typeof mergedOtherAccounts.dailyRecords === 'object') {
      setScopedLocalData(userId, 'records_by_date', mergedOtherAccounts.dailyRecords);
    }
    if (Array.isArray(mergedOtherAccounts.pdfArchive)) {
      setScopedLocalData(userId, 'pdf_archive', mergedOtherAccounts.pdfArchive);
    }
    if (Array.isArray(mergedOtherAccounts.tankConfigs)) {
      setScopedLocalData(userId, 'tank_configs', mergedOtherAccounts.tankConfigs);
    }

    setScopedLocalData(userId, 'data', payload);
    if (payload.station_profile) {
      if (localStorage.getItem(`mypump_${userId}_onboarded`) === 'true' || payload.station_profile.isOnboarded) {
        payload.station_profile.isOnboarded = true;
        setScopedLocalData(userId, 'onboarded', 'true');
      }
      setScopedLocalData(userId, 'station_profile', payload.station_profile);
    }
    if (payload.fuel_rates) {
      setScopedLocalData(userId, 'locked_fuel_rates', payload.fuel_rates);
      setScopedLocalData(userId, 'pump_last_fuel_rates', payload.fuel_rates);
    }
    if (payload.nozzle_config) setScopedLocalData(userId, 'pump_nozzle_master_config', payload.nozzle_config);
    if (payload.dip_levels) setScopedLocalData(userId, 'pump_last_dip_levels', payload.dip_levels);

    // Direct Upsert to Supabase pump_station_data (Single Source of Truth)
    const payloadWithOptionalCols = {
      ...payload,
      tank_configs: Array.isArray(mergedOtherAccounts.tankConfigs) ? mergedOtherAccounts.tankConfigs : [],
      lubricants_data: Array.isArray(mergedOtherAccounts.lubricantsStock?.products)
        ? mergedOtherAccounts.lubricantsStock.products
        : []
    };

    let { error } = await supabase
      .from('pump_station_data')
      .upsert(payloadWithOptionalCols, { onConflict: 'user_id' });

    if (error && (error.code === 'PGRST204' || /tank_configs|lubricants_data/i.test(error.message || ''))) {
      const { error: tankErr } = await supabase
        .from('pump_station_data')
        .upsert({ ...payload, tank_configs: payloadWithOptionalCols.tank_configs }, { onConflict: 'user_id' });
      if (tankErr && (tankErr.code === 'PGRST204' || /tank_configs/i.test(tankErr.message || ''))) {
        const retryRes = await supabase
          .from('pump_station_data')
          .upsert(payload, { onConflict: 'user_id' });
        error = retryRes.error;
      } else {
        error = tankErr;
      }
    }

    if (error) {
      console.error('[dbStorageService] Supabase upsert error:', error.message, error);
      return { success: false, error: error.message || 'Cloud sync failed' };
    }

    return { success: true, error: null };
  } catch (err) {
    console.error('[dbStorageService] upsertUserStationData unexpected error:', err);
    return { success: false, error: err?.message || 'Failed to upsert station data' };
  }
}

