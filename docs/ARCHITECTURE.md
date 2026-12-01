# GramaVoice — System Architecture & Governance Specification

**GramaVoice** is a multilingual (`en`, `ta`, `si`), mobile-first Progressive Web Application (PWA) for grassroots community development planning, conversational proposal intake, multi-tier hierarchical verification, and official document generation in Sri Lanka.

---

## 1. System Overview & Core Capabilities

- **Multilingual Conversational Intake**: Board Members and coordinators submit community development proposals via text, voice recordings, live bidirectional voice (`/ws/live`), photos, documents, or GPS location in **English**, **Sri Lankan Tamil**, or **Sinhala**.
- **AI-Powered Normalization & Seamless Grounding**: Automatic spelling/grammar normalization, dynamic AI category classification, cross-lingual semantic duplicate detection, and behind-the-scenes **Google Maps** & **Google Search** enrichment (no separate research tabs required).
- **Trilingual Persistence**: Proposals, verification decisions, doubts/Q&A, change requests, field events, and attachments are automatically translated and cached in `en`, `ta`, and `si` JSONB maps.
- **Strict Geographic & Role Governance**: Five-level Sri Lankan organizational hierarchy (`COUNTRY → PROVINCE → DISTRICT → DIVISION → VADDARA`) with seven strictly scoped RBAC roles and full immutable audit logging.
- **Official Document Generation**: Versioned exports in `PDF` (PDFKit), `DOCX` (docx), `XLSX` (ExcelJS), and `CSV` for individual proposals, funding requests, Divisional Secretary letters, Vaddara summaries, and divisional plans.

---

## 2. Runtime Topology (Modular Monolith)

A single Node.js HTTP server (`server.ts`, port `3000`) serves the REST API, WebSocket live voice bridge, and frontend SPA:

