# PRD: MY PUMP — Fuel Station ERP

## 1. Product Identity
- **Name:** MY PUMP (Fuel Station ERP)
- **Version:** v1.0 (Live Cloud SaaS)
- **One-Line Purpose:** Petrol pump owners aur managers ke liye daily shift accounting (Rojmel Hisab), nozzle readings, underground tank dip tracking, lubricants inventory, party udhar ledger, aur PDF report generation ko ek hi online cloud portal mein manage karna.
- **Target Platforms:** Online Web Portal (`my-pump-erp.vercel.app`) — Hosted on Vercel
- **Monetization Model:** Paid Subscription (SaaS — multi-user petrol station accounts)

## 2. Target Users & Environment
- **Primary Users:** Petrol Pump Owners, Station Managers, Cashiers, aur Munims (HPCL, BPCL, IOCL, Nayara, aur custom stations)
- **Network Mode:** 100% Online Cloud-Only (Supabase Auth & PostgreSQL Database `pump_station_data` as Single Source of Truth; zero offline `.exe` or `localStorage` data reliance)
- **Primary Screen Size:** Desktop-First (1024px–1440px+ office PCs) + Responsive Tablet/Mobile viewing

## 3. Navigation & Screen Map (Pages / Tabs)
- **Left Sidebar Menu:**
  1. **Dashboard:** Station overview, active fuel sales summary, aur quick operational metrics.
  2. **Rojmel:** Master daily shift entry sheet — Underground Tanks dip/litres, Current Fuel Rates, MPD Nozzle readings, Lubricants Matrix, Creditors (Jama Recovery), Other Income, Customer Debit Slips (Udhar Khata), Digital Payment & Petro Card Settlement, Daily Expenses (Kharch), Bank Deposits, Cash Denomination (Kupan), aur Final Shree Silak calculation.
  3. **Historical Data:** Purani saved dates ka shift archive, search/filter by date, aur saved Rojmel Hisab PDF re-download.
  4. **Stock Patrak:** Fuel stock inward/outward tracking aur tank reconciliation.
  5. **Lubricants:** Lubricant products master list (add, inline edit price/volume/name, delete), stock tracking, aur CSV export (clean header without Print Sheet button).
  6. **Sell Patrak:** Date-wise fuel sales summary aur reporting.
  7. **Other Accounts:** Additional station ledger accounts management.
  8. **Debit - Credit Ledger:** Customer/party udhar aur jama khata tracking.
  9. **Bank Hisab:** Station bank deposits aur transaction entries.
  10. **Invoice Maker:** GST/customer bill aur invoice generation.
  11. **Tax:** Placeholder screen ("Coming Soon").
  12. **Staff Attendance:** Staff roster profiles (add, inline edit name/role/phone/shift/salary, delete) aur daily attendance management.
  13. **Settings:** Station profile details, Tanks Set Up, aur account configuration.

## 4. Core Features (In-Scope — Exact Rules)
1. **Underground Tanks Set Up & Daily Dip Entry:**
   - **Inputs:** Company (`HPCL`, `BPCL`, `IOCL`, `Nayara`, Custom), Tank capacity (KL — CNG excluded), Fuel product (`MS Petrol`, `HSD Diesel`, `XP Speed`), daily Dip Level (cm), aur Remaining Volume (Litres).
   - **Process / Formula:** Dynamic product color-coding (Petrol: Light Green, Diesel: Blue, Speed Petrol: Dark Green, CNG: Orange) aur product-wise total remaining volume aggregation.
   - **Output:** Live Underground Tanks status cards in Rojmel + dedicated **Underground Tanks Status** box above Fuel Nozzle Summary in the PDF report.
2. **Rojmel Daily Shift Calculation Engine:**
   - **Inputs:** Active working date (T-1 shift cycle), Fuel Rates (₹/Ltr), MPD-wise Nozzle IDs (`N1`, `N2` format — without `(MS)`/`(HSD)` suffix), Opening/Closing/Testing readings, Lubricants sales, Creditor Jama recovery, Other Income (includes standalone `"Other Income"` dropdown option), Debit Slips, Digital/Petro Card payments, Expenses, Bank Deposits, aur Cash Denomination (Kupan).
   - **Process / Formula:**
     - `Net Sale (L) = Closing - Opening - Testing`
     - `Total Fuel Revenue = Sum of (Net Sale × Rate)`
     - `Total Inflow = Opening Silak + Fuel Revenue + Lubricants Revenue + Creditors Total + Other Income Total`
     - `Final Closing Silak = Total Inflow - (Debit Slips + Digital/Card Payments + Expenses + Bank Deposits)`
   - **Output:** Clean, label-free UI (no `"Section A/B/C..."` prefixes), real-time totals, aur printable B&W-friendly **`ROJMEL HISAB`** PDF with party-wise grouped debits aur highlighted Final Closing Silak.
