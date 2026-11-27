# NPP Development AI — Architecture & Governance Reference

## Modular Monolith Architecture
- **Runtime**: Single Node.js deployment (`server.ts`, port 3000) serving React 19 SPA + Express `/api/*` endpoints.
- **Database**: Cloud SQL for PostgreSQL with Drizzle ORM (`src/db/schema.ts`), `pgvector` (0.8.5), and `PostGIS` (3.6.4).
- **Business Logic Boundary**: All rules reside in `src/lib/*` and `src/modules/*`; React components and Express routes contain zero governance logic.

## Confirmed Organizational Governance Rules
1. **No public self-registration**: Accounts are created strictly via delegated hierarchy scope (`Super Admin` system-wide, `Country -> Provincial -> District -> Divisional -> Vaddara President -> Board Member`).
2. **Super Admin separation**: `SUPER_ADMIN` manages technical accounts/system health and does **not** hold automatic project verification or political decision authority.
3. **Vaddara President formal decisions**: Strictly `VERIFY` or `REJECT` (reason mandatory). No formal return-for-correction action exists.
4. **Divisional Coordinator**: Consolidates Vaddara plans and may return consolidated plans for clarification without altering the President's original decision.
5. **District Coordinator**: Handles appeals against Vaddara President decisions and appoints Alternate Vaddara Presidents within their district.
6. **AI Guardrails**: Gemini (`gemini-4-hydrogen`) assists with multilingual Tamil/Sinhala/English intake and structured extraction, and can never verify, reject, appoint officials, or submit proposals without explicit user confirmation.
7. **Government Submission Boundary**: Platform tracks submission records to government authorities only; procurement, tendering, contracting, engineering sign-off, and construction are outside scope.

## Unresolved Governance Decisions (Intentionally Not Invented)
- Board Member committee quorum / disagreement voting rules.
- Post-verification edit cutoff for originating Board Members.
- Appeal filing deadlines and whether District Coordinator can directly overturn vs. assign Alternate President.
- Alternate President authority duration and concurrency scope.
- Automated duplicate consolidation confidence threshold.
- Official provincial BSR unit-cost schedule ownership.
- Final document sign-off authority per government tier.
