# AGENTS.md — Persistent Engineering Memory for GramaVoice

This file provides essential architectural context, non-negotiable governance invariants, and learned technical gotchas for AI coding agents and engineers working on **GramaVoice**. Read this before modifying code.

---

## 1. Project Identity & Product Vision

- **Name**: **GramaVoice** (`metadata.json` — never rename) / Product concept: **NPP Development AI**
- **Vision**: Make community development planning more accessible, structured, transparent, and data-driven through conversational AI, while keeping organizational decisions under authorized human control.
- **Purpose**: An AI-powered, voice-first, multilingual (`en`, `ta`, `si`), mobile-first PWA designed to help authorized NPP organizational representatives identify community needs, collect development proposals, prioritize projects, consolidate development plans across tiers, and prepare official documents for government submission in Sri Lanka (NPP Sri Lanka brand theme).
- **Canonical Feature Pillars (from Original Creation Brief)**:
  1. **Voice-first AI assistant** — interact naturally through voice or text in Tamil, Sinhala, and English.
  2. **AI-powered intelligence** — conversational intake, structured extraction, normalization, summarization, and document generation (originally envisioned with local LLMs/Ollama; implemented with server-side Google Gemini APIs behind `src/lib/ai/`).
  3. **Community development proposals** — collect and structure community needs through AI-guided conversations.
  4. **Smart project management** — manage proposals, supporting evidence/photos, locations, beneficiaries, doubts, and field events.
  5. **Duplicate detection** — identify overlapping proposals using semantic similarity, geographic context, and structured data.
  6. **Organizational governance** — role-based verification, review, appeals, and hierarchical authorization.
  7. **Development plan consolidation** — consolidate community proposals through Vaddara, divisional, district, provincial, and national levels.
  8. **Priority assessment** — clearly distinguish community priority, proposal readiness, and indicative project costs.
  9. **Intelligent document generation** — generate proposals, official letters, development plans, reports, and funding requests strictly from actual project data and user instructions.
  10. **Multilingual document support** — generate and translate documents in Tamil, Sinhala, and English.
  11. **Government submission tracking** — record submitted proposals, reference numbers, and government responses.
- **Implemented Stack vs. Original Concept Brief** *(do NOT introduce original-brief libraries that conflict with the implemented stack)*:
  - **Implemented**: React 19 + TypeScript + Tailwind CSS v4 + Vite 8 + VitePWA frontend; Node.js 22 + Express 4 + `ws` backend (`server.ts`); Drizzle ORM + embedded PGlite PostgreSQL (`./data/npp-postgres`, with Cloud SQL PostgreSQL + `pgvector`/`PostGIS` config in `src/db/drizzle.config.ts`); custom HS256 JWT + optional Firebase Auth bridge; Google Gemini API (`@google/genai`); Docker & Cloud Run (`scripts/deploy.sh`).
  - **Original brief equivalents (reference only)**: Next.js -> Express 4 + Vite 8 modular monolith; Prisma -> Drizzle ORM; Auth.js -> JWT + Firebase Auth bridge; Ollama -> Google Gemini (`src/lib/ai/`); shadcn/ui -> custom mobile-first Tailwind v4 components (`src/components/`).

---

## 2. Essential Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run dev server (`tsx server.ts`) on port `3000` (Express + Vite middleware + `/ws/live`). |
| `npm run build` | Build production React/PWA bundle to `./dist`. |
| `npm run start` | Run production server (`node server.ts`, requires Node 22.14+ native TS support). |
| `npm run lint` | Run TypeScript type check (`tsc --noEmit`). |
| `npm run test:policy` | Run RBAC, hierarchy, and governance policy tests (`tsx tests/policy.test.ts`). |
| `./scripts/deploy.sh --help` | Run pre-flight checks + deploy (`--target local`, `docker`, or `cloudrun`). |

---

## 3. Repository Map

- `/server.ts` — Single HTTP server entrypoint (Express `/api`, Vite dev / `dist/` prod static serving, `/ws/live` WebSocket upgrade).
- `/src/routes/api.ts` — All REST API routes + Zod validation + `requireAuth` middleware.
- `/src/modules/` — Domain services (ALL business logic & governance rules belong here):
  - `authentication/`, `conversations/`, `projects/`, `documents/`, `organizational-hierarchy/`, `users/`, `audit/`
- `/src/lib/ai/` — Server-side Gemini integrations:
  - `gemini-provider.ts` (universal assistant, AI normalization/categorization, semantic duplicate check, Maps & Search grounding, STT, TTS)
  - `live-voice.ts` (`/ws/live` WebSocket bridge to `gemini-3.8-live`)
  - `translation.service.ts` (automatic trilingual `en`/`ta`/`si` translation + script sanitization)
- `/src/lib/auth/` — `jwt.ts` (8h HS256 JWT + JTI revocation), `password.ts`, `rbac.ts`.
- `/src/db/` — `schema.ts` (22 Drizzle tables), `index.ts` (PGlite + auto-recovery Proxy), `bootstrap-schema.ts`, `seed.ts`, `drizzle.config.ts`.
- `/src/components/` — Mobile-first React views (`auth`, `chat`, `dashboard`, `projects`, `governance`, `documents`, `users`, `hierarchy`, `pwa`).
- `/docs/ARCHITECTURE.md` — Full system architecture & governance specification.

---

## 4. Non-Negotiable Governance & Architectural Invariants

