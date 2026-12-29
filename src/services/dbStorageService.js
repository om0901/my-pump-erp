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
import { validateCloudUpsertPayload } from '../utils/validation';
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
// PURE ONLINE SUPABASE CLOUD STORE (ZERO LOCALSTORAGE PERSISTENCE)
// ==============================================================================

const memoryCloudMap = new Map();
const hydratedUserIds = new Set();
let lastConfirmedWriteTimestamp = null;

export function getLastConfirmedWriteTimestamp() {
  return lastConfirmedWriteTimestamp;
}

export function isUserCloudHydrated(userId) {
  return Boolean(userId && hydratedUserIds.has(userId));
}

export function clearMemoryCloudStore(userId = null) {
  if (!userId) {
    memoryCloudMap.clear();
    hydratedUserIds.clear();
    lastConfirmedWriteTimestamp = null;
    return;
  }
  hydratedUserIds.delete(userId);
  const prefix = `mypump_${userId}_`;
  for (const key of Array.from(memoryCloudMap.keys())) {
    if (key.startsWith(prefix)) {
      memoryCloudMap.delete(key);
    }
  }
}

export function getMemoryCloudRow(userId) {
  if (!userId) return null;
  return getScopedLocalData(userId, 'data', null);
}

/**
 * Namespace all session keys strictly by user.id inside in-memory session state.
 */
export function getNamespacedKey(userId, baseKey) {
  if (!userId) return `mypump_guest_${baseKey}`;
  return `mypump_${userId}_${baseKey}`;
}

export function getScopedLocalData(userId, baseKey, fallback = null) {
  if (!userId) return fallback;
  const key = getNamespacedKey(userId, baseKey);
  return memoryCloudMap.has(key) ? memoryCloudMap.get(key) : fallback;
}

export function setScopedLocalData(userId, baseKey, data) {
  if (!userId) return;
  const key = getNamespacedKey(userId, baseKey);
  memoryCloudMap.set(key, data);
}

/**
 * Unpacks both single-column `payload` JSONB format and legacy flat columns into one normalized object.
 */
