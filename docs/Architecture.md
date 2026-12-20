# SYSTEM ARCHITECTURE: MY PUMP — Fuel Station ERP

> **Document Purpose:** Define the complete technical architecture, technology stack, system components, directory structure, data flow, integrations, security boundaries, deployment strategy, and development standards of the application.
>
> **Architecture Principle:** Scalable, maintainable, modular, secure, efficient, and aligned with actual project requirements.

---

# 1. SYSTEM OVERVIEW & ARCHITECTURAL PRINCIPLES

## 1.1 Application Identity

- **Application Name:** MY PUMP (Fuel Station ERP)
- **Application Type:** Multi-User Cloud SaaS Web Portal
- **Package / Bundle ID:** `my-pump-erp` (Live URL: `https://my-pump-erp.vercel.app`)
- **Target Platforms:** Web (Desktop-first browsers, responsive Tablet/Mobile)
- **Target Users:** Petrol Pump Owners, Station Managers, Cashiers, and Accountants (HPCL, BPCL, IOCL, Nayara, and custom stations)
- **Primary Purpose:** Digitizing daily petrol pump operations including Rojmel Hisab (shift accounting), nozzle readings, underground tank dip & volume tracking, lubricants inventory, party udhar ledger, bank deposits, staff attendance, historical archives, and printable B&W-friendly PDF reports.

## 1.2 Architecture Selection

**Selected Architecture:** Serverless Client-Server / Modular Monolithic SPA (Single Page Application) with Backend-as-a-Service (BaaS)

**Selection Justification:**
- **Zero Server Maintenance:** Using Vercel for static SPA hosting and Supabase (PostgreSQL + Auth + Realtime) eliminates the need for managing a custom Node/Python backend server.
- **Cross-Device Cloud Truth:** Petrol pump managers often switch between office PCs and mobile/home devices. Storing station data centrally in Supabase under authenticated `user_id` ensures consistent multi-device access without offline `.exe` or `localStorage` data drift.
- **Modular Simplicity:** Keeping domain screens inside a single React codebase with clean service layers (`dbStorageService.js`, `pdfGenerator.js`) makes iteration and AI-assisted development via Antigravity IDE fast and predictable.

## 1.3 Architectural Principles

1. **Separation of Concerns:** UI screens (`src/components/`), cloud data access (`src/services/`), and PDF/export generation (`src/utils/`) stay cleanly separated.
2. **Modular Code Organization:** Each ERP module (Rojmel, Lubricants, Historical Data, Staff Attendance, etc.) lives in its own dedicated component folder.
3. **Reusable Components and Services:** Shared modals (Tanks Set Up, Cash Denomination Kupan, Unsaved Changes), toast notifications, and Error Boundary are reused across views.
4. **Clear Data Ownership:** Every station record belongs strictly to one authenticated Supabase `user_id`.
5. **Centralized Error Handling:** Application-level `ErrorBoundary` prevents full white-screen crashes, and cloud operations surface explicit toast alerts on failure.
6. **Secure Data Management:** PostgreSQL Row Level Security (RLS) isolates every station's data at the database engine level.
7. **Scalable Architecture:** JSONB-backed station state (`payload` + structured columns) allows adding new ERP modules without breaking older saved records.
8. **Maintainable Codebase:** Standardized `DD/MM/YYYY` display formatting (ISO `YYYY-MM-DD` storage) and safe `Number(val) || 0` guards throughout.
9. **Testable Business Logic:** Fuel sales, lubricants revenue, and Final Shree Silak math remain pure, predictable calculations.
10. **Minimal Unnecessary Dependencies:** Lightweight Vite + React + Tailwind + Supabase + jsPDF stack with legacy Electron desktop packages removed.

## 1.4 System Boundaries

- **Executes Locally (Browser):** UI rendering, live shift calculations (`Closing - Opening - Testing`), input validation, client-side date/party filtering, and PDF/CSV file generation.
- **Requires Backend (Supabase Cloud):** User authentication (Email/Password + Google OAuth), PostgreSQL read/write (`pump_station_data`), Row Level Security enforcement, and cross-device realtime sync.
- **Requires Internet Connectivity:** Login, loading station data, saving changes (`Ctrl+S`), and cross-device syncing.
- **External Services Integrated:** Supabase (Auth, Database, Realtime), Google Cloud OAuth 2.0 (Sign in with Google), GitHub (Source Control & CI trigger), Vercel (Global CDN Hosting).
- **Stored Locally (Browser):** Strictly Supabase Auth session token (for keeping the user logged in across refreshes). Zero station business records are persisted in `localStorage`.
- **Stored Remotely (Supabase Cloud):** `station_profile`, `daily_records`, `fuel_rates`, `tank_configs`, `lubricants_products`, `staff_roster`, `pdf_archive`, `bank_hisab`, `stock_patrak`, `sell_patrak`, `other_accounts`, `debit_credit_ledger`, `invoices`, `tax_data`, and `payload`.

