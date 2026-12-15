import { db } from '../db/database';
import { getScopedLocalData, setScopedLocalData } from '../services/dbStorageService';

export const BANK_STORAGE_KEY = 'my_pump_master_bank_accounts';
export const LEGACY_STORAGE_KEY = 'pump_bank_accounts_master';

export const DEFAULT_BANKS = [];
export const DEFAULT_PUMP_BANKS = DEFAULT_BANKS;

let _memoryBankAccounts = [];

export const getMasterBankAccounts = (userId = null) => {
  try {
    const rawList = userId
      ? getScopedLocalData(userId, 'pump_bank_accounts', null)
      : _memoryBankAccounts;

    if (Array.isArray(rawList)) {
      return rawList.map((b, idx) => ({
        id: b?.id || `bank-${idx + 1}`,
        name: b?.name || 'Bank Account',
        accountNumber: b?.accountNumber || '',
        branch: b?.branch || '',
        balance: parseFloat(b?.balance) || 0,
        openingBalance: parseFloat(b?.openingBalance) || 0,
        deposits: Array.isArray(b?.deposits) ? b.deposits : []
      }));
    }
    return [];
  } catch (err) {
    console.error('Error reading master bank accounts:', err);
    return [];
  }
};

export const saveMasterBankAccounts = async (updatedBanks, userId = null) => {
  if (!Array.isArray(updatedBanks)) return;
  try {
    _memoryBankAccounts = updatedBanks;
    if (userId) {
      setScopedLocalData(userId, 'pump_bank_accounts', updatedBanks);
    }

    if (db && db.settings) {
      await db.settings.put({
        key: 'bank_accounts_master',
        data: updatedBanks,
        updatedAt: new Date().toISOString()
      });

      const bankHisabRec = await db.settings.get('bank_hisab_store');
      const bankHisabData = bankHisabRec?.data || {
        upi_transactions: [],
        atm_transactions: [],
        smart_money_transactions: []
      };

      await db.settings.put({
        key: 'bank_hisab_store',
        data: {
          ...bankHisabData,
          bank_accounts: updatedBanks
        },
        updatedAt: new Date().toISOString()
      });
    }

    window.dispatchEvent(new Event('bank_master_updated'));
    window.dispatchEvent(new Event('bank_accounts_updated'));
  } catch (err) {
    console.error('Error saving master bank accounts:', err);
  }
};
