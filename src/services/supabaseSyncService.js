import { supabase } from '../lib/supabaseClient';
import { upsertUserStationData, getScopedLocalData, setScopedLocalData, unpackStationRow } from './dbStorageService';

/**
 * Generates an account-isolated storage key scoped strictly to the authenticated user.
 */
export function getScopedKey(userId, baseKey) {
  if (!userId) return baseKey;
  return `mypump_${userId}_${baseKey}`;
}

/**
 * Saves a user-scoped item to in-memory session cache (no localStorage).
 */
export function setScopedItem(userId, baseKey, value) {
  setScopedLocalData(userId, baseKey, value);
}

/**
 * Reads a user-scoped item from in-memory session cache (no localStorage).
 */
export function getScopedItem(userId, baseKey, fallback = null) {
  return getScopedLocalData(userId, baseKey, fallback);
}

/**
 * Pushes a consolidated station snapshot to Supabase Cloud for the authenticated user.
 * Strictly linked to user_id.
 */
export async function syncStationDataToCloud(userId, snapshot) {
  if (!userId || !snapshot) return { success: false, error: 'Missing userId or snapshot' };

  const payload = {
    updated_at: new Date().toISOString(),
    ...snapshot
  };

  // 1. Safe Primary Cloud Sync via merge-preserving upsertUserStationData
  //    (prevents wiping tankConfigs, dailyRecords, pdfArchive, lubricants, or staff_attendance)
  try {
    await upsertUserStationData(userId, snapshot);
  } catch (err) {
    console.warn('[supabaseSyncService] upsertUserStationData error:', err);
  }

  // 2. Fallback User Metadata Sync (ensures persistence even without SQL table)
  try {
    const { error: metaError } = await supabase.auth.updateUser({
      data: {
        station_cloud_data: payload,
        last_synced_at: payload.updated_at
      }
    });

    if (!metaError) {
      console.log(`[supabaseSyncService] ✅ Station data synced to Supabase Cloud for user ${userId}`);
    }
  } catch (err) {
    console.warn('[supabaseSyncService] Error updating user cloud metadata:', err);
  }

  return { success: true };
}

/**
 * Pulls station snapshot from Supabase Cloud for the authenticated user.
 */
export async function pullStationDataFromCloud(user) {
  if (!user || !user.id) return null;

  // 1. Try public.pump_station_data Postgres table first
  try {
    const { data, error } = await supabase
      .from('pump_station_data')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();

    if (!error && data) {
      const unpacked = unpackStationRow(data);
      return {
        stationProfile: unpacked.station_profile,
        rates: unpacked.fuel_rates,
        fuelRates: unpacked.fuel_rates,
        nozzles: unpacked.nozzle_config,
        dips: unpacked.dip_levels,
        dailyShifts: unpacked.daily_shifts,
        ushinaDirectory: unpacked.other_accounts?.ushinaDirectory,
        bank_hisab: unpacked.bank_hisab,
        staffAttendance: unpacked.staff_attendance
      };
    }
  } catch {
    // Table not present or offline, proceed to metadata
  }

  // 2. Fall back to user_metadata
  if (user.user_metadata?.station_cloud_data) {
    return user.user_metadata.station_cloud_data;
  }

  return null;
}
