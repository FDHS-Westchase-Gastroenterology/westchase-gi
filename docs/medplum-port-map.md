# Westchase GI → Medplum port map

**Phase 2 full-migration engineering specification · 2026-12-27 · PR #224**

Baseline `5aad9eac` on `portal/appointment-workflow-experience` (Appendix A/C line counts were measured at `8cb3275d`; `src/` is unchanged between `8cb3275d` and `5aad9eac`). Target [Medplum 5.3.1](https://github.com/medplum/medplum/tree/55f889bf) behind the existing Next.js server boundary.

**This is the self-contained developer guide for the complete codebase migration to Medplum.** AWS infrastructure configuration, Console setup, operating cost, billing, operator administration, HIPAA readiness, DNS and the launch runbook live exclusively in [AWS.md](../AWS.md). [ARCHITECTURE.md](../ARCHITECTURE.md) and the executable contracts describe the baseline. Put enforceable requirements in tracked tests and the relevant guides as the port lands.

## Task Mandate, Current Context & Scope Boundaries

### Full-migration mandate (no narrowing of scope)

Execute the **entire** Medplum SDK migration end-to-end on `portal/appointment-workflow-experience` (PR #224): all five engineering stages (§12.2), all 13 domains, all portal and public-site UI/copy changes, all five non-Next.js deliverables (§8.1), complete hard-cutover removal of Supabase, Drizzle, Postgres, Resend, Vercel runtime analytics/attestation, `supabase/`, and legacy Supabase CI checks (§9.1), plus all local and isolated CI verification artifacts.

- **Stage order is execution order, never a stopping point.** Do not stop after Stage 1 or a single vertical slice, do not introduce a dual-backend feature flag, and do not defer workers, `medplum/` definitions, the importer, scripts, tests, CI workflows, or docs to follow-up PRs.
- **Hard cutover on PR #224 — Production (`main`) stays 100% unaffected.** Production runs strictly from `main` (Vercel Production + Production Supabase, where automatic production database deployment is off). Removing Supabase, `supabase/` (the immutable baseline migration history remains preserved on `main` and in Git history, just like `docs/compliance/`), Drizzle, Postgres, Resend, and `supabase-dependency-integration.yml` on PR #224 does not affect Production. Swapping GitHub branch protection on `main` (from `supabase-integration` + `Vercel` to `medplum-integration` + `container-image`) and disabling automatic Vercel promotion on `main` stay strictly human-gated at Phase 5 ([AWS.md](../AWS.md#pr-224-as-the-proposed-release-trigger)), which also prevents accidental early merge to Production.

### Two-fork workspace context & `$0` AWS hold

- **Fork A (THIS TASK — PR #224, `portal/appointment-workflow-experience`):** Keep `/admin` and migrate the full application to self-hosted Medplum on AWS.
- **Fork B (parallel fallback — PR #560, `site/zero-phi-retire-portal`):** Independently removes `/admin` and all PHI from Vercel ([CLINIC-OPTIONS.md](../CLINIC-OPTIONS.md)), executed in sibling worktree `../westchase-gi-fork-b` from untracked `Forked_Task.md` in the root checkout. **Do not edit, delete, or commit `Forked_Task.md`**, do not touch Fork B branches/worktrees, and never confuse Fork B's portal retirement with Fork A's scope.
- **AWS is paused at `$0.00/mo`:** Per [AWS.md](../AWS.md), Phase 2 requires **zero AWS spend and zero AWS provisioning**. Do not create, modify, or destroy AWS resources, run Terraform, or incur charges.

### What You Deliver vs. What Stays Human-Gated

- **You deliver end-to-end on `portal/appointment-workflow-experience` (PR #224):** Full `src/` port (patient site, `/admin` portal, all 13 domains, `platform/medplum`, `platform/store`, `platform/session`, `platform/email`, `src/proxy.ts`), all five non-Next.js deliverables (§8.1), complete removal of Supabase/Drizzle/Postgres/Resend/Vercel runtime & `supabase/` (§9.1), Node 24 / `Dockerfile` / `.oxlintrc.json` / `next.config.ts` / `.env.example` / `local-only-paths.json` / `scripts/` / `test/` / CI updates (including `.github/workflows/medplum-integration.yml` and Trivy secret rules), updated docs (§11), and a clean local `npm run gates` pass.
- **Stays human-gated (do NOT execute):** Merging PR #224, modifying GitHub branch protection, pushing or rewriting `main`, touching Production (`westchasegi.com`, Vercel Production, Production Supabase, Porkbun DNS), accessing real patient/staff data or live secrets, or crossing the paid AWS cost boundary (Phase 3+).

### Repository & execution rules

`AGENTS.md` was intentionally removed from this repository — **do not recreate it**. Follow these standing rules throughout the migration:

1. **End-to-end ownership & honesty:** Finish server, Medplum/DynamoDB/SES adapters, workers, UI, tests, CI, docs, and verification together. Report anything you could not run (for example, GitHub Actions real-server runs prior to push); never imply an unrun check passed.
2. **Shared machine (8 GB Mac) & no Docker:** Never install Docker on this machine. Run only one heavy command at a time (including from subagents); `npm run gates` self-serializes via `scripts/solo.mjs`, and wrap any other build, lint, typecheck, or full test run in `npm run solo -- <command>`.
3. **Mandatory local gates (`npm run gates`):** Must pass every check cleanly — `oxlint --deny-warnings` (strict type-aware TypeScript, `capitalized-comments`, one-way layer imports, no default exports outside Next.js route/page/layout conventions, restricted imports in `.oxlintrc.json`), `oxfmt --check`, **`react-doctor` `100 / 100`** (prune all dead code and unused exports), `docs:check` (zero broken Markdown links/anchors), `local-only:check`, `local-only:verify`, `workflow-scripts`, `review-flyers`, `test:unit` (**zero skipped tests**), and `build` (with zero Supabase/Resend env vars).
4. **Design system & `@ui-sdk`:** Reuse `src/design/ui/` and `src/site/components/patterns/`. Keep `@ui-sdk/core` and `@ui-sdk/react` pinned to one exact version, never import `@ui-sdk/core/web.css`, never import `@ui-sdk/react/<component>` outside `src/design/ui/` (except `toast`, `shortcuts`, `overlays`, `preferences`), never overwrite `src/app/globals.css` `@theme`, and read colors/motion from CSS tokens and `src/design/motion.ts`.
5. **Single-source-of-truth `local-only-paths.json`:** `docs/` is gitignored except `docs/medplum-port-map.md`. When removing `supabase/` and adding `medplum/` (and any top-level worker/migration directory), update `local-only-paths.json` (`loadBearing`) and run `npm run local-only:write` so `.gitignore` stays in sync.
6. **Security & fictional data:** Fictional data only (`@mock.com`, `555-01xx`); never target Production, retrieve secret values, or submit/record the sign-in form. Keep `private/review-flyers/` and `scripts/verify-review-flyers.mjs` intact.

## 0. Verdict

Keep the patient website and the staff portal. Replace the Supabase backend with self-hosted Medplum behind the existing Next.js server boundary so every screen, route, contract, guard, retry, history view and Undo works against FHIR resources and transactions with zero Vercel or Supabase runtime dependencies.

**The first proof is local and in isolated CI.** Submit one request twice, book it from two concurrent sessions and interrupt the winning response. The final state must show exactly one request, one patient link, one appointment, the matching request status and attributable evidence for each accepted command. Repeat across providers and retry with the original keys. [The release criteria](#43-mandatory-release-criteria) define what must survive each interruption.

### 0.1 Scope and order

All three milestones below are required parts of the single full-migration deliverable on PR #224, executed in order without stopping early:

| Milestone | Exit condition |
| --- | --- |
| Local development and isolated CI (no AWS or registrar dependency) | Two simultaneous submissions with one key produce one request. Then prove the hardest booking race, rollback and recovery on a real pinned server before porting the remaining workflows. |
| Parity across the product | Every current screen, reachable action, protected server contract, history view, refusal, retry and supported Undo has a passing equivalent. Preserve the five patient locales, RTL and no-JavaScript submission. |
| Clean Medplum release candidate | The production build, runtime, email, jobs, workers, `medplum/` definitions, assets, importer, reconciliation, scripts, tests and CI workflows work with Supabase, Resend and Vercel runtime removed (`supabase/` removed from PR #224; `main` untouched). Pass `npm run gates` locally and deliver the full evidence suite (§8.7) in isolated CI before handing off to [AWS.md](../AWS.md) staging and release gates. |

### 0.2 How to use the map

| Work | Reference |
| --- | --- |
| Architecture and choices | [Boundaries](#1-architecture), [Medplum capabilities](#2-medplum-capabilities), [decisions D1–D13](#3-decisions) |
| Correctness | [Data and mandatory guarantees](#4-data-and-rules), [setup](#5-one-time-setup), [command protocol](#6-command-protocol) |
| Implementation | [Screens](#7-screens-and-workflows), [server and tests](#8-server-and-verification), [dependency changes](#9-dependency-changes) |
| Delivery | [Growth](#10-growth-after-parity), [repo rules](#11-repository-rules), [order and release](#12-order-of-work), [evidence](#13-release-evidence) |
| Reference | [A · File ledger](#appendix-a-per-file-ledger) · [B · Lookup](#appendix-b-lookup) · [C · Baseline](#appendix-c-baseline) · [D · FHIR examples](#appendix-d-fhir-examples) · [E · UI kit](#appendix-e-medplum-ui-kit) |

### 0.3 Security and custody

Use fictional data only outside Production. Engineering and CI never target Production, retrieve secret values, submit or record the sign-in form, or copy live exports into fixtures. Keep RLS, validation, throttling, role checks and PHI-free notifications intact while the existing path runs. Stop an unsafe flow and escalate potential exposure through the clinic’s incident process immediately. Migration does not resolve prior exposure.

The UI kit, a self-hosted server and an AWS agreement each cover only part of the system. Technical evidence must be accompanied by appropriate agreements, training, access reviews, risk assessment, incident handling, physical safeguards, tested recovery and clinic authorization. No statement here certifies HIPAA compliance.

### 0.4 Baseline and effort

Appendix A indexes 375 files and 64,415 lines at the baseline. Appendix C separates that sample from the whole repo. Measure progress by the acceptance cases in §4.3 and §8.7. A line-count forecast cannot establish whether scheduling, migration or recovery works.

### 0.5 Reuse

Keep `@ui-sdk/core`, `@ui-sdk/react`, `src/design`, site patterns, brand tokens, translations, routes, Server Actions, Zod validation, practice data, time helpers, request ordering and GitHub custody. Keep existing user outcomes and add explicit security and recovery states. Use the existing components for every addition.

### 0.6 Where engineering belongs

Use native Medplum resources, SDK calls, history, transactions and policy configuration first. Next use a supported extension or a maintained compatible open-source component after privacy, license, support and upgrade review. Keep custom code limited to a named gap with a failing parity test. The main gaps are coordinated reservations, durable replay, WGI workflow rules, role separation and safe disclosure. Keep this work inside the WGI application. Exclude a new Praxis SDK, a second calendar, a generic rules engine and a shadow clinical database.

## 1. Architecture

### 1.1 Request paths

```text
Patient site ── public form or API ── validation and restricted intake command
Staff portal ── Server Actions ────── session, MFA, role and domain checks
                                       │
                       server-only Medplum SDK and scoped identities
                                       │
                     private Medplum API, auth and FHIR transactions
                                       │
                       Medplum-managed PostgreSQL, cache and objects

Isolated application jobs ── outbox, reconciliation, account operations
Authorized operator ──────── protected private deployment and verification
```

Serve Next.js and static assets behind the application HTTPS entry point ([AWS.md](../AWS.md#target-architecture-and-operating-cost)). Keep Medplum, its console, persistence and cache off the public internet. Browsers receive only the minimum view models and an opaque session handle. No browser SDK, raw FHIR passthrough, client-side service key or public admin endpoint. Only Medplum owns its database schema. Do not write its tables directly.

### 1.2 Ownership

| Layer | Responsibility |
| --- | --- |
| `app` → `site` or `portal/screens` → `portal/parts` | Keep screens, navigation and interaction patterns. Render validated results, prompts and pending states. |
| `domains/*/actions.ts` | Validate the action envelope, establish the live actor, call its domain, map safe results and revalidate affected routes after durable success. |
| `domains/*/server/` | Own transitions, permissions, mappings, receipts and the contents of each transaction. Keep cross-domain composition at the existing authorized entry points. |
| `platform/session/` and server-only `platform/medplum/` | Authenticate and refresh sessions, construct narrowly scoped clients and provide transport, conditional writes, pagination and safe failures. Keep domain policy out of transport. |
| Background jobs | Use the same command rules and independently scoped credentials. Keep account administration separate from the web process. |

### 1.3 One authority

Production (`main`) stays on its existing Supabase path untouched until Phase 5 cutover, while PR #224 (`portal/appointment-workflow-experience`) is a clean, 100% Medplum codebase with zero Supabase runtime or dual-backend coexistence. Use isolated fictional fixtures for differential tests. Never dual-write, route one workflow between stores, add a runtime backend switch, switch on a browser flag or fall back to Supabase after a Medplum timeout. Preserve `main`'s previous release as the pre-write recovery path. §12 defines the boundary.

## 2. Medplum capabilities

### 2.1 Packages and server

| Component | Use |
| --- | --- |
| `@medplum/core` and `@medplum/fhirtypes` | Server transport, authentication, FHIR types and supported helpers. Map to WGI contracts before crossing a server boundary. |
| `medplum/local/` | Deterministic local tests, on Medplum's own FHIR code in the test's process. A real server supplies release evidence for authorization, persistence and concurrency. |
| `medplum/medplum-server` | Pin version and digest with compatible PostgreSQL and Valkey. Medplum Cloud is outside this architecture. Hosting, upgrades and operations live in [AWS.md](../AWS.md). |
| Medplum App | Private, audited operator inspection only. Keep routine staff and direct writes out. |
| `@medplum/react`, hooks, scheduling UI, Mantine | Exclude from the application. Appendix E explains the boundary. |
| Bots, subscriptions and deprecated `@medplum/cdk` | No additional runtime for this migration. Run the application’s own isolated job entry points instead. |

### 2.2 Constraints from the pinned source

These are design inputs from the [pinned source](https://github.com/medplum/medplum/tree/55f889bf/packages) and [Medplum documentation](https://www.medplum.com/docs). Reproduce them in CI before relying on them.

| Behavior | Engineering consequence |
| --- | --- |
| The reviewed SDK requires Node ≥24.2.0. The baseline pins 22. | Move development, CI and the release image to a supported patched Node 24 release together. |
| Without `transaction-bundles` in the project, the server can process a transaction as a batch. | Enable it explicitly. Require a deliberate late failure that leaves zero effects on each target. A successful response alone proves little. |
| [Bundle processing](https://github.com/medplum/medplum/blob/55f889bf/packages/fhir-router/src/batch.ts) checks 50 updates and limits transactions requiring strong isolation to 8 entries. Conditional creates and search-URL updates/deletes trigger the latter path. | Use concrete resource URLs with `If-Match` and same-Bundle UUID references. Count all entries and updates including guards and evidence. Prove the actual limits. Never split an invariant to fit. |
| [Transactions](https://github.com/medplum/medplum/blob/55f889bf/packages/server/src/fhir/repository/repository-connection.ts) normally use `REPEATABLE READ`, with `SERIALIZABLE` for strong transactions. Entries are grouped by interaction. Identical updates can leave `meta.versionId` unchanged. | Never rely on entry order. Every revision update changes stored content. Require stale preconditions to abort the entire Bundle under contention. |
| `$book`, `$reschedule` and `$cancel` start their own transactions. They cannot safely join the request and audit transaction in this pin. Capacity checks cover schedules. | Use `$find` for native discovery. Use the three native mutations as comparison cases in isolated CI only. §6 specifies a single ordinary FHIR transaction for a WGI write. |
| `$find` takes one service, multiple required schedules, up to 31 days and a bounded result count (default 20, maximum 1,000). Scheduling is Beta. | Split ranges, detect truncation, prove overlaps, dated changes and capacity semantics. Compare every upgrade to baseline fixtures. |
| `saveAuditEvents` stores API evidence asynchronously. Search terms can appear when `logAuditEvents` is enabled, including with reference redaction. | Set `saveAuditEvents=true` and `logAuditEvents=false`. Enforce independent access and business evidence. Test every log sink with fictional markers. |
| Missing and default policies can be permissive. Project `admin` can manage memberships and policies, reset factors, use `$expunge` and act on behalf of others. | Refuse unknown policy bindings at both deployment and runtime. Never give this flag to human memberships or ordinary app clients. Isolate privileged execution (§8.4). |
| First start can seed a documented administrator and open registration. Auth limits apply by address and quotas by membership. | Configure before first boot. Disable registration and test default denial. Measure shared-egress bursts, imports, lockouts and quotas without bypassing login protection. |
| POST `_search` is available. Invite/reset endpoints support suppressing vendor email. | Keep sensitive queries out of URLs and link previews out of recovery. Use the portal’s own approved email flow. |

## 3. Decisions

These are the implementation defaults for #224. A failed safety or compatibility test blocks the affected work. Fix the implementation and rerun the test without relaxing the requirement.

| ID | Decision | Binding consequence |
| --- | --- | --- |
| D1 | Private self-hosted Medplum | Application code targets a private Medplum server, never Medplum Cloud. AWS topology, operating cost and operator coverage live in [AWS.md](../AWS.md). |
| D2 | Server-held sessions and mandatory MFA | Enroll, challenge, recover and revoke before staff access. Keep tokens off the browser. §5.3 and §7.2. |
| D3 | Native capabilities first | Next.js domains own WGI rules. Use a small isolated worker for exceptional account operations. No general replacement SDK. |
| D4 | Pin Beta scheduling | Use `$find` for discovery, verify against the native mutations in CI, commit WGI reservations through §6. |
| D5 | Preserve requester and submission | One `Task`, `Person` and immutable `QuestionnaireResponse` per request. Link a registered `Patient` explicitly. |
| D6 | Opaque versions | Compare resource versions for equality. Keep cursors distinct and preserve business sequence numbers. |
| D7 | One availability policy | Apply the same eligibility, duration, buffer, patient, location and dated-hours rules at display and commit. Use date-bounded schedules (§7.7). |
| D8 | Complete record continuity | Migrate current and historical product records, link protected prior versions and audit evidence, honor retention and holds. §12.4. |
| D9 | Calendar authority stays as currently authorized | No eClinicalWorks integration, synchronization or change in clinic adoption implied by this release. |
| D10 | Preserve Undo | Keep every supported inverse, its time limit, authorization, before-state and paired version checks. |
| D11 | One guarded transaction per business command | Include every coupled write, immutable receipt and business event. Handle independent external actions with durable intent and verified completion. |
| D12 | Accountable evidence | Append business evidence in the transaction. Require access, search, print and privileged evidence. Never fill missing business history from a later guess. |
| D13 | Separate privileges | Keep ordinary staff, application writers, intake, jobs, privileged accounts and operator deployment identities distinct. No web-process admin credential. |

## 4. Data and rules

### 4.1 Resource map

| Baseline | Destination and invariant |
| --- | --- |
| `requests` | `Task` with code `appointment-request`. Preserve creation time, workflow, handoff, closure classification, provenance, hold and legacy-review flags. §6.3. |
| Submitted identity and fields | `Person` preserves the requester. `QuestionnaireResponse` preserves the exact submitted answers, locale, origin, office, preferences and message. Keep the original even after linking. |
| `patients` and `patient_request_links` | `Patient` with active state. `Task.for` references the requester until linked, then the patient. Preserve the original requester reference on the response. Require explicit unlinking before relinking. No inferred merges. |
| `request_events`, notes and transitions | Attributed `Task.note` for notes, coded decisions and protected version history for transitions. Preserve event IDs, times and original actors on import. |
| `appointments` | `Appointment` with a fixed patient, typed participants, service, duration and preparation snapshot, current status and reservation `Slot` references. Preserve coordinated versus legacy source associations. |
| Appointment types, eligible providers and practice interval | One `HealthcareService` per type and office sharing a logical type ID. Project eligible services into `Schedule.serviceType`. Store ordering, icon and the interval on the practice configuration. Apply interval changes consistently to every service. |
| Providers, offices and recurring hours | `Practitioner` and `Location` actors with America/New_York timezone. Provider schedules cover both offices per effective period. Office schedules enforce building hours. Use Medplum scheduling parameters (§7.7). |
| Dated exceptions and closures | Service-scoped `free` and `busy-unavailable` Slots for extra and blocked time. A provider-wide block spans both offices. Put office closures on the location schedule. Keep these separate from reservation Slots. |
| `notification_recipients` and `notification_outbox` | Restricted practice `Organization.contact` entries with stable IDs, labels and enabled state. One `Communication` per intended delivery. Keep protected destination references and delivery evidence. No patient text. |
| `staff_profiles` and role | Project-scoped `User`, `ProjectMembership`, `Practitioner` and allowlisted `AccessPolicy`. Preserve onboarding, active state and independent signer grants. A provider biography confers no access. |
| Releases, tours and remembered provider | Per-member `Basic`, isolated from other members and clinical data. Retain admin engagement reporting. |
| `patient_clinical_records`, revisions and signers | Profiled `DocumentReference` for notes and external references, protected content and history, `Provenance` for signing and correction, restricted signer grants. Keep external identifiers and supplied hashes without fetching documents. |
| Billing accounts and entries | `Account` plus immutable profiled ledger entries linked to that account. Map charges to `ChargeItem` and other posting types to a narrow `Basic` profile with signed integer cents, type and referenced entry. Reconcile the balance from postings. |
| Command receipts and changes | Append-only profiled `Basic` receipts indexed by scoped key, with protected result references, intent HMAC and immutable change ID. Keep history reachable beyond the latest edit. §6.1. |
| Concurrency | One pre-created practice revision `Basic` with a new nonce on every guarded commit. Isolate its policy from all other `Basic` profiles. No lazy creation. |
| `audit_log` | Business `AuditEvent` entries committed with commands. Separate access evidence and Medplum’s own API events. Retain prior evidence under its original identity. §7.8. |
| Sessions, rate limits, one-use confirmation, PHI-free daily aggregates | Dedicated application-owned DynamoDB tables outside Medplum’s clinical store and Valkey cache (§8.1). Use DynamoDB TTL for expiring sessions, throttles and one-use confirmations, and PITR-backed durability for PHI-free daily aggregates. |
| Website and retired registry | Keep `domains/practice`, local content, review destinations, flyers and GitHub custody. Preserve the registry redirect. No registry data service. |

Use standard elements and terminology first. Centralize WGI extension URLs, identifiers and profiles in §5.4. Validate references, cross-patient ownership, status and cardinality on the server. A FHIR reference alone does not prove any of those rules.

### 4.2 Commands and reads

“Guarded” below always means the complete protocol in §6.1, including replay, authorization, forced revision change and audit. SQL lookup and function sizes are in Appendix B.

| Entry point | Behavior |
| --- | --- |
| `processIntake` · `createStaffRequest` | Guarded creation of requester, immutable submission and Task, with outbox rows for public intake. Staff creation emits staff-origin evidence and creates no notification, Patient or Appointment. §8.6. |
| `commandRequest` · `addRequestNote` | Guarded Task transition or note. Preserve legal moves, reasons, original authorship, holds, current coordinated links and exact replay. |
| `readHomeList` · `readRequestWorklist` · `readFullRecord` · `readWeekRecordLine` | Complete authorized searches, ordering, history, last actor and links. §7.3–§7.4. |
| `patientForRequest` | Guarded registration only if no current link. A retry reuses the linked patient. Preserve the reviewed request revision across this step (§7.4). |
| `bookFromCard` · `bookOpenTime` · `weekAppointmentCommand` | One shared guarded scheduling service. Validate patient, provider, service, request, time and resource versions before writing reservations and all paired state. |
| `undoAppointmentChange` · `undoDayHours` and existing Undo actions | Guarded inverse of an eligible change against current versions. Preserve the target’s identity and both sides of any relationship. §8.3. |
| `readCardMonth` · `readRescheduleTimes` · `readOpenTimeTypes` · `readOpenTimeFit` · `canPlaceAppointment` | Return complete candidate sets and refusal reasons under the same rules used when saving. |
| Day, week, month, `readDayHoursFor` · `setDayHours` | Timezone-aware reads, preview impact, then guarded change of the whole day. §7.5. |
| `applySettingsCommand` and catalog reads | Guarded administrator changes, eligibility, ordering, dated hours, interval propagation and impact checks. §7.7. |
| Patient commands · `searchWeekPatients` · `findSchedulePeople` · `readSchedulePatient` | Guarded registration, link, edits and archive. Preserve paged search, totals, history, visits, requests, Clinical and Documents. |
| Clinical and billing services | Preserve all reads and guarded commands, including signer permissions, amendments, reversals and refunds. No added public or staff surface. |
| `inviteStaff` · `resendStaffInvite` · `deactivateStaff` · `changeStaffRole` | Authorized, separately executed account operations with durable pending intent and observed terminal evidence. §8.4. |
| Sign-in, reset, recovery, logout | Native private auth, protected portal links, enforced MFA and revocation. §5.3. |
| `readActivityPage` · print | Filter business evidence and authorized recovery cases. Require print evidence before rendering any records. |
| Recipient, release, tour and preference actions | Preserve admin or member scope and audit semantics. Personal preferences use their own versioned record. No loss of release acknowledgements. |
| Repository maintainers | Keep GitHub App authorization and durable pending, succeeded, failed or unconfirmed evidence across the external call. |

### 4.3 Mandatory release criteria

**Each row is a release blocker.** Run adversarial timing cases on independent clients and processes against the pinned server. Verify stored resources, versions, history, receipts, business events and outbox effects after restart. A UI response or a green mock test is insufficient.

| ID | Force this condition | Required persisted result |
| --- | --- | --- |
| G1 · Prevent concurrent double-booking | Race two overlapping appointments for one patient across different providers and offices. Race two patients on one provider across offices, including preparation-only overlap. Repeat with move, Undo and an hours edit. | At most one conflicting reservation commits. Two otherwise valid competing bookings with distinct keys produce exactly one winner. The losing booking changes no business record. A separately committed registration remains valid. Adjacent half-open intervals still work. |
| G2 · Prevent duplicate appointments and intake on retry | Deliver identical booking, staff intake and public intake keys simultaneously. Lose a response and retry after another edit. Reuse a key with different normalized input. | One original durable result, one set of effects, one business event per accepted command. The same key replays the original outcome. Changed intent conflicts. A revoked actor cannot replay. |
| G3 · Keep appointment and request state coordinated | Race booking, reschedule, cancellation, independent request edits and Undo. Force every version check to fail in turn. | Appointment, capacity, linked request state and time, change evidence, receipt and audit agree at every committed boundary. No orphan visit, stale handoff or half-applied inverse. |
| G4 · Recover interrupted operations | Stop the process before dispatch, during commit, after commit before reply, between registration and booking, during a worker lease and at each import checkpoint. | Resume from durable state to one provable result, or prove no effect. Uncertain external effects stay protected and visible until reconciled. Never report success early, blindly repeat an effect or lose an accepted write. |
| G5 · Preserve accountable audit evidence | Reject the audit entry, interrupt API event delivery, attempt edits to receipts and audit history, deny a print audit, change a role during an action. | A missing mandatory business event rolls back its mutation. Every accepted command has verifiable human or service identity, outcome, time and change references. No unaudited disclosure, fabricated history or mutable proof. |
| G6 · Feature and privacy parity | Replay the complete workflow matrix in §7 and denied-access cases in §8.7. Seed fictional markers in all input types. | Existing authorized features remain usable, unauthorized operations fail closed, and no marker escapes to unapproved surfaces. |

A reconciliation job is a detector and a recovery aid. A duplicate, split booking or missing audit entry found after commit fails the corresponding criterion even if repaired later.

## 5. One-time setup

### 5.1 Packages

Upgrade Node to a supported patched Node 24 release first across `.nvmrc`, `Dockerfile`, and `.github/workflows/*` (updating Node cache keys together), and verify existing checks pass. Pin SDK, types, mock, server digest and compatible service versions together in `package.json`, `package-lock.json` and CI configuration. Keep `@medplum/core` server-only and the type and mock packages out of runtime browser assets. Replace the legacy Supabase database checks (`supabase-dependency-integration.yml`, `test/db/`, `scripts/verify-schema.mjs`, `db:parity`) on PR #224 with the new real-server Medplum CI workflow and evidence suite; swapping `main`'s GitHub branch protection stays human-gated at Phase 5.

### 5.2 Server modules

| Planned module | Contract |
| --- | --- |
| `src/platform/medplum/user-client.ts` | One client per request. Never share login state or prior patients’ cached responses. Use the private base URL and project allowlist. |
| `clients.ts` | Scoped command and intake identities, service-specific audiences and deadlines. Keep operator and privileged credentials out of the web image and environment. |
| `search.ts` | POST searches, bounded pages, exact totals where required, validated continuation origin and project, complete result checks. No raw next URL in a browser cursor or log. |
| `transaction.ts` | Concrete-ID version preconditions, local reference rewriting, limits, response validation and rollback checks. Reject batch, asynchronous execution, operations, unconditional updates and unapproved resource types. |
| `failure.ts` · `names.ts` | Map typed failures to safe contract codes. Centralize profiles, systems and terminology. Never relay diagnostics or response bodies. |
| `src/platform/store/` | Isolated DynamoDB client and table adapters for encrypted staff sessions, atomic rate limits, one-use confirmation hashes and PHI-free daily telemetry aggregates (with TTL and PITR per table). |
| `src/platform/email/email-provider.ts` | AWS SES transport adapter under the AWS BAA behind the existing provider-neutral `email.ts` interface, replacing Resend. |
| `platform/session` | Existing public guard functions, token lifecycle and outage semantics backed by the DynamoDB session store. Keep adapters server-only. |

Keep `platform/http/bounded-reads.ts` limits of four seconds for authorization and ten for page data, with one eligible read retry after 150 ms. Explicitly classify POST searches as reads. Disable implicit write retries at the transport layer. Only the domain protocol may retry an uncertain mutation.

### 5.3 Session and MFA

Use a random, rotated, host-only `Secure`, `HttpOnly`, `SameSite=Lax` cookie for an opaque handle. Keep access and refresh tokens encrypted in the server DynamoDB session store using KMS CMK envelope encryption (or a dedicated server-side AES-256-GCM session key) with DynamoDB TTL aligned to expiry. Enforce configurable server-side automatic logoff (45 CFR 164.312(a)(2)(iii)) with explicit idle and absolute expiry caps: baseline cap `<=8h` idle / `24h` absolute from Risk R-05, tightening idle expiry to the clinic Security Official’s approved shared-workstation duration (e.g. 15–30 minutes) before production launch. Bind project and membership, rotate on privilege changes and serialize refresh. Protect mutations against cross-site submission and verify portal origin. Treat session-store failure as unavailable.

`proxy.ts` handles routing and refresh. Every protected action, page, file and API route independently checks the current membership, active status, onboarding, project, allowed policy, role and MFA assurance. Preserve `requireRole`, `requireRouteRole`, `getSessionUser` and `assertAdmin`. Reject expired or removed access even on retries. Distinguish unavailable from signed out. Invalidate the session and revoke upstream access on logout, deactivation, reset or lost factor. Test revocation across all instances.

### 5.4 Definitions as code

Keep reviewed policy files, profiles, extensions, Questionnaires, terminology, required search parameters, feature settings, version manifest and fictional seeds in `medplum/`. Use `https://westchasegi.com/fhir` as the stable WGI canonical namespace. These URIs are identifiers and require no public FHIR service or DNS change. Separate definition deployment from clinical data import.

1. Before initial boot supply unique protected bootstrap credentials and set `registerEnabled=false`. Replace documented defaults, restrict the operator console and prove anonymous registration and default credentials are unusable.
2. An authorized operator runs a protected, private deployment job with short-lived access. Apply reviewed definitions idempotently, enable `transaction-bundles` with required authority and seed exactly one revision record per practice. Never reset an existing revision. Revoke elevated access after the job.
3. Run a lower-privilege check for policy hashes, membership allowlists, feature state, logging flags, search/index readiness and revision identity. Deny writes on drift. Keep configuration changes behind a write freeze and recheck before reopening.
4. In an isolated canary force a late entry failure after a valid create and prove no residue. Repeat on a stale revision and a forbidden audit entry. Verify transaction responses and evidence before promoting the same version and settings. Never exercise this against patient records.

### 5.5 Local development and tests

- **Local execution (no Docker, `$0` AWS):** Do not install Docker on this machine and do not provision AWS resources. Run all TypeScript unit, domain, contract, mapper, security-guard, and importer tests locally via `npm run gates` using `medplum/local/`, contract-tested in-memory DynamoDB store fakes, an email capture sink, and local GitHub transport mocks.
- **Local UI development & visual verification (`npm run dev` / `npm run ui:reference`):** Because this workstation has no Docker/Medplum server and Supabase is removed, provide a strictly non-production local fixture/mock runtime mode for `npm run dev` and UI screenshot verification that **fails closed** whenever `APP_ENV === "production"` (preserving `dev-sign-in.ts`'s fail-closed invariant so mock/fixture auth or stores can never activate in staging or production).
- **Isolated real-server CI (authored in this PR):** Deliver `.github/workflows/medplum-integration.yml` (plus any supporting compose/service definition) booting pinned `medplum/medplum-server` 5.3.1 (pinned digest), disposable PostgreSQL, `valkey:8`, DynamoDB Local, and an outbound email capture sink on GitHub Actions runners to execute the full real-server evidence suite (§8.7: G1–G6, API denials, concurrency races, scheduling compatibility, and importer round-trips). Keep environments, projects, keys and synthetic datasets separate. No credentials or fixtures from Production. No AWS resources or registrar access needed.

### 5.6 Guardrails

Enforce existing import direction and `server-only`, prohibit Medplum in UI modules and shared contracts, and restrict SDK construction to the adapter. Prohibit importing `@ui-sdk/core/agent`, `@ui-sdk/react/agent` (WebMCP `document.modelContext`) and `@ui-sdk/core/storage` so browser agents and persistent browser storage cannot access or store ePHI. Deny direct FHIR mutations outside the guarded command path and named service operations. Replace the frame-only CSP header with a full strict Content-Security-Policy on `/admin/**` (`connect-src 'self'`, `form-action 'self'`, `object-src 'none'`, `base-uri 'self'`, strict `script-src`) to prevent browser-side ePHI exfiltration (Risk R-06). Restrict outbound hosts, reject impersonation headers and arbitrary FHIR URLs, and prevent caching of protected responses. Scan bundles, environment references, logging and deployment manifests for old dependencies and secrets. Fail CI on bypasses.

## 6. Command protocol

### 6.1 One commit, one replayable result

Use the native FHIR transaction endpoint. One practice revision serializes decisions that depend on reads across records. This deliberately trades some write throughput for a small, testable concurrency rule. It replaces neither the appointment data nor Medplum’s version checks. It works only if every relevant writer participates and authoritative reads see committed state.

1. **Authenticate and scope.** Validate the envelope and the current actor. Scope each opaque retry key by environment, practice, actor and command family. For public intake use the verified submission identity (§8.6). Sign the normalized intent with the versioned workflow HMAC key. Include reviewed versions and original user choices. Preserve the existing signature vectors across deploys. Fingerprint date choices before resolving relative dates. A retry past midnight or after a chosen date has passed must replay the original result. Exclude transport timestamps and regenerated server IDs.
2. **Read the practice revision first.** Use a fresh primary read. Keep the command path on the writer database. Use uncached searches with synchronous indexes for decision inputs and verify the actual read path against the [pinned repository](https://github.com/medplum/medplum/blob/55f889bf/packages/server/src/fhir/repo.ts). Then read the receipt and all authoritative inputs under that revision, bypassing SDK caches, replicas and eventual search projections. Require complete pages, stable indexes and current permission state. Never infer absence from a timed-out, partial or stale result. Prove read-after-write visibility for each query and history lookup in CI.
3. **Resolve replay before checking staleness.** One matching receipt and digest returns its original authorized result even if the record has since changed. Different intent under the same key returns a conflict. Multiple receipts are an incident. Keep a reference to the exact committed change, with its original result fields, under access control. Never reconstruct success from the latest resource alone.
4. **Validate current state.** Check all expected versions, authority, ownership and domain invariants. For reservations include every conflicting provider, patient, time, service, office and request. For staff changes serialize local revocation and policy changes through the same revision. Reject a stale user decision instead of silently refreshing its inputs.
5. **Build one synchronous transaction.** Update the pre-existing revision by ID with its original weak ETag and a fresh nonce. Include every mutation, any outbox entries, append-only receipt and business `AuditEvent`. Use `If-Match` for each changed existing record. Use `urn:uuid:` full URLs for new intra-Bundle references. Reject excess size, unapproved deletes and any scheduling operation. Never send a partial command.
6. **Verify before answering.** Require a valid transaction response and reconcile the durable receipt with the expected effect. Record a unique change ID on written business versions and link it to the receipt and event. Resolve server-assigned IDs through Bundle references and resulting version IDs via the response or the exact change in history. A timeout or malformed response goes to recovery, never a new key.

```text
execute(actor, envelope)
  authorize current actor and validate envelope
  repeat within a bounded retry budget
    r = read practice revision from the authoritative store
    prior = resolve scoped receipt and compare signed intent
    if prior exists, return its authorized original outcome or conflict
    state = read all dependencies and recheck live authority
    plan = validate and compute changes against reviewed versions
    result = commit transaction(r with new nonce, plan, receipt, business event)
    if confirmed, return exact durable result
    if result is ambiguous, resolve with the original key
    if a precondition lost, reread from the revision and revalidate
  return explicit unresolved or typed refusal with no invented success
```

**Concurrency requirement.** Two servers may both see an empty calendar. Both must change the same revision from the same prior version. Only one can succeed. The other transaction must roll back completely, then see either the winning receipt or the conflicting reservation. This applies to creation as well as edits, including simultaneous submissions of an identical key. A search or unique-looking identifier alone cannot provide that guarantee. Test automatic server retries under the original preconditions and a delayed response after another command has committed. On dependency errors or a provisional refusal, recheck the revision and receipt before reporting a definitive loss.

**Recovery after an unknown result.** Preserve the opaque operation handle through retries and reloads. A durable receipt proves a commit. An empty lookup while a request is in flight proves nothing. Resolve by repeating the same guarded command with the original intent, or by advancing the revision under its own precondition and checking again from the primary. The latter fences off older in-flight commits. Before declaring a definitive no-effect outcome, seal that key against delayed requests with a guarded terminal resolution and verify no receipt won the race. Use separate resolution evidence, never a success receipt for a rejected operation. A retry after confirmed refusal requires a new deliberate user decision.

Issue the opaque handle before dispatch. Keep an expiring, protected association with the signed-in session or public form instance so a reload can recover it without storing a payload in the browser. Persist an unresolved case if the outcome cannot be confirmed within the response deadline. On restart, reconcile outstanding handles against receipts and external intents before enabling a repeat action. No patient details in the handle or status URL.

Keep the same proof across application restarts, interrupted workers and importer re-entry. Retain replay evidence for its authorized lifetime, including across key rotation. Reject expired tokens and retired key epochs without minting replacements for old submissions. If the data store cannot attest to an outcome, suspend affected changes, show pending status and open a protected recovery case. Recovery converges to a verified result before reopening. §8.5 covers effects outside Medplum.

### 6.2 Why the transaction is the boundary

| Rule | Implementation |
| --- | --- |
| One writer protocol | Only the domain command path may send guarded mutations. Include intake, booking from every surface, changes to hours and eligibility, link edits, Undo, repairs, migration and access fences. No alternate UI, importer, Bot, raw SDK path or direct scheduling operation may bypass it. |
| Native scheduling interoperability | Compare direct Appointment and Slot writes with the pinned operations on separate identical fixtures. Verify capacity, pre/post buffers, required extensions, status, history, subsequent discovery, moves and release of capacity. Never imitate a server-only operation marker. |
| Failure isolation | Prove that concurrent `If-Match` checks are atomic under load and fail the whole transaction. Reject a server or configuration that weakens this behavior. Keep the previous release authoritative until proof passes. |
| Native limits | Preflight actual worst-case recipient, service, exception and dated-change counts. Use bounded projections for reads. A supported command that exceeds the proven atomic limit blocks parity and requires a tested redesign before release. |
| Isolation from external effects | Never send email or call account or GitHub endpoints inside a transaction callback. Persist intent first, reconcile observed outcome and record terminal evidence. §8.4–§8.6. |

### 6.3 State mappings

| WGI value | FHIR representation | Additional rule |
| --- | --- | --- |
| Request `new` | `Task.status=requested` | Preserve receipt time and submitted data. |
| `contacted` | `in-progress` | Keep contact outcome, decision, next call time when applicable and owner. |
| `booked`, displayed as Scheduled | `in-progress` | For a coordinated handoff, output references the Appointment and carries its exact start. Preserve legacy `scheduled` history without inventing a visit. |
| `closed` | `completed` for finished work, `cancelled` for withdrawn work | Keep explicit closure reason, disposition, provenance and clock. Reopen clears the current closure clock. |
| Visit `scheduled` → `checked_in` → `completed` | `booked` → `arrived` → `fulfilled` | Check in only on the practice date. Completion requires check-in. |
| `no_show` | `noshow` | Require the start to have passed. Keep the historical reservation. |
| `cancelled` | `cancelled` | Release capacity in the same transaction. Preserve ID, reason and prior versions. |

Persist the exact request code in `Task.businessStatus`. Validate transitions against the full current command definitions and SQL, including protected legacy states. FHIR status alone never authorizes a move. Keep technical ETags opaque and map existing domain sequence numbers independently, including empty-ledger version zero.

### 6.4 Failure mapping

| Observation | Response |
| --- | --- |
| Confirmed stale precondition or exhausted contention | Recheck the receipt first. Recompute from fresh inputs on a revision-only collision. Return the specific current conflict or `stale_version` when the user’s version changed. |
| Patient, provider, type or availability conflict | Preserve `patient_conflict`, `provider_conflict`, `type_changed` and existing placement/refusal codes. Keep diagnostic bodies private. |
| Invalid transition, key reuse, forbidden or missing resource | Use the existing typed refusal. Avoid confirming another user’s records. No partial change, success event or success receipt. |
| Read timeout, throttling, unavailable identity or incomplete page | Fail closed as unavailable. Respect retry deadlines. Never turn failure into an empty list, a sign-out or an open slot. |
| Interrupted write, uncertain external call or unverified response | Return explicit pending status with a safe operation handle. Recover under the original identity and key. Disable conflicting actions until resolution. |
| Integrity or evidence mismatch | Stop affected writes. Notify the responsible operator with an opaque correlation ID and expose a restricted recovery case. |

## 7. Screens and workflows

### 7.1 Shell

Keep `app/admin/(portal)/layout.tsx`, `portal-frame.tsx`, navigation, keyboard behavior and onboarding. `getSessionUser` reads the current identity. Release briefing, dismissal, guide opens, acknowledgements, engagement and tour state use the staff member’s protected record. Revoke on sign-out. Revalidate permissions on every action independent of shell state. Keep approved flyer routes guarded even for direct downloads.

### 7.2 Sign-in and passwords

**MFA is a launch requirement for every staff and administrator account.** Reuse the portal forms and ui-sdk controls. Provide enrollment, verification, challenge, expired challenge, lost-factor assistance, re-enrollment and accessible error states. Never expose clinical data or establish a full portal session while MFA or onboarding is incomplete.

| Surface | Required flow |
| --- | --- |
| `screens/sign-in/login-form.tsx` and `domains/staff/sign-in-actions.ts` | Initiate private project-scoped auth with PKCE. Keep the verifier and challenge state server-side. Complete Medplum’s factor challenge and token exchange, verify assurance, then rotate the session. |
| `staff-screen.tsx` and `management.ts` | Administrator authorizes a project-scoped invitation with explicit policy. Disable vendor-branded delivery. Use the approved portal email path. Never auto-enroll a factor for someone else. |
| `reset-request-form.tsx`, `auth/confirm` and `set-password` | Use non-enumerating responses and one-use, short-lived opaque portal tokens. Keep provider secrets server-side. A link GET cannot consume the secret. Require an intentional POST and expire the old sessions. Retire the Supabase callback. |
| Lost factor or suspected takeover | Verify identity through the clinic’s documented independent recovery process, require authorized reset, revoke sessions, record who approved and executed it, and require fresh enrollment. Password reset alone grants no MFA bypass. |

Apply distributed per-account and per-source limits, CSRF defenses, safe redirects and private no-store responses. Exclude secrets, link parameters, factors and bodies from all telemetry. Use fictional API-level identity tests and isolated component state tests. **Never submit or record the sign-in form.**

### 7.3 Home and worklist

Preserve the open set, 60 newest closed items, attention buckets, filters, newest activity, last worker, release indicators and notification health. Keep `queue-attention.ts` as the sorting authority. Use POST `Task/_search` with request code and business state. Fetch referenced requester, patient, response and staff names in bounded batches. Verify permitted includes, pagination, deduplication and stable ordering at ties. Page after applying the complete ordering. Preserve partial-source warnings and fail visibly on an incomplete open set.

For the paged worklist preserve literal case-insensitive name, phone and email matching. Apply status, attention group, location and received-time filters before paging. Return exact counts and Previous/Next neighbors from the same logical snapshot. Read the practice revision before and after multi-request assembly and retry on change. Apply the same consistency check to coordinated detail views and print packets so a reader cannot mix versions from opposite sides of a commit.

Keep identifying search text in memory and POST bodies. Strip it from query strings, telemetry and diagnostics. Preserve reload and Back navigation with opaque authorized record handles. Show an access-controlled **Needs attention** count for unresolved commands and delivery failures. Selecting it opens the permitted recovery details in Activity. A missing status read cannot show a healthy zero.

### 7.4 Request record, add, booking and print

| Surface | Implementation |
| --- | --- |
| `parts/request-record` · `server/record-reads.ts` | Compose the original submission, current identity, events, notes, linked visit and history into both card and full record. Preserve author, occurred time, outcome and reason. |
| `use-record-commit.ts` · `server/commands.ts` | Keep reached, no answer, voicemail, follow-up, closure, reopen, notes and Undo. Enforce the full workflow server-side. Reject independent changes that split a coordinated appointment. |
| `parts/add-request` · `server/staff-request.ts` | Record staff origin from both Home and Schedule. Keep one stable key across rapid submission and transport failure. Create no notification outbox work, Patient or Appointment. |
| `parts/booking` · `booking/actions.ts` | Keep month, day, provider, time and type selection, registration when required, Book another and retry. Revalidate Home, Schedule and the relevant record on confirmation. |
| `parts/print-requests` · `requests/print/page.tsx` | Preserve exact selection, complete records, order, print layout and required audit before rendering. |

**Contact completion.** Preserve `record_contact_and_close` from New or Contacted. “No call” saves the explicit contact result and optional note, closes with `no_further_contact`, clears the callback and appends history, audit and receipt in a single version change. A missing callback on `record_contact_attempt` stays invalid. Ordinary close and legacy classification cannot assign this reason. Keep request Undo as a server contract and historical event. Do not add a new request Undo button.

**Registration and booking are two commands today.** Follow [the booking action](../src/domains/booking/actions.ts) and [registration helper](../src/domains/booking/server/register.ts).

1. Check for an authorized prior booking receipt using the original input before deriving any new patient or acting on a changed link. A known patient without a source request skips registration.
2. For an unlinked request, verify its reviewed version. Register and link once in a separate guarded transaction. Preserve submitted details and existing normalization. Bind the registration result to the reviewed version and its exact successor. If a link already exists, reuse the authorized patient and recheck the reviewed state. Never silently adopt an unrelated concurrent edit.
3. Use the linkage-only successor version when this action made the link. On retry resolve the same registration receipt. Commit appointment, busy and buffer Slots, coordinated Task update, receipt and audit together. Any refusal leaves a successful registration intact and leaves the request unbooked by this command.
4. A lost response shows “Checking whether this was saved” and retains the operation handle. Resolve the original result before offering a new action. Never show a confirmed visit alongside an outdated request.

For print, selected IDs take precedence over status. Resolve selections behind the server boundary, page to exact counts, recheck every record, order by creation time then ID, and fail the packet on any omission. Write `requests.print_new` with count, filter and ordered opaque IDs in the protected audit before disclosure. Keep the page responsible for the cross-domain call. Opening or cancelling the print dialog changes no request.

### 7.5 Schedule

**Discovery.** Preserve Day, Week, Month, provider selection, drag feedback, the booking calendar, open-time fit, working-time shading, shortcuts, appointment history and day-hours editing. `domains/scheduling/server/service.ts` owns the following reads.

| Input | Use |
| --- | --- |
| Effective `Schedule`, actor, service and office configuration | Resolve provider-at-office hours, eligibility, duration, preparation, interval and local date. |
| Exception and reservation `Slot` records | Apply extra availability within office limits and subtract closures and blocked time last. Unavailable wins. |
| Non-cancelled `Appointment` records | Include intervals beginning before the view. Load provider conflicts across offices and patient conflicts across all providers. |
| `$find` | Query each required provider and office schedule together for the chosen or shortest eligible service. Split at period boundaries and 31 days. Subdivide saturated pages to prove completeness. Deduplicate before counting. |

Offer every valid start at the supported 5, 10, 15, 30 and 60 minute display intervals. Keep range limits of 93 days for calendar views and independent paged patient history. For moves, exclude exactly the source reservation and use its saved timing. Where native discovery omits an overlapping move or a supported display interval, fill only that proven gap from the same authoritative schedules and reservations. Cover it with differential tests. Preserve open counts, availability shading, refusal reasons and accessible drag feedback. Measure the full day, three-provider week and densest month before promotion.

**Commit.** Every entry point uses §6.1. Recheck against current authoritative resources at save time. An advisory grid, cached availability or an earlier successful `$find` never reserves capacity.

- Use America/New_York practice dates and absolute instants. Reject nonexistent or repeated local times and past starts on new bookings and moves. Use half-open intervals. For the patient check `[start, end)` across all providers. For the provider check `[start − preparationBefore, end + preparationAfter)` across both offices, including period boundaries. Require the full reservation to fit.
- Book only an active eligible provider, patient, office and current type. Persist timing snapshots. Create the Appointment with required busy and buffer Slots and paired request output in one Bundle. Reject another active handoff on the same request.
- Reschedule in place. Retain patient, logical appointment ID and saved timing unless the command explicitly selects a type with its current version. Replace reservations, service, participants and linked request start together. Never temporarily change the old service before checking the new time.
- Cancel with a reason. For a coordinated visit follow the [cancellation contract](../src/domains/scheduling/contract/commands.ts) and require the current request version and either **Call again** on a valid future practice day at 08:00, returning to Contacted, or **Close** with the required disposition and no call-again date. An unlinked visit accepts neither request outcome. Release capacity and update both sides together. Preserve the cancellation history.
- Check-in, completion and no-show follow §6.3. Keep the completed intake handoff and historical capacity. Never synchronize an unmanaged legacy association merely because a request ID is present.
- `day-hours-sheet.tsx` uses a version of the complete effective day, including exceptions. Preview impacted visits, recheck that version and all impacts at commit, write the exception set atomically and offer the existing Undo.

Map in-past, eligibility, closed day, office hours, type change, patient and provider conflict to existing contract codes. Return conflict IDs only to authorized callers. Unexplained disagreement between the reservation model and native discovery blocks the affected path.

### 7.6 Patient record, Clinical, Documents and billing

[Patient actions](../src/domains/patients/actions.ts) already call `listClinicalRecords` for two kinds of record. [The patient sheet](../src/portal/screens/schedule/records/patient-record-sheet.tsx) displays **Clinical** and **Documents**. Both are launch scope.

| Existing behavior | Port requirement |
| --- | --- |
| Search and patient sheet | Merge authorized Patient and requester matches without conflating identities. Match normalized names, phone and existing filters, counts, tie-breaking and cursors. Keep contact details, visits, linked requests and the latest worked row. Test partial, empty and unavailable sources separately. |
| Demographics and links | Preserve full replacement semantics, explicit link and unlink, archive restrictions, protected revisions, separate 50-item history and request pages, totals and continuation. Intake cleanup never deletes a patient. |
| Clinical and Documents tabs | Load up to 50 items per tab with title, service date, status and total. Preserve independent empty, forbidden and unavailable states. Exclude note bodies from summaries. Preserve source system, external ID and supplied digest. Never fetch arbitrary URLs or imply document bytes were imported. |
| Clinical server contracts | Preserve list, detail, signer list and commands. Up to 100 summaries and 20 history entries per detail page. Enforce patient and appointment ownership, author-only draft edits, explicit signer permission, immutable signature, one direct valid amendment and reasoned entered-in-error history. Serialize signing and revocation. Admin alone cannot sign. |
| Billing server contracts | Preserve independent account versions, zero balance without creating an account, exact totals and 100-entry pages. Append integer-cent postings and opposite reversals. Enforce same-patient references, refund limits, correction order, elevated authority for adjustments, reversals and refunds, and settlement of archived accounts. No card processing. |

Restore historical corrections, signer state, balances and references even for server contracts without a current screen. Protect signed content and ledger entries against direct mutation. Prevent new UI or permissions for these latent commands from entering the port.

### 7.7 Settings and effective dates

Keep providers, locations, appointment types, booking interval, ordering, notifications, staff, Software, dry runs, time off, closures and “Needs a new time.” Preserve administrator-only changes and shared settings version checks.

**Dated hours use one provider schedule per effective period.** Represent inclusive `validFrom` and `validTo` practice dates as nonoverlapping half-open periods ending at the next local midnight. Bound `Schedule.planningHorizon` accordingly and select the effective period in the server as well. Verify native boundary behavior. One period covers the provider across both offices with service-specific hours. Represent “follows office” through the office intersection. Keep the location schedule’s buffers at zero and capacity sufficient for concurrent providers. Prove that one provider’s preparation never monopolizes the building.

- Split discovery ranges by effective period. New hours apply to future dates as soon as saved, including multiple future changes. No midnight promotion job.
- Split or reassign affected exception Slots and future reservations without changing appointment identity, historical versions or timing snapshots. Preflight the entire change, including every affected reference. Recheck protected future visits and the preview at commit. Reject invalidating provider edits and preserve existing explicit closure-impact behavior.
- Keep multi-office service copies, type assignment defaults, ordering, icon, interval and eligibility synchronized. Use the same impact calculation for closure previews, “Needs a new time,” Undo and actual writes. Include checked-in visits where protected. Never silently move or cancel a visit.
- Commit all related changes under the practice revision. If the largest supported atomic change does not fit, block the port at the feasibility test. A partial rollover or delayed activation breaks parity.

Recipient labels, activation and membership changes preserve immediate authorization and audit. Staff controls use §8.4. Show pending operations with restricted status. GitHub maintainer controls remain separately authorized. Update `domains/website/contract/website-custody.ts` and the Software screen to show verified hosting, deployment, data and email custody at release. Remove obsolete Vercel and Supabase links and transfer notices. Preserve registrar and GitHub facts independently.

### 7.8 Activity and evidence

| Evidence | Contents and access |
| --- | --- |
| Business event | Authenticated initiating actor, executing service, command ID, outcome, occurrence time, opaque affected IDs, prior versions and change ID linking resulting versions. One append-only event per accepted business command, committed in the same transaction. |
| Access and search | Require durable access evidence before returning protected results, written through a dedicated append-only server-side `Access-audit writer` credential (§8.4) that staff policies cannot modify or delete. For a search or list record actor, category, outcome, count and time only. Never store terms, filters containing patient data, result identities, cursor, URL or request body in search evidence. Benchmark synchronous access-audit write latency within the 4s/10s bounded-read budget (§8.7). |
| Native API evidence | Enable protected `saveAuditEvents` and disable `logAuditEvents`. Verify actual retention, coverage and gaps independently. API events arrive asynchronously and cannot substitute for the business record. |
| External and privileged operations | Preserve the original requester, independent executor, durable pending event and linked terminal evidence. Never attribute a worker action to a person without that link. |
| Recovery | Restricted Activity entries explain the affected action, last verified state, permitted next step and final resolution. Home shows actionable counts. External alerts carry only a generic class and random correlation ID. |

Preserve both sides of coordinated changes. The primary appointment event and its protected change record must carry the associated request transition, prior and resulting versions, and any `request.appointment_change` evidence. Reproduce each existing Activity and technical-history view from those linked facts. An exact retry creates no extra event. Keep the original actor distinct from the service identity stamped in `meta.author`.

Keep date, actor and kind filters, plain-language sentences, before/after technical history and administrator release engagement. Resolve patient-facing labels only at authorized display time. Preserve the original actor and timestamp of imported history. Do not store a copy of note text or patient contact data in evidence. Deny edits, deletes and forged attribution through the API. Audit review access separately without recursive event creation. Retention follows §8.5.

### 7.9 Flyers, Help and Software

Keep flyer bytes, print and ZIP routes behind staff authorization. Update Help for MFA, pending results and recovery while preserving the current tutorials. Keep software custody and GitHub App calls behind administrator checks. An uncertain GitHub change remains unconfirmed until reconciled.

### 7.10 Patient website

Keep `src/site`, `app/[locale]`, `app/review`, approved practice copy, route aliases, review links, SEO, forms, accessible errors, no-JavaScript path and five dictionaries. Apply new pending and retry copy together in EN, ES, VI, KO and AR, including RTL. §8.6 changes the form envelope, both POST handlers and confirmation flow. Preserve caching of safe public content while isolating per-visitor form state. Remove Vercel Analytics and Speed Insights from the locale layout and bundle. Only approved PHI-free aggregate counts remain.

### 7.11 Interface changes to verify

| Change | Acceptance |
| --- | --- |
| Opaque record versions and cursors | Check booking models, week cards, day grids, hours editor, records and settings. Keep page tokens separate from ETags. No arithmetic on a resource version. |
| Identity continuity | Retain stable application IDs and map historic deep links to authorized current records. Test stale and deleted targets without exposing patient details. |
| MFA and portal links | Enrollment, challenge, lockout, recovery and invitation flows are accessible. No credential exposure, form recording or sign-in submission in verification. |
| Retry and recovery | Persist an opaque operation handle through interrupted requests. Disable duplicate actions, show pending state in context, allow status lookup and refresh the confirmed result. Public lookup reveals no record or patient details. |
| Home and Activity | Restrict status and resolution actions by role. Show unresolved cases until durable resolution. Preserve existing delivery warnings. |
| Every supported Undo | Preserve timing, ownership, selection, focus and refusal behavior. No changed appointment ID on cancellation Undo. |

Use existing ui-sdk patterns and required visual evidence for UI changes, with fictional identity and the sign-in exclusion. The ledger covers existing files. It cannot count new MFA, status or recovery components.

## 8. Server and verification

### 8.1 Runtime contracts and non-Next.js deliverables

AWS topology, Console setup, operating cost, budgets, rehearsals and operator administration are owned by [AWS.md](../AWS.md#target-architecture-and-operating-cost). Application code must honor the following runtime contracts aligned with [AWS.md Step 4](../AWS.md#step-4--empty-storage-registry-state-tables--compute-templates-0):

| Contract | What the port must assume and enforce |
| --- | --- |
| Standalone Next.js container | Keep the standalone production server ([Dockerfile](../Dockerfile)) targeting Node 24 and `linux/arm64` with a read-only root filesystem, non-root user, `/api/health` process liveness (zero external calls) and a separate dependency readiness check (e.g. `/api/ready`). Honor trusted proxy headers (`Host` / `X-Forwarded-For` via `TRUSTED_PROXY_HOPS`) and keep `Cache-Control: private, no-store` on `/admin/**` and `/api/**`. |
| Private Medplum, PostgreSQL and Valkey | Connect to Medplum only over the private base URL using internal TLS with a pinned private CA/cert (`NODE_EXTRA_CA_CERTS`, 45 CFR 164.312(e)(1); never plaintext HTTP across VPC hops), and connect Medplum to RDS PostgreSQL with `rds.force_ssl=1` and TLS `verify-full` against the AWS RDS CA bundle. Never expose Medplum or direct DB credentials to the web runtime. Keep `medplum-server` connection pooling (`database.maxConnections`) and heap tunable via config for lean single-instance sizing, and keep Valkey dedicated to Medplum (`noeviction`). |
| Isolated WGI application state (DynamoDB) | Match [AWS.md Step 4.3](../AWS.md#step-4--empty-storage-registry-state-tables--compute-templates-0) table schemas outside Medplum's clinical store and cache: (1) `sessions` — PK `sessionId` (String), TTL `expiresAt`, KMS/AES-256-GCM encrypted session tokens; (2) `rate-limits` — PK `bucketKey` (String), TTL `expiresAt`, atomic counters; (3) `confirmations` — PK `tokenHash` (String), TTL `expiresAt`, atomic one-use consumption; (4) `telemetry` — PK `dayBucket` (String), SK `metricKey` (String), PITR-backed PHI-free daily aggregates. |
| Event-driven job entry points | Expose notification delivery retry, reconciliation sweep and retention preview as bounded, idempotent, short-lived entry points invocable by an external scheduler (not an in-process timer inside Next.js). Keep the privileged `ProjectMembership.admin` account worker as a separate, independently invocable entry point with its own credentials (D13). |
| External IPv4 boundary for GitHub custody | Keep the PHI-free GitHub App API call (`domains/website/server/integrations.ts`) behind a narrow transport adapter supporting both the non-VPC Lambda bridge (`@aws-sdk/client-lambda` when configured for private VPC runtimes) and direct/mock transport for local tests without requiring IPv4 internet egress from clinical compute. |
| Runtime secrets and config | Read all secrets, endpoints and table names from runtime environment configuration injected at launch (matching the isolated SSM paths `/wgi/<env>/{app,medplum,worker-routine,account-admin,github-app}/*` in [AWS.md](../AWS.md)). Document every required variable in `.env.example`. Never bake secrets or provider-specific URLs into the build image. |

#### Required non-Next.js deliverables in this repository

All five components below are **in scope for PR #224** — build, typecheck, lint and test them in this repository (do not defer them to Phase 3 AWS provisioning):

| Deliverable | Scope and verification |
| --- | --- |
| `medplum/` definitions-as-code & operator CLI | Reviewed `AccessPolicy` JSONs, profiles, extensions, `Questionnaires`, terminology, search parameters, feature settings, version manifest, fictional seed fixtures, plus idempotent operator deploy, drift-verification and canary rollback scripts (§5.4). |
| Routine VPC worker Lambda entry point | Standalone bundleable/runnable handler for notification outbox retry, reconciliation sweep and retention preview (§8.5) with isolated credentials and unit + CI integration tests. |
| Ephemeral D13 account admin VPC Lambda entry point | Standalone handler holding the isolated `ProjectMembership.admin` allowlist (invite, resend, deactivate, role change, MFA reset) executing only from verified pending intent records (§8.4). |
| Non-VPC GitHub custody bridge Lambda entry point | Standalone PHI-free handler invoking `api.github.com` for Settings → Software maintainer management, paired with the `integrations.ts` transport adapter. |
| Supabase → Medplum importer, reconciler & maintenance write-freeze | Repeatable, checkpointed, idempotent migration CLI with stable source IDs, crosswalk, audit/history continuity, minimized exception report (§12.4), plus documented/tested legacy maintenance write-freeze control (§12.3). |

### 8.2 Domain implementation order

| Area | First proof | Keep throughout |
| --- | --- | --- |
| `platform/medplum` and `platform/session` | Real transaction rollback, credential isolation and denied API access | Current deadlines, role checks, CSRF defenses, safe errors and private sessions |
| `requests/server` and `notifications/server` | Concurrent intake on one submission identity | Original validation, no-JavaScript confirmation, worklist, note, print, recipient and delivery semantics |
| `patients/server`, `booking/server` and `scheduling/server` | Race registration, competing reservations and a lost result | Per-domain contracts, time helpers, availability, history, request links, day and settings controls and Undo |
| `clinical/server` and `billing/server` | Tab queries plus denied cross-patient writes | Signers, revisions, evidence, correction chains, account totals and access limits |
| `activity/server`, staff, releases and website integrations | Audit refusal stops the command. External ambiguity remains visible. | Activity, technical history, role changes, onboarding, tours, engagement and GitHub custody |
| Import, lifecycle and jobs | Import twice, interrupt, resume and reconcile | Stable references, one writer, holds and protected evidence |

Implement the audit and receipt primitives in the first slice. Each row includes its own verification. Port a complete workflow before expanding to another. Keep transport small and domain behavior directly testable.

### 8.3 Undo and protected history

Record the prior versions, new change ID and affected resources in the transaction. Use protected history for content. Reconstruct the exact earlier state and verify the change remains current on every affected record. Recheck live authority, time limit, ownership, paired links, hours, capacity and patient conflicts. A refusal preserves current state. Every accepted inverse gets its own receipt, business event and history.

| Existing action | Required inverse |
| --- | --- |
| Appointment booking | Cancel the reservation and restore the coordinated request to its exact prior state. Preserve the independent patient registration. |
| Move or service change | Restore prior appointment timing, service, participants, Slots and request time together. Refuse if the old capacity was taken. |
| Cancel | Restore the same appointment ID and capacity together with the linked request. Require both versions still current. |
| Check-in, complete or no-show | Restore prior status where eligible without erasing evidence. |
| Request, patient, settings, day hours and recipient changes with Undo | Preserve each command’s own prior state, time limit and permission rules. Restore dependent resources atomically. Never revive a disposed request, alter signed content or overwrite a newer edit. |

Only the latest eligible appointment command can be undone, within 15 minutes. An Undo cannot undo another Undo. Preserve `undo_unavailable` and stale/conflict feedback. Import still-eligible change evidence and test an Undo across the cutover boundary. Reuse one impact calculation for day closures, preview, “Needs a new time” and inverse checks.

### 8.4 Access policies and elevated operations

Treat the internal service boundary as part of authorization. Medplum’s type permissions alone cannot require all companion entries in a transaction. Accept only typed commands through the domain path. Deny raw mutation endpoints to users and generic service principals. Validate the initiating user again inside the trusted command path. Bind executor credentials to the minimum required domain and network path. Test each identity directly, including the resource types outside its scope.

| Identity | Allowed | Must fail |
| --- | --- | --- |
| Staff member | Current project, approved minimum reads for assigned work through the server | Direct writes to guarded records, account changes, signer self-grants, bulk export, raw scheduling mutations |
| Portal administrator | Staff scope plus approved management reads and authorized commands | Project `admin`, factor bypass, signing by role alone, impersonation, policy writes, expunge |
| Domain command executor | Validated commands only, resource scopes per domain, exact revision update, authorized evidence and receipt creation | Other domains, account endpoints, mutation of past evidence, unrestricted client-defined Bundles |
| Access-audit writer | Append-only `AuditEvent` creation for synchronous read, search and print access evidence (§7.8) | Reading or modifying clinical resources, updating or deleting any `AuditEvent`, impersonation |
| Public intake writer | Create the allowed intake graph, receipt and evidence, update only the named revision under precondition | Search or read patient/request data, modify existing submissions, browse recipients or obtain staff access |
| Intake resolver | Read just the practice revision, scoped receipt outcome and eligible destination references for the private handler | Patient, clinical and billing records, arbitrary lookup exposed to the public, business mutations |
| Notification and reconciliation jobs | Separate minimal delivery and integrity-check reads, with guarded updates for owned job state | Arbitrary clinical edits, deletion, staff impersonation or sending patient details |
| Account worker | An allowlist of verified staff administration actions from protected intent records | Caller-controlled paths, request bodies, policy definitions, impersonation headers, FHIR passthrough or destructive jobs |
| Import and definition deployment | Separate short-lived private roles for the authorized window | Ordinary application access after the window, cross-environment use, persistent admin credentials in CI |

Require explicit reviewed policies on every invite and client, deny-by-default project templates and continuous membership validation. Reject missing, unknown or overbroad policy bindings. The reviewed pin can permit a policy-less member. Prevent token issuance and access to the private API for that state, test the actual denial directly, and fail the release if any route still grants access. A deployment report alone cannot compensate for an accessible API.

**Administrator isolation.** A project-admin credential can exceed ordinary policy controls. Use it only for endpoints that require it, inside the isolated worker or temporary operator job. Enforce network and process restrictions outside Medplum. No standing administrator client on Next.js, in preload settings or in a browser. No `X-Medplum-On-Behalf-Of`. Read the staff directory through a minimal projection. Require attributable, time-bound operator access for privileged maintenance.

**External account changes.** Verify `assertAdmin` and current MFA, authorize the precise target and role, persist a guarded pending intent and audit before dispatch, and enforce one in-flight change per target. Immediately block access during a removal, downgrade or factor reset. Recheck actor and target at execution. Reconcile the provider state, then append the observed result. Require onboarding and MFA before enabling access. If a response is lost, inspect actual state before any safe retry. Keep uncertain permissions denied until resolved. Preserve final-administrator and self-management safeguards. Test invitation, resend, revocation, concurrent role changes and failures between every step.

### 8.5 Jobs, recovery and retention

| Job | Protocol |
| --- | --- |
| Reconciliation | Run periodically and on worker restart. Resolve outstanding handles by receipt, detect duplicate keys, overlaps, stale links, missing evidence and inconsistent imports. Quarantine affected workflows and alert. Never invent an actor, infer an outcome from elapsed time, cancel a visit automatically or patch over a safety-test failure. |
| Notification delivery | Claim the `Communication` by version and lease, record the attempt and send only a generic prompt to sign in. Reuse a stable, opaque provider key for each intended delivery. Record provider acknowledgement or failure. Keep the Home warning for failures and pending deliveries older than five minutes. Provider acceptance confirms handoff only. The durable queue remains authoritative. `processIntake` may trigger immediate best-effort post-commit delivery via Next.js `after()` using this same versioned lease claim so staff get prompt pings, while the routine VPC worker Lambda handles retries, stalled leases and sweeps. |
| External ambiguity | After a crash following dispatch, reconcile provider evidence before another send. Retry only under proven provider idempotency or proof of no delivery. Expired leases alone do not prove no effect. Keep unknown outcomes visible and escalate through the approved fallback. |
| Retention preview | Produce a protected eligibility and hold report. Preserve current operations and identify any external scheduler before replacing it. Keep automatic disposal disabled until all existing governance and technical gates pass. |

Follow [the repository retention rules](../ARCHITECTURE.md#patient-request-data-lifecycle) and applicable holds. Legitimately open and unclassified requests stay protected. Unconverted requests become eligible 180 days after classified closure. Converted requests require one year after both confirmation and scheduled time. Missing times stay protected. Reopening clears the closure clock. Child notes, original responses and delivery evidence follow the request. Protect audit rows for six years and longer under hold. This is the repository’s record policy. Apply any additional custodial rules to their own record classes.

A hold must prevent scheduled and exceptional deletion. Keep explicit early-disposal authority, reason and minimized evidence. Model logical disposition, unlinking, receipt retirement and audit together, with separate protected identities for any authorized physical purge. Preserve registered patients, appointments, billing, clinical records and required evidence. Test holds racing disposal, dependent resource history, backups and restarts. A tag check followed by unrestricted `$expunge` cannot serialize against a new hold. Prohibit that shortcut. Block destructive execution without explicit authorization and proof of safe exclusion, durable checkpoints and complete disposition. No general-purpose purge credential in the app or routine jobs.

### 8.6 Public appointment form

**The public retry key is mandatory.** The JS and no-JS paths share one contract. The existing one-use confirmation token serves a separate purpose.

1. At form issuance generate a server-signed, random, expiring submission identity for this form instance. Deliver it as a hidden field from an uncached private response. Because `src/app/[locale]/appointment/page.tsx` and `src/app/[locale]/contact/page.tsx` are currently statically prerendered under `src/app/[locale]/layout.tsx`, convert those two form-bearing routes to dynamic uncached responses (`connection()` + `Cache-Control: private, no-store`) while keeping all other `/[locale]/**` content routes statically cached. The JSON path uses the same envelope. Keep it through validation errors, double-clicks and a lost response. Never bake a shared value into a statically cached page. No patient data, raw key or intent digest in the URL.
2. `AppointmentForm.tsx`, `app/api/requests/form/route.ts` and `app/api/requests/route.ts` preserve current size limits, honeypot and decoy response, origin checks, validation, locale, rate controls and safe errors. Reject an invalid or expired key safely. An unresolved prior submission must be checked before inviting a fresh attempt.
3. The internal resolver reads the practice revision first, then the scoped receipt and authorized recipient snapshot. The restricted writer sends the guarded intake Bundle with the submitted identity, intent binding, `Person`, `QuestionnaireResponse`, `Task`, intended `Communication` rows, receipt and business event. Key lookup alone never authorizes creation. Validate the reference graph and prove the narrow writer can commit it without gaining patient reads or disabling project-wide protections.
4. On a race or lost response resolve the original receipt through the private resolver. Expose only a generic outcome bound to the submitting visitor. Replaying the same intent produces no new request or delivery. A changed intent conflicts. Preserve the first result even after a subsequent staff edit. An unavailable resolver leaves the outcome pending.
5. Only after confirmed persistence issue a random one-use confirmation valid for 15 minutes. Retain its hash for one hour and consume atomically. Use the localized POST/303/GET flow with `no-store`, no patient details and an opaque confirmation handle. A retry may recover confirmation without creating a second request. Keep the public confirmation independent of mail success.

Use a shared atomic limiter with expiring, minimized keys and an edge rate rule. Keep telemetry in a separate HMAC scope with only the approved event, route template, locale and device-class fields. No free text or visitor identifiers. Preserve hourly cleanup of expired buckets. Fail closed on limiter outage. Keep PHI-free site aggregates and confirmation state separate from clinical data and from each other. Protect submission and confirmation secrets from access logs, referrers, analytics, cache keys and traces.

### 8.7 Evidence suite

Run current domain and database fixtures as behavioral specifications. Add negative and concurrency cases for every code path, validate mapper outputs through the existing schemas and require isolated real-server integration alongside fast local tests. Keep failures visible in CI with fictional fixture IDs and redacted assertions only.

| Suite | Required proof |
| --- | --- |
| First end-to-end slice | Concurrent same-key public JS, no-JS and staff intake within their own scopes. Test changed payload, token expiry, shared-cache isolation, late commit, lost 303, rate outage, one-use confirmation and delivery interruption. G2, G4. |
| Atomicity | Feature disabled in a disposable negative-control project, forced failure late in a Bundle, stale ETag, identical update, real nonce update, concurrent preconditions, quota errors and failed audit. Verify zero partial state. Test limits at and beyond the pin, including 51 updates and 9 entries with a conditional create. |
| Reservation races | G1–G5 through the request card, grid, patient sheet, move, cancel and Undo. Force simultaneous reads before either commit. Repeat across processes with different keys and the same key. Inspect persisted cardinality, versions and audit after process restart. |
| Scheduling compatibility | Compare ordinary guarded writes against separate native-operation fixtures. Check buffers, capacity, inclusive and exclusive boundaries, service changes, previous reservations, multi-period hours, DST, overlapping moves, exception precedence, one-minute overlaps, legal adjacency, dense months, pagination and latency. |
| Recovery | Interrupt each of §6.1’s steps and every external operation before and after provider acknowledgement. Race recovery with the original worker and lease expiry. Prove no duplicate effect and an authorized path to a terminal result. |
| API denial | Missing or default policy, removed membership, wrong project, expired session, absent MFA, deactivated staff, intake read/search, cross-domain writes, altered audit or signed clinical content, membership escalation, impersonation, direct scheduling writes and prohibited operations. Test the actual private API boundary. |
| Privacy and access | Use fictional canaries in names, phones, search terms, free text, attachments, errors and links. Inspect application, Medplum, proxy, edge, database, trace, analytics, jobs, provider diagnostics and notifications. Require zero leaks. Verify the strict `/admin/**` CSP blocks unauthorized `connect-src`/exfiltration and CI rejects `@ui-sdk` agent/storage imports. Deny disclosure on access or print audit failure. |
| Product parity | Every §7 action, filter, role, language, RTL, no-JS path, complete counts, active and archived records, two clinical tabs, empty/error states, service-only contracts, release engagement, downloads and reversible change. Keep sign-in tests API-only. |
| Migration and lifecycle | Run the importer twice and resume an interrupted pass. Compare stable IDs, counts, histories, signatures, posting totals, open commitments, audit and holds. Rehearse restoration, stale clients, old jobs and both recovery boundaries. |
| Operability | Test version upgrades, drift, shared-egress throttling, worker outage, storage recovery, access revocation, internal TLS verification, synchronous read-access audit latency within the 4s/10s bounded-read SLA and sustained clinic-scale contention. Demonstrate alert acknowledgement and resolution. Verify the final image and network behavior with both old providers absent. |

## 9. Dependency changes

### 9.1 Remove from the target (hard cutover on PR #224)

PR #224 executes a clean, complete cutover with zero dual-backend coexistence while leaving Production (`main`) completely untouched:

- **Supabase & Postgres:** Delete all Supabase Auth, PostgREST, RPC and service-role runtime paths, direct Postgres access, Supabase callbacks/cookies, `supabase/` from PR #224's tree (immutable baseline migrations remain permanently on `main` and in Git history as importer reference, just like `docs/compliance/`), and remove `@supabase/ssr`, `@supabase/supabase-js`, `drizzle-orm` and `postgres` from `package.json`.
- **Build & container plumbing:** Remove Supabase build arguments and environment assertions from `Dockerfile` (upgrade base image to Node 24), `scripts/gates.mjs`, `scripts/gate-passes.mjs`, `.github/workflows/ci.yml`, `.github/workflows/container-image.yml` (switch to `linux/arm64` to match `t4g` Graviton), and application config. Prove a clean build, boot, health check and workflow run with those variables absent.
- **Vercel & CSP:** Remove `@vercel/analytics` and `@vercel/speed-insights` from `package.json` and `src/app/[locale]/layout.tsx`, remove Vercel-only runtime/attestation assumptions (`src/app/api/preview-environment/route.ts`, replaced with an isolated environment and definitions readiness check), replace the frame-only CSP in `next.config.ts` with a full strict CSP on `/admin/**` (Risk R-06), and inspect asset URLs, emails, callback origins, DNS targets and job delivery.
- **Resend:** Remove the `resend` package and `RESEND_API_KEY`/`RESEND_FROM` runtime assumptions, replaced by HIPAA-eligible AWS SES under clinic AWS custody behind `src/platform/email/email-provider.ts`.
- **Legacy CI workflows & secret rules:** Delete `.github/workflows/supabase-dependency-integration.yml` and replace it with `.github/workflows/medplum-integration.yml`; update `.github/workflows/ci.yml`, `react-doctor.yml`, `container-image.yml` and `production-verification.yml` for Node 24 and the Medplum/AWS target; add Medplum and AWS secret key formats to `.github/trivy-secret.yaml` and `.github/scripts/check-trivy-secret-canary.cjs`. Swapping `main`'s GitHub branch protection and disabling Vercel Production auto-promotion stay human-gated at Phase 5.

#### Disposition of non-Appendix-A surfaces (`src/app`, `src/site`, `scripts/`, `test/`, config)

| Surface | Disposition on PR #224 |
| --- | --- |
| Public routes & site (`src/app/[locale]/{layout,appointment/page,contact/page,appointment/received/page}.tsx`, `src/app/api/*`, `AppointmentForm.tsx`, 5 locale dictionaries) | Remove Vercel Analytics/SpeedInsights from `layout.tsx`; switch `appointment/page.tsx` and `contact/page.tsx` to dynamic uncached rendering for signed submission tokens (§8.6); wire `received/page.tsx`, `/api/requests/**` and `/api/telemetry` to Medplum + DynamoDB; keep `/api/health` liveness and add `/api/ready` readiness; replace `/api/preview-environment`; update `AppointmentForm.tsx` and all 5 dictionaries (`en`, `es`, `vi`, `ko`, `ar` + RTL) for pending/retry states. |
| Supabase-only `scripts/` (`branch-database.mjs`, `generate-db-schema.mjs`, `supabase-platform-shim.sql`, `target-guard.ts`, `verify-drizzle-parity.mjs`, `verify-migration-lineage.mjs`, `verify-schema.mjs`) | Delete from PR #224 (and remove obsolete npm scripts `test:db`, `db:generate`, `db:parity` from `package.json`). |
| Seeding, dev & gate `scripts/` (`demo-data/`, `demo-data-cli.mjs`, `dev-patients*.mjs`, `dev-mission.mjs`, `fixtures/`, `seed-portal.mjs`, `capture-ui-reference.mjs`, `gates.mjs`, `gate-passes.mjs`) | Rewire/replace fictional seeding and dev fixtures for Medplum (preserving `@mock.com` / `555-01xx` fictional guarantees); remove Supabase placeholders from `gates.mjs` and add `MEDPLUM`/`WORKFLOW_COMMAND_HMAC_KEY` to `gate-passes.mjs`; keep `solo.mjs`, `build-scope.mjs`, `check-local-only.mjs`, `check-docs-links.mjs` and `verify-review-flyers.mjs`. |
| `test/` (`test/db/`, `test/unit/db/`, `test/unit/scripts/`, `test/unit/portal/`, `test/unit/patient-site/`) | Delete Postgres/PostgREST/Drizzle-only tests and obsolete script tests while **preserving `command-signature-vectors.json` and `command-signature.test.ts`** and all behavioral invariants; replace with `test/unit/medplum/`, `test/unit/store/`, `test/unit/workers/`, and real-server CI suites covering §8.7 (G1–G6). Keep `page-weight.test.ts` and zero skipped unit tests. |
| Root config (`.nvmrc`, `Dockerfile`, `next.config.ts`, `.oxlintrc.json`, `.env.example`, `local-only-paths.json`, `package.json`) | Bump `.nvmrc` and `Dockerfile` to Node 24; enforce strict `/admin/**` CSP in `next.config.ts`; update `.oxlintrc.json` `no-restricted-imports` for §5.6 (ban `@medplum/*` outside `src/platform/medplum/**`, `@aws-sdk/*` outside `src/platform/**` & workers, `@ui-sdk/*/agent` and `@ui-sdk/core/storage`, and retired `@supabase/*`/`drizzle-orm`/`postgres`/`resend`/`@vercel/analytics`/`@vercel/speed-insights`); rewrite `.env.example`; update `local-only-paths.json` (drop `supabase/`, add `medplum/` and worker dirs to `loadBearing`) and run `npm run local-only:write`. |

### 9.2 Preserve

Keep Next.js, ui-sdk, design, accessible interface patterns, site content, five locales, validation, domain contracts, GitHub App custody, server roles, approved email semantics, test runner and repo gates. Continue to protect the previous service until it can no longer receive writes. Removing runtime dependencies does not authorize deleting accounts, resources, databases or state.

### 9.3 Add

Add the pinned Medplum server adapters (`@medplum/core`, `@medplum/fhirtypes`), narrow AWS SDK v3 server adapters (`@aws-sdk/client-dynamodb` for isolated WGI state, `@aws-sdk/client-ses` for HIPAA-eligible email delivery, `@aws-sdk/client-lambda` for the non-VPC GitHub custody bridge), reviewed Medplum definitions, restricted job entry points, transactional command tests, importer, reconciliation reports and self-hosted release checks. Include only the server code needed to satisfy the parity matrix. Track each extension with the native behavior tested, the missing guarantee, its owning test and the condition for removing it. AWS infrastructure setup is tracked under [AWS.md](../AWS.md).

## 10. Growth after parity

| Later capability | Foundation retained by the port | Boundary |
| --- | --- | --- |
| Patient self-scheduling | Tested discovery, appointment identity, eligibility and reservation logic | Public scheduling and temporary holds have separate safety, abuse and consent requirements. |
| New clinical authoring screens and document exchange | Preserved Clinical and Documents reads, signer controls, provenance and correction history | Confirm custody and verify source documents before offering new access. |
| Billing UI or payer workflows | Preserved account and posting contracts | Claims, card processing and external clearinghouses require separate integrations and review. |
| Live updates, structured questionnaires and messaging | Private SDK access and FHIR primitives | Preserve server mediation, localization, accessibility and no-JS intake. Evaluate subscriptions only against an actual workflow. |
| eClinicalWorks, eFax and other vendors | Stable identifiers, protected version history and reconciliation | No change to calendar authority, data exchange or external processing without a separately authorized integration. |

Growth is outside #224. MFA, role enforcement, current clinical reads, replay, audit and recovery are launch work.

## 11. Repository rules

Update each guide alongside the implementation change that affects it. Keep routine contributor instructions in the guides below. (`AGENTS.md` was intentionally removed — do not recreate it.)

| Owner | Change at implementation |
| --- | --- |
| [ARCHITECTURE.md](../ARCHITECTURE.md) | Update system map, imports, trust boundaries, execution paths, both cancellation outcomes, data classification, recovery, retention and control evidence. Keep the product semantics in §7. |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Document Node 24, local mock/fixture dev mode, `npm run gates`, isolated Medplum CI, definition checks, fictional seed validation, development, shipping and the new required checks. |
| [README.md](../README.md) | Describe the real custody split, supported product behavior, service status and access procedures once verified. |
| [AWS.md](../AWS.md) | Owns AWS configuration, Console setup, operating cost, account readiness, operator coverage, HIPAA deployment controls, DNS and the launch runbook. |

## 12. Order of work

### 12.1 Branch and development workflow

Keep `portal/appointment-workflow-experience` and [PR #224](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/224) as the integration branch. Execute all five stages below in sequence until the complete migration, removal of legacy vendors and isolated real-server CI workflow are finished—with zero AWS provisioning, zero registrar dependency and zero effect on Production (`main`). Account readiness, AWS Console provisioning, HIPAA readiness and launch orchestration are tracked in [AWS.md](../AWS.md).

### 12.2 Engineering sequence

1. **Prove transaction behavior.** Pin versions (including Node 24). Prove restricted intake, simultaneous retries, audit rollback, direct API denials and the practice revision on an isolated server. Benchmark the largest real command shapes with fictional data.
2. **Prove coordinated booking.** Port registration, booking, move, cancellation, effective hours and Undo as one vertical slice. Prove native Slot interoperability and G1–G5 before expanding.
3. **Complete parity.** Finish sessions and MFA, worklists, history, patient reads, clinical and billing contracts, settings, staff, print, delivery, evidence, public site/5-locale updates, non-Next.js worker entry points and operational recovery. Require the full G6 matrix.
4. **Complete cutover removal, migration tooling & CI.** Remove Supabase, `supabase/`, Drizzle, Postgres, Resend, Vercel runtime and `supabase-dependency-integration.yml` on PR #224 (§9.1). Build and validate the importer/reconciler against an authorized source-schema inventory, the clean Node 24 `linux/arm64` container image (with Supabase variables removed), legacy maintenance write-freeze controls, `.github/workflows/medplum-integration.yml`, updated scripts/tests/lint/CSP and tracked documentation. Keep `quality`, `react-doctor` (`100/100`) and `container-image` passing; swapping `main`'s branch protection stays human-gated at Phase 5.
5. **Rehearse against fictional fixtures.** Run the exact candidate, importer, interruption recovery and reconciliation checks against production-shaped fictional fixtures locally (`npm run gates`) and via isolated CI before handing off to [AWS.md Phase 3–5](../AWS.md#phase-3--aws-staging).

### 12.3 Cutover data boundary and fix-forward invariants

The operational merge, DNS, deployment and rollback runbook lives in [AWS.md](../AWS.md#phase-5--dns-and-launch). Application and migration code must enforce the following data boundaries during cutover:

- **One authoritative writer at a time.** Maintenance mode on the legacy service must block all writes (including cached clients, direct URLs and background jobs) before final export and before opening Medplum for live writes.
- **Pre-write vs post-write boundary.** A staging seed or controlled import is distinct from accepting live traffic. Once the first live write commits to Medplum, recovery is strictly **fix forward**—no reverse importer and no reopening Supabase.
- **Reconcilable journal.** Persist durable command receipts, business events, object versions and source-to-target importer checkpoints so post-snapshot writes (including lost responses and dispatched jobs) can be reconciled without inventing state from audit rows alone.

### 12.4 Migration scope and reconciliation

**Move every retained record needed by an existing workflow, including staff-visible history.** Use a repeatable, version-aware importer with stable source IDs, a protected crosswalk, deterministic references, checkpoints, counts and a minimized exception report. No copy of live data in development, CI, staging, issue trackers or logs.

| Class | Treatment |
| --- | --- |
| Patients, requesters, submissions, notes, events and transitions | Preserve all retained states, including closed and legacy rows, holds, original timestamps, staff attribution, links and classifications. Never invent a missing visit or classify unknown history. |
| Appointments and configuration | Past, cancelled, completed, current and future visits, service snapshots, paired changes, office and provider setup, dated hours, exceptions, closure impacts, order and eligibility. Preserve existing source-management flags. |
| Clinical and billing | Preserve notes, document references, supplied hashes, signatures, amendments, errors, signer permissions, accounts, postings, reversals, refunds and balances. Distinguish referenced documents from owned bytes. Verify any owned objects by hash and reference. |
| Staff and app state | Map original actors, role, status, preferences, onboarding, tours, engagement and recipients. Re-enroll under the new identity boundary and require MFA. Never transfer passwords, active sessions, reset secrets or factors. |
| Evidence and continuity | Preserve business history, prior revisions, command receipts and key epochs still required for replay, pending work, holds and delivery outcomes. Index prior versions and audit evidence in a protected read-only history store with original IDs, authors, times and retention. Resolve it from authorized history and Activity views. Never forge native authorship or duplicate the patient database as an archive. |
| Transient state | Invalidate expired confirmation links, browser sessions and disposable caches. Drain or reconcile active submissions and outstanding deliveries. Preserve required aggregate reporting without patient data. |

Obtain an authorized schema and migration-version inventory. Branch SQL is insufficient evidence of the live schema. Validate dependencies in order, stage references with stable IDs, import entire guarded units and checkpoint only confirmed work. Keep end-user access and outbound sending disabled for the import. Run twice and resume after failure. Reconcile counts by type, state and date, unique keys, foreign references, interval conflicts, signed-content integrity, ledger totals, revision chains, hold status, evidence continuity and delivery cardinality. Require no unexplained discrepancies, orphaned records or duplicate effects. Produce only minimized reports outside the protected reconciliation environment.

## 13. Release evidence

### 13.1 Engineering stop conditions

Stop promotion for an unknown source schema, unverified access controls, a PHI marker leak, any failed guarantee (G1–G6), unbounded transaction size, unresolved migration mismatch, a competing writer or an unproven recovery path. Contain the affected flow, retain protected evidence and correct the root cause. Never recast a failed gate as an accepted feature loss. Account, BAA, cost and operator stop conditions are enforced under [AWS.md](../AWS.md).

### 13.2 Decision and proof index

| Settled requirement | Where to prove it |
| --- | --- |
| Public retry key and one durable result | §6.1, §8.6 and G2 |
| Mandatory staff MFA, including enrollment and recovery | §5.3, §7.2 and §8.7 |
| Fix forward after accepting live Medplum writes | §12.3 and importer/journal rehearsal |
| Runtime boundaries (private Medplum, DynamoDB state, event jobs, GitHub bridge) | §8.1 and §8.7 |
| Explicit in-context pending status | §7.11 and G4 |
| All current and retained historical functionality | §7, §12.4 and G6 |
| Metadata-only search evidence | §7.8 and G5 |
| Restricted Home and Activity recovery, PHI-free alerts | §7.3, §7.8 and §8.5 |
| Privileged isolation and private definition deployment | §5.4, §8.4 and D13 |
| AWS infrastructure, operating cost, BAA and operator coverage | [AWS.md](../AWS.md) |

### 13.3 Evidence status

This document records source review and engineering decisions. The candidate, policies, examples, real-server proofs, largest transaction sizes, performance, importer, recovery tests and deployment remain unverified. The design depends specifically on primary-read consistency, concurrent version enforcement, profile-level policy isolation, native scheduling compatibility, safe lifecycle handling and evidence durability. Require observed results for the pinned version and repeat them after upgrades. An anticipated vendor feature or an unanswered upstream issue cannot satisfy a test.

Keep proof in tracked tests and protected release evidence. Record tested commit and image, configuration revision, environment, fixture set, observed result, time and responsible reviewer. Record real agreements, spending and deployment authorization only through AWS.md’s operating process. Never infer a signed BAA, live schema, patient count, HIPAA compliance or production approval from this map.

## Appendix A. Per-file ledger

This baseline covers `src/domains`, `src/platform`, `src/proxy.ts`, `src/portal`, `src/app/admin` and `src/design` at `8cb3275d`. The site, public routes, build, infrastructure, CI and new modules are outside this count. See §7.10, §8 and §9 for those changes. Counts measure existing file sizes, including comments and blank lines.

| Level | Meaning |
| --- | --- |
| Unchanged | No direct edit anticipated. Exercise the existing behavior in parity tests. |
| Retype | Replace an explicit version type or verify that the new type flows through. |
| Rewire | Adapt the implementation, consuming UI or contract to the new backend, security or status flow. |
| Rebuild | Port a rule or guarantee that needs new domain or infrastructure logic. |
| Deleted | Remove obsolete plumbing from the target once replacement checks pass. No resource deletion implied. |
| Stays | Baseline behavior remains under its existing owner. |

The Calls column records baseline action imports. Retry and Undo notes identify test surfaces. Every business write listed below inherits §6.1 even when a row names only the resource.

### A.1 `src/domains`

**`domains/activity`** (6 files, 586 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 19 | Return restricted Activity and recovery status | Rewire |
| `contract/activity-contracts.ts` | 238 | Add typed unresolved and resolved evidence | Rewire |
| `contract/audit-actions.ts` | 35 | Preserve action codes and add recovery, access and privileged evidence | Rewire |
| `server/activity.ts` | 46 | Read current and retained business evidence with access checks | Rewire |
| `server/audit.ts` | 118 | Build mandatory transaction events and independent access and external-operation evidence | Rebuild |
| `server/technical-record-rows.ts` | 130 | Resolve before and after versions across imported and native history | Rewire |

**`domains/billing`** (3 files, 180 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `contract.ts` | 126 | Keep balance, posting and version semantics | Unchanged |
| `server/rows.ts` | 23 | Map protected accounts, entries, exact totals and cursors | Rewire |
| `server/service.ts` | 31 | Guard posting, refund, adjustment and reversal rules. Preserve read-only zero balance | Rebuild |

**`domains/booking`** (3 files, 236 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 111 | Reuse registration and booking receipts. Expose pending status and refresh both views | Rewire |
| `contract.ts` | 25 | Two `number` versions become strings | Retype |
| `server/register.ts` | 100 | Resolve the current link or register once. Preserve the reviewed version and exact linkage successor | Rebuild |

**`domains/clinical`** (3 files, 362 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `contract.ts` | 219 | Preserve clinical list, signer, correction and detail contracts | Unchanged |
| `server/rows.ts` | 77 | Map note and document summaries separately from protected content and history | Rewire |
| `server/service.ts` | 66 | Preserve Clinical and Documents reads, author permissions, signing, amendment and error commands | Rebuild |

**`domains/notifications`** (5 files, 815 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 58 | Return confirmed or unresolved recipient changes | Rewire |
| `contract.ts` | 51 | Unchanged | Unchanged |
| `server/intake-notification.ts` | 158 | Claim Communication deliveries, reconcile ambiguous effects and preserve delivery warnings | Rebuild |
| `server/recipient-compatibility.ts` | 217 | Reads `Organization.contact` | Rewire |
| `server/recipients.ts` | 331 | Guard recipient updates, activation and labels with the practice revision | Rewire |

**`domains/patients`** (4 files, 488 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 150 | Unchanged | Unchanged |
| `contract.ts` | 238 | Opaque record versions and distinct continuation cursors | Retype |
| `server/commands.ts` | 14 | Guard registration, linking, demographic changes, archive and replay | Rebuild |
| `server/reads.ts` | 86 | POST search, exact totals, requests, visits and linked history | Rewire |

**`domains/practice`** (5 files, 1,399 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `providers.ts` | 1,078 | Unchanged. The site's public facts. | Stays |
| `request-locations.ts` | 2 | Unchanged | Stays |
| `review-targets.json` | 108 | Unchanged | Stays |
| `site.ts` | 163 | Unchanged | Stays |
| `types.ts` | 48 | Unchanged | Stays |

**`domains/releases`** (4 files, 252 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 53 | Unchanged | Unchanged |
| `contract.ts` | 49 | Unchanged | Unchanged |
| `server/release-briefing.ts` | 52 | Per-person state in a `Basic` resource | Rewire |
| `server/release-engagement.ts` | 98 | Reads the same resources | Rewire |

**`domains/requests`** (20 files, 3,310 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 166 | Return guarded outcomes including pending and replay | Rewire |
| `contract/command.ts` | 53 | Carry opaque versions and explicit unresolved outcomes | Rewire |
| `contract/filters.ts` | 457 | Keep identifying terms out of serialized URLs | Rewire |
| `contract/format.ts` | 167 | Unchanged | Unchanged |
| `contract/home-line.ts` | 354 | `version: number` becomes a string. | Retype |
| `contract/intake.ts` | 131 | Validate the submission key separately from patient fields | Rewire |
| `contract/print-selection.ts` | 121 | Unchanged | Unchanged |
| `contract/record.ts` | 65 | `version: number` becomes a string. | Retype |
| `contract/workflow.ts` | 220 | Preserve the full legal transition table, including coordinated and legacy cases | Rebuild |
| `server/commands.ts` | 126 | Guard Task edits, notes and inverses against active handoff and current versions | Rebuild |
| `server/home-line-for.ts` | 132 | Maps a `Task` and its response to the same line | Rewire |
| `server/home-list.ts` | 79 | The same three reads (open set, newest closed, staff names), as searches | Rewire |
| `server/intake.ts` | 336 | Verify submission identity. Commit the guarded intake graph. Recover confirmation by receipt (§8.6) | Rebuild |
| `server/preview-schema.ts` | 16 | Nothing: there is no schema to detect | Deleted |
| `server/queue-attention.ts` | 103 | Unchanged. The attention order is already TypeScript and sorts whatever rows it is handed. | Unchanged |
| `server/queue.ts` | 182 | Page the full Task set. Resolve latest business decisions and authors | Rewire |
| `server/record-reads.ts` | 362 | Read protected submission, events, versions, linked patient, appointment and retained history | Rewire |
| `server/request-print.ts` | 127 | Verify complete exact print selection before the page records mandatory print evidence | Rewire |
| `server/staff-request.ts` | 44 | Guard staff intake with scoped replay, source attribution and original notification behavior | Rewire |
| `server/worklist.ts` | 69 | The paged worklist: the same open-set read, ordered by `queue-attention.ts`, then paged. SQL orders this one today. | Rewire |

**`domains/scheduling`** (10 files, 2,365 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 349 | Preserve placement checks and expose pending, resolved and stale outcomes | Rewire |
| `contract/appointment-card.ts` | 66 | Three `number` versions become strings | Retype |
| `contract/commands.ts` | 209 | Opaque resource versions and explicit pending status for guarded commands | Rewire |
| `contract/day-hours-contracts.ts` | 183 | Inherits `schedulingVersionSchema`. No edit expected. | Retype |
| `contract/grid-contracts.ts` | 187 | Inherits `schedulingVersionSchema`. No edit expected. | Retype |
| `contract/read-contracts.ts` | 324 | Keep page tokens distinct from resource versions | Retype |
| `contract/settings-contracts.ts` | 417 | Inherits `schedulingVersionSchema`. No edit expected. | Retype |
| `hours.ts` | 181 | Unchanged. Clock text and labels for the settings screens. It holds no availability arithmetic. | Unchanged |
| `server/rows.ts` | 111 | FHIR resources mapped to the same contract rows | Rewire |
| `server/service.ts` | 338 | Use `$find` and effective windows for discovery. Commit guarded reservations, Task, history, evidence and Undo together | Rebuild |

**`domains/staff`** (10 files, 1,602 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 38 | Submit authorized staff changes and return operation status | Rewire |
| `contract/accounts.ts` | 32 | Preserve existing account outcomes and distinguish pending verification | Rewire |
| `contract/tours.ts` | 151 | Unchanged | Unchanged |
| `server/management.ts` | 597 | Persist authorized account intent, dispatch to the isolated worker and reconcile actual state | Rebuild |
| `server/password-setup.ts` | 31 | Resolve one-use portal tokens on the server and recheck MFA after reset | Rewire |
| `server/staff-identity.ts` | 106 | Validate live project membership, policy, active state, onboarding and MFA assurance | Rewire |
| `server/staff-list.ts` | 54 | Return the minimum authorized staff directory projection | Rewire |
| `server/tours.ts` | 23 | Per-person state in a `Basic` resource | Rewire |
| `sign-in-actions.ts` | 521 | Project login, MFA enrollment, challenge, recovery, logout and session revocation | Rebuild |
| `tour-actions.ts` | 49 | Replace Postgres `sqlstate` error inspection with typed Medplum/store error handling | Rewire |

**`domains/telemetry`** (2 files, 244 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `contract.ts` | 193 | Unchanged | Stays |
| `server/telemetry.ts` | 51 | Approved PHI-free daily aggregates outside the clinical store | Rewire |

**`domains/website`** (6 files, 959 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `actions.ts` | 32 | Unchanged | Stays |
| `contract/maintainer-operation.ts` | 54 | Unchanged | Stays |
| `contract/maintainer-view.ts` | 52 | Unchanged | Stays |
| `contract/website-custody.ts` | 180 | Replace Vercel and Supabase custody labels and links with verified AWS and Medplum facts | Rewire |
| `server/integrations.ts` | 378 | Route GitHub App API calls through the narrow transport adapter to the non-VPC Lambda bridge in private VPC runtimes (§8.1) | Rewire |
| `server/maintainers.ts` | 263 | Adapt external audit calls to the rebuilt `activity/server/audit.ts` contract | Rewire |

### A.2 `src/platform` and `src/proxy.ts`

**`platform/database`** (17 files, 1,487 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `call.ts` | 120 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `checked-call.ts` | 54 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `client.ts` | 73 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `command-signature.ts` | 58 | Preserve normalized HMAC vectors, scope and key epochs for durable receipts | Rebuild |
| `command.ts` | 70 | Implement guarded transaction and replay primitives (§6.1) | Rebuild |
| `connection.ts` | 106 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `failure.ts` | 91 | Map safe refusal, outage and uncertain outcomes separately | Rewire |
| `from-row.ts` | 33 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `function-types.ts` | 50 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `functions.ts` | 399 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `postgrest.ts` | 48 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `rate-limit.ts` | 112 | DynamoDB atomic limiter with TTL expiry and edge controls | Rewire |
| `rpc.ts` | 130 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `service-client.ts` | 51 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `source.ts` | 40 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `supabase-env.ts` | 14 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |
| `supabase-root-ca.ts` | 38 | Nothing. `platform/medplum/` replaces the Postgres plumbing. | Deleted |

**`platform/email`** (2 files, 171 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `email-provider.ts` | 63 | Replace Resend with the HIPAA-eligible AWS SES adapter under the AWS BAA | Rewire |
| `email.ts` | 108 | Unchanged | Unchanged |

**`platform/http`** (2 files, 134 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `bounded-reads.ts` | 108 | Preserve bounded authorization and page reads. Distinguish POST searches from writes | Rewire |
| `portal-url.ts` | 26 | Unchanged | Unchanged |

**`platform`** (1 file, 64 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `json.ts` | 64 | Unchanged | Unchanged |

**`platform/session`** (7 files, 531 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `auth.ts` | 324 | Preserve role guards and independently enforce active membership and MFA | Rewire |
| `availability.ts` | 76 | The same "auth gave no answer" handling, for a Medplum outage | Rewire |
| `dev-sign-in.ts` | 17 | Confine fictional sessions to isolated test fixtures. No deployed bypass | Rewire |
| `password-flow.ts` | 19 | Handle opaque portal recovery tokens only | Rewire |
| `roles.ts` | 6 | Unchanged | Unchanged |
| `server-client.ts` | 68 | Resolve the opaque handle and rotate the encrypted DynamoDB server session with TTL | Rewire |
| `tours.ts` | 21 | Reads the per-person `Basic` resource | Rewire |

**`platform/text`** (2 files, 27 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `mailbox.ts` | 10 | Unchanged | Unchanged |
| `names.ts` | 17 | Unchanged | Unchanged |

**`platform/time`** (4 files, 302 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `business-time.ts` | 68 | Unchanged | Unchanged |
| `record-card-time.ts` | 23 | Unchanged | Unchanged |
| `time.ts` | 43 | Unchanged | Unchanged |
| `week-calendar.ts` | 168 | Unchanged | Unchanged |

**`proxy.ts`** (1 file, 219 lines)

| File | Lines | Becomes | Level |
| --- | ---: | --- | --- |
| `proxy.ts` | 219 | Refresh opaque sessions and preserve locale routing and headers. Require independent authorization | Rewire |

### A.3 `src/portal/parts`

**`portal/parts/add-request`** (4 files, 935 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `add-appointment-dialog.tsx` | 132 | | Rewire | Retain operation identity across pending results |
| `landed-request.ts` | 56 | | Unchanged | |
| `staff-request-fields.tsx` | 373 | | Unchanged | |
| `staff-request-form.tsx` | 374 | `requests/actions` | Rewire | Show pending staff intake and replay the same submission |

**`portal/parts/booking`** (7 files, 2,268 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `booking-calendar.tsx` | 179 | | Unchanged | |
| `booking-day-popover.tsx` | 298 | | Unchanged | |
| `booking.css` | 831 | | Unchanged | |
| `card-booking-model.ts` | 430 | | Retype | Declares a version as `number` |
| `record-booking.tsx` | 223 | | Rewire | Show unresolved booking in context |
| `time-picker.tsx` | 74 | | Unchanged | |
| `use-record-booking.ts` | 233 | `booking/actions` | Rewire | Retain booking key through retry and recover after lost response |

**`portal/parts/print-requests`** (9 files, 1,921 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `print-controls.tsx` | 85 | | Unchanged | |
| `print-packet.tsx` | 216 | | Unchanged | |
| `print-preview.tsx` | 149 | `requests/actions` | Retype | Passes a record version |
| `print-requests-sheet.tsx` | 100 | | Unchanged | Offers or describes Undo |
| `print-requests.css` | 285 | | Unchanged | |
| `print-rows.ts` | 82 | | Unchanged | |
| `print-sheet-body.tsx` | 349 | | Unchanged | |
| `request-print-page.css` | 346 | | Unchanged | |
| `request-print-page.tsx` | 309 | | Unchanged | Offers or describes Undo |

**`portal/parts/request-filters`** (7 files, 1,558 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `badge.tsx` | 32 | | Unchanged | |
| `filter-bar.tsx` | 540 | | Unchanged | |
| `filter-empty-state.tsx` | 93 | | Unchanged | |
| `filter-options.tsx` | 172 | | Unchanged | |
| `request-filters.css` | 578 | | Unchanged | |
| `use-filter-editing.ts` | 94 | | Unchanged | |
| `use-filter-param.ts` | 49 | | Rewire | Exclude identifying search input from the URL |

**`portal/parts/request-record`** (12 files, 3,363 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `full-record-history.tsx` | 269 | | Unchanged | Offers or describes Undo |
| `full-record-sheet-body.tsx` | 256 | | Unchanged | |
| `full-record-sheet.tsx` | 159 | | Unchanged | |
| `record-address.ts` | 19 | | Unchanged | |
| `record-card-model.ts` | 185 | | Rewire | Bind a retry key to the original intent |
| `record-card.tsx` | 377 | | Retype | Passes a record version |
| `record-sections.ts` | 373 | | Unchanged | Offers or describes Undo |
| `record-sheet-frame.tsx` | 164 | | Unchanged | |
| `request-record.css` | 1,285 | | Unchanged | |
| `sheet-coexistence.ts` | 74 | | Unchanged | |
| `use-record-commit.ts` | 128 | `requests/actions` | Rewire | Preserve versions, pending status and stable retry identity |
| `use-record-read.ts` | 74 | `requests/actions` | Retype | Passes a record version |

**`portal/parts/shell`** (19 files, 4,614 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `feedback/portal-feedback.tsx` | 66 | | Unchanged | |
| `header-commands.css` | 101 | | Unchanged | |
| `help-button.tsx` | 162 | | Unchanged | |
| `help-topics.ts` | 239 | | Unchanged | |
| `interaction-states.css` | 110 | | Unchanged | |
| `navigation/account-menu.tsx` | 85 | `staff/sign-in-actions` | Unchanged | |
| `navigation/portal-nav.tsx` | 300 | | Unchanged | |
| `onboarding/tour-runner.tsx` | 498 | `staff/tour-actions` | Unchanged | Offers or describes Undo |
| `onboarding/tour.css` | 168 | | Unchanged | |
| `portal-dialog.tsx` | 93 | | Unchanged | |
| `portal-frame.tsx` | 127 | `staff/sign-in-actions` | Unchanged | |
| `portal-page-header.tsx` | 39 | | Unchanged | |
| `portal-workbench.css` | 1,755 | | Unchanged | |
| `releases/portal-release-briefing.tsx` | 496 | `releases/actions` | Unchanged | |
| `schedule-links.ts` | 12 | | Unchanged | |
| `schedule-shortcut-list.ts` | 68 | | Unchanged | |
| `screen-chrome.css` | 95 | | Unchanged | |
| `type-icon.tsx` | 46 | | Unchanged | |
| `wgi-paints.css` | 154 | | Unchanged | |

### A.4 `src/portal/screens`

**`portal/screens/activity`** (11 files, 2,546 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `activity-date-range.tsx` | 157 | | Unchanged | |
| `activity-log-parts.tsx` | 453 | | Rewire | Present restricted recovery cases |
| `activity-log-row.tsx` | 164 | | Unchanged | |
| `activity-log.css` | 488 | | Unchanged | |
| `activity-log.tsx` | 120 | | Rewire | Add recovery filters and status |
| `activity-model.ts` | 394 | | Rewire | Map restricted recovery outcomes and history |
| `activity-reader.ts` | 170 | `activity/actions` | Rewire | Read authorized unresolved and resolved cases |
| `audit-sentences.ts` | 213 | | Rewire | Preserve existing labels and add recovery outcomes |
| `releases/release-engagement.tsx` | 174 | | Unchanged | |
| `technical/technical-record-pager.tsx` | 92 | | Unchanged | |
| `technical/technical-record.tsx` | 121 | | Unchanged | |

**`portal/screens/flyers`** (7 files, 1,154 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `cards/flyer-card.tsx` | 190 | | Unchanged | |
| `printing/flyer-output.tsx` | 116 | | Unchanged | |
| `printing/print-several-menu.tsx` | 118 | | Unchanged | |
| `printing/review-flyer-printer.tsx` | 147 | | Unchanged | |
| `review-flyers.css` | 316 | | Unchanged | |
| `review-flyers.ts` | 178 | | Unchanged | |
| `store-zip.ts` | 89 | | Unchanged | |

**`portal/screens/help`** (4 files, 878 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `help-content.tsx` | 235 | | Rewire | Explain MFA and pending outcomes |
| `help-samples.tsx` | 108 | | Unchanged | |
| `help-screen.tsx` | 119 | `staff/tour-actions` | Unchanged | |
| `help.css` | 416 | | Unchanged | |

**`portal/screens/home`** (6 files, 1,831 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `dashboard/home-dashboard.tsx` | 195 | | Rewire | Show role-scoped Needs attention and delivery status |
| `dashboard/home-workbench.tsx` | 108 | | Rewire | Preserve unresolved commands across reloads |
| `home-loading.tsx` | 108 | | Unchanged | |
| `home.css` | 977 | | Unchanged | |
| `worklist/line-list.tsx` | 233 | | Unchanged | |
| `worklist/line-row.tsx` | 210 | | Unchanged | |

**`portal/screens/schedule`** (36 files, 12,311 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `appointments/week-appointment-card.tsx` | 381 | `scheduling/actions` | Rewire | Keep the original operation handle for moves and cancellation |
| `appointments/week-card-faces.tsx` | 313 | `scheduling/actions` | Retype | Passes a record version |
| `appointments/week-card-model.ts` | 210 | | Unchanged | Offers or describes Undo |
| `appointments/week-card-parts.tsx` | 134 | `scheduling/actions` | Rewire | Opaque versions, pending indicator and guarded Undo |
| `appointments/week-cards.tsx` | 97 | | Unchanged | Offers or describes Undo |
| `appointments/week-open-card.tsx` | 340 | `patients/actions`, `scheduling/actions` | Rewire | Keep selected slot and retry identity while checking the result |
| `day/day-drag-model.ts` | 197 | | Unchanged | |
| `day/day-drag.tsx` | 397 | `scheduling/actions` | Unchanged | |
| `day/day-empty.tsx` | 48 | | Unchanged | |
| `day/day-grid.tsx` | 382 | | Unchanged | |
| `day/hours/day-hours-model.ts` | 460 | | Unchanged | Offers or describes Undo |
| `day/hours/day-hours-sheet.tsx` | 1,029 | `scheduling/actions` | Rewire | Opaque day version, protected dry run and pending edits |
| `day/schedule-day-model.ts` | 247 | | Retype | Declares a version as `number` |
| `day/schedule-day.css` | 1,485 | | Unchanged | |
| `day/schedule-day.tsx` | 303 | `scheduling/actions` | Rewire | Keep drag and day actions pending until confirmed |
| `grid/schedule-week-model.ts` | 359 | | Unchanged | |
| `grid/week-hours.ts` | 113 | | Unchanged | |
| `month/schedule-model.ts` | 185 | | Unchanged | |
| `month/schedule-month.tsx` | 326 | | Unchanged | |
| `navigation/schedule-toolbar.tsx` | 292 | | Unchanged | |
| `records/patient-booking-card.tsx` | 173 | `patients/actions` | Unchanged | |
| `records/patient-record-model.ts` | 151 | | Unchanged | |
| `records/patient-record-sheet.tsx` | 446 | `patients/actions` | Unchanged | |
| `records/patient-record.css` | 281 | | Unchanged | |
| `records/record-note-composer.tsx` | 116 | `requests/actions` | Rewire | Preserve note author and retry status |
| `records/request-read.tsx` | 72 | | Unchanged | |
| `records/request-record-sheet.tsx` | 258 | | Retype | Passes a record version |
| `schedule.css` | 722 | | Unchanged | |
| `search/schedule-people.tsx` | 268 | `requests/actions` | Unchanged | Mints a retry key |
| `search/schedule-search-model.ts` | 175 | | Unchanged | |
| `search/schedule-search.tsx` | 329 | `patients/actions` | Unchanged | |
| `week/level-anchor.ts` | 22 | | Unchanged | |
| `week/schedule-week.css` | 1,322 | | Unchanged | |
| `week/schedule-week.tsx` | 173 | `scheduling/actions` | Unchanged | |
| `week/week-grid.tsx` | 322 | `scheduling/actions` | Unchanged | |
| `week/week-provider-menu.tsx` | 183 | | Unchanged | |

**`portal/screens/settings`** (29 files, 7,744 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `appointment-types/appointment-types-screen.tsx` | 340 | | Retype | Passes a record version, offers or describes Undo |
| `appointment-types/booking-interval.tsx` | 102 | | Retype | Passes a record version, offers or describes Undo |
| `appointment-types/type-editor-dialog.tsx` | 258 | | Retype | Passes a record version, offers or describes Undo |
| `locations/closed-days.tsx` | 210 | | Unchanged | Offers or describes Undo |
| `locations/location-editor-dialog.tsx` | 437 | | Retype | Passes a record version, offers or describes Undo |
| `locations/locations-screen.tsx` | 298 | | Retype | Passes a record version |
| `notifications/notifications-screen.tsx` | 457 | `notifications/actions` | Rewire | Show pending recipient edits and preserve Undo |
| `notifications/recipient-dialog.tsx` | 152 | `notifications/actions` | Unchanged | |
| `providers/hours-editor-dialog.tsx` | 472 | | Retype | Passes a record version, offers or describes Undo |
| `providers/provider-dialogs.tsx` | 262 | | Retype | Passes a record version, offers or describes Undo |
| `providers/providers-model.ts` | 213 | | Unchanged | |
| `providers/providers-screen.tsx` | 388 | | Retype | Passes a record version, offers or describes Undo |
| `providers/time-off.tsx` | 264 | | Unchanged | Offers or describes Undo |
| `providers/weekly-hours.tsx` | 242 | | Retype | Passes a record version, offers or describes Undo |
| `settings.css` | 1,338 | | Unchanged | |
| `shared/date-span-popover.tsx` | 170 | | Unchanged | |
| `shared/hours-selects.tsx` | 79 | | Unchanged | |
| `shared/more-menu.tsx` | 62 | | Unchanged | |
| `shared/needs-new-time.tsx` | 99 | | Unchanged | |
| `shared/retire-dialog.tsx` | 119 | | Unchanged | |
| `shared/settings-dialog.tsx` | 303 | | Unchanged | |
| `shared/settings-header.tsx` | 39 | | Unchanged | |
| `shared/settings-hooks.ts` | 24 | | Retype | Passes a record version |
| `shared/settings-model.ts` | 45 | | Unchanged | |
| `shared/use-settings-command.ts` | 161 | `scheduling/actions` | Rewire | Track version, stable intent and pending resolution for settings |
| `software/maintainer-access.tsx` | 396 | | Unchanged | |
| `software/software-screen.tsx` | 179 | `website/actions` | Rewire | Render verified hosting, data, deployment, email and provider custody after release |
| `staff/invite-dialog.tsx` | 118 | `staff/actions` | Unchanged | |
| `staff/staff-screen.tsx` | 517 | `staff/actions` | Rewire | Show pending administration and factor recovery state |

**`portal/screens/sign-in`** (6 files, 702 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `auth-card.tsx` | 58 | | Unchanged | |
| `auth-screens.tsx` | 96 | | Rewire | Render enrollment, challenge and recovery states |
| `confirm-form.tsx` | 111 | `staff/sign-in-actions` | Rewire | Confirm the portal token by explicit POST |
| `login-form.tsx` | 120 | `staff/sign-in-actions` | Rewire | Challenge and enroll before portal access |
| `password-form.tsx` | 117 | `staff/sign-in-actions` | Rewire | Require fresh authentication and MFA after reset |
| `reset-request-form.tsx` | 200 | `staff/sign-in-actions` | Rewire | Preserve private, non-enumerating recovery feedback |

### A.5 `src/app/admin`

**`app/admin/(portal)`** (24 files, 807 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `(home)/loading.tsx` | 5 | | Unchanged | |
| `(home)/page.tsx` | 69 | | Rewire | Load authorized recovery counts with the existing worklist |
| `audit/page.tsx` | 68 | | Rewire | Load authorized Activity and recovery evidence |
| `error.tsx` | 43 | | Unchanged | |
| `help/page.tsx` | 7 | | Unchanged | |
| `layout.tsx` | 47 | | Unchanged | |
| `loading.tsx` | 16 | | Unchanged | |
| `not-found.tsx` | 36 | | Unchanged | |
| `registry/page.tsx` | 6 | | Unchanged | |
| `requests/print/page.tsx` | 87 | | Rewire | Keep selection protected and require audit before rendering |
| `review-flyers/assets/[filename]/route.ts` | 44 | | Unchanged | |
| `review-flyers/page.tsx` | 44 | | Unchanged | |
| `review-flyers/zip/[key]/route.ts` | 57 | | Unchanged | |
| `schedule/layout.tsx` | 18 | | Unchanged | Mints a retry key |
| `schedule/page.tsx` | 91 | | Unchanged | |
| `settings/appointment-types/page.tsx` | 20 | | Unchanged | |
| `settings/layout.tsx` | 18 | | Unchanged | |
| `settings/loading.tsx` | 20 | | Unchanged | |
| `settings/locations/page.tsx` | 15 | | Unchanged | |
| `settings/notifications/page.tsx` | 31 | | Unchanged | |
| `settings/page.tsx` | 9 | | Unchanged | |
| `settings/providers/page.tsx` | 21 | | Unchanged | |
| `settings/software/page.tsx` | 9 | | Unchanged | |
| `settings/staff/page.tsx` | 26 | | Unchanged | |

**`app/admin/auth`** (2 files, 65 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `callback/route.ts` | 60 | | Deleted | Remove Supabase callback when the portal confirmation flow takes over |
| `confirm/page.tsx` | 5 | | Rewire | Accept only opaque portal confirmation tokens |

**`app/admin`** (2 files, 93 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `error.tsx` | 50 | | Unchanged | |
| `layout.tsx` | 43 | | Unchanged | Offers or describes Undo |

**`app/admin/forgot-password`** (1 file, 10 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `page.tsx` | 10 | | Unchanged | |

**`app/admin/login`** (1 file, 23 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `page.tsx` | 23 | | Rewire | Render incomplete authentication and MFA stages safely |

**`app/admin/set-password`** (1 file, 17 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `page.tsx` | 17 | | Rewire | Resolve the protected reset session without exposing upstream credentials |

**`app/admin/unavailable`** (1 file, 10 lines)

| File | Lines | Calls | Level | Note |
| --- | ---: | --- | --- | --- |
| `page.tsx` | 10 | | Unchanged | |

### A.6 `src/design`

All 69 baseline TypeScript files (5,832 lines) keep their design-system ownership. Reuse existing recipes for new UI and follow [CONTRIBUTING.md](../CONTRIBUTING.md) for missing primitives.

### A.7 Tally

Whole baseline files counted by primary change. New files are outside this tally.

| Area | Unchanged | Retype | Rewire | Rebuild | Deleted | Stays | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `src/domains` | 1,371 | 1,859 | 5,197 | 2,625 | 16 | 1,730 | 12,798 |
| `src/platform` and `src/proxy.ts` | 533 | 0 | 1,118 | 128 | 1,156 | 0 | 2,935 |
| `src/portal/parts` | 12,305 | 1,030 | 1,324 | 0 | 0 | 0 | 14,659 |
| `src/portal/screens` | 17,376 | 3,641 | 6,149 | 0 | 0 | 0 | 27,166 |
| `src/app/admin` | 696 | 0 | 269 | 0 | 60 | 0 | 1,025 |
| `src/design` | 5,832 | 0 | 0 | 0 | 0 | 0 | 5,832 |
| **All lines** | 38,113 | 6,530 | 14,057 | 2,753 | 1,232 | 1,730 | 64,415 |
| **All files** | 225 | 26 | 86 | 14 | 15 | 9 | 375 |

## Appendix B. Lookup

### B.1 TypeScript

| Existing identifier | Replacement |
| --- | --- |
| `call`, `checkedCall`, `checkedCommand` | Validated server domain function, scoped identity and guarded transaction (§6.1) |
| `fromRow` and `rows.ts` | Resource-to-contract mapping with schema tests and explicit field allowlists |
| `serviceClient` | Named per-domain execution identity. No generic privileged access. |
| `serverClient` and `bufferedServerClient` | Per-request authenticated client backed by the server session (§5.3) |
| `expectedVersion` and `p_expected_version` | Opaque ETag and `If-Match` for the reviewed record, plus the practice revision |
| `idempotencyKey`, `p_fingerprint` and `signCommand` | Scoped immutable receipt, compatible HMAC vectors and exact original result (§6.1) |
| `p_actor_id` and `p_actor_email` | Server-verified identity and a distinct, attributable executor |
| `recordAudit` | Mandatory transaction entry for writes. Independently persisted access, print or external evidence when applicable. |
| `db.auth.admin` | Protected intent, verified operator or isolated account worker and observed outcome |
| `PortalUnavailableError` | Distinguish read outage, confirmed failure and unknown mutation (§6.4) |
| `requireRole`, `getSessionUser`, `assertAdmin` and `requireRouteRole` | Preserve guards with live Medplum checks and MFA enforcement |
| `gatePublicRateLimit` | Shared, expiring application counters and edge limits |
| `issueRequestReceipt` and `consumeRequestReceipt` | One-use 15-minute confirmation separate from submission replay |
| `notification_outbox` | Leased `Communication` with stable delivery identity and reconciled outcome |
| `revalidatePath` | Refresh every affected view after verified persistence |

### B.2 SQL entry points

Line counts refer to the latest definition at the baseline. Every business mutation uses the full §6.1 protocol. Keep tests for helper semantics even when the helper itself disappears.

| Function | Lines | Reach for |
| --- | ---: | --- |
| `portal_create_request_with_outbox`, `portal_check_intake_rate_limit` | 8, 53 | Guarded public intake and intended deliveries, independent shared throttle (§8.6) |
| `portal_execute_request_command`, `portal_apply_request_command` | 23, 382 | Preserve full workflow transitions, request versions and coordinated-state constraints |
| `portal_log_call_outcome`, `portal_undo_call_outcome`, `portal_update_request_status`, `portal_close_request` | 137, 38, 19, 17 | Fold the existing call, Undo, status and closure behavior into the guarded transition table |
| `portal_add_request_note` | 72 | Guarded, attributed append to `Task.note` |
| `portal_create_staff_request` | 143 | Scoped staff intake receipt, original source and atomic request graph |
| `portal_read_request_worklist`, `portal_request_worklist_rows` | 149, 56 | Complete Task search and attention-ordered paging |
| `portal_prepare_new_request_print_packet` | 91 | Exact selection, completeness and audit before rendering (§7.4) |
| `portal_check_request_appointment` | 20 | Validate paired Appointment and Task time and state inside the guarded write |
| `portal_default_type_providers_for_provider`, `portal_default_type_providers_for_type` | 9, 9 | Preserve default service eligibility in provider and type creation |
| `portal_execute_appointment_command` | 411 | One reservation, Appointment, Task, receipt and audit transaction for each booking, move, cancellation, status change or inverse |
| `portal_available_appointment_slots`, `portal_schedule_greedy_opens`, `portal_schedule_month_availability`, `portal_can_place_appointment` | 95, 117, 216, 58 | `$find`, required gap checks, complete counts and typed refusal reasons (§7.5) |
| `portal_schedule_day`, `portal_schedule_week`, `portal_schedule_week_provider`, `portal_schedule_month_summary`, `portal_list_appointments`, `portal_read_appointment` | 84, 102, 17, 116, 39, 37 | Effective schedules, exceptions, appointments and validated availability (§7.5) |
| `portal_schedule_working`, `portal_provider_day_layer`, `portal_schedule_allows`, `portal_provider_day_windows`, `portal_office_hours_allow` | 48, 34, 31, 8, 7 | One shared working-window and impact calculation for display and commit |
| `portal_day_hours`, `portal_set_provider_day_hours`, `portal_undo_provider_day_hours` | 54, 225, 103 | Guard complete day, exceptions, prior versions and Undo |
| `portal_save_scheduling_settings`, `portal_save_scheduling_config`, `portal_settings_hours_valid`, `portal_provider_hours_conflicts`, `portal_settings_conflicts` | 739, 246, 28, 16, 12 | Versioned settings, effective periods and conflict checks (§7.7) |
| `portal_set_booking_interval`, `portal_booking_interval` | 73, 4 | Guard interval propagation to the practice and every affected service within verified limits |
| `portal_scheduling_settings`, `portal_scheduling_catalog`, `portal_read_scheduling_config`, `portal_settings_week`, `portal_scheduling_settings_record` | 100, 36, 28, 24, 30 | Catalog and settings reads, upcoming time off and affected appointments |
| `portal_remember_week_provider` | 17 | Member-scoped versioned preference |
| `portal_execute_patient_command` | 183 | Guard Patient creation, link, edits, archive and history |
| `portal_find_people`, `portal_search_patients`, `portal_read_patient` | 142, 41, 66 | POST patient and requester searches plus protected paged reads |
| `portal_read_activity`, `portal_activity_rows` | 311, 190 | Role-scoped current and historical business evidence (§7.8) |
| `portal_open_staff_release`, `portal_record_staff_release_guide_open`, `portal_record_staff_release_dismiss`, `portal_acknowledge_staff_release`, `portal_hide_staff_release` | 123, 84, 83, 77, 77 | Preserve release state, staff acknowledgement and engagement evidence |
| `portal_set_staff_tour`, `portal_set_staff_tour_dismissed`, `portal_complete_staff_onboarding`, `portal_record_staff_password_reset` | 54, 68, 45, 46 | Member state, onboarding, reset evidence and revocation |
| `portal_add_notification_recipient`, `portal_update_recipient_label`, `portal_toggle_notification_recipient`, `portal_remove_notification_recipient` | 66, 66, 59, 46 | Guard `Organization.contact` changes and preserve recipient history |
| `portal_run_data_lifecycle`, `portal_preview_data_lifecycle`, `portal_set_request_legal_hold`, `portal_delete_request_early`, `private.portal_delete_expired_audits` | 87, 57, 72, 62, 54 | Hold-aware retention, eligibility preview and protected disposition (§8.5) |
| `portal_record_analytics_event` | 46 | Minimized daily aggregates outside the clinical store |
| `portal_execute_billing_command`, `portal_execute_clinical_command`, and their reads | 177, 251 | Keep clinical and billing services, signer permissions, ledger invariants and both record tabs (§7.6) |
| The five `portal_*_registry_*` functions | 268 | Keep registry retired and preserve its redirect |

### B.3 Resource glossary

| In Medplum | Here |
| --- | --- |
| `Task.businessStatus` and `Task.restriction.period.start` | Exact request state and next call time |
| `Task.for`, `Task.focus` and `Task.output` | Current subject, original submission and coordinated visit |
| `Person` and `Patient` | Original requester and explicitly linked patient |
| `Appointment` and `Slot` | Visit and its held capacity, with independent exceptions on the schedule |
| `Schedule` and `HealthcareService` | Actor availability for an effective period and a visit type at one office |
| `ProjectMembership` and `AccessPolicy` | Project participation and permitted operations |
| `ProjectMembership.admin` | Elevated project power confined to isolated authorized execution |
| `AuditEvent` | Separate native events, protected business evidence and access evidence |
| `Bundle.type=transaction` | One guarded command with verified rollback |
| `Basic` | Distinct constrained profiles for practice revision, receipt, preference, grant or specialized posting |
| `Communication` | One intended generic notification and its delivery outcome |
| `DocumentReference` and `Provenance` | Clinical record or external reference, correction lineage and signing evidence |
| `meta.versionId` | Opaque version on one stored resource |
| `OperationOutcome` | Typed failure mapped to safe contract outcomes (§6.4) |

## Appendix C. Baseline

### C.1 Today, counted

Tracked files with a code extension, at `8cb3275d`, comments and blanks included. `.github` is left out.

| Area | Files | Lines |
| --- | ---: | ---: |
| `src/portal` | 157 | 41,825 |
| `src/site` | 55 | 13,390 |
| `src/domains` | 80 | 12,690 |
| `src/app` (routes, layouts, `globals.css`) | 61 | 6,039 |
| `src/design` | 69 | 5,832 |
| `src/platform` | 35 | 2,716 |
| `src/proxy.ts` | 1 | 219 |
| **`src`** | **458** | **82,711** |
| `supabase/` (migrations 11,817 and the rest 480) | 27 | 12,297 |
| `scripts/` | | 9,703 |
| `test/` (`test/unit` 4,799 in 33 files and `test/db` 1,927 in 11) | | 6,770 |
| Root configuration | | 168 |
| **Whole repo** | | **111,649** |

Appendix A includes the 108-line JSON manifest. It therefore counts 81 domain files and 12,798 lines. This code-only table excludes that manifest and the non-code design assets.

| Engineering surface | Made of | Lines |
| --- | --- | ---: |
| Interface | `src/design` 5,832, `src/portal` 41,825, `src/site/components` 2,381, `src/app` 6,039 | 56,077 |
| Server TypeScript | `domains/*/server` 5,075 in 36 files, `platform/database` 1,487 in 17, `platform/session` 531 in 7 | 7,093 |
| SQL | `supabase/` | 12,297 |
| Tests and scripts | `scripts/` 9,703, `test/` 6,770 | 16,473 |

### C.2 The SQL functions, measured

92 functions. The latest definition of each adds up to 7,480 lines. The other 4,337 lines of the migrations are tables, constraints, triggers, grants and superseded definitions.

| Area | Lines | Largest functions |
| --- | ---: | --- |
| Scheduling | 3,186 | `portal_save_scheduling_settings` 739, `portal_execute_appointment_command` 411, `portal_save_scheduling_config` 246, `portal_set_provider_day_hours` 225, `portal_schedule_month_availability` 216 |
| Activity, lifecycle, the rest | 1,436 | `portal_read_activity` 311, `portal_activity_rows` 190, `portal_run_data_lifecycle` 87 |
| Requests | 1,114 | `portal_apply_request_command` 382, `portal_read_request_worklist` 149, `portal_create_staff_request` 143 |
| Staff, releases, tours, recipients | 894 | `portal_open_staff_release` 123 |
| Billing and clinical | 491 | `portal_execute_clinical_command` 251, `portal_execute_billing_command` 177 |
| Patients | 359 | `portal_execute_patient_command` 183, `portal_find_people` 142 |

### C.3 Measuring the replacement

Track the observed size of the command path, SDK adapter and definitions separately from fixtures, infrastructure and migration tooling. Require a parity case for each custom rule. Measure maximum Bundle shape, query completeness, contention, tail latency, replay after interruption and restoration time. Preserve the baseline until tests demonstrate equivalent behavior. The line totals in A.7 describe editing scope only.

## Appendix D. FHIR examples

These fictional examples illustrate persisted shapes and transaction boundaries. Short resource names stand for server-assigned UUIDs. Resolve them to UUIDs in the executable fixtures. They omit required deployment-specific profiles and have not been submitted to a server. Validate complete fixtures against the pin in CI. Use actual Bundle references for new IDs. The examples contain no usable secrets.

### D.1 A submitted request

```json
[
  {
    "resourceType": "Person",
    "id": "requester-example",
    "name": [{ "family": "Example", "given": ["Pat"] }],
    "telecom": [{ "system": "phone", "value": "+18135550123" }]
  },
  {
    "resourceType": "QuestionnaireResponse",
    "id": "submission-example",
    "questionnaire": "https://westchasegi.com/fhir/Questionnaire/appointment-request",
    "status": "completed",
    "subject": { "reference": "Person/requester-example" },
    "authored": "2026-12-26T14:03:00Z",
    "item": [
      { "linkId": "office", "answer": [{ "valueCoding": { "code": "tampa" } }] },
      { "linkId": "time-of-day", "answer": [{ "valueCoding": { "code": "morning" } }] },
      { "linkId": "locale", "answer": [{ "valueCoding": { "code": "es" } }] }
    ]
  },
  {
    "resourceType": "Task",
    "id": "request-example",
    "intent": "order",
    "code": { "coding": [{ "system": "https://westchasegi.com/fhir/task", "code": "appointment-request" }] },
    "status": "requested",
    "businessStatus": { "coding": [{ "system": "https://westchasegi.com/fhir/request-state", "code": "new" }] },
    "authoredOn": "2026-12-26T14:03:00Z",
    "for": { "reference": "Person/requester-example" },
    "focus": { "reference": "QuestionnaireResponse/submission-example" },
    "location": { "reference": "Location/tampa" }
  }
]
```

Create these three resources, the intended notifications, immutable submission receipt, business event and revision update together. After registration the Task references the Patient and the original response still references the requester. After a coordinated booking the Task’s coded state, appointment output and exact start match the visit. No raw retry token in any resource identifier.

### D.2 Schedule and reservation

A fictional provider covers Tampa and Lutz. Use one provider schedule covering both offices in each effective period, plus a schedule for each location. A service represents one visit type at one office. Use a shared logical type identifier and distinct service codes. Generate repeating per-service availability from one versioned settings change.

```json
{
  "resourceType": "HealthcareService",
  "id": "new-tampa",
  "identifier": [{ "system": "https://westchasegi.com/fhir/id/visit-type", "value": "new" }],
  "active": true,
  "type": [{ "coding": [{ "system": "https://westchasegi.com/fhir/service", "code": "new.tampa" }] }],
  "location": [{ "reference": "Location/tampa" }],
  "extension": [{
    "url": "https://medplum.com/fhir/StructureDefinition/SchedulingParameters",
    "extension": [
      { "url": "duration", "valueDuration": { "value": 30, "unit": "min", "system": "http://unitsofmeasure.org", "code": "min" } },
      { "url": "alignmentInterval", "valueDuration": { "value": 15, "unit": "min", "system": "http://unitsofmeasure.org", "code": "min" } },
      { "url": "bufferAfter", "valueDuration": { "value": 10, "unit": "min", "system": "http://unitsofmeasure.org", "code": "min" } }
    ]
  }]
}
```

```json
{
  "resourceType": "Schedule",
  "id": "provider-example-p1",
  "active": true,
  "actor": [{ "reference": "Practitioner/provider-example" }],
  "planningHorizon": { "start": "2027-01-01T00:00:00-05:00", "end": "2027-02-01T00:00:00-05:00" },
  "serviceType": [{
    "coding": [{ "system": "https://westchasegi.com/fhir/service", "code": "new.tampa" }],
    "extension": [{
      "url": "https://medplum.com/fhir/service-type-reference",
      "valueReference": { "reference": "HealthcareService/new-tampa" }
    }]
  }],
  "extension": [{
    "url": "https://medplum.com/fhir/StructureDefinition/SchedulingParameters",
    "extension": [
      { "url": "service", "valueReference": { "reference": "HealthcareService/new-tampa" } },
      { "url": "availability", "extension": [
        { "url": "availableTime", "extension": [
          { "url": "daysOfWeek", "valueCode": "wed" },
          { "url": "availableStartTime", "valueTime": "08:00:00" },
          { "url": "availableEndTime", "valueTime": "17:00:00" }
        ] }
      ] }
    ]
  }]
}
```

Only the Tampa entry is shown. Include the Lutz service and its own availability on the same provider schedule. Put the timezone extension on each actor. Normalize period boundaries to the half-open WGI rule and explicitly test the native end instant. An office `Schedule` has a `Location` actor, every applicable service, zero preparation and verified capacity. An office closure is a `busy-unavailable` Slot on that schedule. Provider exceptions can name the relevant service codes for one office. Test that a reservation on the provider blocks every service it must.

| Fixture on Wednesday, 6 January 2027 | Expected result |
| --- | --- |
| 09:00–09:30 local visit, ten minutes of provider preparation after | The patient is reserved until 09:30 and the provider until 09:40. The location has no preparation buffer. |
| Same patient, different provider at 09:15 | `patient_conflict`, including concurrent requests |
| Different patient, same provider at the other office at 09:30 | `provider_conflict` because preparation still holds capacity |
| Same patient, different provider at 09:30 | Patient interval is free. Evaluate every other eligibility and capacity rule. |
| Other provider in the same building at 09:30 | The first provider’s preparation cannot block the building. |
| Booking cancelled with Call again on 7 January | Release reservation Slots, mark visit cancelled and return the coordinated Task to Contacted at `2027-01-07T08:00:00-05:00`. |

### D.3 Discovery and guarded booking

```text
Discovery for one service and effective period
  Appointment/$find
    service-type-reference   HealthcareService/new-tampa
    schedule                 Schedule/provider-example-p1
    schedule                 Schedule/tampa
    start, end               bounded practice-date interval
    _count                   detect saturation and split ranges

One synchronous transaction for the coordinated booking
  PUT  Basic/practice-revision   If-Match original revision, new nonce
  POST Slot                      provider visit interval
  POST Slot                      provider preparation interval
  POST Slot                      location visit capacity
  POST Appointment               references all the new Slots and the fixed patient
  PUT  Task/request-example      If-Match reviewed version, booked, visit reference and start
  POST Basic                     immutable receipt for the original intent
  POST AuditEvent                one business event for the booking
```

This example counts eight entries including evidence. Additional buffers or related resources change the count. Use concrete-ID updates, never search-based writes to evade a limit. Count the actual interaction types under §2.2. Use Bundle-local UUID references so a server-selected ID is never guessed. A mismatched request or practice ETag, invalid Slot, forbidden receipt or rejected event rolls back every entry. Unlinked bookings omit the Task. External email dispatch is outside this transaction.

On reschedule update the same Appointment, replace only its own reservations and change the linked start. On cancellation release only that visit’s capacity, retain the visit and apply the explicit request outcome. Undo revalidates and restores both sides in one transaction. Run native `$book`, `$reschedule` and `$cancel` only in separate compatibility fixtures. Never append a second commit to complete a reservation.

### D.4 Receipt and business evidence

| Protected item | Example of required content |
| --- | --- |
| Practice revision | Fixed ID, exact prior ETag and unique changed nonce. No clinical content. |
| Receipt | Scoped opaque identifier, command family, actor binding, HMAC key version and digest, stable change ID, typed result and protected version references. One immutable receipt per accepted intent. |
| Business `AuditEvent` | Action code, outcome, occurrence time, authenticated initiator, executing identity, affected resource references, change ID and previous version references. Require matching executor attribution in server evidence. |
| Search event | Actor, category `patient-search`, count, outcome and time. No search text or matching record IDs. |
| Privileged intent | Initiating administrator and exact authorized operation, executor, pending evidence and later linked outcome. Never an invented success. |

Use the same change ID in the resulting resource versions and proof. Keep result content in authorized records. A representative business event for a confirmed write follows.

```json
{
  "resourceType": "AuditEvent",
  "type": { "system": "https://westchasegi.com/fhir/audit", "code": "business" },
  "subtype": [{ "system": "https://westchasegi.com/fhir/action", "code": "appointment.book" }],
  "action": "C",
  "recorded": "2026-12-26T14:12:00Z",
  "outcome": "0",
  "agent": [
    { "who": { "reference": "Practitioner/staff-example" }, "requestor": true },
    { "who": { "identifier": { "system": "https://westchasegi.com/fhir/executor", "value": "scheduling" } }, "requestor": false }
  ],
  "source": { "observer": { "reference": "Device/portal-example" } },
  "entity": [
    { "what": { "reference": "Appointment/visit-example" } },
    { "what": { "reference": "Task/request-example" } },
    { "what": { "reference": "Basic/receipt-example" } }
  ]
}
```

### D.5 Policy fixtures

Generate and version actual `AccessPolicy` resources under §5.4. For each test include a same-type record outside the allowed profile. Test create, read, search, history, update, patch, delete, batch, transaction and operation endpoints where applicable. Always check the stored result for silently ignored fields.

| Caller | Positive fixture | Negative fixture |
| --- | --- | --- |
| Staff | Permitted record through an active MFA session | Direct Appointment write, member edit, clinical signer grant, forged event |
| Portal admin | Authorize a reviewed role change | Direct membership write, policy change, expunge or impersonation |
| Scheduling command | Authorized versioned transaction with its receipt and business event | Updating prior evidence, creating a billing entry or bypassing the command path |
| Intake writer | Restricted guarded creation and exact revision update | Patient or Task read/search, updating an unrelated `Basic`, reading a receipt or rewriting a previous submission |
| Resolver | Scoped outcome for the correct signed submission | Browsing clinical data or cross-project receipt resolution |
| Worker | Verified pending operation on the intended target | Replay after revocation, changed target, arbitrary endpoint or live credential in the web deployment |
| Missing or unexpected policy | No access | Any successful data call fails the environment |

## Appendix E. Medplum UI kit

### E.1 Package boundary

Keep the portal on ui-sdk and its WGI design recipes. The pinned React components use Mantine and a browser Medplum client. The scheduling workspace adds FullCalendar and is Alpha. The hooks also assume client access. Use the vendor source for SDK examples and the private operator console for authorized inspection. Keep each out of staff-facing runtime code.

### E.2 Product parity

The existing workflow surface is the acceptance baseline. Test these behaviors through the current interface even where a generic component could render a similar resource.

| Area | Preserve |
| --- | --- |
| Schedule | Day, week and month, drag moves, keyboard navigation, fit and availability, patient exclusion, provider preparation, booking card, open-time cards, Check in, Complete, No-show and Undo |
| Settings | Dated hours, time off, one-day overrides, office closures, dry runs, “Needs a new time,” visit icons, type ordering, provider eligibility and booking intervals |
| Requests and records | Home attention order, search by name or phone, notes, coordinated booking, retry results, patient visits, both clinical tabs, history, corrections and print packets |
| Staff | Tours, release guides and acknowledgements, activity sentences and technical details, notifications, role controls, Help, flyers and GitHub custody |
| Patient site | Practice copy, five locales, RTL, accessible validation, no-JavaScript intake, receipt flow, review destinations and privacy-safe counts |

Use design-system primitives for MFA, pending outcomes and recovery. Treat a missing workflow, lost keyboard behavior or weakened server control as a failed parity test.
