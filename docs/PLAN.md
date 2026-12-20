# EXECUTION PLAN: MY PUMP — Fuel Station ERP
Document Type: Universal Software Development Execution Plan
Version: 1.0
Project: MY PUMP — Fuel Station ERP (`my-pump-erp.vercel.app`)
Status: In Progress (Cloud-Only Refactor & Cross-PC Hardening)

---

## 1. EXECUTION RULES FOR AI AGENT
The AI development agent must follow these rules throughout the project.

### 1.1 Strict Phase Execution
- Execute strictly ONE phase at a time.
- Do not start the next phase until the current phase is completed and verified.
- Do not implement features belonging to future phases.
- Follow the exact requirements defined in project documentation.
- Do not skip tasks, even if they appear simple.
- Update task checkboxes only after successful implementation and verification.

### 1.2 Documentation Priority
Before implementation, analyse all available project documents:
1. `PRD.md` – Product requirements and features.
2. `DESIGN.md` – Screen architecture, wireframes, UI/UX specifications, and design system.
3. `ARCHITECTURE.md` – Technology stack, cloud-only boundaries, and system architecture.
4. `SCHEMA.md` – Data models (`pump_station_data`), entities, validations, and business logic.
5. `PLAN.md` – Development phases and task sequence.

If any required document is missing or contains conflicting information, identify the issue before implementation.

### 1.3 Technology Independence
- Use only the technology stack defined in `ARCHITECTURE.md`: **React.js, Vite, Tailwind CSS, Supabase (PostgreSQL + Auth + Realtime), `jsPDF`, `lucide-react`, Vercel Hosting**.
- Do not re-introduce legacy Electron (`.exe`) desktop packages or `localStorage` business-data persistence.
- Do not install unnecessary dependencies.

### 1.4 Code Quality
- Write modular, maintainable, and reusable code (`components/`, `services/`, `utils/`).
- Avoid duplicate logic and keep calculations separate from presentation markup.
- Avoid placeholder implementations and fake functionality (except the explicitly approved Tax `"Coming Soon"` screen).
- Guard every numeric formula with `Number(val) || 0` and every cloud array/object read with optional chaining (`?.`) and default fallbacks (`|| []`, `|| {}`).
- Handle errors and edge cases cleanly with explicit toast alerts and `ErrorBoundary`.

### 1.5 Verification Rules
Every phase must include:
- Implementation verification.
- Relevant functional tests (including cross-PC / fresh browser checks).
- Error and warning checks (`oxlint` / browser console).
- Production build verification (`npm run build`).
- Documentation and progress updates.

Never mark a task complete without verifying it.

---

## 2. PROJECT EXECUTION OVERVIEW

| Phase | Phase Name | Primary Objective | Status |
| :--- | :--- | :--- | :---: |
| 1 | Project Setup & Foundation | Prepare Vite + React + Vercel web-only environment and remove Electron | `[x]` |
| 2 | Core Architecture & Data Layer | Configure Supabase Auth, `pump_station_data` schema, RLS, and cloud-only sync | `[x]` |
| 3 | Core Features & Business Logic | Implement Rojmel calculations, Tanks Set Up, Lubricants sync, and inline edits | `[x]` |
| 4 | UI Development & Integration | Build all 16 screens/modals per `DESIGN.md` with clean label-free design | `[x]` |
| 5 | Advanced Features & Integrations | Google OAuth, `ROJMEL HISAB` PDF generator, CSV export, Realtime sync | `[ ]` |
| 6 | Testing & Quality Assurance | Hidden-bug audit, cross-PC Incognito verification, and regression checks | `[ ]` |
| 7 | Deployment & Release Preparation | Final Vercel CI/CD deploy, Supabase production checks, and backup SOP | `[ ]` |

---

## 3. PHASE 1: PROJECT SETUP & FOUNDATION
**Objective:** Prepare the complete web-only development environment and establish the project's technical foundation.