---

# 2. TECHNOLOGY STACK & DEPENDENCY SPECIFICATION

## 2.1 Technology Stack

| Layer | Selected Technology | Purpose |
|---|---|---|
| Frontend | React.js | Single-Page Application UI |
| Backend | Supabase (BaaS — PostgreSQL + PostgREST) | Server-side storage, RLS, and auth |
| Database | PostgreSQL (via Supabase) | Cloud data persistence (`pump_station_data`) |
| API Layer | `@supabase/supabase-js` (PostgREST / Realtime) | Typed client-to-cloud communication |
| State Management | React Hooks (`useState`, `useEffect`, `useMemo`) | Local UI & hydrated cloud state |
| Styling | Tailwind CSS + `Inter` Typography | Clean, minimal enterprise UI |
| Authentication | Supabase Auth (Email/Password + Google OAuth) | Secure multi-user session & `user_id` scoping |
| File Storage | Client-side Blob / Download (`jsPDF`, CSV) | Instant PDF & CSV exports (no bucket overhead) |
| Testing | Vite Production Build + Manual QA / E2E Flows | Compile & runtime validation |
| Deployment | Vercel (connected to GitHub `main`) | Automated CI/CD web hosting |
| Mobile Framework | N/A (Responsive Web Portal) | Accessed via mobile browsers |
| Desktop Framework | N/A (Removed Electron `.exe`) | 100% online cloud-only web portal |

## 2.2 Framework & Runtime Configuration