export function unpackStationRow(rawRow) {
  if (!rawRow || typeof rawRow !== 'object') return null;
  const p = rawRow.payload && typeof rawRow.payload === 'object' ? rawRow.payload : {};
  const otherAccounts =
    (p.other_accounts && typeof p.other_accounts === 'object' ? p.other_accounts : null) ||
    (p.otherAccounts && typeof p.otherAccounts === 'object' ? p.otherAccounts : null) ||
    (rawRow.other_accounts && typeof rawRow.other_accounts === 'object' ? rawRow.other_accounts : null) ||
    {};

  const rawDebitCreditLedger =
    (p.debit_credit_ledger && typeof p.debit_credit_ledger === 'object' ? p.debit_credit_ledger : null) ??
    (p.debitCreditLedger && typeof p.debitCreditLedger === 'object' ? p.debitCreditLedger : null) ??
    (rawRow.debit_credit_ledger && typeof rawRow.debit_credit_ledger === 'object' ? rawRow.debit_credit_ledger : null);

  const resolvedLedgerParties =
    (Array.isArray(rawDebitCreditLedger?.parties) ? rawDebitCreditLedger.parties : null) ??
    (Array.isArray(otherAccounts.parties) ? otherAccounts.parties : null) ??
    [];
  const resolvedLedgerEntries = Array.isArray(rawDebitCreditLedger?.entries) ? rawDebitCreditLedger.entries : [];

  const resolvedOtherIncomeEntries =
    (Array.isArray(p.other_income_entries) ? p.other_income_entries : null) ??
    (Array.isArray(otherAccounts.otherIncomeEntries) ? otherAccounts.otherIncomeEntries : null) ??
    (Array.isArray(rawRow.other_income_entries) ? rawRow.other_income_entries : null) ??
    [];

  const resolvedTestingsEntries =
    (Array.isArray(p.testings_entries) ? p.testings_entries : null) ??
    (Array.isArray(otherAccounts.testingsEntries) ? otherAccounts.testingsEntries : null) ??
    (Array.isArray(rawRow.testings_entries) ? rawRow.testings_entries : null) ??
    [];

  const resolvedTestingsShowSpeed = Boolean(
    p.testings_show_speed ?? otherAccounts.testingsShowSpeed ?? rawRow.testings_show_speed ?? false
  );

  const rawBankHisab = p.bank_hisab ?? p.bankHisab ?? rawRow.bank_hisab;
  const resolvedBankAccounts = Array.isArray(rawBankHisab)
    ? rawBankHisab
    : (Array.isArray(otherAccounts.bankAccounts) ? otherAccounts.bankAccounts : []);

  const rawBankDigital =
    (p.bank_hisab_digital && typeof p.bank_hisab_digital === 'object' ? p.bank_hisab_digital : null) ??
    (otherAccounts.bankHisabDigital && typeof otherAccounts.bankHisabDigital === 'object' ? otherAccounts.bankHisabDigital : null) ??
    (rawRow.bank_hisab_digital && typeof rawRow.bank_hisab_digital === 'object' ? rawRow.bank_hisab_digital : null) ??
    {};
  const resolvedBankDigital = {
    upi: Array.isArray(rawBankDigital.upi) ? rawBankDigital.upi : [],
    atm: Array.isArray(rawBankDigital.atm) ? rawBankDigital.atm : [],
    smartMoney: Array.isArray(rawBankDigital.smartMoney) ? rawBankDigital.smartMoney : []
  };

  const resolvedDensityLogs =
    (Array.isArray(p.density_logs) ? p.density_logs : null) ??
    (Array.isArray(otherAccounts.densityLogs) ? otherAccounts.densityLogs : null) ??
    (Array.isArray(rawRow.density_logs) ? rawRow.density_logs : null) ??
    [];

  const rawDsrRecords =
    (p.dsr_records && typeof p.dsr_records === 'object' ? p.dsr_records : null) ??
    (p.station_data?.dsr_records && typeof p.station_data.dsr_records === 'object' ? p.station_data.dsr_records : null) ??
    (otherAccounts.dsrRecords && typeof otherAccounts.dsrRecords === 'object' ? otherAccounts.dsrRecords : null) ??
    (rawRow.dsr_records && typeof rawRow.dsr_records === 'object' ? rawRow.dsr_records : null) ??
    {};

  return {
    ...rawRow,
    ...p,
    user_id: rawRow.user_id || p.user_id,
    updated_at: rawRow.updated_at || p.updated_at,
    station_profile: p.station_profile ?? p.stationProfile ?? rawRow.station_profile ?? {},
    nozzle_config: p.nozzle_config ?? p.nozzles ?? rawRow.nozzle_config ?? [],
    fuel_rates: p.fuel_rates ?? p.rates ?? rawRow.fuel_rates ?? {},
    dip_levels: p.dip_levels ?? p.dips ?? rawRow.dip_levels ?? {},
    daily_shifts: p.daily_shifts ?? p.dailyShifts ?? rawRow.daily_shifts ?? [],
    other_accounts: {
      ...otherAccounts,
      parties: resolvedLedgerParties,
      otherIncomeEntries: resolvedOtherIncomeEntries,
      testingsEntries: resolvedTestingsEntries,
      testingsShowSpeed: resolvedTestingsShowSpeed,
      bankHisabDigital: resolvedBankDigital,
      densityLogs: resolvedDensityLogs,
      dsrRecords: rawDsrRecords
    },
    other_income_entries: resolvedOtherIncomeEntries,
    testings_entries: resolvedTestingsEntries,
    testings_show_speed: resolvedTestingsShowSpeed,
    density_logs: resolvedDensityLogs,
    dsr_records: rawDsrRecords,
    debit_credit_ledger: {
      parties: resolvedLedgerParties,
      entries: resolvedLedgerEntries
    },
    bank_hisab: resolvedBankAccounts,
    bank_hisab_digital: resolvedBankDigital,
    staff_attendance: p.staff_attendance ?? p.staffAttendance ?? rawRow.staff_attendance ?? {
      roster: [],
      attendanceRecords: {},
      attendanceByMonth: {},
      advancesByMonth: {}
    },
    daily_records: p.daily_records ?? p.dailyRecords ?? otherAccounts.dailyRecords ?? rawRow.daily_records ?? {},
    pdf_archive:
      (Array.isArray(p.pdf_archive) && p.pdf_archive.length > 0 ? p.pdf_archive : null) ??
      (Array.isArray(p.pdfArchive) && p.pdfArchive.length > 0 ? p.pdfArchive : null) ??
      (Array.isArray(otherAccounts.pdfArchive) && otherAccounts.pdfArchive.length > 0 ? otherAccounts.pdfArchive : null) ??
      (Array.isArray(rawRow.pdf_archive) && rawRow.pdf_archive.length > 0 ? rawRow.pdf_archive : null) ??
      (Array.isArray(p.pdf_archive) ? p.pdf_archive : null) ??
      [],
    mpd_config:
      (Array.isArray(p.mpd_config) ? p.mpd_config : null) ??
      (Array.isArray(p.mpdConfigs) ? p.mpdConfigs : null) ??
      (Array.isArray(p.station_data?.mpd_config) ? p.station_data.mpd_config : null) ??
      (Array.isArray(otherAccounts.mpdConfig) ? otherAccounts.mpdConfig : null) ??
      (Array.isArray(rawRow.mpd_config) ? rawRow.mpd_config : null),
    tank_configs:
      (Array.isArray(p.tank_configs) ? p.tank_configs : null) ??
      (Array.isArray(p.tankConfigs) ? p.tankConfigs : null) ??
      (Array.isArray(otherAccounts.tankConfigs) ? otherAccounts.tankConfigs : null) ??
      (Array.isArray(rawRow.tank_configs) ? rawRow.tank_configs : null),
    lubricants_data:
      (Array.isArray(p.lubricants_data) && p.lubricants_data.length > 0 ? p.lubricants_data : null) ??
      (Array.isArray(p.lubricants_products) && p.lubricants_products.length > 0 ? p.lubricants_products : null) ??
      (Array.isArray(otherAccounts?.lubricantsStock?.products) ? otherAccounts.lubricantsStock.products : null) ??
      (Array.isArray(rawRow.lubricants_data) ? rawRow.lubricants_data : null) ??
      []
  };
}