1. **Server-Side Governance Only**: Never put RBAC checks, geographic scope filtering, or state transition rules solely in React UI or route handlers—enforce them in `src/modules/` and `src/lib/auth/rbac.ts`.
2. **Never Invent Unresolved Governance Rules**: Do NOT invent Board Member voting thresholds/quorums, automated appeal SLA expirations, or fake government unit-cost schedules. Keep `community_validations` as individual `SUPPORT`/`CONCERN`/`NOTE` entries.
3. **Binary Verification Only**: `VADDARA_PRESIDENT` (or authorized alternate) decisions are strictly `VERIFY` or `REJECT` (with mandatory `reason`). Never add a "return for correction" status. `SUPER_ADMIN` must **never** be allowed to verify or reject projects.
4. **No Self-Registration**: Users are provisioned exclusively downward within the geographic hierarchy by authorized roles.
5. **Preserve Original Submissions**: Never overwrite `project_submissions.original_payload` or mutate `audit_logs`.
6. **AI Must Power Normalization & Classification**: Do NOT replace AI-driven spelling/grammar normalization, category classification (`normalizeProjectCategoryValue`), or semantic duplicate detection with static hardcoded keyword lists—future categories and spelling variations cannot be predicted statically.
7. **Seamless Behind-the-Scenes Grounding**: Google Maps and Google Search grounding must enrich the conversational intake and proposal guidance seamlessly in the background—do NOT expose them as separate disconnected search/map tabs or standalone tools.
8. **Language Stickiness Across Short Replies**: If a user starts a conversation in Tamil (`ta`) or Sinhala (`si`) and replies with a short code like `J42` or a number, the conversation MUST remain locked in Tamil/Sinhala and never flip to English.
9. **Trilingual Data Synchronization**: When adding or editing user-authored text fields on projects, verifications, doubts, change requests, or field events, generate/update the `translations` JSONB (`en`, `ta`, `si`) via `translation.service.ts`.
10. **No Secrets in Code or Client Bundle**: `GEMINI_API_KEY`, `JWT_SECRET`, and DB credentials stay strictly server-side in `process.env`. Never create UI inputs for API keys.

---

## 5. Critical Technical Gotchas & Learned Fixes

- **Gemini Live API (`404` Fix)**: `@google/genai@3.6.1` requires `apiVersion: 'v1beta'` on the `GoogleGenAI` client when connecting to `gemini-3.8-live` in `src/lib/ai/live-voice.ts`. Do not remove `apiVersion: 'v1beta'`.
- **Exact Gemini Model IDs in Use**:
  - Assistant / Translation / Maps & Search Grounding: `gemini-4-hydrogen` (fallback: `gemini-3.1-flash-lite`)
  - Fast classification / semantic duplicate check: `gemini-3.1-flash-lite` (fallback: `gemini-4-hydrogen`)
  - Speech-to-Text: `gemini-3.5-transcribe`
  - Text-to-Speech: `gemini-3.8-flash-lite-tts`
  - Live Voice: `gemini-3.8-live`
- **Auth & Conversation Endpoint Contracts**:
  - Login payload expects `phoneNumber` and `password` (NOT `phone` or `identifier`).
  - Active conversation endpoint is `GET /api/conversations/active`.
- **PGlite Auto-Recovery Proxy**: `src/db/index.ts` exports a `Proxy` around PGlite. Always keep `ensureDatabaseReady()` and `ensureDemoDataSeeded()` intact; never assume `./data/npp-postgres` is pre-populated on a clean boot.
- **Native TS Execution in Production**: `package.json` uses `"start": "node server.ts"`. Keep explicit `.ts` extensions on relative server-side imports so Node 22 native TypeScript execution works without a separate server build step.
- **No-Store API Caching**: `/api/*` responses set `Cache-Control: no-store` so Workbox/PWA service workers never serve stale role-scoped data across user switches.
- **No `window.alert` / `window.open`**: The app runs inside iframes and mobile PWAs; always use in-app modals/banners and blob downloads instead.

---

## 6. UI, Mobile-First & Brand Guidelines

- **Mobile-First Requirement**: Primary field users access GramaVoice on smartphones.
  - Keep the responsive bottom navigation bar + **More** drawer on `< lg` viewports and safe-area padding (`env(safe-area-inset-bottom)`).
  - Keep form inputs at `>= 16px` on mobile (`< 640px`) to prevent iOS Safari auto-zoom.
  - Use stacked mobile cards alongside desktop tables, and bottom-sheet behavior for modals on small viewports.
- **NPP Sri Lanka Brand Palette** (`src/index.css`):
  - Primary crimson/magenta: `#a3013d` (`rose-600`), `#9f003b` (`rose-700`), `#8a0032` (`rose-800`), `#760227` (`rose-900`), `#45030f` (`rose-950`), dusty rose `#d09091` (`rose-300`)
  - Surface tint: `#faf6f7` (`--color-brand-surface`)
  - Gradient utility: `.npp-brand-gradient`
  - Do not overwrite `/public/npp-logo.png` or PWA icon assets in `/public/`.
- **Styling Rules**: Use Tailwind CSS v4 (`@import "tailwindcss";` in `src/index.css`). Avoid inline styles and keep UI clean (no debug telemetry or system logs exposed to users).

---

## 7. Pre-Finish Verification Checklist

Before concluding any code change:
1. Run `npm run lint` (`tsc --noEmit`) — must pass with 0 errors.
2. Run `npm run build` (`vite build`) — must compile cleanly.
3. Run `npm run test:policy` whenever touching auth, RBAC, hierarchy, verification, or project services.
4. Verify `.env.example`, `docs/ARCHITECTURE.md`, and this `AGENTS.md` remain in sync if you add new env vars, models, tables, or governance rules.