### Tasks
- [x] Analyse all project documentation (`PRD.md`, `DESIGN.md`, `ARCHITECTURE.md`, `SCHEMA.md`).
- [x] Initialize React.js + Vite project with Tailwind CSS and `Inter` typography.
- [x] Remove legacy desktop `.exe` / Electron setup (`electron/`, `dist_app/`, `release/`, `build_output/`, `electron-builder` scripts).
- [x] Configure `vite.config.js` with `base: '/'` for clean Vercel SPA routing.
- [x] Configure `vercel.json` SPA rewrites (`/(.*)` -> `/index.html`).
- [x] Configure `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) and `.gitignore`.
- [x] Set up modular `src/` folder structure (`components/`, `services/`, `utils/`).
- [x] Configure static linting (`.oxlintrc.json`) and `npm run build` verification.

### Phase Completion Criteria
- Project initializes and builds cleanly as a web-only SPA.
- Electron/offline desktop artifacts are removed from the active build.
- `.env` secrets are excluded from Git tracking.

**Phase Status:** `Completed`

---

## 4. PHASE 2: CORE ARCHITECTURE & DATA LAYER
**Objective:** Implement the foundational Supabase Cloud-Only data architecture, authentication, and non-destructive hydration.

### Tasks
- [x] Configure `src/services/supabaseClient.js` using environment variables.
- [x] Create `public.pump_station_data` table in Supabase (`user_id` PK referencing `auth.users(id) ON DELETE CASCADE`) with JSONB columns (`station_profile`, `daily_records`, `fuel_rates`, `tank_configs`, `lubricants_products`, `staff_roster`, `pdf_archive`, `bank_hisab`, `stock_patrak`, `sell_patrak`, `other_accounts`, `debit_credit_ledger`, `invoices`, `tax_data`, `staff_attendance`, `lubricants_data`, `station_data`, `payload`).
- [x] Enable Row Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) with `auth.uid() = user_id` policy and proper `GRANT ALL` permissions.
- [x] Remove `localStorage` persistence for station business records in `src/services/dbStorageService.js` (keep only Supabase Auth session handling).
- [x] Implement `isCloudHydrated` flag to block background upserts before cloud fetch completes.
- [x] Implement deep-merge hydration so future Vercel code updates preserve existing saved user data.
- [x] Implement strict `user.id` isolation and state reset on logout / account switch.
- [x] Surface explicit red error toasts (`Cloud Save Failed: ...`) instead of `"Saved locally"` fallback messages.

### Phase Completion Criteria
- Data structures match `SCHEMA.md`.
- Cloud saves write cleanly to `public.pump_station_data` without permission or schema-cache errors.
- Fresh browsers never overwrite existing cloud records with empty defaults.

**Phase Status:** `Completed`

---

## 5. PHASE 3: CORE FEATURES & BUSINESS LOGIC
**Objective:** Implement all petrol pump accounting calculations, master catalogs, and operational workflows.

### Feature Inventory
| Feature ID | Feature Name | Priority | Dependencies | Status |
| :--- | :--- | :--- | :--- | :---: |
| `F-001` | Global Master Working Date (T-1 shift cycle) | Critical | `App.jsx` | `[x]` |
| `F-002` | Dynamic Underground Tanks Set Up (HPCL/BPCL/IOCL/Nayara/Custom KL, no CNG) | Critical | `tank_configs` | `[x]` |
| `F-003` | Rojmel Nozzle Grid (`N1`, `N2` IDs without `(MS)`/`(HSD)` suffixes) & Net Sale math | Critical | `F-001` | `[x]` |
| `F-004` | Safe Rojmel Totals (`totalInflow`, `totalDeductions`, `finalClosingSilak`, no `grossInflow` crash) | Critical | `F-003` | `[x]` |
| `F-005` | Lubricants Master Catalog + Inline Edit + Live Rojmel Matrix Sync + CSV Export | High | `lubricants_products` | `[x]` |
| `F-006` | Standalone `"Other Income"` Dropdown Option (no external ledger posting) | Medium | `F-004` | `[x]` |
| `F-007` | Staff Roster Profiles + Inline Edit + Daily Attendance Matrix | High | `staff_roster` | `[x]` |
| `F-008` | Cash Denomination (Kupan) Calculator Modal | Medium | `F-004` | `[x]` |
| `F-009` | Historical Data Archive & Date-wise PDF Re-download | High | `daily_records`, `pdf_archive` | `[x]` |
| `F-010` | Supporting Ledgers (Stock Patrak, Sell Patrak, Other Accounts, Debit-Credit Ledger, Bank Hisab, Invoice Maker) | Medium | `pump_station_data` | `[x]` |

### Tasks
- [x] Fix `grossInflow is not defined` save crash and `lubricants is not defined` render crash.
- [x] Guard all calculations with `Number(val) || 0` and array operations with `|| []`.
- [x] Verify live sync between Lubricants unit price edits and Rojmel sales matrix.
- [x] Implement Unsaved Changes confirmation modal (`Yes` saves & switches, `No` discards, `Cancel` stays).

### Phase Completion Criteria
- All core features match `PRD.md` rules.
- Calculations never produce `NaN` or string concatenation errors.

**Phase Status:** `Completed`

---

## 6. PHASE 4: UI DEVELOPMENT & INTEGRATION
**Objective:** Build the complete user interface and connect every screen to live Supabase state.

### Screen Inventory
| Screen ID | Screen Name | Primary Function | Status |
| :--- | :--- | :--- | :---: |
| `SCR-01` | AuthPortal | Email/Password + Continue with Google OAuth | `[x]` |
| `SCR-02` | Dashboard | KPI summary cards & quick navigation | `[x]` |
| `SCR-03` | Rojmel | Master daily shift workspace | `[x]` |
| `SCR-04` | Historical Data | Saved shift archive & PDF re-download | `[x]` |
| `SCR-05` | Stock Patrak | Tank inward receipts & variance tracking | `[x]` |
| `SCR-06` | Lubricants | Catalog management, inline edit, CSV export (no Print Sheet button) | `[x]` |
| `SCR-07` | Sell Patrak | Date-range fuel sales reporting | `[x]` |
| `SCR-08` | Other Accounts | Custom station ledger accounts | `[x]` |
| `SCR-09` | Debit - Credit Ledger | Party-wise udhar & jama tracking | `[x]` |
| `SCR-10` | Bank Hisab | Bank deposits & settlements | `[x]` |
| `SCR-11` | Invoice Maker | Customer / GST bill generation | `[x]` |
| `SCR-12` | Tax | Clean `"Coming Soon"` placeholder | `[x]` |
| `SCR-13` | Staff Attendance | Staff profiles (inline edit) & attendance grid | `[x]` |
| `SCR-14` | Settings | Station profile, Tanks Set Up trigger & Logout | `[x]` |
| `MOD-01` | Modals (Tanks Set Up / Kupan / Unsaved) | Interactive configuration & confirmation overlays | `[x]` |
| `SYS-01` | ErrorBoundary | High-contrast recovery screen (`text-slate-900`) | `[x]` |

### Tasks
- [x] Implement collapsible dark sidebar (`#0B1220`) and crisp `Inter` typography layout.
- [x] Remove all `"Section A/B/C..."` prefixes from UI headings.
- [x] Remove `"Print Sheet"` button from Lubricants header and Shift Selector / `"Save To Next Shift"` clutter from top header.
- [x] Ensure `ErrorBoundary.jsx` uses readable dark slate text (`text-slate-900`) on light background.
- [x] Connect all screens to hydrated Supabase state and verify toast feedback.