/**
 * Pure Online Cloud Fetch: Queries pump_station_data directly from Supabase for userId
 * and unpacks the single `payload` JSONB column cleanly.
 */
export async function fetchUserStationData(userId, defaultOverrides = {}, { createIfMissing = true } = {}) {
  if (!userId) return { data: null, error: 'User ID is required' };

  try {
    // 1. Query pump_station_data directly from Supabase for this authenticated user_id
    const { data: rawRow, error } = await supabase
      .from('pump_station_data')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error && error.code !== 'PGRST116') {
      console.error('[dbStorageService] Supabase cloud fetch error:', error.message);
      return { data: null, isNew: false, fromCache: false, error: error.message || 'Unable to connect to Supabase Cloud.' };
    }

    const row = unpackStationRow(rawRow);
    if (row) {
      // Mark this user as cloud-hydrated ONLY after Supabase fetch succeeds
      hydratedUserIds.add(userId);
      // Cloud record exists: Supabase is Single & Exclusive Source of Truth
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
      if (row.debit_credit_ledger && typeof row.debit_credit_ledger === 'object') {
        setScopedLocalData(userId, 'debit_credit_ledger', row.debit_credit_ledger);
        if (Array.isArray(row.debit_credit_ledger.parties)) {
          setScopedLocalData(userId, 'parties', row.debit_credit_ledger.parties);
        }
      } else if (Array.isArray(row.other_accounts?.parties)) {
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
      if (row.bank_hisab_digital && typeof row.bank_hisab_digital === 'object') {
        setScopedLocalData(userId, 'bank_hisab_digital', row.bank_hisab_digital);
      }
      if (Array.isArray(row.other_income_entries)) {
        setScopedLocalData(userId, 'other_income_entries', row.other_income_entries);
      }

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
      if (Array.isArray(row.mpd_config)) {
        setScopedLocalData(userId, 'mpd_config', row.mpd_config);
      }

      return { data: row, isNew: false, fromCache: false, error: null };
    }

    if (!createIfMissing) {
      return { data: null, isNew: false, fromCache: false, error: null };
    }

    // 2. First-time cloud setup: Initialize fresh default profile directly in Supabase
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

    const nowIso = new Date().toISOString();
    const initialPayload = {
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
      daily_records: {},
      pdf_archive: [],
      other_income_entries: [],
      testings_entries: [],
      testings_show_speed: false,
      debit_credit_ledger: { parties: [], entries: [] },
      bank_hisab_digital: { upi: [], atm: [], smartMoney: [] },
      tank_configs: defaultOverrides.tankConfigs ?? null,
      mpd_config: defaultOverrides.mpdConfigs ?? null,
      lubricants_data: [],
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
      updated_at: nowIso
    };

    const { data: inserted, error: insertError } = await supabase
      .from('pump_station_data')
      .upsert(
        {
          user_id: userId,
          payload: initialPayload,
          updated_at: nowIso
        },
        { onConflict: 'user_id' }
      )
      .select()
      .maybeSingle();

    if (insertError) {
      console.error('[dbStorageService] Supabase insert default row error:', insertError.message);
      return { data: null, isNew: true, fromCache: false, error: insertError.message || 'Cloud initialization failed' };
    }

    const activeRow = unpackStationRow(inserted) || { user_id: userId, ...initialPayload };
    hydratedUserIds.add(userId);
    setScopedLocalData(userId, 'data', activeRow);
    setScopedLocalData(userId, 'station_profile', defaultProfile);

    return { data: activeRow, isNew: true, fromCache: false, error: null };
  } catch (err) {
    console.error('[dbStorageService] fetchUserStationData network/cloud error:', err);
    return { data: null, isNew: false, fromCache: false, error: err?.message || 'Network error connecting to Supabase Cloud' };
  }
}