```text
                        ┌──────────────────────────────────────────────┐
                        │        Browser / Mobile PWA Client           │
                        │   React 19 + Tailwind CSS v4 + VitePWA       │
                        │   (NPP Brand Theme, Mobile Bottom Nav/Sheet) │
                        └───────────┬────────────────────┬─────────────┘
                                    │ HTTPS /api/*       │ WSS /ws/live
                                    ▼                    ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                     Node.js HTTP Server (server.ts :3000)                    │
│                                                                              │
│  ┌──────────────────────────────┐     ┌───────────────────────────────────┐  │
│  │ Express App                  │     │ Live Voice WebSocket Bridge       │  │
│  │  • /api/* (no-store)         │     │  (src/lib/ai/live-voice.ts)       │  │
│  │  • Dev: Vite dev middleware  │     │  • JWT auth handshake (10s TTL)   │  │
│  │  • Prod: Static dist/ SPA    │     │  • Bidirectional 16kHz/24kHz PCM  │  │
│  └──────────────┬───────────────┘     └──────────────────┬────────────────┘  │
│                 ▼                                        ▼                   │
│  ┌──────────────────────────────┐     ┌───────────────────────────────────┐  │
│  │ Domain Modules (src/modules) │     │ AI & Translation Layer            │  │
│  │  • authentication            │────▶│  • src/lib/ai/gemini-provider.ts  │  │
│  │  • conversations             │     │  • src/lib/ai/translation.service │  │
│  │  • projects                  │     │  • Google Maps & Search grounding │  │
│  │  • documents                 │     └──────────────────┬────────────────┘  │
│  │  • organizational-hierarchy  │                        │                   │
│  │  • users / audit             │                        ▼                   │
│  └──────────────┬───────────────┘             ┌─────────────────────┐        │
│                 ▼                             │  Google Gemini API  │        │
│  ┌──────────────────────────────┐             └─────────────────────┘        │
│  │ Drizzle ORM + PostgreSQL     │                                            │
│  │  • Embedded PGlite (./data)  │     ┌─────────────────────────────┐        │
│  │  • Auto-recovery DB Proxy    │     │ Firebase Auth / Admin SDK   │        │
│  │  • Cloud SQL PG migration    │     │ (Optional Google Sign-In)   │        │
│  └──────────────────────────────┘     └─────────────────────────────┘        │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Codebase Layering & Strict Separation of Concerns

All business rules, RBAC guards, and geographic scope enforcement live strictly on the server inside `src/modules/` and `src/lib/auth/`. Neither React components nor Express route handlers may duplicate governance logic.

| Layer | Directory | Responsibility |
| --- | --- | --- |
| **Entrypoint** | `/server.ts` | Boots Express, mounts `/api`, attaches `/ws/live` upgrade handler, serves Vite middleware (dev) or `dist/` (prod). |
| **HTTP Routes** | `/src/routes/api.ts` | Parses/validates requests with Zod, enforces `requireAuth`, delegates to domain services, maps errors cleanly. |
| **Domain Modules** | `/src/modules/*` | Core business services: `authentication`, `conversations`, `projects`, `documents`, `organizational-hierarchy`, `users`, `audit`. |
| **AI & Grounding** | `/src/lib/ai/*` | Gemini conversational assistant, classification, duplicate checks, Maps/Search grounding, STT/TTS, Live Voice WebSocket, trilingual translation. |
| **Auth & Policy** | `/src/lib/auth/*` | `jwt.ts` (HS256 8h sessions + revocation store), `password.ts` (scrypt hashing), `rbac.ts` (hierarchy lineage & role delegation policy). |
| **Database** | `/src/db/*` | `schema.ts` (Drizzle PostgreSQL schema), `index.ts` (PGlite client + auto-recovery `Proxy`), `bootstrap-schema.ts`, `seed.ts`, `drizzle.config.ts`. |
| **Frontend UI** | `/src/components/*` | Mobile-responsive React views (`auth`, `chat`, `dashboard`, `projects`, `governance`, `documents`, `users`, `hierarchy`, `pwa`), `src/lib/i18n.ts`. |
| **Tests** | `/tests/policy.test.ts` | Automated RBAC, hierarchy lineage, and governance policy test suite (`npm run test:policy`). |

---

## 4. Database Architecture

### 4.1 Local Embedded PostgreSQL (PGlite) & Recovery Proxy
- **Engine**: `@electric-sql/pglite` persisted to `./data/npp-postgres` via `drizzle-orm/pglite`.
- **Resilience**: `src/db/index.ts` wraps the Drizzle instance in a global `Proxy` (`db`) that intercepts database corruption/abort errors, automatically recreates the PGlite directory, re-runs idempotent DDL (`ensureSchemaBootstrapped()`), and re-seeds demo records (`ensureDemoDataSeeded()`).
- **External Cloud SQL Path**: `src/db/drizzle.config.ts` targets standard PostgreSQL (`SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) with `postgis` extension filtering for managed Cloud SQL deployments.

### 4.2 Relational Schema (`src/db/schema.ts`)

| Domain | Tables |
| --- | --- |
| **Hierarchy & Access** | `geographic_units` (materialized `lineage_path`), `roles`, `users`, `user_role_assignments` (supports multi-role & alternate appointments) |
| **Conversational Intake** | `conversations` (tracks `detected_language`, `draft_payload`), `conversation_messages` (text/voice/photo/document/location), `conversation_summaries` |
| **Projects & Deduplication** | `projects` (with `technical_attributes` JSONB, `translations` JSONB, `embedding_json`), `project_submissions` (immutable original payload), `project_relationships`, `duplicate_matches` |
| **Governance & Verification** | `community_validations` (`SUPPORT`/`CONCERN`/`NOTE`), `verification_decisions` (`VERIFY`/`REJECT` only), `appeals`, `project_change_requests`, `project_doubts`, `project_field_events` (`FIELD_VISIT`/`MAINTENANCE`/`DAMAGE_REPORT`) |
| **Planning & Costing** | `consolidated_plans`, `consolidated_plan_items`, `priority_assessments` (separates `community_priority` vs `proposal_readiness`), `cost_estimates` (`AI_INDICATIVE` vs `OFFICIAL_GOVERNMENT`) |
| **Documents & Government** | `attachments`, `generated_documents` (versioned immutable snapshots), `government_submissions` |
| **Security & Audit** | `audit_logs` (immutable actor/action/previousState/newState/reason/ip), `login_attempts` (brute-force rate limiting) |

---

## 5. Multilingual AI, Voice & Grounding Architecture

All Gemini calls execute strictly server-side using `@google/genai` with `GEMINI_API_KEY`.

### 5.1 Gemini Model Matrix

| Capability | Primary Model | Fallback / Notes | Source |
| --- | --- | --- | --- |
| **Universal Assistant & Intake** | `gemini-4-hydrogen` (`ThinkingLevel`) | Falls back to `gemini-3.1-flash-lite` on quota/error | `src/lib/ai/gemini-provider.ts` |
| **Category Classification & Semantic Duplicate Detection** | `gemini-3.1-flash-lite` | Falls back to `gemini-4-hydrogen` | `src/lib/ai/gemini-provider.ts` |
| **Seamless Google Maps Grounding** | `gemini-4-hydrogen` (`tools: [{ googleMaps: {} }]`) | Enriches locations/landmarks/coordinates silently behind the scenes | `src/lib/ai/gemini-provider.ts` |
| **Seamless Google Search Grounding** | `gemini-4-hydrogen` (`tools: [{ googleSearch: {} }]`) | Retrieves local Sri Lankan infrastructure/cost/context facts behind the scenes | `src/lib/ai/gemini-provider.ts` |
| **Trilingual Translation (`en`/`ta`/`si`)** | `gemini-4-hydrogen` | Falls back to `gemini-3.1-flash-lite`; strips unsupported scripts | `src/lib/ai/translation.service.ts` |
| **Voice Transcription (STT)** | `gemini-3.5-transcribe` | Preserves original spoken language (`ta`, `si`, `en`) | `src/lib/ai/gemini-provider.ts` |
| **Text-to-Speech (TTS)** | `gemini-3.8-flash-lite-tts` | Returns playable audio for chat replies | `src/lib/ai/gemini-provider.ts` |
| **Real-Time Live Voice (`/ws/live`)** | `gemini-3.8-live` | **Requires `apiVersion: 'v1beta'`**; JWT auth within 10s | `src/lib/ai/live-voice.ts` |

### 5.2 Conversational Integrity Guarantees
- **Language Stickiness**: Short alphanumeric replies (e.g., GS Division codes like `J42`) inherit the active conversation's locked language (`ta` or `si`) instead of switching the conversation to English.
- **AI-Driven Normalization & Categorization**: Spelling, grammar, GS division codes, and unexpected future project categories are normalized by AI rather than brittle hardcoded keyword tables.
- **Semantic Duplicate Confirmation**: Before creating a new project, existing Vaddara projects are evaluated with AI semantic matching so similar addresses/landmarks worded differently trigger an explicit duplicate confirmation prompt.
- **Behind-the-Scenes Grounding**: Maps and Search grounding enrich proposal location details, nearby landmarks, and Sri Lankan context automatically inside the assistant workflow—never exposed as disconnected standalone search tools.

---

## 6. Authentication, RBAC & Geographic Hierarchy

### 6.1 Geographic Lineage
Every geographic unit stores a materialized `lineage_path` (e.g., `/LK/LK-NP/LK-NP-JA/LK-NP-JA-NL/LK-NP-JA-NL-V01/`), enabling fast ancestor/descendant scope queries across:
`COUNTRY` → `PROVINCE` → `DISTRICT` → `DIVISION` → `VADDARA`.

### 6.2 Organizational Roles (`roles` table)
1. `SUPER_ADMIN` — System administration, account management, hierarchy, and audit oversight (`isSystemAdmin = true`, `canVerifyProjects = false`).
2. `COUNTRY_COORDINATOR` — National scope.
3. `PROVINCIAL_COORDINATOR` — Provincial scope.
4. `DISTRICT_COORDINATOR` — District scope.
5. `DIVISIONAL_COORDINATOR` — Divisional scope (manages Vaddara presidents, consolidates plans, reviews appeals).
6. `VADDARA_PRESIDENT` — Vaddara scope (`canVerifyProjects = true`; formal project verification/rejection).
7. `BOARD_MEMBER` — Vaddara grassroots contributor (submits proposals, logs community validations & field events).

### 6.3 Authentication Flows
- **Primary**: `POST /api/auth/login` using `phoneNumber` + `password` (scrypt-verified, rate-limited via `login_attempts`), issuing an 8-hour HS256 JWT (`src/lib/auth/jwt.ts`) with `jti` revocation support on logout.
- **Secondary (Firebase Bridge)**: `POST /api/auth/firebase` verifies a Firebase ID token via `firebase-admin` and maps strictly to pre-authorized active accounts (no open self-registration).

---

## 7. Governance Rules & Unresolved Decisions

### 7.1 Confirmed Governance Rules (Enforced in Code)
1. **No Self-Registration**: Only authorized administrators/coordinators can create accounts within strictly bounded downward delegation rules.
2. **Super Admin Separation**: `SUPER_ADMIN` manages technical/system operations and **cannot** verify or reject development projects.
3. **Vaddara Verification Scope**: `VADDARA_PRESIDENT` (or an explicitly authorized alternate president) formally verifies or rejects projects within their assigned Vaddara.
4. **Binary Verification Decisions**: Decisions are strictly `VERIFY` or `REJECT` (with mandatory `reason`). There is **no** "return for correction" status.
5. **Formal Appeal Path**: Rejected projects remain preserved and may be appealed upward for review rather than silently deleted.
6. **Preservation of Original Submissions**: `project_submissions` preserves the immutable original intake payload even when duplicates are consolidated or change requests are approved.
7. **Individual Community Views**: `community_validations` records individual `SUPPORT`, `CONCERN`, and `NOTE` inputs without collapsing dissent into unapproved voting formulas.
8. **AI Transparency**: AI cost estimates (`AI_INDICATIVE`) are explicitly distinguished from official government estimates (`OFFICIAL_GOVERNMENT`) with assumptions and missing data disclosed.
9. **Separated Priority vs. Readiness**: `community_priority` (`URGENT`/`HIGH`/`MEDIUM`/`LOW`) is tracked independently from `proposal_readiness` (`COMPLETE`/`PARTIAL`/`NEEDS_TECHNICAL_DATA`).
10. **Immutable Audit Trail**: All authentication events, user/role mutations, verifications, appeals, change approvals, and document generations write immutable rows to `audit_logs`.

### 7.2 Explicitly Unresolved Governance Decisions (Do NOT Invent)
The following rules remain intentionally open pending organizational policy ratification and must **never** be hardcoded or silently assumed in code:
- **Board Member voting / approval quorum thresholds** (only individual `SUPPORT`/`CONCERN`/`NOTE` records are stored).
- **Formal appeal escalation SLA timelines** (open/review/resolved lifecycle only, no automated expiry).
- **Official government unit-cost rate schedules** (only indicative AI estimates or manually recorded official estimates).
- **Mandatory retention / archival schedules** for historical plans and attachments.

---

## 8. Document Generation & Export Pipeline

Implemented in `src/modules/documents/documents.service.ts`:
- Supported templates: `DEVELOPMENT_PROPOSAL`, `FUNDING_REQUEST`, `DIVISIONAL_SECRETARY_LETTER`, `VADDARA_SUMMARY`, `DIVISIONAL_PLAN`, `VERIFIED_PROJECTS_REPORT`, `GENERAL_OFFICIAL_LETTER`.
- Supported export formats: `PDF`, `DOCX`, `XLSX`, `CSV`.
- Every generated document increments `version` per `(project/plan, templateKey, language)`, stores an immutable `content_snapshot`, surfaces `missing_fields` transparently, and logs an audit entry.

---

## 9. Frontend, Mobile-First PWA & Brand System

- **Stack**: React 19, TypeScript, Tailwind CSS v4 (`@import "tailwindcss";` in `src/index.css`), Lucide icons, Motion, VitePWA (`vite-plugin-pwa`).
- **NPP Sri Lanka Brand Theme**:
  - Primary crimson/magenta palette (`--color-rose-700: #8a0032`, `--color-rose-800: #760227`, `--color-brand-surface: #faf6f7`, `.npp-brand-gradient`, `<meta name="theme-color" content="#760227">`).
- **Mobile-First Ergonomics**:
  - Fixed desktop sidebar (`w-68`) collapses on `< lg` viewports into a native-feeling bottom navigation bar (4 primary tabs + **More** slide-up drawer) with `env(safe-area-inset-bottom)` support.
  - Modals and drawers adapt to mobile bottom sheets; tables fall back to stacked cards on mobile; all form inputs enforce `16px` font size on `< 640px` screens to prevent iOS Safari auto-zoom.
- **PWA Caching Boundaries**:
  - Static UI shell assets are precached by Workbox (`registerType: 'autoUpdate'`).
  - `/api/*` routes return `Cache-Control: no-store` and are excluded from stale offline caching to protect role-scoped governance data.

---

## 10. API Surface Summary (`src/routes/api.ts`)

| Group | Key Endpoints |
| --- | --- |
| **Health & Auth** | `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/firebase`, `POST /api/auth/logout`, `GET /api/auth/me`, `PATCH /api/auth/language` |
| **Conversations & AI** | `GET /api/conversations/active`, `POST /api/conversations/new`, `POST /api/conversations/:id/messages`, `POST /api/conversations/:id/confirm`, `POST /api/ai/transcribe`, `POST /api/ai/tts`, `POST /api/ai/maps-grounding`, `POST /api/ai/search-grounding` |
| **Projects & Lifecycle** | `GET /api/projects`, `GET /api/projects/:id`, `PATCH /api/projects/:id`, `POST /api/projects/:id/validations`, `POST /api/projects/:id/verify`, `POST /api/projects/:id/appeals`, `POST /api/projects/:id/change-requests`, `POST /api/projects/:id/doubts`, `POST /api/projects/:id/field-events`, `POST /api/projects/:id/attachments`, `POST /api/projects/:id/cost-estimate` |
| **Plans & Documents** | `GET/POST /api/plans`, `POST /api/plans/:id/items`, `GET/POST /api/documents/generate`, `GET /api/documents/:id/download` |
| **Admin & Oversight** | `GET/POST/PATCH /api/users`, `GET /api/hierarchy`, `GET /api/audit-logs`, `GET /api/dashboard/summary` |
| **Real-Time Voice** | `WS /ws/live` (JWT auth message → Gemini Live bidirectional audio stream) |

---

## 11. Deployment & Operations

- **Environment Setup**: Copy `.env.example` to `.env` and set `GEMINI_API_KEY` and a 32+ char `JWT_SECRET`.
- **Deployment Script**: `./scripts/deploy.sh` automates pre-flight verification (`npm run lint`, `npm run test:policy`, `npm run build`) and deploys to:
  - `--target local` — Runs `NODE_ENV=production node server.ts` directly.
  - `--target docker` — Builds `/Dockerfile` (multi-stage Node 22) and runs with persistent `/app/data` volume.
  - `--target cloudrun --project <ID>` — Deploys to Google Cloud Run with `--session-affinity` and `--timeout 3600` for `/ws/live` WebSockets.
- **Scaling Note**: Embedded PGlite (`./data/npp-postgres`) is ideal for single-instance deployments and local development. For horizontally scaled multi-instance Cloud Run deployments, migrate to managed Cloud SQL PostgreSQL using `src/db/drizzle.config.ts`.