3. **Inline Staff & Lubricants Editing:**
   - **Inputs:** Click Edit (`✏️`) icon on any staff profile or lubricant row.
   - **Process / Formula:** Open pre-filled inline editor/modal -> Update fields (name, pack volume, unit price, salary, etc.) -> Sync changes immediately to Supabase `pump_station_data` (updated lubricant price automatically syncs to Rojmel).
   - **Output:** Updated row reflected instantly across connected modules without deleting/recreating profiles.
4. **Records / Historical Data & Cloud Sync:**
   - Save records directly to Supabase Cloud (`pump_station_data`) under authenticated `user_id` with `DD/MM/YYYY` display date (stored as ISO `YYYY-MM-DD`).
   - Strict multi-account isolation via `user_id` + non-destructive deep-merge hydration (`isCloudHydrated` flag) so future Vercel code updates never wipe existing saved user data.
   - Re-open or re-download any historical date's snapshot from **Historical Data**.

## 5. User Flows (Button Dabane Par Kya Hoga)
- **Sign In / Sign Up Action:** User logs in via Email/Password or **Continue with Google** (Supabase OAuth) -> Previous in-memory state resets -> Fetch user's `pump_station_data` row from Supabase -> Hydrate workspace.
- **Calculate Action:** User enters nozzle readings, dips, rates, or receipts -> All sub-totals and Final Shree Silak update live automatically.
- **Save / Submit Action (`Save (Ctrl+S)` or Unsaved Changes modal `Yes`):** Validate inputs & compute totals safely -> Upsert record directly to Supabase Cloud under `user.id` -> Confirm server write -> Show green `"Saved to Cloud"` toast -> Clear `hasUnsavedChanges`. (On failure, show red error toast and keep `hasUnsavedChanges = true`).
- **Clear / Reset Action:** On Logout or Account Switch, wipe all React states back to clean defaults and set `isCloudHydrated = false` to prevent cross-account data leakage.
- **Delete Action:** Click Delete icon on MPD, nozzle, slip, staff, or lubricant row -> Remove item / update list immediately -> Mark unsaved changes or persist to Supabase.

## 6. Validation Rules & Edge Cases (Galti Rokne Ke Niyam)
- All numeric totals use safe conversion (`Number(val) || 0`) to prevent `NaN`, `Infinity`, or string-concatenation bugs.
- Every array/object access from cloud data uses optional chaining (`?.`) and default fallbacks (`|| []`, `|| {}`) so brand-new accounts or empty dates render cleanly without crashes.
- No automatic background upsert fires while `isCloudHydrated === false` (protects existing cloud records during boot/deployment updates).
- `"Other Income"` dropdown entry stays standalone inside Other Income total and does not post to any external ledger.
- **Formatting Lock:** All visible dates strictly `DD/MM/YYYY` (stored as ISO `YYYY-MM-DD`); currency in `₹`.

## 7. Monetization & Ad-Safe Layout Rules (If AdMob/AdSense Enabled)
- **Ad-Free SaaS Workspace:** No AdMob/AdSense banners or interstitial ads inside the ERP dashboard (paid subscription B2B tool).

## 8. Out-of-Scope (Strict Guardrails — Kya NAHI Banana Hai)
- NO offline Electron (`.exe`) desktop app or local-only `localStorage` database fallback.
- NO `"Section A"`, `"Section B"`, `"Section C"`, etc. label prefixes anywhere in the UI or PDF.
- NO `"Print Sheet"` button inside the Lubricants module header.
- NO `(MS)`/`(HSD)` suffixes inside Nozzle ID badges (display strictly `N1`, `N2`, etc.).
- NO live Tax filing/GST computation yet (keep Tax module as `"Coming Soon"` placeholder).