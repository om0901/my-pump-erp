# DESIGN.md: MY PUMP — Fuel Station ERP
# SCREEN ARCHITECTURE & WIREFRAME SPECIFICATION

## Global Design System Tokens (Applied Across All Screens)
- **Typography:** `Inter`, sans-serif (Clean, minimal, high-legibility numeric tabular alignment)
- **Color Palette:**
  - **Sidebar / Navigation Rail:** Pitch Navy / Dark Slate (`#0B1220` / `#0F172A`)
  - **Primary Action / Accent:** Ice Blue / Sky Blue (`#0284C7` / `#0EA5E9`)
  - **Workspace Background:** Soft Ice Slate (`#F1F5F9` / `#F8FAFC`)
  - **Surface Cards:** Pure White (`#FFFFFF`) with subtle `1px solid #E2E8F0` border and `8px–12px` radius
  - **Fuel Product Coding:**
    - MS (Petrol): Light Green (`#DCFCE7` bg / `#15803D` text)
    - HSD (Diesel): Sky Blue (`#E0F2FE` bg / `#0369A1` text)
    - XP (Speed Petrol): Dark Green (`#166534` bg / `#FFFFFF` text)
    - CNG: Orange (`#FFEDD5` bg / `#C2410C` text)
  - **Status Feedback:** Success Emerald (`#10B981`), Warning Amber (`#F59E0B`), Error Red (`#EF4444`)
- **Formatting Lock:** Dates strictly `DD/MM/YYYY` (stored ISO `YYYY-MM-DD`); Currency strictly `₹`.

---

## 1. Screen Identification
Analyzing `PRD.md` and live portal functionality (`my-pump-erp.vercel.app`), the application requires **16 distinct screens/modals** across 3 functional domains:
- **Authentication (1):** AuthPortal (Login / Sign Up / Google OAuth)
- **Main Application (13):** Dashboard, Rojmel, Historical Data, Stock Patrak, Lubricants, Sell Patrak, Other Accounts, Debit-Credit Ledger, Bank Hisab, Invoice Maker, Tax (Coming Soon), Staff Attendance, Error Recovery Boundary
- **Settings & Configuration (2):** Settings (Station Profile & Account), Tanks Set Up Modal / Cash Denomination (Kupan) Modal (mapped within Rojmel & Settings workflows)

---

## 2. Screen Inventory