### Phase Completion Criteria
- All 16 screens/modals match `DESIGN.md`.
- Navigation flows cleanly across all modules with zero dead links.

**Phase Status:** `Completed`

---

## 7. PHASE 5: ADVANCED FEATURES & INTEGRATIONS
**Objective:** Finalize external integrations, PDF report layout, and real-time multi-device sync.

### Tasks
- [x] Redesign **`ROJMEL HISAB`** PDF (`src/utils/pdfGenerator.js`): clean title, no Section headings, **Underground Tanks Status** box above Fuel Nozzle Summary, dynamic party-wise grouped debits, and B&W-friendly highlighted Final Closing Silak.
- [x] Add **Continue with Google** button in `AuthPortal.jsx` wired to Supabase OAuth.
- [ ] Enable Google Provider in Supabase Dashboard (`Authentication -> Providers -> Google`) with Google Cloud Console Client ID/Secret (`https://my-pump-erp.vercel.app` & Supabase callback URL).
- [ ] Verify tab-focus (`visibilitychange` / `focus`) auto-refresh and Supabase Realtime Postgres Changes subscription across two different PCs logged into the same account.

### Phase Completion Criteria
- Google Sign-In completes end-to-end without `"Unsupported provider"` errors.
- Changes saved on Device A appear reliably on Device B without stale data overwrites.

**Phase Status:** `In Progress`

---

## 8. PHASE 6: TESTING & QUALITY ASSURANCE
**Objective:** Verify hidden bugs, calculations, security isolation, and cross-PC reliability before declaring v1.0 release-ready.

