import { db } from '../db/database';
import { getScopedLocalData, setScopedLocalData } from '../services/dbStorageService';

export const PARTIES_STORAGE_KEY = 'my_pump_master_parties_list';
export const DEFAULT_PARTIES = [];

let _memoryParties = [];

export const getMasterParties = (userId = null) => {
  try {
    const parsed = userId ? getScopedLocalData(userId, 'parties', null) : _memoryParties;
    if (Array.isArray(parsed)) {
      return parsed.map((p, idx) => ({
        id: p?.id || idx + 1,
        name: p?.name || '',
        phone: p?.phone || '',
        balance: parseFloat(p?.balance) || 0,
        limit: parseFloat(p?.limit) || 0,
        vehicleNumbers: Array.isArray(p?.vehicleNumbers) ? p.vehicleNumbers : [],
        transactions: Array.isArray(p?.transactions) ? p.transactions : []
      }));
    }
  } catch (err) {
    console.error('Error reading master parties:', err);
  }
  return [];
};

export const saveMasterParties = async (updatedParties, userId = null) => {
  if (!Array.isArray(updatedParties)) return;
  try {
    const freshJson = JSON.stringify(updatedParties);
    const existingJson = JSON.stringify(_memoryParties);
    if (existingJson === freshJson && !userId) return;

    _memoryParties = updatedParties;
    if (userId) {
      setScopedLocalData(userId, 'parties', updatedParties);
    }

    if (db && db.settings) {
      await db.settings.put({
        key: 'pump_master_parties',
        data: updatedParties,
        updatedAt: new Date().toISOString()
      });
    }

    window.dispatchEvent(new Event('pump_parties_updated'));
  } catch (err) {
    console.error('Error saving master parties:', err);
  }
};