| Screen ID | Screen Name | Screen Type | Purpose | Entry Point | Main Components | Primary Action | Secondary Actions | Navigation | Access Permission |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `SCR-01` | AuthPortal | Form / Auth | Authenticate users via Email/Password or Google OAuth | App boot (unauthenticated) | Brand Logo, Email/Pass Form, Continue with Google button | Sign In / Sign Up | Switch Login/Register, Google OAuth | -> `SCR-02` / `SCR-03` | Public |
| `SCR-02` | Dashboard | Dashboard | High-level fuel sales & station metrics overview | Sidebar -> Dashboard | KPI Cards, Fuel Dispensed Summary, Recent Activity | View Live Summary | Quick jump to Rojmel | Sidebar links | Authenticated (`user_id`) |
| `SCR-03` | Rojmel (Master Daily Sheet) | Form / Workspace | Daily shift accounting, tanks dip, nozzle readings, receipts, deductions, Final Shree Silak | Sidebar -> Rojmel | Date Picker, Underground Tanks, Fuel Rates, MPD Nozzle Grid, Lubricants, Creditors, Other Income, Debit Slips, Digital/Expenses/Bank, Final Silak Bar | Save (Ctrl+S) | Cash Denomination (Kupan), Tanks Set Up, Generate PDF | All modules via Sidebar | Authenticated (`user_id`) |
| `SCR-04` | Historical Data | List / Report | Archive of saved dates with re-open & PDF re-download | Sidebar -> Historical Data | Date Search/Filter, Saved Shift Table, Action Buttons | Re-download Rojmel PDF | View / Open date in Rojmel | -> `SCR-03` | Authenticated (`user_id`) |
| `SCR-05` | Stock Patrak | List / Form | Fuel stock inward/outward tracking & tank reconciliation | Sidebar -> Stock Patrak | Date Filter, Tank Stock Table, Inward Receipt Form | Save Stock Entry | View Tank Variance | Sidebar links | Authenticated (`user_id`) |
| `SCR-06` | Lubricants | List / Form | Lubricant catalog master, pricing, stock, and sales matrix | Sidebar -> Lubricants | Add Product Form, Lubricant Table, Inline Edit Row, CSV Export | Add / Edit Lubricant | Export CSV, Delete Product | Syncs to `SCR-03` | Authenticated (`user_id`) |
| `SCR-07` | Sell Patrak | Report / List | Date-wise fuel sales aggregation & reporting | Sidebar -> Sell Patrak | Date Range Picker, Fuel-wise Sales Summary Table | Filter Sales Report | View Nozzle Breakdown | Sidebar links | Authenticated (`user_id`) |
| `SCR-08` | Other Accounts | List / Form | Additional station ledger accounts management | Sidebar -> Other Accounts | Account List Table, Add/Edit Account Modal | Save Account Entry | Delete Account | Sidebar links | Authenticated (`user_id`) |
| `SCR-09` | Debit - Credit Ledger | List / Form | Customer/party udhar (debit) and jama (credit) tracking | Sidebar -> Debit - Credit Ledger | Party List, Running Balance Table, Entry Form | Record Jama / Udhar | Search Party, View Statement | Syncs with `SCR-03` | Authenticated (`user_id`) |
| `SCR-10` | Bank Hisab | List / Form | Station bank deposits and transaction ledger | Sidebar -> Bank Hisab | Bank Transaction Table, Deposit Entry Form | Save Bank Entry | Filter by Date/Bank | Syncs with `SCR-03` | Authenticated (`user_id`) |
| `SCR-11` | Invoice Maker | Form / Report | GST/Customer bill and invoice generation | Sidebar -> Invoice Maker | Customer Info Form, Line Item Grid, Tax/Total Box | Generate Invoice PDF | Clear Form, Print | Sidebar links | Authenticated (`user_id`) |
| `SCR-12` | Tax | Placeholder | Reserved future module ("Coming Soon") | Sidebar -> Tax | Clean Coming Soon Card | None | Navigate to other tabs | Sidebar links | Authenticated (`user_id`) |
| `SCR-13` | Staff Attendance | List / Form | Staff roster profiles (inline edit) & daily attendance | Sidebar -> Staff Attendance | Add Staff Form, Staff Table, Attendance Toggle Grid | Mark Attendance / Edit Staff | Delete Staff Profile | Sidebar links | Authenticated (`user_id`) |
| `SCR-14` | Settings | Settings | Station profile, company details, and account controls | Sidebar -> Settings | Station Profile Form, Tank Setup trigger, Sign Out | Save Station Settings | Open Tanks Set Up, Logout | -> `SCR-01` on logout | Authenticated (`user_id`) |
| `MOD-01` | Tanks Set Up & Kupan Modals | Modal / Overlay | Dynamic tank capacity setup & cash denomination calculator | Buttons inside `SCR-03` / `SCR-14` | Company/KL selectors, Denomination counter table | Apply & Save | Close / Cancel | Returns to `SCR-03` | Authenticated (`user_id`) |
| `SYS-01` | Error Recovery Boundary | System / Error | Graceful crash recovery without losing user cloud data | Automatic on runtime crash | Alert Icon, Error Message, Recover Button | Recover Software Workspace | Hard Refresh | Reloads active screen | System / All |

---

## 3. Screen Hierarchy