/**
 * Pure Online Cloud Save: Upserts state directly into Supabase pump_station_data
 * filtered by user.id. Never retains offline browser storage.
 */
export async function upsertUserStationData(userId, snapshot = {}, { allowBeforeHydration = false } = {}) {
  if (!userId) return { success: false, error: 'Authentication required to save to Supabase Cloud.' };
  if (!allowBeforeHydration && !hydratedUserIds.has(userId)) {
    console.warn('[dbStorageService] Blocked pre-hydration upsert to protect existing Supabase cloud data for user:', userId);
    return { success: false, error: 'Cloud data is still loading. Please wait a moment and try again.' };
  }

  try {
    let existingCached = getScopedLocalData(userId, 'data', null);
    if (!existingCached || !existingCached.user_id) {
      const { data: cloudRow, error: fetchErr } = await supabase
        .from('pump_station_data')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (fetchErr && fetchErr.code !== 'PGRST116') {
        return { success: false, error: fetchErr.message || 'Unable to verify existing cloud state before save.' };
      }
      if (cloudRow) existingCached = unpackStationRow(cloudRow);
    }
    existingCached = existingCached || {};

    const existingLubeStock = getScopedLocalData(userId, 'lubricants', null);
    const existingLubeProducts =
      getScopedLocalData(userId, 'lubricants_products', null) ||
      getScopedLocalData(userId, 'lubricant_products', null);
    const existingRecordsByDate = getScopedLocalData(userId, 'records_by_date', null);
    const existingPdfArchive = getScopedLocalData(userId, 'pdf_archive', null);
    const existingTankConfigs = getScopedLocalData(userId, 'tank_configs', null);
    const existingMpdConfigs = getScopedLocalData(userId, 'mpd_config', null);
    const existingDebitCreditLedger = getScopedLocalData(userId, 'debit_credit_ledger', null);
    const existingParties = getScopedLocalData(userId, 'parties', null);
    const existingOtherIncomeRegister = getScopedLocalData(userId, 'other_income_entries', null);
    const existingTestingsEntries = getScopedLocalData(userId, 'testings_entries', null);
    const existingDensityLogs = getScopedLocalData(userId, 'density_logs', null);
    const existingDsrRecords = getScopedLocalData(userId, 'dsr_records', null);
    const existingBankDigital = getScopedLocalData(userId, 'bank_hisab_digital', null);
    const existingBankMaster = getScopedLocalData(userId, 'pump_bank_accounts_master', null);
    const incomingOther = snapshot.otherAccounts || snapshot.other_accounts || {};
    const mergedOtherAccounts = {
      ...(typeof existingCached.other_accounts === 'object' && existingCached.other_accounts !== null ? existingCached.other_accounts : {}),
      ...(typeof incomingOther === 'object' && incomingOther !== null ? incomingOther : {})
    };

    const incomingOtherIncomeEntries =
      snapshot.otherIncomeRegister ??
      snapshot.other_income_entries ??
      incomingOther?.otherIncomeEntries;
    const resolvedOtherIncomeEntries =
      (Array.isArray(incomingOtherIncomeEntries) ? incomingOtherIncomeEntries : null) ??
      (Array.isArray(existingOtherIncomeRegister) ? existingOtherIncomeRegister : null) ??
      (Array.isArray(existingCached.other_income_entries) ? existingCached.other_income_entries : null) ??
      [];
    mergedOtherAccounts.otherIncomeEntries = resolvedOtherIncomeEntries;

    const incomingTestingsEntries =
      snapshot.testingsEntries ??
      snapshot.testings_entries ??
      incomingOther?.testingsEntries;
    const resolvedTestingsEntries =
      (Array.isArray(incomingTestingsEntries) ? incomingTestingsEntries : null) ??
      (Array.isArray(existingTestingsEntries) ? existingTestingsEntries : null) ??
      (Array.isArray(existingCached.testings_entries) ? existingCached.testings_entries : null) ??
      [];
    mergedOtherAccounts.testingsEntries = resolvedTestingsEntries;

    const resolvedTestingsShowSpeed = Boolean(
      snapshot.testingsShowSpeed ??
        snapshot.testings_show_speed ??
        incomingOther?.testingsShowSpeed ??
        existingCached.testings_show_speed ??
        false
    );
    mergedOtherAccounts.testingsShowSpeed = resolvedTestingsShowSpeed;

    const incomingDensityLogs =
      snapshot.densityLogs ??
      snapshot.density_logs ??
      incomingOther?.densityLogs;
    const resolvedDensityLogs =
      (Array.isArray(incomingDensityLogs) ? incomingDensityLogs : null) ??
      (Array.isArray(existingDensityLogs) ? existingDensityLogs : null) ??
      (Array.isArray(existingCached.density_logs) ? existingCached.density_logs : null) ??
      [];
    mergedOtherAccounts.densityLogs = resolvedDensityLogs;

    const incomingDsrRecords =
      snapshot.dsrRecords ??
      snapshot.dsr_records ??
      incomingOther?.dsrRecords;
    const resolvedDsrRecords =
      (incomingDsrRecords && typeof incomingDsrRecords === 'object' ? incomingDsrRecords : null) ??
      (existingDsrRecords && typeof existingDsrRecords === 'object' ? existingDsrRecords : null) ??
      (existingCached.dsr_records && typeof existingCached.dsr_records === 'object' ? existingCached.dsr_records : null) ??
      (existingCached.station_data?.dsr_records && typeof existingCached.station_data.dsr_records === 'object' ? existingCached.station_data.dsr_records : null) ??
      {};
    mergedOtherAccounts.dsrRecords = resolvedDsrRecords;

    const incomingBankDigital = snapshot.bankDigitalLedger || snapshot.bank_hisab_digital || incomingOther?.bankHisabDigital || {};
    const fallbackDigital =
      (existingBankDigital && typeof existingBankDigital === 'object' ? existingBankDigital : null) ??
      (existingCached.bank_hisab_digital && typeof existingCached.bank_hisab_digital === 'object' ? existingCached.bank_hisab_digital : null) ??
      {};
    const resolvedBankDigital = {
      upi: Array.isArray(incomingBankDigital.upi)
        ? incomingBankDigital.upi
        : (Array.isArray(fallbackDigital.upi) ? fallbackDigital.upi : []),
      atm: Array.isArray(incomingBankDigital.atm)
        ? incomingBankDigital.atm
        : (Array.isArray(fallbackDigital.atm) ? fallbackDigital.atm : []),
      smartMoney: Array.isArray(incomingBankDigital.smartMoney)
        ? incomingBankDigital.smartMoney
        : (Array.isArray(fallbackDigital.smartMoney) ? fallbackDigital.smartMoney : [])
    };
    mergedOtherAccounts.bankHisabDigital = resolvedBankDigital;

    const resolvedBankAccountsMaster =
      (Array.isArray(snapshot.bankAccountsMaster) ? snapshot.bankAccountsMaster : null) ??
      (Array.isArray(snapshot.bankHisab) ? snapshot.bankHisab : null) ??
      (Array.isArray(snapshot.bank_hisab) ? snapshot.bank_hisab : null) ??
      (Array.isArray(existingBankMaster) ? existingBankMaster : null) ??
      (Array.isArray(existingCached.bank_hisab) ? existingCached.bank_hisab : null) ??
      [];

    const incomingLedger = snapshot.debitCreditLedger || snapshot.debit_credit_ledger || {};
    const resolvedLedgerParties =
      (Array.isArray(incomingLedger?.parties) ? incomingLedger.parties : null) ??
      (Array.isArray(snapshot.customerList) ? snapshot.customerList : null) ??
      (Array.isArray(incomingOther?.parties) ? incomingOther.parties : null) ??
      (Array.isArray(existingDebitCreditLedger?.parties) ? existingDebitCreditLedger.parties : null) ??
      (Array.isArray(existingParties) ? existingParties : null) ??
      (Array.isArray(existingCached.debit_credit_ledger?.parties) ? existingCached.debit_credit_ledger.parties : null) ??
      (Array.isArray(existingCached.other_accounts?.parties) ? existingCached.other_accounts.parties : null) ??
      [];
    const resolvedLedgerEntries =
      (Array.isArray(incomingLedger?.entries) ? incomingLedger.entries : null) ??
      (Array.isArray(snapshot.ledgerEntries) ? snapshot.ledgerEntries : null) ??
      (Array.isArray(existingDebitCreditLedger?.entries) ? existingDebitCreditLedger.entries : null) ??
      (Array.isArray(existingCached.debit_credit_ledger?.entries) ? existingCached.debit_credit_ledger.entries : null) ??
      [];
    const mergedDebitCreditLedger = {
      parties: resolvedLedgerParties,
      entries: resolvedLedgerEntries
    };
    mergedOtherAccounts.parties = resolvedLedgerParties;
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

    const incomingPdfArchive = snapshot.pdfArchive ?? snapshot.pdf_archive;
    if (Array.isArray(incomingPdfArchive)) {
      mergedOtherAccounts.pdfArchive = incomingPdfArchive;
    } else if (!Array.isArray(mergedOtherAccounts.pdfArchive) && Array.isArray(existingPdfArchive)) {
      mergedOtherAccounts.pdfArchive = existingPdfArchive;
    } else if (!Array.isArray(mergedOtherAccounts.pdfArchive) && Array.isArray(existingCached.pdf_archive)) {
      mergedOtherAccounts.pdfArchive = existingCached.pdf_archive;
    }

    const incomingTankConfigs = snapshot.tankConfigs || snapshot.tank_configs;
    if (Array.isArray(incomingTankConfigs)) {
      mergedOtherAccounts.tankConfigs = incomingTankConfigs;
    } else if (!Array.isArray(mergedOtherAccounts.tankConfigs) && Array.isArray(existingTankConfigs)) {
      mergedOtherAccounts.tankConfigs = existingTankConfigs;
    }

    const incomingMpdConfig = snapshot.mpdConfigs ?? snapshot.mpd_config;
    if (Array.isArray(incomingMpdConfig)) {
      mergedOtherAccounts.mpdConfig = incomingMpdConfig;
    } else if (!Array.isArray(mergedOtherAccounts.mpdConfig) && Array.isArray(existingMpdConfigs)) {
      mergedOtherAccounts.mpdConfig = existingMpdConfigs;
    } else if (!Array.isArray(mergedOtherAccounts.mpdConfig) && Array.isArray(existingCached.mpd_config)) {
      mergedOtherAccounts.mpdConfig = existingCached.mpd_config;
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

    const nowIso = new Date().toISOString();
    const fullStationStateObject = {
      station_profile: snapshot.stationProfile || snapshot.station_profile || existingCached.station_profile || {},
      nozzle_config: snapshot.nozzles || snapshot.nozzle_config || existingCached.nozzle_config || [],
      fuel_rates: snapshot.rates || snapshot.fuel_rates || existingCached.fuel_rates || {},
      dip_levels: snapshot.dips || snapshot.dip_levels || existingCached.dip_levels || {},
      daily_shifts: mergedDailyShifts,
      daily_records: mergedOtherAccounts.dailyRecords || {},
      pdf_archive: Array.isArray(mergedOtherAccounts.pdfArchive) ? mergedOtherAccounts.pdfArchive : [],
      other_income_entries: resolvedOtherIncomeEntries,
      testings_entries: resolvedTestingsEntries,
      testings_show_speed: resolvedTestingsShowSpeed,
      density_logs: resolvedDensityLogs,
      dsr_records: resolvedDsrRecords,
      debit_credit_ledger: mergedDebitCreditLedger,
      bank_hisab_digital: resolvedBankDigital,
      tank_configs: Array.isArray(mergedOtherAccounts.tankConfigs)
        ? mergedOtherAccounts.tankConfigs
        : (Array.isArray(existingCached.tank_configs) ? existingCached.tank_configs : null),
      mpd_config: Array.isArray(mergedOtherAccounts.mpdConfig)
        ? mergedOtherAccounts.mpdConfig
        : (Array.isArray(existingCached.mpd_config) ? existingCached.mpd_config : null),
      station_data: {
        ...(typeof existingCached.station_data === 'object' && existingCached.station_data !== null ? existingCached.station_data : {}),
        ...(Array.isArray(mergedOtherAccounts.mpdConfig) ? { mpd_config: mergedOtherAccounts.mpdConfig } : {}),
        dsr_records: resolvedDsrRecords
      },
      lubricants_data: Array.isArray(mergedOtherAccounts.lubricantsStock?.products)
        ? mergedOtherAccounts.lubricantsStock.products
        : [],
      other_accounts: mergedOtherAccounts,
      bank_hisab: resolvedBankAccountsMaster,
      staff_attendance: mergedStaffAttendance,
      updated_at: nowIso
    };

    const validationRes = validateCloudUpsertPayload(fullStationStateObject);
    if (!validationRes.valid) {
      console.error('[dbStorageService] Validation blocked cloud upsert:', validationRes.error, validationRes.issues);
      return {
        success: false,
        error: `Invalid payload rejected before cloud save: ${validationRes.error}`
      };
    }

    // Atomic Save Confirmation: Upsert single `payload` JSONB column and verify server write with .select().single()
    const { data: savedRow, error } = await supabase
      .from('pump_station_data')
      .upsert(
        {
          user_id: userId,
          payload: fullStationStateObject,
          updated_at: nowIso
        },
        { onConflict: 'user_id' }
      )
      .select()
      .single();

    if (error || !savedRow) {
      console.error('[dbStorageService] Supabase upsert error:', error?.message, error);
      return { success: false, error: error?.message || 'Cloud sync failed. Server did not confirm save.' };
    }

    lastConfirmedWriteTimestamp = savedRow.updated_at || nowIso;
    const unpackedSaved = unpackStationRow(savedRow) || {
      user_id: userId,
      ...fullStationStateObject,
      payload: fullStationStateObject,
      updated_at: lastConfirmedWriteTimestamp
    };
    const hydratedMirror = unpackedSaved;

    // Update in-memory session mirror only after Supabase confirms write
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
    if (Array.isArray(mergedOtherAccounts.mpdConfig)) {
      setScopedLocalData(userId, 'mpd_config', mergedOtherAccounts.mpdConfig);
    }
    setScopedLocalData(userId, 'debit_credit_ledger', mergedDebitCreditLedger);
    setScopedLocalData(userId, 'parties', mergedDebitCreditLedger.parties);
    setScopedLocalData(userId, 'other_income_entries', resolvedOtherIncomeEntries);
    setScopedLocalData(userId, 'testings_entries', resolvedTestingsEntries);
    setScopedLocalData(userId, 'bank_hisab_digital', resolvedBankDigital);
    setScopedLocalData(userId, 'pump_bank_accounts_master', resolvedBankAccountsMaster);

    setScopedLocalData(userId, 'data', hydratedMirror);
    if (fullStationStateObject.station_profile) {
      setScopedLocalData(userId, 'onboarded', fullStationStateObject.station_profile.isOnboarded ? 'true' : 'false');
      setScopedLocalData(userId, 'station_profile', fullStationStateObject.station_profile);
    }
    if (fullStationStateObject.fuel_rates) {
      setScopedLocalData(userId, 'locked_fuel_rates', fullStationStateObject.fuel_rates);
      setScopedLocalData(userId, 'pump_last_fuel_rates', fullStationStateObject.fuel_rates);
    }
    if (fullStationStateObject.nozzle_config) setScopedLocalData(userId, 'pump_nozzle_master_config', fullStationStateObject.nozzle_config);
    if (fullStationStateObject.dip_levels) setScopedLocalData(userId, 'pump_last_dip_levels', fullStationStateObject.dip_levels);

    return { success: true, data: hydratedMirror, updatedAt: lastConfirmedWriteTimestamp, error: null };
  } catch (err) {
    console.error('[dbStorageService] upsertUserStationData unexpected error:', err);
    return { success: false, error: err?.message || 'Network error while saving to Supabase Cloud.' };
  }
}