### 8.1 Functional & Cross-PC Testing
- [ ] Test login & logout with both Email/Password and Google OAuth.
- [ ] Test fresh PC / Incognito browser boot (empty `localStorage` & `sessionStorage`) -> verify existing cloud data loads cleanly.
- [ ] Test Rojmel save (`Ctrl+S`), date switch, refresh, and Historical Data PDF re-download.
- [ ] Verify zero cross-account leakage by switching between two test user accounts.
- [ ] Test Lubricants inline edit -> confirm updated price appears in Rojmel.
- [ ] Test Staff inline edit -> confirm changes persist across browser reload.

### 8.2 Technical & Hidden-Bug Audit
- [x] Run zero-change hidden bug audit in Antigravity IDE (undefined variables, `useEffect` cleanup, async race conditions, `NaN` math checks).
- [ ] Confirm zero console errors or unhandled promise rejections during normal workflows.
- [x] Verify `npm run build` completes with zero errors.

### 8.3 UI/UX & Formatting Verification
- [x] Verify all visible dates strictly follow `DD/MM/YYYY` and currency uses `₹`.
- [ ] Print-preview `ROJMEL HISAB` PDF in black-and-white mode to confirm clarity.

**Phase Status:** `In Progress`

---

## 9. PHASE 7: DEPLOYMENT & RELEASE PREPARATION
**Objective:** Push verified code to production and establish safe maintenance habits.

### Tasks
- [ ] Confirm `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set in Vercel Project Settings -> Environment Variables.
- [ ] Commit and push clean build to GitHub (`git push origin main`) and confirm Vercel production deployment succeeds.
- [ ] Hard-refresh (`Ctrl + Shift + R`) live URL `https://my-pump-erp.vercel.app` on both primary and secondary PCs.
- [ ] Export a periodic backup copy of `supabase_schema.sql` and project blueprints (`PRD.md`, `DESIGN.md`, `ARCHITECTURE.md`, `SCHEMA.md`, `PLAN.md`).
- [ ] Verify live Supabase Table Editor shows active user rows updating cleanly on save.

**Phase Status:** `Not Started`

---

## 10. PHASE PROGRESS TRACKER

| Phase | Total Tasks | Completed | Pending | Status |
| :--- | :---: | :---: | :---: | :---: |
| Phase 1: Setup & Foundation | 8 | 8 | 0 | `Completed` |
| Phase 2: Core Architecture & Data | 8 | 8 | 0 | `Completed` |
| Phase 3: Core Features & Logic | 10 | 10 | 0 | `Completed` |
| Phase 4: UI Development | 16 | 16 | 0 | `Completed` |
| Phase 5: Advanced & Integrations | 4 | 2 | 2 | `In Progress` |
| Phase 6: Testing & QA | 11 | 3 | 8 | `In Progress` |
| Phase 7: Deployment & Release | 5 | 0 | 5 | `Not Started` |

**Overall Completion:** ~76% (47 / 62 tasks completed)

---

## 11. DEVELOPMENT CHANGE MANAGEMENT
If any requirement changes during development:
1. Identify the affected requirement.
2. Check its impact on `PRD.md`, `DESIGN.md`, `ARCHITECTURE.md`, and `SCHEMA.md`.
3. Update the relevant documentation first.
4. Identify dependent implementation tasks.
5. Modify `PLAN.md` if necessary.
6. Implement the approved change without overwriting existing Supabase user data.
7. Re-test all affected functionality across fresh browser sessions.

---

## 12. FINAL PROJECT ACCEPTANCE CHECKLIST
- [x] All documented requirements in `PRD.md` are implemented.
- [x] All 16 screens/modals match `DESIGN.md`.
- [x] Architecture strictly follows `ARCHITECTURE.md` (100% online Supabase cloud-only).
- [x] Data structures & RLS match `SCHEMA.md`.
- [ ] Google Sign-In works end-to-end on live URL.
- [ ] Same account syncs reliably across multiple PCs/browsers.
- [x] No critical hidden bugs or runtime crashes remain.
- [ ] `npm run build` succeeds and Vercel deployment is verified live.
- [x] All five Markdown blueprint files remain synced with the live codebase.

---

## FINAL EXECUTION DIRECTIVE
Follow this execution sequence strictly:
**ANALYSE → PLAN → IMPLEMENT → VERIFY → UPDATE CHECKLIST → NEXT PHASE**

Never skip verification. Never mark an incomplete task as completed. Protect existing cloud user data at all times.