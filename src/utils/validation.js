import { z } from 'zod';

/**
 * Validates strict YYYY-MM-DD calendar dates (e.g. rejects 2026-02-30 or malformed strings).
 */
export const isValidIsoDate = (value) => {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
};

export const isoDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoDate, { message: 'Date must be a valid YYYY-MM-DD calendar date' });

/**
 * Validates optional or editable non-negative finite numbers (allows '', null, undefined for blank fields).
 */
export const nonNegativeNumericSchema = z.any().refine(
  (val) => {
    if (val === undefined || val === null || val === '') return true;
    const num = typeof val === 'number' ? val : Number(String(val).trim());
    return Number.isFinite(num) && num >= 0;
  },
  { message: 'Value must be a finite non-negative number' }
);

/**
 * Validates optional or editable finite numbers (allows signed values like net cash silak balances).
 */
export const finiteNumericSchema = z.any().refine(
  (val) => {
    if (val === undefined || val === null || val === '') return true;
    const num = typeof val === 'number' ? val : Number(String(val).trim());
    return Number.isFinite(num);
  },
  { message: 'Value must be a finite number' }
);

const nozzleSchema = z
  .object({
    openingReading: nonNegativeNumericSchema.optional(),
    opening: nonNegativeNumericSchema.optional(),
    closingReading: nonNegativeNumericSchema.optional(),
    closing: nonNegativeNumericSchema.optional(),
    salesLitres: nonNegativeNumericSchema.optional(),
    sales: nonNegativeNumericSchema.optional(),
    rate: nonNegativeNumericSchema.optional(),
    totalAmount: nonNegativeNumericSchema.optional(),
    total: nonNegativeNumericSchema.optional()
  })
  .passthrough();

const amountRowSchema = z
  .object({
    amount: nonNegativeNumericSchema.optional(),
    litres: nonNegativeNumericSchema.optional(),
    rate: nonNegativeNumericSchema.optional()
  })
  .passthrough();

const lubricantSaleSchema = z
  .object({
    litreVolume: nonNegativeNumericSchema.optional(),
    volume: nonNegativeNumericSchema.optional(),
    soldQty: nonNegativeNumericSchema.optional(),
    soldCount: nonNegativeNumericSchema.optional(),
    qty: nonNegativeNumericSchema.optional(),
    unitPrice: nonNegativeNumericSchema.optional(),
    price: nonNegativeNumericSchema.optional(),
    rate: nonNegativeNumericSchema.optional(),
    totalAmount: nonNegativeNumericSchema.optional(),
    total: nonNegativeNumericSchema.optional()
  })
  .passthrough();

const tankConfigSchema = z
  .object({
    capacityLiters: nonNegativeNumericSchema.optional(),
    capacity: nonNegativeNumericSchema.optional()
  })
  .passthrough();

const dsrDaySchema = z
  .object({
    openingStock: nonNegativeNumericSchema.optional(),
    receiptQty: nonNegativeNumericSchema.optional(),
    salesByMeter: nonNegativeNumericSchema.optional(),
    pumpTest: nonNegativeNumericSchema.optional(),
    tank1Dip: nonNegativeNumericSchema.optional(),
    tank1Stock: nonNegativeNumericSchema.optional(),
    tank2Dip: nonNegativeNumericSchema.optional(),
    tank2Stock: nonNegativeNumericSchema.optional()
  })
  .passthrough();

const dsrRecordsSchema = z.record(
  z.string(),
  z.record(z.string(), z.union([z.boolean(), dsrDaySchema, z.any()])).refine(
    (sheet) => {
      if (!sheet || typeof sheet !== 'object') return false;
      for (const [k, v] of Object.entries(sheet)) {
        if (k === '__tank2Visible') continue;
        if (v && typeof v === 'object') {
          const parsed = dsrDaySchema.safeParse(v);
          if (!parsed.success) return false;
        }
      }
      return true;
    },
    { message: 'DSR day rows must contain valid non-negative numeric quantities' }
  )
);

const shiftSavePayloadSchema = z
  .object({
    selectedDate: isoDateSchema,
    nozzles: z.array(nozzleSchema).optional(),
    rates: z.record(z.string(), nonNegativeNumericSchema).optional(),
    tankConfigs: z.array(tankConfigSchema).nullable().optional(),
    lubricants: z.array(lubricantSaleSchema).optional(),
    expenseEntries: z.array(amountRowSchema).optional(),
    otherIncomeEntries: z.array(amountRowSchema).optional(),
    debitEntries: z.array(amountRowSchema).optional(),
    jamaEntries: z.array(amountRowSchema).optional(),
    bankEntries: z.array(amountRowSchema).optional(),
    openingShreeSilak: finiteNumericSchema.optional(),
    finalClosingSilak: finiteNumericSchema.optional(),
    dsrRecords: dsrRecordsSchema.optional()
  })
  .passthrough();

const cloudUpsertPayloadSchema = z
  .object({
    fuel_rates: z.record(z.string(), nonNegativeNumericSchema).optional(),
    nozzle_config: z.array(nozzleSchema).optional(),
    tank_configs: z.array(tankConfigSchema).nullable().optional(),
    dsr_records: dsrRecordsSchema.optional(),
    daily_records: z
      .record(
        z.string().refine((k) => k.startsWith('__') || isValidIsoDate(k), {
          message: 'daily_records keys must be valid YYYY-MM-DD dates'
        }),
        z.any()
      )
      .optional(),
    daily_shifts: z
      .array(
        z
          .object({
            date: isoDateSchema,
            totals: z
              .object({
                grossInflow: finiteNumericSchema.optional(),
                totalInflowCalculated: finiteNumericSchema.optional(),
                totalDeductions: nonNegativeNumericSchema.optional(),
                totalDeductionsCalculated: nonNegativeNumericSchema.optional(),
                closingSilak: finiteNumericSchema.optional(),
                finalClosingSilakCalculated: finiteNumericSchema.optional(),
                netCashInHand: finiteNumericSchema.optional()
              })
              .passthrough()
              .optional()
          })
          .passthrough()
      )
      .optional()
  })
  .passthrough();

const formatZodIssues = (issues) => {
  if (!Array.isArray(issues) || issues.length === 0) return 'Invalid input payload.';
  const first = issues[0];
  const pathStr = Array.isArray(first.path) && first.path.length > 0 ? `${first.path.join('.')}: ` : '';
  return `${pathStr}${first.message}`;
};

/**
 * Validates Rojmel daily shift save inputs before upserting to Supabase.
 */
export function validateShiftSavePayload(payload) {
  const result = shiftSavePayloadSchema.safeParse(payload);
  if (!result.success) {
    return {
      valid: false,
      error: formatZodIssues(result.error?.issues),
      issues: result.error?.issues || []
    };
  }
  return { valid: true, error: null, issues: [] };
}

/**
 * Defense-in-depth validation for consolidated pump_station_data cloud upsert payload.
 */
export function validateCloudUpsertPayload(payload) {
  const result = cloudUpsertPayloadSchema.safeParse(payload);
  if (!result.success) {
    return {
      valid: false,
      error: formatZodIssues(result.error?.issues),
      issues: result.error?.issues || []
    };
  }
  return { valid: true, error: null, issues: [] };
}