- **Framework:** React.js (Functional Components + Hooks)
- **Language:** JavaScript (ES2022+ / JSX)
- **Build System:** Vite (`vite.config.js` with `base: '/'` for SPA routing)
- **Package Manager:** `npm` (locked via `package-lock.json`)
- **Linter:** `.oxlintrc.json` (fast syntax & static error checking)
- **Environment Configuration:** `.env` containing `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (excluded from Git via `.gitignore`)

## 2.3 Dependency Management

| Package / Library | Version | Purpose | Required |
|---|---|---|---|
| `react` / `react-dom` | Locked in `package.json` | Core UI library | Yes |
| `@supabase/supabase-js` | Locked in `package.json` | Supabase Auth, Database & Realtime client | Yes |
| `tailwindcss` | Locked in `package.json` | Utility-first CSS styling | Yes |
| `jspdf` (+ autotable if used) | Locked in `package.json` | `ROJMEL HISAB` & Invoice PDF generation | Yes |
| `lucide-react` | Locked in `package.json` | Clean UI icons | Yes |
| `vite` | Locked in `package.json` | Dev server & production bundler | Yes |

*(Legacy `electron` and `electron-builder` packages are explicitly removed from the cloud-only web build.)*

---

# 3. SYSTEM ARCHITECTURE & COMPONENT BREAKDOWN

## 3.1 High-Level Architecture

```text
          USER (Desktop / Tablet / Mobile Browser)
                             |
                             v
            VERCEL CDN ([https://my-pump-erp.vercel.app](https://my-pump-erp.vercel.app))
             [index.html + Compiled Vite SPA Bundle]
                             |
                             v
       +--------------------------------------------+
       |         PRESENTATION LAYER (React)         |
       |  AuthPortal | Rojmel | Historical Data     |
       |  Lubricants | Stock/Sell | Ledger | Staff  |
       +---------------------+----------------------+
                             |
                             v
       +--------------------------------------------+
       |    APPLICATION & BUSINESS LOGIC LAYER      |
       |  App.jsx (Global Date, Auth, Hydration)    |
       |  Safe Numeric Math (Silak, Nozzle Sales)   |
       |  pdfGenerator.js (ROJMEL HISAB PDF)        |
       +---------------------+----------------------+
                             |
                             v
       +--------------------------------------------+
       |       DATA ACCESS LAYER (Services)         |
       |  dbStorageService.js (Cloud-Only CRUD)     |
       |  supabaseClient.js (Initialized Client)    |
       +---------------------+----------------------+
                             |
                             v  (HTTPS / WSS)
       +--------------------------------------------+
       |          SUPABASE CLOUD PLATFORM           |
       |  Auth (Email/Pass + Google OAuth 2.0)      |
       |  PostgreSQL (`public.pump_station_data`)   |
       |  Row Level Security (RLS by `auth.uid()`)  |
       |  Realtime Postgres Changes Subscription    |
       +--------------------------------------------+
3.2 Architecture LayersPresentation LayerRenders all 16 screens/modals defined in DESIGN.md (AuthPortal, Dashboard, Rojmel, Historical Data, Stock Patrak, Lubricants, Sell Patrak, Other Accounts, Debit-Credit Ledger, Bank Hisab, Invoice Maker, Tax, Staff Attendance, Settings, Tanks Set Up / Kupan Modals, ErrorBoundary).Collects user inputs, formats display dates (DD/MM/YYYY) and currency (₹), and triggers action handlers.Application LayerApp.jsx coordinates active authenticated session, global master working date (T-1 shift cycle), isCloudHydrated safety guard, hasUnsavedChanges tracking, tab-focus/realtime refresh listeners, and module navigation.Business Logic LayerPure calculations for Net Sale (L) = Closing - Opening - Testing, fuel revenue, lubricants revenue, party-wise debit grouping, tank remaining stock aggregation, cash denomination matching, and Final Closing Silak.Enforces Number(val) || 0 and optional chaining (?.) to prevent NaN or runtime ReferenceError crashes.Data Access LayerdbStorageService.js serves as the single gateway for fetching (select) and saving (upsert) station records directly to Supabase pump_station_data scoped strictly by user_id.Infrastructure LayerExternal client connections to Supabase Cloud (Auth, PostgreSQL, Realtime) and Google OAuth 2.0, plus browser-native PDF/CSV downloads.4. MODULAR DIRECTORY STRUCTUREmypump/
│
├── PRD.md                         # Product requirements blueprint
├── DESIGN.md                      # Screen architecture & wireframes
├── ARCHITECTURE.md                # Technical system architecture
├── supabase_schema.sql            # PostgreSQL table & RLS schema
├── supabase_setup.sql             # Database initialization queries
│
├── public/                        # Static icons & public assets
│
├── src/
│   ├── components/
│   │   ├── auth/                  # AuthPortal.jsx (Email + Google OAuth)
│   │   ├── common/                # ErrorBoundary.jsx, shared modals/toasts
│   │   ├── dashboard/             # Dashboard.jsx
│   │   ├── master/                # MasterDailySheet.jsx (Rojmel)
│   │   ├── lubricants/            # Lubricants.jsx (Inline edit + CSV)
│   │   ├── staff/                 # StaffAttendance.jsx (Inline edit)
│   │   ├── history/               # HistoricalData / ShiftArchive
│   │   └── ...                    # StockPatrak, SellPatrak, BankHisab, Ledger, Invoice, Tax, Settings
│   │
│   ├── services/
│   │   ├── supabaseClient.js      # Supabase SDK initialization
│   │   └── dbStorageService.js    # Cloud-only read/write & sync service
│   │
│   ├── utils/
│   │   └── pdfGenerator.js        # ROJMEL HISAB PDF layout engine
│   │
│   ├── App.jsx                    # Root state, Auth listener, routing shell
│   ├── main.jsx                   # React DOM entry point
│   └── index.css                  # Tailwind CSS imports & global tokens
│
├── dist/                          # Compiled production bundle for Vercel
├── index.html                     # Single-page entry HTML
├── vite.config.js                 # Vite web build config (`base: '/'`)
├── vercel.json                    # SPA rewrite rules for Vercel
├── package.json                   # Project scripts & dependencies
├── package-lock.json              # Locked dependency versions
├── .env                           # Local Supabase keys (git-ignored)
├── .gitignore                     # Prevents committing secrets & node_modules
├── .oxlintrc.json                 # Fast code linter configuration
└── README.md                      # Project documentation
4.1 Folder Responsibility DocumentationFolder / FileResponsibilitysrc/components/Feature-specific React screens, modals, and reusable UI widgetssrc/services/Direct Supabase client initialization and cloud-only CRUD operationssrc/utils/ROJMEL HISAB PDF generation and shared formatting/calculation helperssrc/App.jsxGlobal auth session management, isCloudHydrated guard, and tab navigationsupabase_schema.sqlSQL blueprint for public.pump_station_data table, columns, and RLS policiesvercel.jsonRewrites all routes to index.html to prevent 404 on browser refreshvite.config.jsBundles React code cleanly into dist/ for Vercel hosting5. DATA ARCHITECTURE & DATABASE DESIGN5.1 Data Storage StrategyPrimary Database: Supabase PostgreSQL (public.pump_station_data)Local Storage: None for station business data (only Supabase Auth session token managed automatically by @supabase/supabase-js)Cache Layer: In-memory React state hydrated per user.idFile Storage: On-demand client-side PDF (ROJMEL HISAB, Invoices) and CSV exports (Lubricants)Backup Strategy: Cloud PostgreSQL persistence + user-exported PDF snapshots & Historical Data archive5.2 Data OwnershipData CategoryStorage LocationOwnerUser Credentials & SessionSupabase Auth (auth.users)Supabase AuthStation Profile & Settingspump_station_data.station_profile / payloadAuthenticated user_idDaily Shift Records (Rojmel)pump_station_data.daily_records / payloadAuthenticated user_idTank Configurations & Dipspump_station_data.tank_configs / payloadAuthenticated user_idFuel Rates & Lubricantspump_station_data.fuel_rates, lubricants_productsAuthenticated user_idStaff Roster & Attendancepump_station_data.staff_roster, staff_attendanceAuthenticated user_idLedgers, Bank & Invoicespump_station_data JSONB columns / payloadAuthenticated user_idHistorical PDF Snapshotspump_station_data.pdf_archive / payloadAuthenticated user_id5.3 Data FlowPlaintextUSER INPUT (Rojmel / Lubricants / Staff / Tanks)
    |
    v
SAFE VALIDATION & LIVE MATH (`Number(val) || 0`)
    |
    v
REACT STATE UPDATE (`hasUnsavedChanges = true`)
    |
    v
USER CLICKS "SAVE (Ctrl+S)" (only if `isCloudHydrated === true`)
    |
    v
dbStorageService.js -> `upsert({ user_id, ...data, updated_at })`
    |
    v
SUPABASE POSTGRESQL (`public.pump_station_data` + RLS check)
    |
    +--> SUCCESS: Confirm row -> Clear `hasUnsavedChanges` -> Emerald Toast
    +--> FAILURE: Keep `hasUnsavedChanges = true` -> Red Error Toast
5.4 Database ArchitectureDatabase Type: Relational PostgreSQL with flexible JSONB columnsPrimary Table: public.pump_station_dataPrimary Key: user_id (UUID referencing auth.users(id) ON DELETE CASCADE)Security: Row Level Security (ENABLE ROW LEVEL SECURITY) enforcing auth.uid() = user_id for ALL operations under the authenticated roleNon-Destructive Evolution: Hydrating incoming cloud rows via deep-merge with safe default values ensures future Vercel code updates add new keys cleanly without wiping existing user data.5.5 Data Integrity & RecoveryHydration Guard: isCloudHydrated starts false on login/boot; automatic background saves are blocked until cloud fetch completes so fresh browsers never overwrite real data with empty defaults.Account Isolation: On SIGNED_OUT or user.id change, React states reset cleanly to defaults before loading the new account.Atomic Upsert Confirmation: Saves chain .select().single() (or verify error absence) before clearing hasUnsavedChanges.Error Boundary: ErrorBoundary.jsx catches unexpected render failures with a dark high-contrast recovery screen and Recover Software Workspace button without deleting cloud data.6. API & COMMUNICATION ARCHITECTURE6.1 API ConfigurationAPI Architecture: Supabase PostgREST (Auto-generated REST over PostgreSQL) + WebSocket (Realtime)Base URL: import.meta.env.VITE_SUPABASE_URLAuthentication Method: JWT Bearer Token (Authorization: Bearer <session.access_token>) + apikey: VITE_SUPABASE_ANON_KEYRequest / Response Format: JSON over HTTPS6.2 API Endpoint DocumentationEndpoint / SDK CallMethodPurposeAuthentication/auth/v1/authorize?provider=googleGETGoogle OAuth 2.0 Sign-In redirectPublic (OAuth)/auth/v1/tokenPOSTEmail/Password login & session refreshPublic/rest/v1/pump_station_data?user_id=eq.<id>GETFetch authenticated station cloud recordYes (JWT + RLS)/rest/v1/pump_station_dataPOST / PATCH (upsert)Save/update station state atomicallyYes (JWT + RLS)Realtime postgres_changesWSSSync saved updates across active devicesYes (JWT + RLS)6.3 Communication RulesEvery query explicitly filters/binds to user.id.Failed network calls never silently claim "Saved locally"; they display explicit red error toasts (Cloud Save Failed: ...) and preserve unsaved state.Sensitive credentials (service_role key, OAuth client secret) are never placed in frontend code.7. STATE MANAGEMENT & APPLICATION RUNTIME7.1 State Management StrategyGlobal / App-Level State (App.jsx): Authenticated user, isCloudHydrated, global working activeDate, stationProfile, dailyRecords, tankConfigs, fuelRates, lubricantsProducts, staffRoster, hasUnsavedChanges.Local Component State: Modal open/close toggles, inline row edit buffers, search/filter inputs, cash denomination modal entries.Persistent State: Exclusively stored in Supabase PostgreSQL (pump_station_data).7.2 State Management TechnologySelected Technology: Native React Hooks (useState, useEffect, useMemo, useRef) + Supabase Realtime listeners.Cleanup & Isolation: Event listeners (keydown, focus, visibilitychange) and Supabase Realtime subscriptions are properly unsubscribed inside useEffect cleanup functions to prevent memory leaks.7.3 Runtime LifecyclePlaintextAPPLICATION START (Browser loads index.html)
       |
       v
SUPABASE AUTH CHECK (`getSession()` + `onAuthStateChange`)
       |
       +--[Unauthenticated]--> Render AuthPortal (SCR-01)
       |
       +--[Authenticated]----> Reset in-memory state (`isCloudHydrated = false`)
                                      |
                                      v
                               Fetch `pump_station_data` for `user.id`
                                      |
                                      v
                               Deep-merge cloud data with safe defaults
                                      |
                                      v
                               Set `isCloudHydrated = true`
                                      |
                                      v
                               Render Workspace (Rojmel / Active Tab)
                               + Subscribe to Focus & Realtime Sync
8. AUTHENTICATION, AUTHORIZATION & SECURITY8.1 AuthenticationLogin & Registration: Email/Password via Supabase Auth + Continue with Google (Google Cloud OAuth 2.0 callback to Supabase).Session Handling: Managed securely by @supabase/supabase-js with automatic token refresh.Logout Behavior: Calls supabase.auth.signOut(), wipes in-memory React state, resets isCloudHydrated = false, and returns to AuthPortal.8.2 AuthorizationMulti-Tenant Isolation: Single-tenant-per-account model where every authenticated user_id owns one isolated row in public.pump_station_data.Database Enforcement: PostgreSQL RLS policy checks auth.uid() = user_id on every SELECT, INSERT, UPDATE, and DELETE.8.3 Security StandardsAll traffic uses HTTPS (Vercel SSL + Supabase HTTPS/WSS)..env is ignored in .gitignore; only public VITE_SUPABASE_ANON_KEY ships to the browser while RLS guards data access.service_role keys and OAuth client secrets stay strictly inside Supabase/Google dashboards.Optional chaining (?.) and numeric coercion (Number(val) || 0) prevent injection of malformed calculation states.8.4 Platform SecurityBrowser security enforced via standard Same-Origin/CORS policies.Google OAuth authorized origins locked to https://my-pump-erp.vercel.app and Supabase callback URL.9. OFFLINE SUPPORT & EXTERNAL INTEGRATIONS9.1 Connectivity StrategyConnectivity Model: 100% Online-First (Cloud-Only)Internet Dependency: Required for authentication, fetching saved records, and saving shift entries.Offline Behavior: Offline Electron (.exe) and localStorage data fallbacks have been intentionally removed so users never encounter conflicting local vs. cloud data across PCs.Conflict Prevention: Tab focus/visibility listeners re-fetch cloud data only when hasUnsavedChanges === false, preventing active unsaved edits from being overwritten.9.2 External IntegrationsIntegrationProviderPurposeRequiredCloud Database & AuthSupabaseMulti-user Auth, PostgreSQL storage, RLS, RealtimeYesOAuth ProviderGoogle Cloud ConsoleOne-click Continue with Google sign-inYesHosting & CDNVercelProduction web deployment & SSLYesSource Control & CIGitHubVersion control & auto-deploy trigger to VercelYes9.3 Platform IsolationPDF generation (jsPDF) and CSV exports operate cleanly using browser-standard APIs with no desktop/OS filesystem dependencies.10. ERROR HANDLING, LOGGING & MONITORING10.1 Error HandlingValidation / Math Errors: Guarded inline via Number(val) || 0 and safe array fallbacks (|| []).Database / Network Errors: Surfaced explicitly via red toast notifications (Cloud Save Failed: <message>) while retaining hasUnsavedChanges = true.Authentication Errors: Displayed cleanly inside AuthPortal.Unexpected Runtime Errors: Caught globally by ErrorBoundary.jsx showing the exact error message and recovery CTA.10.2 Logging StrategyBrowser console logging (console.error) strictly for caught runtime/Supabase errors during debugging without printing sensitive auth tokens or passwords.10.3 MonitoringDeployment health tracked via Vercel Deployments dashboard.Database usage, Auth users, and query logs monitored via Supabase Dashboard.11. TESTING ARCHITECTURE11.1 Testing CategoriesBuild Verification: npm run build zero-error check before every GitHub push.Manual Smoke Testing: Login (Email & Google), Rojmel entry + Ctrl+S save, Historical Data PDF re-download, Lubricants inline edit sync, Staff inline edit.Cross-PC Verification: Save on Device A -> verify immediate cloud fetch on Device B (and Incognito window with empty cache).11.2 Testing RulesVerify isCloudHydrated blocks empty writes on fresh PCs.Verify Rojmel PDF displays the Underground Tanks Status box directly above the Fuel Nozzle Dispensed Summary table and highlights Final Closing Silak cleanly in B&W print.11.3 Testing ToolsTesting TypeSelected ToolStatic Syntax Checkoxlint (.oxlintrc.json)Production Build CheckVite (npm run build)Cross-Device & UI TestingChrome / Edge Desktop + IncognitoDatabase / RLS VerificationSupabase Table Editor & SQL Editor12. BUILD, DEPLOYMENT & DISTRIBUTION12.1 Build ConfigurationDevelopment Environment: Local machine (npm run dev via Vite)Production Environment: Vercel (https://my-pump-erp.vercel.app)Build Command: npm run buildBuild Output Location: dist/Environment Variables (Vercel Dashboard): VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY12.2 Deployment ArchitectureDeployment Model: Cloud SPA with Automated Git CI/CDWorkflow: Code updated via Antigravity IDE -> npm run build check -> git push origin main (GitHub) -> Vercel automatically builds and deploys globally with HTTPS/SSL.Routing: vercel.json rewrites /(.*) to /index.html for seamless SPA refreshes.12.3 Platform PackagingWeb: Compiled production SPA bundle (dist/). (Desktop .exe / Electron packaging explicitly deprecated and removed.)12.4 Build ScriptsCommandPurposenpm run devStart local Vite development servernpm run buildCompile optimized production bundle into dist/npm run previewPreview compiled dist/ build locallygit push origin mainPush to GitHub and trigger Vercel production deploy13. PERFORMANCE & SCALABILITY13.1 Performance RequirementsFast SPA initial load from Vercel Edge CDN.Instantaneous client-side recalculation of Rojmel shift totals on keystroke.Clean PDF generation inside the browser without server round-trips.13.2 Optimization StrategySingle consolidated cloud row per station (pump_station_data) minimizes database round-trips on boot.Conditional re-fetching on window focus only when hasUnsavedChanges === false.Compact modular CSS via Tailwind utility purging in Vite production builds.13.3 Scalability StrategyNew petrol pump accounts scale horizontally in Supabase Auth + pump_station_data (one isolated row per user_id) with RLS enforcing multi-tenant isolation automatically.JSONB schema structure supports adding new ERP modules without destructive migrations.14. ENVIRONMENT & CONFIGURATION MANAGEMENTEnvironmentPurposeDevelopmentLocal Antigravity IDE testing (npm run dev)ProductionLive cloud portal (my-pump-erp.vercel.app)Secret Management: Local keys stored in git-ignored .env; production keys configured inside Vercel Project Settings -> Environment Variables.15. DEVELOPMENT RULES & ARCHITECTURAL GUARDRAILSFollow the approved cloud-only architecture; never re-introduce localStorage business-data persistence or Electron .exe files.Respect folder responsibilities (components/, services/, utils/).Keep isCloudHydrated guard active on all Supabase upserts to guarantee non-destructive code updates.Always scope Supabase queries strictly by user_id.Never alter UI labels to add "Section A/B/C" prefixes, "Print Sheet" in Lubricants, or (MS)/(HSD) suffixes in Nozzle ID badges.Maintain safe numeric conversions (Number(val) || 0) and optional chaining (?.) across all calculations and lists.Never commit .env or secret API keys to GitHub.Run npm run build to verify zero compile errors before pushing to origin main.Keep documentation (PRD.md, DESIGN.md, ARCHITECTURE.md) updated after major architectural changes.16. ARCHITECTURE DECISION RECORDS (ADR)Decision ID: ADR-001Decision Title: Migrate from Hybrid Electron/localStorage to 100% Online Supabase Cloud PortalProblem: Offline .exe builds and localStorage fallbacks caused inconsistent data across different PCs and silent save warnings (Saved locally, but Cloud sync warning).Selected Solution: Remove Electron desktop setup and localStorage business-data writes; enforce Supabase (pump_station_data) as the single source of truth.Alternatives Considered: Offline-first Electron sync with background queue.Reason for Selection: Guarantees every PC/browser displays identical live station records with zero manual sync friction.Impact: Requires active internet connection; simplifies deployments via GitHub -> Vercel.Status: APPROVEDDecision ID: ADR-002Decision Title: Add Google OAuth 2.0 Sign-In alongside Email/PasswordProblem: Standard email/password login alone increased friction and password-reset issues for station owners.Selected Solution: Enable Google OAuth provider in Supabase Auth (Continue with Google).Alternatives Considered: Phone OTP login (extra SMS provider cost).Reason for Selection: Free, secure, one-click authentication across office PCs and mobile devices.Impact: Stronger account security and faster onboarding.Status: APPROVEDDecision ID: ADR-003Decision Title: Enforce isCloudHydrated Flag & Deep-Merge HydrationProblem: Risk of empty initial React state overwriting existing cloud data on fresh PCs or after Vercel deployments.Selected Solution: Block all cloud writes until isCloudHydrated === true, and deep-merge fetched records with default keys.Alternatives Considered: Strict relational column-by-column migrations.Reason for Selection: Prevents accidental data loss during continuous feature rollouts.Impact: Existing user data stays intact across future code updates.Status: APPROVED17. FINAL ARCHITECTURE VALIDATION CHECKLISTArchitecture[x] Architecture selected according to requirements (Serverless SPA + Supabase BaaS).[x] System boundaries documented (Browser vs. Supabase Cloud).[x] All major modules identified (16 screens/modals aligned with DESIGN.md).[x] Component responsibilities defined.[x] Data flow documented.Technology[x] Technology stack finalized (React, Vite, Tailwind, Supabase, jsPDF, Vercel).[x] Dependencies documented and legacy Electron removed.[x] Runtime configuration defined.Database & Data[x] Database architecture defined (public.pump_station_data + RLS).[x] Data ownership documented (user_id isolation).[x] Non-destructive hydration & recovery strategy defined.Security[x] Authentication documented (Email/Password + Google OAuth).[x] Authorization documented (PostgreSQL RLS auth.uid() = user_id).[x] Sensitive data protected (.env git-ignored, zero secret keys in frontend).Development & Deployment[x] Directory structure finalized.[x] Error handling defined (ErrorBoundary + explicit cloud failure toasts).[x] Build & deployment pipeline documented (GitHub main -> Vercel).[x] Performance & scalability evaluated.FINAL ARCHITECTURE DIRECTIVEThis document is the technical source of truth for MY PUMP — Fuel Station ERP.All developers and AI coding agents must treat this document as the approved architectural contract.Before implementing any feature:Review the existing architecture.Identify the correct module and layer.Follow the established cloud-only data flow.Reuse existing services and components.Respect database (user_id RLS) and security boundaries.Implement appropriate error handling.Run npm run build before committing and pushing.Update documentation when necessary.Architecture Priority:CorrectnessSecurityMaintainabilityReliabilityPerformanceScalabilityDevelopment EfficiencyEnd of Architecture Document.