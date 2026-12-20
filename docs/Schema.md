# SCHEMA & DATA SPECIFICATION: MY PUMP — Fuel Station ERP

> **Document Purpose:** Define the complete data structure, entity models, relationships, data types, validation rules, business logic, calculations, storage architecture, and data integrity requirements of the application.
>
> **Core Principle:** Every piece of application data must have a clearly defined structure, ownership, validation logic, and storage strategy.

---

# 1. SCHEMA OVERVIEW & DATA ARCHITECTURE

## 1.1 Application Information

- **Application Name:** MY PUMP (Fuel Station ERP)
- **Application Type:** Multi-User Cloud SaaS Web Portal (`https://my-pump-erp.vercel.app`)
- **Primary Database:** Supabase PostgreSQL (`public.pump_station_data` + `auth.users`)
- **Data Storage Strategy:** 100% Online Cloud-Only (Supabase PostgreSQL as Single Source of Truth; zero offline `.exe` or `localStorage` business-data persistence)
- **Programming Language:** JavaScript (ES2022+ / JSX)
- **Type System:** Documented TypeScript-style Interfaces & Runtime Safe Guards (`Number(val) || 0`, optional chaining `?.`, default fallbacks `|| []`, `|| {}`)
- **Schema Version:** v1.0

## 1.2 Data Architecture Principles

1. Every entity has a clearly defined structure mapped to `public.pump_station_data` JSONB columns and consolidated `payload`.
2. Every field has an explicit data type and safe runtime coercion for numeric calculations.
3. Required and optional fields are clearly separated to support brand-new accounts and empty dates.
4. Data ownership is strictly isolated by authenticated Supabase `user_id` (`auth.uid() = user_id` via PostgreSQL RLS).
5. All inputs follow defined validation rules before cloud upsert.
6. Business formulas (Nozzle net sale, fuel revenue, lubricants total, Final Shree Silak) remain centralized and pure.
7. Non-destructive deep-merge hydration (`isCloudHydrated` flag) preserves existing saved records during future Vercel code deployments.
8. Dates are stored internally as ISO `YYYY-MM-DD` and displayed strictly as `DD/MM/YYYY`.
9. Legacy `"Section A/B/C..."` prefixes and `(MS)`/`(HSD)` nozzle ID suffixes are excluded from stored/displayed identifiers.
10. Schema updates remain backward-compatible so previously saved user rows never crash or reset.

## 1.3 Data Categories

- **Master Data:** Station Profile, Underground Tank Configurations, Fuel Rates Master, Lubricants Product Catalog, Staff Roster, Party/Customer Accounts
- **Transaction Data:** Daily Rojmel Shifts, MPD Nozzle Readings, Lubricant Sales, Creditor Jama Recoveries, Other Income, Customer Debit Slips (Udhar), Digital/Petro Card Payments, Expenses, Bank Deposits, Stock Inward Receipts, Invoices
- **User Data:** Authenticated Supabase User Profile (`user_id`, email, OAuth metadata)
- **Configuration Data:** Company presets (`HPCL`, `BPCL`, `IOCL`, `Nayara`, Custom), Tank KL capacities, product color tokens
- **Historical Data:** Date-keyed `daily_records` archive and `pdf_archive` snapshots
- **Temporary Data:** Active form inputs, modal buffers (Tanks Set Up, Kupan), `hasUnsavedChanges`, `isCloudHydrated`

---

# 2. CORE ENUMS, CONSTANTS & UNION TYPES

## 2.1 Enum Definitions