```text
MY PUMP ERP (Cloud SaaS Portal)
│
├── Authentication
│   └── SCR-01: AuthPortal (Email/Password + Google OAuth)
│
├── Main Application
│   ├── SCR-02: Dashboard
│   ├── SCR-03: Rojmel (Master Daily Sheet)
│   │   ├── MOD-01A: Tanks Set Up Modal
│   │   ├── MOD-01B: Cash Denomination (Kupan) Modal
│   │   └── MOD-01C: Unsaved Changes Confirmation Modal
│   ├── SCR-04: Historical Data (Saved Rojmel PDFs & Archive)
│   ├── SCR-05: Stock Patrak
│   ├── SCR-06: Lubricants (Inline Edit + CSV Export)
│   ├── SCR-07: Sell Patrak
│   ├── SCR-08: Other Accounts
│   ├── SCR-09: Debit - Credit Ledger
│   ├── SCR-10: Bank Hisab
│   ├── SCR-11: Invoice Maker
│   ├── SCR-12: Tax (Coming Soon)
│   └── SCR-13: Staff Attendance (Inline Edit)
│
├── Settings
│   └── SCR-14: Settings (Station Profile & Logout)
│
└── System Safety
    └── SYS-01: Error Recovery Boundary
4. Individual Screen Design SpecificationSCR-01: AuthPortalA. Screen InformationPurpose: Authenticate petrol pump owners securely via Supabase Auth (user_id).Screen Type: Authentication FormTarget User: Pump Owners, Managers, CashiersEntry Point: Direct URL visit (my-pump-erp.vercel.app) when unauthenticated or after logout.Exit / Navigation: Navigates to SCR-03 (Rojmel) or SCR-02 (Dashboard) after successful login.B. Layout ArchitectureMain Content: Centered glass/white card on pitch-navy dark gradient background with MY PUMP brand logo, Continue with Google button, OR divider, Email & Password fields, and Sign In / Sign Up toggle.C. Component BreakdownComponentTypePurposeInteractionGoogle OAuth ButtonPrimary ButtonOne-click Google loginTriggers supabase.auth.signInWithOAuth({ provider: 'google' })Email / Password InputsForm InputsStandard account login/signupValidates email format & password lengthAuth Mode ToggleText LinkSwitch Login <-> Sign UpUpdates submit handler and button labelD. Visual WireframePlaintext+-------------------------------------------------------+
|                   [ MY PUMP LOGO ]                    |
|              Fuel Station Cloud ERP                   |
|                                                       |
|   +-----------------------------------------------+   |
|   |   [G]  Continue with Google                   |   |
|   +-----------------------------------------------+   |
|   ------------------  OR  -------------------------   |
|   Email:    [ user@station.com                  ]     |
|   Password: [ ••••••••••••••••                  ]     |
|   +-----------------------------------------------+   |
|   |              Sign In to Portal                |   |
|   +-----------------------------------------------+   |
|         Don't have an account? Sign Up                |
+-------------------------------------------------------+
E. User InteractionsClicking Continue with Google redirects to Google account chooser and returns with authenticated session.Successful auth clears stale in-memory state and triggers fresh Supabase pump_station_data fetch.F. Screen StatesDefault, Loading (Signing in...), Error (Invalid credentials / OAuth error banner), Disabled (submitting).G. Responsive BehaviorDesktop / Tablet: Centered 420px card with generous backdrop padding.Mobile: Full-width card (92% width) with comfortable tap targets.H. Design ComponentsDark slate background (#0B1220), crisp white card (#FFFFFF), Inter typography, Google G icon, Sky-blue CTA (#0284C7).SCR-02: DashboardA. Screen InformationPurpose: Instant visual overview of daily fuel sales, tank status, and station health.Screen Type: DashboardTarget User: Pump Owners & ManagersEntry Point: Sidebar -> DashboardExit / Navigation: Any module via SidebarB. Layout ArchitectureHeader: Station Name, Active Date (DD/MM/YYYY), Save (Ctrl+S), User Profile Pill.Sidebar: Persistent collapsible dark navigation rail.Main Content: Top KPI stat cards row + fuel dispensed summary + quick action links.C. Component BreakdownComponentTypePurposeInteractionKPI CardsStat CardsShow MS/HSD/XP/CNG totals & cash flowRead-only live cloud dataQuick Jump ButtonButtonOpen active Rojmel sheetNavigates to SCR-03D. Visual WireframePlaintext+------------+------------------------------------------+
|  SIDEBAR   | STATION NAME | DD/MM/YYYY | Save | User  |
|  MY PUMP   +------------------------------------------+
| >Dashboard | [MS Sales ₹] [HSD Sales ₹] [Lubricants]  |
|  Rojmel    | [Final Silak ₹] [Tank Summary]           |
|  Hist.Data |                                          |
|  Stock     | [ Quick Overview Cards / Daily Metrics ] |
+------------+------------------------------------------+
E. User InteractionsReads strictly from hydrated Supabase cloud state (isCloudHydrated === true).F. Screen StatesDefault, Loading (fetching cloud data), Empty (brand-new station shows clean 0.00 KPIs).G. Responsive BehaviorDesktop: 4-column KPI grid. Tablet: 2-column grid. Mobile: Stacked 1-column cards.H. Design ComponentsReusable StatCard, color-coded fuel badges, Inter bold numerals.SCR-03: Rojmel (Master Daily Sheet)A. Screen InformationPurpose: Core daily shift entry screen managing Tanks, Rates, MPDs/Nozzles, Lubricants, Receipts, Deductions, and Final Shree Silak.Screen Type: Master Form / WorkspaceTarget User: Pump Managers, Cashiers, OwnersEntry Point: Sidebar -> Rojmel (Default landing workspace)Exit / Navigation: Any module via Sidebar (triggers Unsaved Changes modal if hasUnsavedChanges === true)B. Layout ArchitectureHeader: Station Name, Master Working Date (DD/MM/YYYY), Unsaved indicator pill, Save (Ctrl+S) button, User dropdown.Sidebar: Dark collapsible left rail.Main Content:Top Action Row (Active Date badge, Cash Denomination (Kupan), Save (Ctrl+S))Dual-Column Panel: Underground Tanks (with Tanks Set Up button) + Current Fuel Rates (₹/Ltr)Daily Shift Entry (Fuel Grid) — MPD containers with N1, N2 nozzle rowsLubricants Sales Matrix (synced strictly with SCR-06)Creditors (Jama Recovery) & Other Income (includes standalone "Other Income" dropdown)Customer Debit Slips (Udhar), Digital/Card Payments, Expenses, Bank DepositsFooter / Floating Elements: Sticky Final Closing Silak summary bar + Toast notifications (Success emerald / Error red).C. Component BreakdownComponentTypePurposeInteractionActive Date PickerDate InputSets global T-1 working dateLoads date record from cloudUnderground Tank CardsCardsShows company, KL capacity, Dip (cm), Volume (L)Editable dip/litres inputsTanks Set Up ButtonModal TriggerConfigure HPCL/BPCL/IOCL/Nayara/Custom tanksOpens MOD-01ANozzle GridEditable TableOpening, Closing, Testing, Sales (L), Rate, TotalLive formula calculationSave (Ctrl+S)Primary ButtonPersists all state to Supabase pump_station_dataUpserts cloud row, resets unsaved flagGenerate PDFAction ButtonExports clean ROJMEL HISAB PDF (with Tanks Status box above Nozzle Summary)Downloads B&W-friendly PDFD. Visual WireframePlaintext+------------+------------------------------------------------------+
|  SIDEBAR   | AKSHARSAI PETROLEUM | DD/MM/YYYY | Unsaved | Save    |
|  MY PUMP   +------------------------------------------------------+
|  Dashboard | [Active Date: DD/MM/YYYY]  [Kupan] [Save (Ctrl+S)]   |
| >Rojmel    | +-------------------------+ +----------------------+ |
|  Hist.Data | | Underground Tanks [Set] | | Current Fuel Rates   | |
|  Stock     | | [T1 HSD] [T2] [T3 MS]   | | MS: ₹101  HSD: ₹97   | |
|  Lubes     | | Dip(cm) / Litres(L)     | | [Apply Rates]        | |
|  ...       | +-------------------------+ +----------------------+ |
|            | +--------------------------------------------------+ |
|            | | MPD 1 (Nozzles: N1, N2...)            [+Nozzle]  | |
|            | | ID | Product | Open | Close | Test | Sale | Tot  | |
|            | +--------------------------------------------------+ |
|            | | Lubricants | Creditors | Other Income            | |
|            | | Debit Slips | Digital/Card | Expenses | Bank     | |
|            | +--------------------------------------------------+ |
|            | | FINAL SHREE SILAK: ₹XX,XXX.XX  [Download PDF]    | |
+------------+------------------------------------------------------+
E. User InteractionsEvery numeric edit updates totals immediately via safe Number(val) || 0 guards.Clicking Save (Ctrl+S) or pressing keyboard Ctrl+S writes straight to Supabase Cloud and shows emerald confirmation toast.Leaving with unsaved edits triggers Unsaved Changes Modal (Yes saves & navigates, No discards, Cancel stays).F. Screen StatesDefault, Loading (cloud hydration spinner), Empty (new date starts with clean zeroed rows), Success (Saved to Cloud), Error (Cloud Save Failed: ...), Validation (prevents NaN / negative glitches).G. Responsive BehaviorDesktop: Full 2-column Tanks+Rates split, full-width MPD table.Tablet / Mobile: Stacked cards with horizontal scroll inside wide nozzle tables.H. Design ComponentsClean label-free headings (no "Section A/B/C" prefixes), crisp N1/N2 badges (no (MS)/(HSD) suffix), product-colored tank badges.SCR-04: Historical DataA. Screen InformationPurpose: Browse previously saved dates, verify daily logs, and re-download archived ROJMEL HISAB PDFs.Screen Type: List / Report ArchiveTarget User: Pump Owners & AccountantsEntry Point: Sidebar -> Historical DataExit / Navigation: Open selected date in SCR-03B. Layout ArchitectureMain Content: Date search/filter bar + sortable table of saved shift dates (Date DD/MM/YYYY, Total Fuel Sales, Final Silak, View/Open button, Download PDF button).C. Component BreakdownComponentTypePurposeInteractionDate Search InputSearch BarFilter archive by DD/MM/YYYYInstant client-side filteringArchive TableData TableDisplay saved shift summariesClick Open / Re-download PDFD. Visual WireframePlaintext+------------+------------------------------------------+
|  SIDEBAR   | Historical Data   [Search DD/MM/YYYY...] |
| >Hist.Data +------------------------------------------+
|            | Date       | Fuel Sale | Silak  | Action |
|            | 15/12/2026 | ₹4,04,050 | ₹XX,XX | [PDF]  |
+------------+------------------------------------------+
E. User InteractionsClicking PDF regenerates that exact saved date's ROJMEL HISAB PDF including its Underground Tanks Status box and party-grouped debits.F. Screen StatesDefault, Loading, Empty (No historical records saved yet), Error.G. Responsive BehaviorDesktop full table; Tablet/Mobile horizontally scrollable table.H. Design ComponentsStandard bordered white card table, sky-blue PDF action buttons.SCR-05 to SCR-11: Operational Ledger & Master Modules(Stock Patrak, Lubricants, Sell Patrak, Other Accounts, Debit-Credit Ledger, Bank Hisab, Invoice Maker)SCR-05 Stock Patrak: Tracks tank-wise inward receipts, closing dip vs. book stock variance. Layout: Filter bar + Tank Stock ledger table + Add Receipt modal.SCR-06 Lubricants: Master product catalog with Add form, inline Edit (✏️) row editing (name, pack volume, unit price synced live to Rojmel), Delete confirmation, and CSV Export button (clean header without any Print Sheet button).SCR-07 Sell Patrak: Date-range fuel sales summary report aggregated across saved shifts. Layout: Date range selector + MS/HSD/XP/CNG totals table.SCR-08 Other Accounts: Manages custom station ledger accounts with Add/Edit/Delete rows synced to Supabase.SCR-09 Debit - Credit Ledger: Party-wise udhar (debit) and jama (credit) tracking with search bar, running balance, and quick recovery entries integrated with Rojmel.SCR-10 Bank Hisab: Station bank deposits, NEFT/RTGS/UPI settlements, and running bank balance table.SCR-11 Invoice Maker: Customer/GST bill generator with customer fields, line-item table, tax/total calculation, and instant PDF export.SCR-12: Tax (Placeholder)A. Screen InformationPurpose: Reserved module slot for future GST/tax filing features.Screen Type: PlaceholderEntry Point: Sidebar -> TaxB. Layout ArchitectureMain Content: Centered minimal white card displaying clean "Coming Soon" badge and short description.D. Visual WireframePlaintext+------------+------------------------------------------+
|  SIDEBAR   |                  [ ICON ]                |
| >Tax       |                Coming Soon               |
|            |    Tax & GST reporting is under build.   |
+------------+------------------------------------------+
SCR-13: Staff AttendanceA. Screen InformationPurpose: Manage staff profiles (with inline Edit) and record daily shift attendance.Screen Type: List / FormEntry Point: Sidebar -> Staff AttendanceB. Layout ArchitectureMain Content: Add Staff form + Staff Roster table with inline Edit (✏️) (name, role, phone, shift, salary) and Delete actions + Attendance toggle matrix.E. User InteractionsClicking Edit (✏️) opens pre-filled inline editor/modal; saving updates Supabase immediately without deleting/recreating profiles.SCR-14: SettingsA. Screen InformationPurpose: Manage station profile details (Name, Address, GSTIN), Tank Setup access, and user session logout.Screen Type: SettingsEntry Point: Sidebar -> SettingsB. Layout ArchitectureMain Content: Station Profile form + Tanks Set Up trigger button + Sign Out button.E. User InteractionsSaving updates station_profile in Supabase (reflects in top header and PDF banner).Clicking Sign Out clears React state, resets isCloudHydrated = false, signs out of Supabase Auth, and redirects to SCR-01.MOD-01 & SYS-01: Modals & Safety BoundaryMOD-01A Tanks Set Up Modal: Company selector (HPCL, BPCL, IOCL, Nayara, Custom), KL capacity selector (CNG excluded), Fuel product badge. Updates tank cards in SCR-03.MOD-01B Cash Denomination (Kupan) Modal: ₹500/₹200/₹100/₹50/₹20/₹10 note counters calculating live total cash match.SYS-01 Error Recovery Boundary: High-contrast dark slate heading (text-slate-900) on soft sky background displaying exact error message and orange Recover Software Workspace button.5. Complete Screen Coverage VerificationPRD Feature Mapping: Every core PRD workflow (Auth, Rojmel calculations, Underground Tanks, Lubricants sync, Inline Editing, Historical Data PDF archive, Staff, Bank, Udhar Ledger, Invoices, Cloud-only sync) has a dedicated screen entry point.Guardrails Respected: Zero offline Electron (.exe) screens, zero "Section A/B/C" labels, zero "Print Sheet" button in Lubricants, clean N1/N2 Nozzle ID badges, Tax kept strictly as "Coming Soon".Navigation Integrity: All 13 sidebar modules + Auth + Error Boundary connect logically with zero dead-end links.6. Final Screen Architecture ValidationTotal Screens / Overlays Accounted For: 16 (SCR-01 through SCR-14, MOD-01, SYS-01).Validation Status: Complete — aligned 1:1 with PRD.md and live Supabase cloud-only architecture (pump_station_data).