```ts
export type FuelCompany = 'HPCL' | 'BPCL' | 'IOCL' | 'NAYARA' | 'CUSTOM';

export type FuelProduct =
  | 'MS Petrol'
  | 'HSD Diesel'
  | 'XP Speed'
  | 'CNG';

export type TankFuelProduct =
  | 'MS Petrol'
  | 'HSD Diesel'
  | 'XP Speed'; // CNG excluded from underground liquid tanks

export type ShiftCycle = 'T-1';

export type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'LEAVE';

export type PaymentMode =
  | 'CASH'
  | 'UPI'
  | 'PETRO_CARD'
  | 'POS_CARD'
  | 'NEFT_RTGS'
  | 'CHEQUE';

export type LedgerEntryType = 'DEBIT' | 'CREDIT';

export type OtherIncomeCategory =
  | 'Other Income' // Standalone — does not post to external ledger
  | 'Air / Nitrogen'
  | 'Rent / Misc'
  | string;
2.2 Enum DocumentationEnum NameAllowed ValuesPurposeFuelCompanyHPCL, BPCL, IOCL, NAYARA, CUSTOMTank capacity preset & brandingFuelProductMS Petrol, HSD Diesel, XP Speed, CNGActive fuel rates, nozzles & color codingTankFuelProductMS Petrol, HSD Diesel, XP SpeedUnderground liquid storage tanks (excludes CNG)AttendanceStatusPRESENT, ABSENT, HALF_DAY, LEAVEDaily staff attendance trackingPaymentModeCASH, UPI, PETRO_CARD, POS_CARD, NEFT_RTGS, CHEQUEDigital payments, settlements & bank entriesLedgerEntryTypeDEBIT, CREDITCustomer udhar (debit) vs. jama (credit)2.3 ConstantsTypeScriptexport const PRODUCT_COLORS = {
  'MS Petrol':  { bg: '#DCFCE7', text: '#15803D', label: 'Light Green' },
  'HSD Diesel': { bg: '#E0F2FE', text: '#0369A1', label: 'Blue' },
  'XP Speed':   { bg: '#166534', text: '#FFFFFF', label: 'Dark Green' },
  'CNG':        { bg: '#FFEDD5', text: '#C2410C', label: 'Orange' },
} as const;

export const CASH_DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

export const DATE_FORMATS = {
  STORAGE: 'YYYY-MM-DD',
  DISPLAY: 'DD/MM/YYYY',
} as const;

export const CURRENCY = {
  CODE: 'INR',
  SYMBOL: '₹',
  DECIMALS: 2,
} as const;

export const TABLE_NAME = 'pump_station_data' as const;
3. PRIMARY DATA MODELS & ENTITY DEFINITIONS3.1 Entity InventoryEntity IDEntity NamePurposeStorage LocationENT-001PumpStationRowRoot cloud record owning all data for one authenticated accountpublic.pump_station_dataENT-002StationProfilePetrol pump name, company, address, GSTIN & metadatapump_station_data.station_profileENT-003TankConfigUnderground liquid tank setup (company, KL, product)pump_station_data.tank_configsENT-004FuelRatesCurrent daily fuel prices (₹/Ltr or ₹/Kg)pump_station_data.fuel_ratesENT-005DailyShiftRecordComplete Rojmel Hisab snapshot keyed by ISO date (YYYY-MM-DD)pump_station_data.daily_recordsENT-006MpdNozzleEntryIndividual nozzle reading (N1, N2...) within an MPDNested in DailyShiftRecordENT-007LubricantProductMaster lubricant catalog item & selling pricepump_station_data.lubricants_productsENT-008StaffMemberStaff profile (name, role, phone, shift, salary)pump_station_data.staff_rosterENT-009StaffAttendanceRecordDate-wise attendance status per staff memberpump_station_data.staff_attendanceENT-010DebitCreditEntryParty-wise udhar (debit) & jama (credit) ledger entriespump_station_data.debit_credit_ledgerENT-011BankHisabEntryBank deposit, NEFT/RTGS, and digital settlement recordspump_station_data.bank_hisabENT-012StockPatrakEntryFuel tanker inward receipt & dip variance entriespump_station_data.stock_patrakENT-013OtherAccountEntryAdditional custom station ledger accountspump_station_data.other_accountsENT-014InvoiceRecordCustomer / GST bill recordspump_station_data.invoicesENT-015PdfArchiveItemHistorical Rojmel Hisab PDF summary referencepump_station_data.pdf_archive3.2 Individual Entity SpecificationEntity: PumpStationRow (ENT-001)Entity InformationEntity ID: ENT-001Entity Purpose: Top-level multi-tenant row isolated strictly per Supabase Auth userEntity Type: SYSTEMStorage Location: public.pump_station_dataRelated Modules: All modules via dbStorageService.jsField DefinitionsField NameData TypeRequiredDefaultConstraintsDescriptionuser_idUUIDYesauth.uid()Primary Key, FK -> auth.users(id)Authenticated owner IDstation_profileJSONBYes{}Valid JSON objectPump profile detailsdaily_recordsJSONBYes{}Keyed by YYYY-MM-DDAll Rojmel daily sheetsfuel_ratesJSONBYes{}Valid JSON objectLatest fuel pricestank_configsJSONBYes[]Valid JSON arrayUnderground tank setupslubricants_productsJSONBYes[]Valid JSON arrayLubricant master catalogstaff_rosterJSONBYes[]Valid JSON arrayStaff profilespdf_archiveJSONBYes[]Valid JSON arraySaved PDF report referencesbank_hisabJSONBNo[]Valid JSON arrayBank transactionsstock_patrakJSONBNo{}Valid JSON objectFuel stock inward recordssell_patrakJSONBNo{}Valid JSON objectAggregated sales cacheother_accountsJSONBNo[]Valid JSON arrayCustom station accountsdebit_credit_ledgerJSONBNo[]Valid JSON arrayParty udhar/jama ledgerinvoicesJSONBNo[]Valid JSON arrayCustomer invoicestax_dataJSONBNo{}Reserved (Coming Soon)Future tax module statestaff_attendanceJSONBNo{}Keyed by YYYY-MM-DDDaily attendance matrixlubricants_dataJSONBNo{}Valid JSON objectSupplementary lubricant datastation_dataJSONBNo{}Valid JSON objectExtra station configpayloadJSONBNo{}Valid JSON objectConsolidated cloud fallback objectupdated_atTIMESTAMPTZYesnow()ISO timestampLast cloud save timeEntity: StationProfile (ENT-002)TypeScriptexport interface StationProfile {
  stationName: string;       // e.g., "Aksharsai Petroleum"
  company: FuelCompany;
  ownerName?: string;
  address?: string;
  city?: string;
  phone?: string;
  gstin?: string;
  dealerCode?: string;
}
Entity: TankConfig (ENT-003)TypeScriptexport interface TankConfig {
  id: string;                // e.g., "tank-1"
  tankName: string;          // e.g., "Tank 1"
  company: FuelCompany;
  capacityKL: number;        // e.g., 16, 22, 9 (in KL)
  capacityLitres: number;    // capacityKL * 1000
  product: TankFuelProduct;  // Excludes CNG
  dipCm?: number | null;
  volumeLitres?: number | null;
}
Entity: FuelRates (ENT-004)TypeScriptexport interface FuelRates {
  msPetrol: number;
  hsdDiesel: number;
  xpSpeed: number;
  cng: number;
}
Entity: DailyShiftRecord (ENT-005) & MpdNozzleEntry (ENT-006)TypeScriptexport interface MpdNozzleEntry {
  id: string;                // Clean ID: "N1", "N2" (no "(MS)"/"(HSD)" suffix)
  mpdId: string;             // e.g., "MPD-1"
  product: FuelProduct;
  openingReading: number;
  closingReading: number;
  testingLitres: number;
  netSaleLitres: number;     // closingReading - openingReading - testingLitres
  rate: number;
  totalAmount: number;       // netSaleLitres * rate
}

export interface DailyShiftRecord {
  date: string;              // Internal ISO: "YYYY-MM-DD"
  openingSilak: number;
  tanksSnapshot: TankConfig[];
  fuelRates: FuelRates;
  nozzles: MpdNozzleEntry[];
  lubricantsSold: Array<{
    productId: string;
    name: string;
    qty: number;
    unitPrice: number;
    total: number;
  }>;
  creditorsRecovery: Array<{ id: string; partyName: string; amount: number; note?: string }>;
  otherIncome: Array<{ id: string; category: OtherIncomeCategory; amount: number; note?: string }>;
  debitSlips: Array<{ id: string; partyName: string; slipNo?: string; vehicleNo?: string; product?: string; amount: number }>;
  digitalPayments: Array<{ id: string; mode: PaymentMode; label: string; amount: number }>;
  expenses: Array<{ id: string; head: string; amount: number; note?: string }>;
  bankDeposits: Array<{ id: string; bankName: string; amount: number; refNo?: string }>;
  cashDenomination: Record<number, number>; // denomination -> note count
  totalInflow: number;
  totalDeductions: number;
  finalClosingSilak: number;
  savedAt: string;           // ISO timestamp
}
Entity: LubricantProduct (ENT-007)TypeScriptexport interface LubricantProduct {
  id: string;
  name: string;
  brand?: string;
  packVolume: string;        // e.g., "1L", "500ml", "5L"
  unitPrice: number;         // Synced live to Rojmel matrix
  openingStock?: number;
  currentStock?: number;
}
Entity: StaffMember (ENT-008) & StaffAttendanceRecord (ENT-009)TypeScriptexport interface StaffMember {
  id: string;
  name: string;
  role: string;              // e.g., "Filler", "Manager", "Cashier"
  phone?: string;
  shift?: string;            // e.g., "Morning", "Night"
  monthlySalary?: number;
}

export interface StaffAttendanceRecord {
  date: string;              // "YYYY-MM-DD"
  statuses: Record<string, AttendanceStatus>; // staffId -> status
}
Entity: DebitCreditEntry (ENT-010)TypeScriptexport interface DebitCreditEntry {
  id: string;
  date: string;              // "YYYY-MM-DD"
  partyName: string;
  type: LedgerEntryType;     // 'DEBIT' | 'CREDIT'
  amount: number;
  slipNo?: string;
  vehicleNo?: string;
  note?: string;
}
Entities: BankHisabEntry (ENT-011), StockPatrakEntry (ENT-012), OtherAccountEntry (ENT-013), InvoiceRecord (ENT-014), PdfArchiveItem (ENT-015)BankHisabEntry: { id, date, bankName, type: 'DEPOSIT' | 'WITHDRAWAL', mode: PaymentMode, amount, refNo?, note? }StockPatrakEntry: { id, date, tankId, product, openingStockL, inwardReceiptL, salesL, closingBookL, physicalDipL, varianceL }OtherAccountEntry: { id, accountName, category?, balance, note? }InvoiceRecord: { id, invoiceNo, date, customerName, customerGstin?, items: Array<{ desc, qty, rate, gstPercent, amount }>, totalAmount }PdfArchiveItem: { id, date, fileName, totalFuelRevenue, finalClosingSilak, generatedAt }4. ENTITY RELATIONSHIPS & DATA MODEL4.1 Relationship Types1:1 (One-to-One): auth.users <-> public.pump_station_data (one isolated station row per user account)1:N (One-to-Many): PumpStationRow -> TankConfig, LubricantProduct, StaffMember, DailyShiftRecord, DebitCreditEntry, BankHisabEntry, InvoiceRecord, PdfArchiveItem4.2 Relationship InventoryParent EntityChild EntityRelationshipForeign Key / Referenceauth.userspump_station_data1:1pump_station_data.user_idDailyShiftRecordMpdNozzleEntry1:NEmbedded inside date recordLubricantProductDailyShiftRecord.lubricantsSold1:NproductIdStaffMemberStaffAttendanceRecord1:NstaffId keyTankConfigStockPatrakEntry1:NtankId4.3 Entity Relationship DiagramPlaintext                [ auth.users ]
                      |
                      | 1:1 (ON DELETE CASCADE)
                      v
         [ public.pump_station_data ]
          (PK: user_id | RLS Enabled)
                      |
    +-----------------+-----------------+-----------------+
    |                 |                 |                 |
    v                 v                 v                 v
station_profile   tank_configs     daily_records     staff_roster
                      |                 |                 |
                      v                 v                 v
                stock_patrak      nozzles (N1,N2)    staff_attendance
                                  lubricantsSold
                                  debitSlips (grouped by party in PDF)
                                  bankDeposits
                                  expenses
4.4 Relationship Integrity RulesCascade Delete: Deleting a user in auth.users automatically removes their public.pump_station_data row (ON DELETE CASCADE).RLS Isolation: auth.uid() = user_id blocks cross-account reads, updates, or deletes at the database engine level.Orphan Safety: Deleting a lubricant or staff member preserves historical snapshots already saved inside past daily_records.5. APPLICATION STATE & FORM DATA MODELS5.1 Active Form StateControlled inputs inside MasterDailySheet.jsx (Rojmel) keep raw numeric/string values safely coerced via Number(val) || 0 during totals computation while allowing empty textboxes during active typing (no forced leading zeros blocking edits).5.2 Computed / Derived StateTypeScriptexport interface RojmelComputedSummary {
  totalFuelLitres: number;
  fuelRevenue: number;
  lubricantsRevenue: number;
  creditorsTotal: number;
  otherIncomeTotal: number;
  totalInflow: number;
  debitSlipsTotal: number;
  digitalPaymentsTotal: number;
  expensesTotal: number;
  bankDepositsTotal: number;
  totalDeductions: number;
  finalClosingSilak: number;
  cashDenominationTotal: number;
  cashDifference: number;
}
5.3 Filter, Search & Pagination StateHistorical Data: Client-side filter by DD/MM/YYYY date string (searchQuery).Debit - Credit Ledger: Filter by partyName or date.Lubricants / Staff: Inline edit state tracking editingId and draft edit values.6. BUSINESS LOGIC & MATHEMATICAL FORMULAS6.1 Business Rule InventoryRule IDRule NameDescriptionRelated ModuleBR-001T-1 Working DateRojmel master date acts as global accounting date across modulesRojmel / GlobalBR-002Standalone Other IncomeSelecting "Other Income" in dropdown stays strictly inside Other Income totalRojmelBR-003Live Lubricant Price SyncEditing a lubricant's unit price updates Rojmel matrix automaticallyLubricants -> RojmelBR-004Party Debit GroupingCustomer debit slips are grouped dynamically by partyName in ROJMEL HISAB PDFPDF GeneratorBR-005Cloud Hydration GuardNo automatic upsert runs while isCloudHydrated === falseApp / Cloud Sync6.2 Formula DocumentationFormula 1: Nozzle Net Sale (Litres / Kg)$$\text{Net Sale} = \max(0, \text{Closing Reading} - \text{Opening Reading} - \text{Testing Litres})$$TypeScriptexport function calculateNozzleNetSale(
  opening: number,
  closing: number,
  testing: number
): number {
  const o = Number(opening) || 0;
  const c = Number(closing) || 0;
  const t = Number(testing) || 0;
  return Number(Math.max(0, c - o - t).toFixed(2));
}
Formula 2: Total Inflow (Rojmel)$$\text{Total Inflow} = \text{Opening Silak} + \text{Fuel Revenue} + \text{Lubricants Revenue} + \text{Creditors Total} + \text{Other Income Total}$$Formula 3: Total Deductions (Rojmel)$$\text{Total Deductions} = \text{Debit Slips} + \text{Digital/Card Payments} + \text{Expenses} + \text{Bank Deposits}$$Formula 4: Final Closing Silak (Shree Silak)$$\text{Final Closing Silak} = \text{Total Inflow} - \text{Total Deductions}$$Formula 5: Cash Denomination (Kupan) Total$$\text{Cash Total} = \sum (\text{Denomination} \times \text{Note Count})$$Calculation Rules:Rounding: Standard 2-decimal precision (Number(val.toFixed(2))) for currency (₹) and dispensed fuel volume (L / Kg).Edge Cases: Missing, null, empty string, or invalid inputs safely default to 0 to prevent NaN, Infinity, or string concatenation ("100" + 50).7. INPUT VALIDATION & DATA CONSTRAINTS7.1 Field-Level ValidationFieldData TypeRequiredValidation RuleError MessageemailstringYesValid email formatPlease enter a valid email address.passwordstringYesMinimum 6 charactersPassword must be at least 6 characters.activeDatestringYesValid ISO YYYY-MM-DD datePlease select a valid working date.opening / closing / testingnumberNoNumeric >= 0 (defaults to 0)Safe fallback to 0ratenumberNoNumeric >= 0Safe fallback to 0capacityKLnumberYesPositive numeric > 0 (excludes CNG)Enter a valid tank capacity in KL.partyNamestringYes (slips)Non-empty trimmed stringParty name is required.7.2 Validation BehaviorLive calculations update safely on every input change without throwing NaN.Cloud saves execute only when the user is authenticated and isCloudHydrated === true.Failed Supabase writes display explicit red error toasts (Cloud Save Failed: ...) and keep hasUnsavedChanges = true.8. STORAGE ARCHITECTURE & PERSISTENCE8.1 Storage SelectionSelected Storage: Supabase PostgreSQL (public.pump_station_data) — 100% Cloud-Only SaaS persistence.8.2 Storage InventoryStorage NameData StoredPurposePersistenceauth.users (Supabase)Login accounts & Google OAuth linksAuthenticationCloud Persistentpublic.pump_station_dataAll station ERP data per user_idPrimary Single Source of TruthCloud PersistentBrowser Auth TokenSupabase session JWTKeep user logged in across reloadsBrowser Session8.3 Backup & Export FormatsPDF (ROJMEL HISAB): Clean B&W-printable report with Underground Tanks Status box above Fuel Nozzle Summary, party-grouped customer debits, and highlighted Final Closing Silak.PDF (Invoice Maker): Printable GST/customer invoice.CSV (Lubricants): Clean product list and pricing export.9. SCHEMA VERSIONING & DATA MIGRATIONCurrent Schema Version: v1.0Migration Strategy: Additive & non-destructive. New columns/JSON keys are added with DEFAULT '{}'::jsonb / DEFAULT '[]'::jsonb, and client hydration merges existing cloud data with safe default objects so future Vercel updates never overwrite older saved records.VersionChangesMigration Requiredv1.0Initial cloud-only public.pump_station_data schema with RLS & JSONB columnsNo10. DATE, TIME, NUMBER & UNIT FORMATTINGInternal Date Format: ISO YYYY-MM-DD (keys in daily_records & staff_attendance)UI & PDF Display Date Format: DD/MM/YYYY (IST — Asia/Kolkata)Currency: Indian Rupee (INR, symbol ₹), 2 decimal precision (0.00)Fuel Units: Litres (L) for MS Petrol / HSD Diesel / XP Speed; Kilograms (Kg) for CNG; Kilolitres (KL, 1 KL = 1,000 L) for tank capacities; Centimetres (cm) for dip levels.11. DATA INTEGRITY & SECURITY RULESRLS Enforcement: ALTER TABLE public.pump_station_data ENABLE ROW LEVEL SECURITY; with policy auth.uid() = user_id for ALL operations under authenticated.Grants: GRANT ALL ON TABLE public.pump_station_data TO authenticated, anon, service_role;Credential Protection: Zero service_role keys or OAuth secrets in frontend code or Git repository.Audit Fields: updated_at TIMESTAMPTZ DEFAULT now() tracks the latest successful cloud write.12. IMPORT, EXPORT & DATA INTEROPERABILITYLubricants CSV Export: Exports product name, brand, pack volume, unit price, and stock levels cleanly (no Print Sheet button in header).Rojmel PDF Export: Self-contained client-side PDF download via jsPDF formatted for B&W office printing.13. API DATA CONTRACTSTypeScriptexport interface SupabaseSaveResult {
  success: boolean;
  data: PumpStationRow | null;
  error: string | null;
}
Read: supabase.from('pump_station_data').select('*').eq('user_id', user.id).maybeSingle()Write: supabase.from('pump_station_data').upsert({ user_id: user.id, ...state, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })14. SCHEMA IMPLEMENTATION RULESNever re-introduce localStorage persistence for station business data.Always guard cloud writes behind isCloudHydrated === true.Scope every Supabase read/write strictly by user.id.Use Number(val) || 0 and optional chaining (?.) on all nested cloud data reads.Keep N1, N2 nozzle IDs free of (MS)/(HSD) suffixes and UI/PDF free of "Section A/B/C" labels.Update SCHEMA.md before adding breaking changes to public.pump_station_data.15. FINAL SCHEMA VALIDATION CHECKLISTData Models[x] All 15 entities identified and typed.[x] All columns of public.pump_station_data documented.[x] Required fields, defaults, and JSONB structures defined.Relationships & Security[x] 1:1 link to auth.users(id) (ON DELETE CASCADE) documented.[x] PostgreSQL RLS (auth.uid() = user_id) enforced.Business Logic & Validation[x] Core Rojmel formulas (Net Sale, Total Inflow, Total Deductions, Final Closing Silak, Kupan) documented.[x] Safe numeric coercion and edge cases covered.Storage & Formatting[x] 100% online Supabase Cloud-only storage finalized.[x] DD/MM/YYYY display / ISO YYYY-MM-DD storage / ₹ currency locks documented.FINAL SCHEMA DIRECTIVEThis document is the single source of truth for MY PUMP — Fuel Station ERP data structures, business rules, formulas, validation requirements, and Supabase cloud persistence contracts.Priority Order:Data CorrectnessData IntegrityBusiness Logic AccuracyValidationSecurityMaintainabilityPerformanceEnd of Schema Document.