# Architecture: Westchase GI

This document explains how the repository is put together, what runs during a request, where
state lives, and which files own each behavior. It is for maintainers who need a correct map
before changing code. Someone new to the repository should be able to start at a control on a
screen and follow it here to the database row it changes.

For setup, verification, pull requests, and release procedure, use
[`CONTRIBUTING.md`](CONTRIBUTING.md). Design rules live in [`DESIGN.md`](DESIGN.md), hard agent
rules in [`AGENTS.md`](AGENTS.md), and custody facts in [`README.md`](README.md). The
staff-facing appointment-request states and commands are owned by
`src/lib/portal/requests/workflow/contracts.ts`.

This file records intended design. Executable contracts show current behavior. If they disagree,
treat the disagreement as a defect and fix both in the same change. Neither source is
automatically right.

Find your way around:

- [System in one page](#system-in-one-page) names the surfaces, layers, and external systems.
- [Source tree](#source-tree) is the annotated directory map, with the rule for placing a module.
- [Features and their owners](#features-and-their-owners) says which directories own each feature,
  which services stand behind each staff workspace, and how the business entities relate.
- [Interfaces](#interfaces) lists every HTTP interface and Server Action.
- [Common starting points](#common-starting-points) maps a change to the file to open first.

Understand how it runs:

- [Assembly and request execution](#assembly-and-request-execution) explains build-time assembly
  and request dispatch.
- [Main execution paths](#main-execution-paths) follows patient reads, intake, and staff work.
- [State and persistence](#state-and-persistence) identifies each source of truth.
- [Trust boundaries](#trust-boundaries) collects the rules that may not be weakened.
- [Behavior-owning subsystems](#behavior-owning-subsystems) covers Auth, email, telemetry, and
  protected artifacts.
- [Proof map](#proof-map) shows where the architecture is tested.

## System in one page

One Next.js 16 App Router application runs on Vercel. It carries two products in one deployment:
the patient website and the staff portal. A third root route tree supports the public review hub.

| Surface | Route | Runtime |
| --- | --- | --- |
| Patient website | `/{en,es,vi,ko,ar}/**` | Static-first React Server Components, five typed locales, Arabic RTL |
| Staff portal | `/admin/**` | Dynamic React Server Components, Server Actions, route handlers, Supabase Auth |
| Review hub | `/review` | Public, locale-less, stable target for the printed master QR |
| HTTP interfaces | `/api/**` and selected route handlers | Intake, telemetry, Preview attestation, Auth callbacks, and protected flyer assets |

Most behavior falls into three layers:

```text
Route surfaces
  src/proxy.ts · src/app/[locale]/** · src/app/admin/** · src/app/review · src/app/api/**
        │
        ▼
Application contracts and services
  patient content/i18n · portal auth · intake · workflow decisions · read models · adapters
        │
        ▼
Durable and external state
  Supabase Postgres · Supabase Auth · Resend · GitHub App · protected local artifacts
```

The request topology is:

```text
patient browser
  ├─ localized page ───────────────► typed dictionaries and content modules
  ├─ appointment form ─────────────► request handler ─► intake service
  │                                                    ├─► Postgres request + outbox
  │                                                    └─► email adapter + delivery evidence
  └─ telemetry beacon ─────────────► telemetry handler ─► private aggregate counter

staff browser
  └─ /admin/** ─► proxy session refresh ─► server authorization
                                           ├─► validated read models ─► Postgres
                                           ├─► Server Action ─► workflow command ─► atomic RPC
                                           └─► GitHub service ─► GitHub App API
```

| System | Role |
| --- | --- |
| Supabase Postgres | Appointment-request queue, workflow state, staff profiles, audit, throttling, and aggregate analytics |
| Supabase Auth | Staff identity and cookie sessions; hosted SMTP handles Auth recovery |
| Resend | Adapter behind the application-owned, text-only email interface |
| GitHub App (`wgi-portal`) | Live repository-maintainer reads and mutations from server-only code |
| Vercel | Application runtime and deployment platform; the portal does not call its API |

Application deploys and database promotions are separate. Merging `main` deploys the
application. A committed migration reaches Production only through a separate, explicit
decision.

## Source tree

A directory names the responsibility of the code inside it. A folder that starts with `_` is a
Next.js private folder: it holds implementation and never becomes a URL. A folder in parentheses
groups routes without adding to the path. Every other folder under `src/app` is part of a URL.

### Directory map

```text
westchase-gi/
├── src/                        application source
│   ├── proxy.ts                locale redirect, legacy-query scrubbing, admin session refresh
│   ├── app/                    routes
│   │   ├── [locale]/           patient website, five languages
│   │   ├── review/             public review hub, the target of the printed QR code
│   │   ├── admin/              staff portal (expanded below)
│   │   ├── api/                HTTP interfaces
│   │   └── globals.css · robots.ts · sitemap.ts
│   ├── components/
│   │   ├── patient/            patient-website components
│   │   │   ├── navigation/     header, footer, language chooser
│   │   │   ├── appointment/    the appointment request form
│   │   │   ├── locations/      office cards, hours, maps
│   │   │   ├── physicians/     physician profile card viewer
│   │   │   ├── content/        articles, prep instructions, documents, print button
│   │   │   └── JsonLd · NoticeBanner · TestimonialRail
│   │   ├── ui/                 brand recipes, used by both products
│   │   ├── patterns/           brand compositions two or more surfaces share
│   │   └── icons/              icon components
│   ├── lib/                    application logic and infrastructure (expanded below)
│   └── assets/                 font files
├── public/                     public static assets
├── private/                    protected artifacts: the approved review-flyer files
├── supabase/                   migrations and seed data (retired rollbacks in Git history)
├── test/unit/                  isolated tests, no database
├── test/db/                    read-only tests against the Preview Branch or a local cluster
├── scripts/                    operational and verification commands
├── tools/                      development tooling
├── design-system/              concise design guides indexed by DESIGN.md
├── ui-reference/               on-demand visual baseline catalog (PNGs gitignored)
└── docs/                       compliance, initiative, and migration records
```

The staff portal:

```text
src/app/admin/
├── layout.tsx · portal-workbench.css
├── error.tsx · unavailable/    the page for an outage, when access could not be checked
├── login/ · forgot-password/ · set-password/ · auth/     signed-out and account-setup routes
├── _auth/                      the card those screens share, and the Auth Server Actions
└── (portal)/                   signed-in routes; layout.tsx requires a session
    ├── _shell/                 everything around a workspace
    │   ├── navigation/         sidebar, mobile bar, Settings panes
    │   ├── onboarding/         first-sign-in tours
    │   ├── releases/           release announcement and its engagement actions
    │   ├── feedback/           save toasts and the one current result on a page
    │   └── portal-page-header.tsx · wgi-paints.css
    ├── _shared/                helpers several workspaces use, owned by none of them
    │   ├── calendar/           practice-local dates, weeks, and display names
    │   ├── dialogs/            opening focus and the Tab wrap of the native <dialog>s
    │   ├── output/             guard for a control that hands a file to the browser
    │   └── records/            the open record's address, ?request= and ?patient=
    ├── (home)/                 /admin — the front desk's working list
    │   ├── _dashboard/         assembles the page: workbench, list, sheet, dialogs
    │   ├── _worklist/          the table, a row, and the card that detaches from it
    │   ├── _filters/           filter bar, suggestions, filter editing, empty state
    │   └── home.css            styles for Home and for the request surfaces it introduced
    ├── requests/               one appointment request, wherever it is opened
    │   ├── _queue/             reads requests and turns them into display lines
    │   ├── _record/            the full record: sheet, frame, sections, history
    │   ├── _workflow/          the record card; contact, booking-handoff, close, and note actions
    │   ├── _booking/           availability and booking from a record
    │   ├── _presentation/      request badges, glyphs, formatting, sheet and collapsible parts
    │   ├── new/                adding a request for a caller (a dialog, not a route)
    │   └── print/              /admin/requests/print; _selection/ chooses what to print
    ├── schedule/               /admin/schedule — the calendar
    │   ├── _navigation/        Day/Week/Month switch, toolbar, shortcuts, minute clock
    │   ├── _month/ · _week/    those two views
    │   ├── _day/               the Day view and dragging; hours/ is its Hours sheet
    │   ├── _grid/              grid calculations Day and Week share
    │   ├── _appointments/      appointment cards and the Schedule's Server Actions
    │   ├── _search/            finding a person and opening what was found
    │   └── _records/           a patient's record and a request's record, opened here
    ├── settings/               /admin/settings
    │   ├── providers/ · locations/ · appointment-types/     scheduling configuration
    │   ├── staff/ · notifications/                          accounts and recipients
    │   ├── software/           repository maintainers and website custody
    │   ├── _shared/            editor sheet, settings command hook, failure copy
    │   ├── _actions/           the Server Actions every pane saves through
    │   └── mutations/          the same administration operations over HTTP
    ├── audit/                  /admin/audit — Activity
    │   └── _activity/ · _technical/ · _releases/
    ├── review-flyers/          /admin/review-flyers
    │   ├── _cards/ · _downloads/ · _printing/
    │   └── assets/[filename]/ · zip/[key]/                  protected file routes
    ├── help/                   /admin/help
    └── registry/               permanent redirect to settings/software
```

Application logic:

```text
src/lib/
├── portal/                     staff-portal and intake logic, grouped by business responsibility
│   ├── requests/               appointment requests
│   │   ├── intake/             validate, throttle, store, notify; one-time receipts
│   │   ├── worklist/           the paged queue read and the attention order
│   │   ├── workflow/           states, commands, transition policy, history read
│   │   ├── record/             the whole record, for the sheet and the printed page
│   │   ├── filters/            filter definitions and their URL form
│   │   ├── printing/           print selection and the audited packet
│   │   └── business-time.ts    practice-local time for request timestamps
│   ├── patients/               registry commands, reads, and registering a requester
│   ├── scheduling/             appointments, availability, hours, scheduling configuration
│   ├── clinical/               clinical notes and document references
│   ├── billing/                the patient ledger
│   ├── activity/               the activity read and the audit writer
│   ├── administration/         staff accounts and notification recipients
│   ├── website/                GitHub maintainer access and website custody facts
│   ├── releases/ · onboarding/ · help/     announcement, tour, and Help content and state
│   ├── auth/                   sessions, requireRole, staff names, dev sign-in gate
│   ├── email/                  the email interface and its Resend adapter
│   ├── infrastructure/         server clients, the private command route, client address
│   ├── contracts.ts            vocabulary several features share: intake, staff, auth, audit
│   └── rows.ts                 row shapes several features share
├── patient-site/               patient-website content and rules
│   ├── localization/           locale guard, dictionaries, remembered language
│   ├── content/                blog, education, and procedure-prep articles
│   └── documents · metadata · providers · resources · services · testimonials
├── telemetry/                  event contract, browser reporter, transport, server.ts
├── reviews/                    flyer manifest, flyer lookup, archive builder
├── fonts/                      patient-site and portal font loaders
├── db/                         the direct Postgres client and generated schema
└── site.ts · json.ts · motion.ts · utils.ts     facts and helpers both products use
```

### Where a module goes

1. Code one route uses lives in that route's folder, in the private folder named for its job.
2. Request code that Home and Schedule both use lives in `requests/`, never in either workspace.
   Scheduling code that Day and Week both use lives in `schedule/_grid/` or
   `schedule/_appointments/`.
3. A helper with no feature of its own that several workspaces use goes in `_shared/`. Something
   the frame around every workspace needs goes in `_shell/`.
4. Business rules, database access, and calls to other systems go in `src/lib/portal/<feature>/`.
   A route folder holds the screen and the Server Action that connects it to the service.
5. A component both products use follows the tiers in
   [components-and-overlays.md](design-system/components-and-overlays.md#component-tiers--adoption).

Files under `src/lib/portal/` follow one naming convention. A feature has only the files it needs.

| File | Holds |
| --- | --- |
| `contracts.ts` | Accepted inputs, outputs, types, and validation schemas; safe to import in the browser |
| `commands.ts` | Operations that change durable state |
| `reads.ts` | Reads, and the assembly of what they return |
| `service.ts` | One entry point that dispatches a feature's operations to their database functions |
| `rows.ts` | Decoding of database results |
| `http.ts` | Mapping from outcomes to HTTP statuses |
| `machine.ts` | The pure decision about which transition is legal |

Under `src/app`, `actions.ts` and `*-actions.ts` are Server Actions.

Imports use `./` inside a folder and `@/` everywhere else; `../` is a lint error. Import the
module that defines a thing: there are no barrel files that re-export a directory.

### Modules that serve more than one owner

These modules cross a boundary on purpose. Check every consumer before changing one.

| Module | Lives with | Also used by |
| --- | --- | --- |
| `(home)/home.css` | Home | The record, record card, booking controls, and print sheet under `requests/` wear classes only this file defines, and none of them imports it. The route that shows them must: Home does, and so do the Schedule layout, Day, and Week |
| `schedule/_week/schedule-week.css` | Week view | `schedule/_day/schedule-day.tsx` imports it before its own stylesheet, because Day opens the same appointment card |
| `settings/settings.css` | Settings | Each of the six pane pages imports it: providers, locations, appointment types, staff, notifications, and software. The Settings layout does not, so a new pane must |
| `(home)/_worklist/panel-lane.ts` | Home's detaching card | `requests/_record/full-record-sheet-geometry.ts`, so the sheet leaves room for the card |
| `(home)/_filters/` | Home's filter bar | `requests/print/_selection/print-sheet-body.tsx`, which filters the same lines |
| `requests/_presentation/format.ts` | Request presentation | Activity's page, sentences, and release history, for status labels and received times; the Schedule's appointment cards and search, for phone numbers |
| `requests/_record/sheet-coexistence.ts` | The record sheet | Home's row, lane, and card detaching, which share its dismissal rules |
| `schedule/_appointments/week-actions.ts` | Schedule appointments | Every Schedule area. It carries appointment commands, availability, people search, and the patient record read, and serves Day as well as Week |
| `settings/_shared/settings-model.ts`, `settings/providers/providers-model.ts` | Settings | The Schedule's Hours sheet, search, and patient record, for shared labels and hours arithmetic |
| `_shared/calendar/week-calendar.ts` | Shared calendar | Schedule, Settings, and Activity. Its name predates the other two |
| `review-flyers/_cards/flyer-files.ts` | Flyer cards | Downloads and printing, for a file's address |
| `src/lib/portal/contracts.ts` | Portal root | Intake, staff, Auth, and audit code, and the patient form |

## Features and their owners

`P/` stands for `src/app/admin/(portal)/` and `L/` for `src/lib/portal/` in the tables from here
to [Interfaces](#interfaces).

### Responsibilities

| Feature | Owns | Screen and actions | Application logic | Durable state |
| --- | --- | --- | --- | --- |
| Patient website | Pages, copy, documents, languages | `src/app/[locale]/`, `src/components/patient/` | `src/lib/patient-site/`, `src/lib/site.ts` | None; content is in source |
| Website intake | Accepting a request from the public form | `src/components/patient/appointment/AppointmentForm.tsx`, `src/app/api/requests/` | `L/requests/intake/` | `requests`, `request_events`, `notification_outbox` |
| Request worklist | Which requests need attention, in what order | `P/(home)/`, `P/requests/_queue/` | `L/requests/worklist/`, `L/requests/filters/` | `requests` |
| Request record | One request in full, and its history | `P/requests/_record/` | `L/requests/record/`, `L/requests/workflow/reads.ts` | `requests`, `request_transitions`, `request_events` |
| Request workflow | Contact attempts, follow-ups, handoffs, closing | `P/requests/_workflow/` | `L/requests/workflow/` | `requests`, `request_transitions`, `request_command_receipts` |
| Staff-added requests | A request taken over the phone or at the desk | `P/requests/new/` | `L/contracts.ts` (fields); the action calls its database function directly | `requests`, `staff_request_receipts` |
| Request printing | The audited packet | `P/requests/print/` | `L/requests/printing/` | Reads only, plus one `audit_log` row |
| Patients | Lasting identity, demographics, request links | `P/schedule/_search/`, `P/schedule/_records/` | `L/patients/` | `patients`, `patient_request_links`, `patient_revisions`, `patient_command_receipts` |
| Appointments | Booking, moving, cancelling, visit status | `P/schedule/`, `P/requests/_booking/` | `L/scheduling/` | `appointments`, `scheduling_changes`, `scheduling_command_receipts` |
| Scheduling configuration | Providers, offices, visit types, hours, time off | `P/settings/{providers,locations,appointment-types}/`, `P/schedule/_day/hours/` | `L/scheduling/` | `scheduling_providers`, `scheduling_locations`, `appointment_types`, `provider_hours`, `provider_time_exceptions` |
| Clinical records | Notes, document references, signing | Read-only lists in `P/schedule/_records/patient-record-sheet.tsx` | `L/clinical/` | `patient_clinical_records`, `patient_clinical_revisions`, `clinical_signers`, `clinical_command_receipts` |
| Billing | Charges, payments, refunds, balances | No screen yet; `POST /api/admin/billing` only | `L/billing/` | `patient_billing_accounts`, `patient_billing_entries`, `patient_billing_receipts` |
| Administration | Staff accounts and notification recipients | `P/settings/{staff,notifications}/` | `L/administration/` | Supabase Auth, `staff_profiles`, `notification_recipients` |
| Website administration | Repository maintainers, custody facts | `P/settings/software/` | `L/website/` | GitHub; attempts are in `audit_log` |
| Activity | Who did what | `P/audit/` | `L/activity/` | `audit_log` |
| Review flyers | Approved flyers, printing, downloads | `P/review-flyers/` | `src/lib/reviews/` | `private/review-flyers/` |
| Review hub | The page the printed master QR code opens | `src/app/review/` | `src/lib/site.ts`, from `src/lib/reviews/review-targets.json` | None; destinations are in source |
| Shell | Navigation, tours, announcements, feedback | `P/_shell/`, `P/layout.tsx`, `P/help/` | `L/onboarding/`, `L/releases/`, `L/help/` | `portal_release_states`, `staff_tours` |
| Staff sign-in | Identity, sessions, passwords | `src/app/admin/_auth/` and the Auth routes | `L/auth/` | Supabase Auth, `staff_profiles` |
| Patient-site telemetry | Anonymous counts | `src/app/[locale]/layout.tsx` | `src/lib/telemetry/` | `private.analytics_daily` |

### Staff workspaces and their services

| Workspace | Reads on load | Changes state through |
| --- | --- | --- |
| Home, `/admin` | `P/requests/_queue/queue.ts` → `L/requests/worklist/service.ts`; staff names from `L/auth/staff-identity.ts` | Record card: `P/requests/_workflow/workflow-actions.ts` → `L/requests/workflow/`. Booking: `P/requests/_booking/booking-actions.ts` → `L/patients/register.ts`, `L/scheduling/service.ts`. Add request: `P/requests/new/actions.ts` |
| Full-record sheet, on Home | `P/requests/_record/record-actions.ts` → `L/requests/record/reads.ts` | Nothing; it reads beside the record card |
| Schedule, `/admin/schedule` | `L/scheduling/service.ts` for the view being shown | `P/schedule/_appointments/week-actions.ts` → `L/scheduling/service.ts`; hours: `P/schedule/_day/hours/day-hours-actions.ts` → the same service |
| Records opened on the Schedule | `week-actions.ts` → `L/patients/reads.ts`, `L/clinical/service.ts`, `P/requests/_queue/` | The same record card and booking actions as Home; notes: `P/requests/_workflow/actions.ts` |
| Settings: providers, locations, appointment types | `readSchedulingSettings` in `L/scheduling/service.ts` | `P/settings/_shared/use-settings-command.ts` → `P/settings/_actions/schedule-actions.ts` → `L/scheduling/service.ts` |
| Settings: staff, notifications | `staff_profiles` and `notification_recipients`, read by the page | `P/settings/_actions/actions.ts` → `L/administration/management.ts` |
| Settings: software | `L/website/maintainers.ts`, `L/website/website-custody.ts` | `P/settings/_actions/actions.ts` → `L/website/maintainers.ts` → GitHub |
| Activity, `/admin/audit` | `L/activity/activity.ts`, `L/releases/release-engagement.ts` | Nothing |
| Print requests | `L/requests/printing/request-print.ts` | One audit row, before anything prints |
| Review flyers | `src/lib/reviews/review-flyers.ts` | Nothing |
| Help | `L/help/`, `L/onboarding/tours.ts` | Replaying a tour: `P/_shell/onboarding/tour-actions.ts` |

### How the business entities relate

```text
Appointment request ──── may be linked to one ───► Patient
        │                                             │
        │ may be the source of                        ├─► Appointments       many
        └────────────► Appointment                    ├─► Clinical records   optional; may cite an appointment
                                                      └─► Billing ledger     optional; may cite an appointment
```

| Entity | What it is | Owner |
| --- | --- | --- |
| Appointment request | Someone asking for an appointment: contact attempts, follow-up, notes, outcome | `L/requests/` |
| Patient | A lasting identity, with demographics and request links | `L/patients/` |
| Appointment | A reserved visit with a provider, office, and time | `L/scheduling/` |
| Clinical record | A note or document reference, with revisions and a signature | `L/clinical/` |
| Billing entry | A charge, payment, adjustment, refund, or reversal on a patient's ledger | `L/billing/` |
| Staff member | A person who can sign in, and their role | `L/auth/`, `L/administration/` |
| Audit record | Evidence of a staff operation, without patient text | `L/activity/` |

- A request needs no patient. A request belongs to at most one patient; a patient can have several
  requests.
- A patient needs no request, appointment, clinical record, or bill.
- An appointment always belongs to one patient. Its source request is optional and must be linked
  to that same patient.
- Clinical records and billing entries belong to a patient. Any appointment they cite must be that
  patient's.
- **A booking handoff is not an appointment.** `confirmBookingHandoff` records on the request that
  a visit was booked, with the time staff entered. `bookFromCard` reserves a slot, creates the
  appointment, and marks the request Booked in one transaction.
- Each entity has its own lifetime. Deleting an expired request removes its links and leaves the
  patient, appointments, clinical records, and ledger in place
  ([Patient-request data lifecycle](#patient-request-data-lifecycle)).

## Interfaces

Staff screens change state through Server Actions. The `/api/admin/**` interfaces expose the same
services to an active, onboarded staff session over private same-origin JSON; no screen in this
repository calls them today. An interface existing does not mean a control for it does.

`L/infrastructure/command-route.ts` builds every `POST /api/admin/**` handler: the same-origin
check, `requireRole`, the body limit, contract validation, and the private response headers.
`P/settings/mutations/route.ts` stays separate because its answers differ: `{ ok, error }` text,
`201` for a created row, `415` for a body that is not JSON, and `500` for an unexpected error.

### HTTP interfaces

| Interface | Handler | Delegates to | Caller |
| --- | --- | --- | --- |
| `POST /api/requests` | `src/app/api/requests/route.ts` | `L/requests/intake/intake.ts` | The appointment form |
| `POST /api/requests/form` | `src/app/api/requests/form/route.ts` | `L/requests/intake/intake.ts`, then a `303` to the receipt page | The same form without JavaScript |
| `POST /api/telemetry` | `src/app/api/telemetry/route.ts` | `src/lib/telemetry/server.ts` | The patient-site reporter |
| `GET /api/health` | `src/app/api/health/route.ts` | Nothing | Liveness checks |
| `GET /api/preview-environment` | `src/app/api/preview-environment/route.ts` | `L/infrastructure/server.ts` | CI, to confirm which database a Preview uses |
| `POST /api/admin/request-worklist` | `src/app/api/admin/request-worklist/route.ts` | `L/requests/worklist/service.ts` | Staff session |
| `POST /api/admin/patients` | `src/app/api/admin/patients/route.ts` | `L/patients/commands.ts` | Staff session |
| `GET /api/admin/patients/[id]` | `src/app/api/admin/patients/[id]/route.ts` | `L/patients/reads.ts` | Staff session |
| `POST /api/admin/patients/search` | `src/app/api/admin/patients/search/route.ts` | `L/patients/reads.ts` | Staff session |
| `POST /api/admin/scheduling` | `src/app/api/admin/scheduling/route.ts` | `L/scheduling/service.ts` | Staff session |
| `POST /api/admin/clinical` | `src/app/api/admin/clinical/route.ts` | `L/clinical/service.ts` | Staff session |
| `POST /api/admin/billing` | `src/app/api/admin/billing/route.ts` | `L/billing/service.ts` | Staff session |
| `GET /admin/auth/callback` | `src/app/admin/auth/callback/route.ts` | `L/auth/auth.ts` | Supabase Auth's PKCE return; invite and recovery links open `/admin/auth/confirm` |
| `POST /admin/settings/mutations` | `P/settings/mutations/route.ts` | `L/administration/management.ts`, `L/website/maintainers.ts`; each mutation requires an administrator | Staff session; the authorization specs use it |
| `GET /admin/review-flyers/assets/[filename]` | `P/review-flyers/assets/[filename]/route.ts` | `src/lib/reviews/review-flyers.ts` | Flyer previews, printing, single-file downloads |
| `GET /admin/review-flyers/zip/[key]` | `P/review-flyers/zip/[key]/route.ts` | `src/lib/reviews/store-zip.ts` | A flyer's "All three, as one .zip" |

### Server Actions

Every action that touches protected data calls `requireRole` before it reads or writes. The
database function rechecks the actor, version, and retry key wherever a command can conflict.

| File | Actions | Called from | Reaches |
| --- | --- | --- | --- |
| `src/app/admin/_auth/actions.ts` | `loginAction`, `logoutAction`, `requestPasswordResetAction`, `confirmAuthLinkAction`, `setPasswordAction`, `recoverPasswordAction` | The Auth screens; the portal layout, to sign out | Supabase Auth, `portal_complete_staff_onboarding`, `portal_record_staff_password_reset` |
| `P/requests/_workflow/workflow-actions.ts` | `recordContactAttempt`, `recordContactAndClose`, `confirmBookingHandoff`, `closeRequest` | The record card, through `use-record-commit.ts` | `L/requests/workflow/commands.ts` → `portal_execute_request_command` |
| `P/requests/_workflow/actions.ts` | `addRequestNote` | The note composer on the Schedule's patient and request records | `portal_add_request_note` |
| `P/requests/_booking/booking-actions.ts` | `readCardMonth`, `bookFromCard` | The booking calendar, on Home and on the Schedule | `L/scheduling/service.ts` → `portal_schedule_month_availability`, `portal_execute_appointment_command` |
| `P/requests/_record/record-actions.ts` | `readFullRecord` | The full-record sheet and the print preview | `L/requests/record/reads.ts` |
| `P/requests/new/actions.ts` | `createStaffRequest` | The Add request dialog | `portal_create_staff_request` |
| `P/schedule/_appointments/week-actions.ts` | `readWeekAppointment`, `weekAppointmentCommand`, `undoAppointmentChange`, `readRescheduleTimes`, `canPlaceAppointment` | Appointment cards and Day dragging | `L/scheduling/service.ts` → `portal_read_appointment`, `portal_execute_appointment_command`, `portal_available_appointment_slots`, `portal_can_place_appointment` |
| the same file | `readOpenTimeTypes`, `readOpenTimeFit`, `searchWeekPatients`, `bookOpenTime` | The card on an open time | `L/scheduling/service.ts`, `L/patients/reads.ts` |
| the same file | `findSchedulePeople`, `readWeekRecordLine`, `readSchedulePatient` | Search and the records it opens | `L/patients/reads.ts` → `portal_find_people`, `portal_read_patient`; `L/clinical/service.ts` |
| the same file | `rememberWeekProvider` | The Week view's provider choice | `portal_remember_week_provider` |
| `P/schedule/_day/hours/day-hours-actions.ts` | `readDayHoursFor`, `setDayHours`, `undoDayHours` | The Day view's Hours sheet | `L/scheduling/service.ts` → `portal_day_hours`, `portal_set_provider_day_hours`, `portal_undo_provider_day_hours` |
| `P/settings/_actions/schedule-actions.ts` | `applySettingsCommand` (administrators) | Providers, locations, and appointment types, through `use-settings-command.ts` | `L/scheduling/service.ts` → `portal_save_scheduling_settings`, `portal_set_booking_interval` |
| `P/settings/_actions/actions.ts` | `addNotificationRecipient`, `toggleNotificationRecipient`, `updateRecipientLabel`, `removeNotificationRecipient`, `sendTestNotification`, `inviteStaff`, `resendStaffInvite`, `deactivateStaff`, `changeStaffRole` (administrators) | Settings: notifications and staff | `L/administration/management.ts` |
| the same file | `inviteMaintainer`, `cancelMaintainerInvite`, `revokeMaintainer` (administrators) | Settings: software | `L/website/maintainers.ts` → GitHub |
| `P/audit/_activity/activity-actions.ts` | `readActivityPage` | The Activity feed as it scrolls | `L/activity/activity.ts` → `portal_read_activity` |
| `P/_shell/onboarding/tour-actions.ts` | `startTourAction`, `endTourAction` | The tour, and Help | `portal_set_staff_tour` |
| `P/_shell/releases/release-briefing-actions.ts` | `openPortalReleaseAction`, `acknowledgePortalReleaseAction`, `hidePortalReleaseAction`, `recordPortalReleaseGuideOpenAction`, `recordPortalReleaseDismissAction` | The release announcement | `L/releases/release-briefing.ts` → `portal_*_staff_release*` |

## Assembly and request execution

### Build-time assembly

- `next.config.ts` owns legacy redirects and includes protected review-flyer files in the relevant
  server function bundle. Configured redirects run before `src/proxy.ts`.
- `src/app/[locale]/layout.tsx` fixes the patient route set through `generateStaticParams` and
  `dynamicParams = false`. It installs the patient shell, metadata base, structured data,
  language handling, notice, and patient-site telemetry.
- `src/lib/patient-site/localization/dictionaries/en.ts` defines the dictionary type.
  `src/lib/patient-site/localization/i18n.ts` requires ES, VI, KO, and AR to satisfy the same shape,
  so missing patient copy fails the build.
- `src/app/admin/layout.tsx`, `src/app/[locale]/layout.tsx`, and `src/app/review/layout.tsx` are
  separate root layouts. The portal and review hub do not inherit patient chrome.
- Database structure is not assembled by the Next.js build. Timestamped migrations under
  `supabase/migrations/` define schema lineage and are deployed separately.

### Request dispatch

`src/proxy.ts` is a narrow front door, not a global application layer. Its explicit matcher covers
the root locale redirect, legacy patient-query scrubbing on contact and appointment routes, and
the `/admin` subtree.

It performs three jobs:

1. `/` chooses `wgi-locale`, then `Accept-Language`, then English. The `307` response is
   non-cacheable and varies on language and cookie.
2. Legacy patient-bearing query parameters are removed with a `301` before a page or third-party
   resource can load them.
3. Admin requests refresh Supabase cookies and receive an optimistic session gate. Public Auth
   entry routes and protected flyer assets have explicit exceptions.

All other routing belongs to the App Router. React Server Components are the default. Client
components own browser interaction, not durable business state. Route handlers validate their
own input even when the browser and proxy have already checked it.

## Main execution paths

### From a control to its durable state

Six paths cover most of the application. Each starts at something visible and ends at the rows it
changes. `P/` is `src/app/admin/(portal)/` and `L/` is `src/lib/portal/`; the sections after this
one hold the contracts and guarantees behind each path.

**A patient sends the appointment form.**

```text
src/components/patient/appointment/AppointmentForm.tsx
  └─ POST /api/requests                              src/app/api/requests/route.ts
      └─ processIntake()                             L/requests/intake/intake.ts
          ├─ portal_check_intake_rate_limit          throttle
          ├─ portal_create_request_with_outbox  ───► requests, request_events, notification_outbox
          └─ createAppointmentNotificationEvents()   L/requests/intake/intake-notification.ts ─► email
```

Without JavaScript the form posts to `/api/requests/form`, which calls the same `processIntake`
and answers with a one-time receipt. The new request appears on Home at its next read.

**Staff open Home.**

```text
/admin                                               P/(home)/page.tsx, after requireRole
  ├─ fetchAttentiveOpenRows()                        P/requests/_queue/queue.ts
  │   ├─ readRequestWorklist()                       L/requests/worklist/service.ts
  │   │   └─ portal_read_request_worklist  ◄──────── requests
  │   └─ orderQueueRows()                            L/requests/worklist/queue-attention.ts
  ├─ fetchClosedRows()                               the recent closed window, read separately
  └─ lineFor()                                       P/requests/_queue/home-line-for.ts
      └─ HomeWorkbench ─► HomeDashboard ─► LineList ─► LineRow
```

A link to a request outside both windows is read by itself through `fetchWorkedRow`. A failed
read shows as a failure, never as an empty list.

**Staff record a contact attempt and press Save.**

```text
RecordCard                                           P/requests/_workflow/record-card.tsx
  └─ useRecordCommit()                               P/requests/_workflow/use-record-commit.ts
      └─ saveCardCommand()                           P/requests/_workflow/record-card-save.ts
          └─ recordContactAttempt()                  P/requests/_workflow/workflow-actions.ts, requireRole
              └─ executeRequestCommand()             L/requests/workflow/commands.ts, looks for a saved receipt
                  ├─ resolveRequestCommand()         L/requests/workflow/command-intent.ts
                  ├─ decide()                        L/requests/workflow/machine.ts
                  └─ portal_execute_request_command ► requests, request_transitions, request_events,
                                                      audit_log, request_command_receipts
```

No call, Booked by hand, and Not actionable take the same path through `recordContactAndClose`,
`confirmBookingHandoff`, and `closeRequest`.

**Staff book an appointment from a record.**

```text
BookingStrip / booking calendar                      P/requests/_booking/, on Home and on the Schedule
  ├─ useCardMonth() ─► readCardMonth()               portal_schedule_month_availability
  └─ useCardBooking() ─► bookFromCard()              P/requests/_booking/booking-actions.ts, requireRole
      ├─ patientForRequest()                         L/patients/register.ts, when no patient is known
      │   └─ portal_execute_patient_command  ──────► patients, patient_request_links
      └─ executeSchedulingOperation()                L/scheduling/service.ts
          └─ portal_execute_appointment_command  ──► appointments, scheduling_changes, audit_log,
                                                      scheduling_command_receipts, and the source request
```

Registering the requester and booking are two commands. If the booking is refused, the patient
stays registered and linked, and trying again books that patient. Booking another visit for a
known patient takes the same path with no source request. Booking an open time on the grid uses
`bookOpenTime` in `P/schedule/_appointments/week-actions.ts` and the same service.

**Staff look up a patient on the Schedule.**

```text
Schedule search                                      P/schedule/_search/schedule-search.tsx
  └─ findSchedulePeople()                            P/schedule/_appointments/week-actions.ts, requireRole
      └─ findPeople() ─► portal_find_people          L/patients/reads.ts
          │
          ├─ a patient ─► PatientRecordSheet         P/schedule/_records/patient-record-sheet.tsx
          │    └─ readSchedulePatient()
          │        ├─ portal_read_patient            demographics, visits, linked requests
          │        ├─ portal_list_patient_clinical_records     notes, then document references
          │        └─ fetchWorkedRow()               the latest linked request, as a Home line
          │
          └─ a request only ─► RequestRecordSheet    P/schedule/_records/request-record-sheet.tsx
               └─ readWeekRecordLine()               the line Home would show, with the same RecordCard
```

`P/schedule/_search/schedule-people.tsx` holds the open record in the address as `?patient=` or
`?request=`, so reload and Back work. The search text never enters the address.

**An administrator changes a setting.**

```text
Providers · Locations · Appointment types            P/settings/{providers,locations,appointment-types}/
  └─ useSettingsCommand()                            P/settings/_shared/use-settings-command.ts
      └─ applySettingsCommand()                      P/settings/_actions/schedule-actions.ts, administrators
          └─ executeSchedulingSettingsCommand()      L/scheduling/service.ts
              └─ portal_save_scheduling_settings ──► scheduling_providers, scheduling_locations,
                                                      appointment_types, provider_hours, …

Staff · Notifications                                P/settings/{staff,notifications}/
  └─ inviteStaff(), addNotificationRecipient(), …    P/settings/_actions/actions.ts, administrators
      └─ inviteStaffMutation(), …                    L/administration/management.ts
          └────────────────────────────────────────► Supabase Auth, staff_profiles,
                                                      notification_recipients, audit_log

Software                                             P/settings/software/
  └─ inviteMaintainer(), …                           P/settings/_actions/actions.ts, administrators
      └─ inviteMaintainerMutation(), …               L/website/maintainers.ts
          └─ runMaintainerOperation()                L/website/maintainer-operation.ts
              ├─ pending, then resolved  ──────────► audit_log
              └─ GitHub App API  ──────────────────► GitHub
```

### Localized patient reads

A route under `src/app/[locale]/` validates its locale, loads the typed dictionary, and combines
it with source-owned facts from `src/lib/site.ts` or content from `src/lib/patient-site/`. Patient
pages do not read their copy from Postgres. Metadata helpers, sitemap generation, legacy redirects,
and page links share the canonical apex origin from `src/lib/site.ts`.

The patient layout reports only allowlisted, aggregate telemetry. `/admin` and `/review` live
outside that layout and do not report patient-site events.

### Patient appointment intake

Both browser paths enter the same service, `src/lib/portal/requests/intake/intake.ts`:

```text
AppointmentForm.tsx ─► POST /api/requests ─────────┐
native form ─────────► POST /api/requests/form ────┴─► processIntake()
```

`processIntake` runs the workflow in this order:

1. A filled honeypot returns a success-shaped decoy without writing a request.
2. `requestInputSchema` validates the wire payload. Database constraints enforce field limits
   again.
3. A domain-separated HMAC of the edge-supplied client address enters the shared Postgres rate
   limiter. Raw and reversibly hashed addresses are never stored.
4. `portal_create_request_with_outbox` atomically writes the durable request and the intended
   notification recipients.
5. Only after the RPC succeeds may the application return success.
6. The application attempts PHI-free notification delivery through the email interface, records
   one outcome per recipient, and updates the outbox. Delivery failure never removes or downgrades
   the accepted queue record.
7. The no-JavaScript path issues a one-time receipt, then returns `303` to a localized receipt
   page. The URL contains only an opaque token; its hash lives in `request_events`.

`public.requests` remains authoritative even when email delivery is ambiguous or fails.

### Portal identity, authorization, and reads

The proxy refreshes the Supabase session, but every protected page, handler, and Server Action
authorizes again through `requireRole` in `src/lib/portal/auth/auth.ts`.

`requireRole` verifies the cookie-bound Auth user, then reads `public.staff_profiles` with the
server-only service client. The profile supplies active state and role. User-editable Auth
metadata is not an authorization source.

When Auth or that read gives no answer, `requireRole` throws `PortalUnavailableError`
(`src/lib/portal/auth/availability.ts`) instead of treating staff as signed out. It fails closed:
nothing is read, run, or shown. Pages answer with `src/app/admin/error.tsx`, private handlers with
503, and the proxy refuses in the same way when it cannot check the session itself.

Supabase reads go through `src/lib/portal/infrastructure/bounded-reads.ts`: one retry after 150 ms,
and a deadline of 4 s for the two authorization reads and 10 s for page data. Writes pass through
it untouched, because a write that timed out may still have happened.

Portal pages read Postgres on the server. Boundary modules decode provider rows before the UI
branches on them. Read models such as `fetchRequestWorkSurface` combine current request state,
append-only transitions, notes, notification evidence, and Undo eligibility into one UI-facing
result. A failed read stays distinct from an empty queue or empty history.

Request worklists use `portal_read_request_worklist`. It returns a bounded page, exact status
counts, and matching Previous/Next neighbors from one database snapshot. Search is a literal,
case-insensitive match against name, phone, and email. Status, attention group, location, and
received-time filters apply before paging; equal sort times use the request ID as a stable tie
breaker. Index-backed reads select the latest request activity and latest named actor directly,
so long audit histories do not truncate either value.

`/api/admin/request-worklist` exposes the same read to active onboarded staff through private,
uncached, same-origin POST requests. Home loads the entire open set through bounded 200-row
reads because its filters operate on already-loaded rows; its closed tail is a 60-row working
window. A frontend that adds server paging can use the same API without changing ordering rules.

### Appointment-request commands

The staff workflow has a read side and a command side:

```text
L/requests/workflow/contracts.ts ─► legal controls rendered by the UI

Server Action
  └─► requireRole()
      └─► workflow/commands.ts                         durable retry lookup
          └─► resolve the staff's date choice           one operation clock
              └─► workflow/machine.ts decide()          pure policy
                  └─► portal_execute_request_command    atomic database boundary
```

The pure decision function owns legal state transitions. The command shell binds each request,
expected version, idempotency key, and payload fingerprint. The RPC locks the current row,
rechecks version and command semantics, updates the request, appends immutable transition
evidence, writes any note and audit effects, and stores the replayable result as one transaction.
Successful actions revalidate the affected portal routes.
Date choices are fingerprinted before resolution. A retry after midnight or after an explicit
date passes replays its original stored result instead of choosing a new date or rejecting a
save that already succeeded.

The database Undo command appends a compensating transition and restores a saved coherent
snapshot only when the target is still the latest eligible transition. It never deletes history.
No portal surface issues a request Undo; history still renders past Undo events.

Read `src/lib/portal/requests/workflow/contracts.ts` and `machine.ts` before changing states,
commands, queue ordering, history, Undo, staff-facing labels, or workflow controls.

Contact completion uses the explicit `recordContactAndClose` Server Action. It accepts a request
ID, expected version, idempotency key, contact result (`reached`, `voicemail`, or `no_answer`),
and an optional note. It is legal from New and Contacted. The database saves the contact fact,
closes the request with `no_further_contact`, clears its callback, and appends history, audit,
and a replay receipt in one transaction. It increments the request version once.

`No call` is this explicit completion intent. A missing callback on `recordContactAttempt`
remains invalid; it never implicitly closes a request. A changed save against a stale version
is rejected. Concurrent copies of the same save return the same durable receipt after taking
the request lock. The completion reason is not available through ordinary close or legacy
classification commands, since those commands do not record the required contact fact.

### Staff-authored appointment intake

The Add request dialog (`requests/new/staff-request-form.tsx`), opened from Home and from the
Schedule's search, uses the patient field contract but has a separate atomic write path.
`portal_create_staff_request` binds an opaque idempotency key to the actor and payload, then writes
the request, staff-origin creation event, metadata-only audit row, and receipt together. Exact
retries return the original request. Reusing the key with different details conflicts without
mutation.

This path does not create notification outbox work because staff already created the queue record.
It does not create a separate Patient or Appointment entity.

### Patient registry

`public.patients` gives a patient a stable identity independent of an intake request. A name is
required; birth date, phone, and email are optional. Registration never requires an appointment,
clinical entry, or bill. The existing intake paths continue to create requests independently.

`POST /api/admin/patients` accepts the strict command contract in
`src/lib/portal/patients/contracts.ts`. Active, onboarded staff can register patients, update
demographics, and explicitly link or unlink a request. Only administrators can archive or restore
a patient. Archiving preserves history and blocks demographic edits and new request links.
An update sends the complete demographic fields; omitted optional fields become null.

The command RPC locks the staff profile, replay key, request when present, and patient in that
order. It verifies the actor, expected patient version, and request ownership before changing
anything. Each accepted command appends one protected revision, one metadata-only audit, and one
durable replay receipt. The server fingerprints normalized intent with the workflow HMAC key.
Exact retries return the saved result; changed intent conflicts. A request belongs to at most one
patient. Staff must explicitly unlink it before choosing a different patient. Registration never
automatically merges identities or changes the intake's submitted details.

`POST /api/admin/patients/search` keeps identifying search terms and name cursors out of URLs.
The database filters and pages by name and ID with a complete match count. `GET
/api/admin/patients/:id` returns the patient, up to 50 revisions, and up to 50 linked requests,
with totals and separate continuation cursors. All patient responses are private and uncached.
Browser database roles cannot read these tables or execute their RPCs directly.

Intake cleanup removes its link without deleting the patient or revision history. It does not
increment the patient's version. The request lifecycle scheduler does not delete registered
patients; a patient retention policy and any destructive cleanup require a separate contract.

### Patient billing

`POST /api/admin/billing` exposes the strict contract in `src/lib/portal/billing/contracts.ts`.
It records charges and payments already handled by the practice, in integer USD cents. It does
not process payments or store card credentials. A patient can be registered, linked to an intake
request, and scheduled without a billing account. Reading a patient with no ledger returns a zero
balance, version zero, and empty history without creating records.

Every ledger entry belongs to one patient. Optional appointment links and references to earlier
entries use composite foreign keys containing that patient ID, so a charge, refund, or correction
cannot attach to another patient's record. Staff can record charges and payments; refunds,
signed adjustments, and reversals require an active, onboarded administrator. An archived
patient's balance can still be settled.

Billing commands serialize on the patient account and require its current version, independent
of patient and appointment versions. A successful command appends one entry, updates the balance,
writes metadata-only audit history, and saves an actor-bound HMAC retry receipt in one transaction.
The API never edits or deletes a recorded entry. A reversal appends the opposite amount and names
the original entry. A payment can only be refunded up to its unrefunded amount; its outstanding
refunds must be corrected before the payment itself can be reversed. Current staff authority is
checked again when a prior command is retried.

Reads return the balance and up to 100 entries, newest account version first, with a cursor for
older entries and an exact total. Responses use `no-store`; patient identifiers, descriptions,
and filters stay in the private request body. Anonymous and signed-in browser database roles
have no access to the tables or RPCs. The intake cleanup scheduler does not remove billing
records. The retired migration rollback in Git history refused a ledger containing recorded entries. Frontend billing
controls compose this API; payment processing, insurance claims, imported balances, and billing
retention require their own contracts.

### Optional clinical records

`POST /api/admin/clinical` exposes `src/lib/portal/clinical/contracts.ts` to active, onboarded
staff through same-origin JSON requests and private, uncached responses. A registered patient
can have no clinical records. A record permanently belongs to its patient; an optional appointment
and any amended record must belong to that same patient. Intake cleanup never deletes clinical
records, their corrections, or their protected history.

The module stores notes and external document references. A reference names the source system,
its document identifier, and an optional supplied SHA-256 value. It does not fetch an arbitrary
URL, provide public document access, or establish that a source document has been copied or
verified. Document access and import/reconciliation require their own verified contracts.

An author edits a draft using its current version. Only an explicitly enabled clinical signer
can sign their own draft. Administrator access does not imply signing authority; administrators
assign or revoke that permission for an active, onboarded staff member. The command records the
assignment and serializes signing against permission changes.

Signing preserves the content, author, and signature. Corrections create a new draft amendment
whose source version and patient remain fixed. Only one non-erroneous direct amendment can exist
for a record; subsequent amendments follow the signed correction. Entering a record in error
retains its content and prior signature with an explicit reason. Authors may correct their own
drafts; signed records require the author's signing permission or an administrator's explicit
entered-in-error action. No API deletes a clinical record or erases a revision.

Each command commits its record or permission change, history, minimized audit evidence, and
actor-bound HMAC retry receipt together. Stale versions are rejected. Database triggers preserve
patient ownership and signed content even if another server writer bypasses the command API.
Patient lists return up to 100 summaries without note text. Detail history pages contain up to
20 revisions to bound large clinical-text responses, with a cursor for all older revisions.
Browser database roles cannot read or write the clinical tables or execute their RPCs. The
retired rollback in Git history refused populated records or signer permissions. Clinical retention, source-document
custody, practice adoption, and Production rollout remain explicit operational decisions.

### Appointment scheduling

`POST /api/admin/scheduling` exposes the staff scheduling contract in
`src/lib/portal/scheduling/contracts.ts`. Administrators maintain scheduling providers, locations,
appointment types, recurring hours, and dated exceptions. These records are independent of the
approved provider biographies and location copy on the patient website. No hours or providers
are inferred from public content.

Active, onboarded staff can book, reschedule, cancel, check in, complete, or mark an appointment
as a no-show. Each appointment permanently belongs to one registered patient. Clinical and billing
records are optional. A source request must already be linked to that patient; removing the intake
link preserves the appointment. A new booking with a source request also requires its reviewed
version. The command reserves the appointment and marks the request Booked in one transaction.
Existing historical source associations keep their prior behavior; the migration does not infer
missing appointments or rewrite legacy requests.

For a coordinated booking, rescheduling updates both appointment times and request versions.
Cancellation requires an explicit Call again day and returns the request to Contacted at 8 a.m.
practice time. Undo restores both records only while the paired request change remains current.
The appointment read returns the current request version and the corresponding change evidence.
Arrival and visit outcomes leave the completed intake handoff intact. Intake cleanup removes
source links without deleting an appointment or restoring an expired request through Undo.

The request command entry point preserves existing retries and rejects separate workflow changes
that would split an active coordinated appointment. Deferred database constraints also enforce
Booked state and matching appointment time at transaction end, covering older server writers.
Request and appointment changes lock the request before the patient and appointment. Rejected
request transitions, reservation conflicts, and audit failures roll back the entire operation.

Appointment types supply duration and provider preparation time. Each booking saves those values;
later type edits leave existing reservations unchanged. Rescheduling keeps the saved values unless
staff explicitly select a type and its current version. The database rejects provider overlaps
across locations, including preparation time, and patient overlaps across providers. Cancelled
appointments release capacity. Completed and no-show appointments retain their historical slots.

Recurring hours use America/New_York. One-off availability can extend those hours; an overlapping
unavailable exception takes precedence. The entire provider reservation must fit an available
window. Provider edits cannot invalidate future scheduled or checked-in appointments. Bookings
serialize with schedule edits and with the patient's other bookings; database exclusion constraints
provide a final conflict check. The server accepts absolute local dates and minute times, rejecting
missing or repeated daylight-saving times. A new booking or reschedule must start in the future.

The availability action returns every matching start for one day, using a selected 5, 10, 15, 30,
or 60-minute display interval. It applies hours, exceptions, buffers, provider reservations, and
the selected patient's appointments. A rescheduling query can exclude the appointment being moved
and preserve its duration. Availability is a read at a stated time; saving checks it again.

Commands bind the live staff identity, expected record version, and a durable retry receipt.
Each accepted command writes one protected change and one audit containing metadata only. Undo
compensates the latest appointment command within 15 minutes and rechecks any reservation it
restores. Check-in requires the appointment's practice date; completion requires check-in;
no-show requires the start time to have passed. Failed commands leave no partial history or receipt.

Catalogs, calendar ranges, patient appointment lists, and history have complete counts and
continuation cursors. Calendar ranges are limited to 93 days; a patient history can span all dates.
Calendar filtering uses interval overlap, including appointments that begin before the visible
range. Requests and responses remain private and uncached. Browser database roles have no direct
access. The request cleanup scheduler does not delete appointments or scheduling configuration;
their retention and any production promotion require separate decisions.

## State and persistence

### Sources of truth

| Concern | Source of truth | Main access path |
| --- | --- | --- |
| Patient copy and practice facts | Dictionaries, `site.ts`, providers, documents, and content modules | Static/RSC reads |
| Review destinations and approved flyer bytes | `review-targets.json` and `private/review-flyers/` | Manifest helpers and protected asset route |
| Staff identity | Supabase Auth | Cookie-bound Supabase server client |
| Staff authorization | `public.staff_profiles` | `auth.ts` through the service client |
| Appointment requests | `public.requests` | Server-only reads and atomic RPCs |
| Patient identity and request ownership | `public.patients`, `public.patient_request_links` | Protected patient API and atomic commands |
| Patient revisions and replay results | `public.patient_revisions`, `public.patient_command_receipts` | Patient command and read RPCs |
| Appointment ownership and reservations | `public.appointments` | Protected scheduling API and atomic commands |
| Provider availability and appointment types | `public.scheduling_providers`, `public.scheduling_locations`, `public.provider_hours`, `public.provider_time_exceptions`, `public.appointment_types` | Administrator scheduling commands and staff availability reads |
| Scheduling history and replay results | `public.scheduling_changes`, `public.scheduling_command_receipts` | Scheduling command and read RPCs |
| Clinical records, revisions, and signing permissions | `public.patient_clinical_records`, `public.patient_clinical_revisions`, `public.clinical_signers`, `public.clinical_command_receipts` | Protected clinical API and atomic commands |
| Patient balances and permanent billing entries | `public.patient_billing_accounts`, `public.patient_billing_entries`, `public.patient_billing_receipts` | Protected billing API and atomic commands |
| Workflow history | `public.request_transitions` | Workflow command and read modules |
| Notes, receipts, and notification evidence | `public.request_events` | Intake, request-note, and read modules |
| Intended notification delivery | `public.notification_outbox` | Intake RPC and delivery updates |
| Staff-intake idempotency | `public.staff_request_receipts` | `portal_create_staff_request` |
| Workflow-command idempotency | `public.request_command_receipts` | `executeRequestCommand` and its RPC |
| Notification destinations | `public.notification_recipients` | Management services and atomic RPCs |
| Portal release engagement | `public.portal_release_states` | Release briefing and engagement modules |
| Staff and external-operation audit | `public.audit_log` | Atomic RPCs and the audit service |
| Shared request throttles | `private.intake_rate_limits` | Database rate-limit RPC |
| Patient-site aggregates | `private.analytics_daily` | Telemetry RPC and privileged rollup query |
| Repository maintainer state | GitHub | Live GitHub App reads; never mirrored into Postgres |

Browser storage contains preferences and interaction state only. The locale cookie selects a
language, local storage remembers notice dismissal, and Supabase cookies carry the Auth session.
None is authoritative business state.

### Atomicity and uncertain external outcomes

Operations that would become misleading if partly applied use one Postgres RPC. This includes
intake, staff-authored intake, workflow commands, patient, scheduling, clinical, and billing
commands, recipient changes, release engagement, legal holds, and deletion.

A staff-account change spans Supabase Auth and `staff_profiles`, which one transaction cannot cover.
`src/lib/portal/administration/management.ts` undoes the earlier step when a later one fails.

GitHub cannot participate in a Postgres transaction. A maintainer mutation therefore writes a
`pending` audit row before the provider call, then resolves it as `succeeded`, `failed`, or
`unconfirmed`. An unclear provider result remains unclear and leaves evidence for an operator.

The print packet follows the same honesty rule at a different boundary. It is read-only: the
route (`src/app/admin/(portal)/requests/print/page.tsx`) prepares either every request in the
chosen statuses or exactly the chosen request ids (`ids` wins over `status`) through
`src/lib/portal/requests/printing/request-print.ts`. That reads full records in one batched pass
(`fetchFullRecords` and `fetchFullRecordsByStoredStatus` in
`src/lib/portal/requests/record/reads.ts`): requests, then their transitions and events by request
id, in chunks of 100 ids and pages checked against an exact count, so the Data API's row cap
cannot truncate a record. The server re-checks every record against the choice, orders them oldest
first (`created_at`, then `id`), and fails the whole packet when a read fails or a chosen id is
missing. It then writes one audit row (`requests.print_new`: `row_count`, `status_filter` or null
for chosen ids, and `request_ids` in print order) before any patient detail renders; a failed
audit write shows the failure page instead of the packet. Opening or cancelling the browser print
dialog causes no database mutation. The live queue remains authoritative after the snapshot.

### Schema evolution

Migrations are forward-only and timestamped in `supabase/migrations/`. Schema changes follow
expand-and-contract discipline: when old and new application versions can overlap, add backward-compatible
schema changes first, deploy the application, and contract later in a follow-up migration. Recovery
relies on forward corrective migrations plus verified database backups/point-in-time recovery (owner-preserving,
so `SECURITY DEFINER` ownership such as `audit_retention` on `private.portal_delete_expired_audits`
stays intact). The former `supabase/rollbacks/` scripts were retired in W5-02 after a local
PostgreSQL 17 backup-and-restore rehearsal; all 43 historical files remain recoverable in Git
history. Cloud RDS backups and PITR arrive in INIT-1 step 3.

Preview Branch procedure, seed commands, verification, and Production promotion live in
[`CONTRIBUTING.md`](CONTRIBUTING.md#supabase-preview-branch-workflow).

## Trust boundaries

- **Five locales move together.** `en.ts` defines the patient dictionary type. Patient-facing
  copy changes land in EN, ES, VI, KO, and AR; localized content uses the same paired shape.
- **The proxy is not authorization.** It refreshes sessions and rejects obvious unauthenticated
  requests. Every protected interface still calls `requireRole`.
- **An unanswered check is a refusal.** An outage of Auth or the database never grants access and is
  never reported as a sign-out.
- **Authorization is server-owned.** `staff_profiles` is the source of role and active state.
  Never authorize from user-editable metadata.
- **RLS is closed to clients.** Application tables have no anonymous access and no authenticated
  writes. Privileged data access stays in server-only service-role code.
- **Patient data stays inside protected portal records.** Patient fields never enter notification
  emails, URLs, logs, audit metadata, analytics, GitHub, or provider diagnostics.
- **Success follows durable persistence.** Intake and portal actions never present a saved state
  before the database confirms it. Failure and unknown remain distinct.
- **Staff work is accountable.** Staff-initiated state changes write metadata-only audit evidence.
  Patient text belongs to protected request, patient, clinical, or billing records and their
  history, not `audit_log`.
- **Secrets remain server-only.** Only the Supabase URL and publishable key may use
  `NEXT_PUBLIC_*`. Service-role, email, workflow-HMAC, GitHub App, and operator credentials must
  not reach client modules.
- **Every HTTP boundary validates.** Route handlers, Server Actions, provider responses, and
  database results are untrusted until decoded by their owning contract.

[`.env.example`](.env.example) is the exact variable inventory. GitHub App credentials are
Production-only so mutable Preview code never receives Repository Administration access.

## Behavior-owning subsystems

### Staff authentication

Supabase Auth owns identity and SSR cookies. `staff_profiles` owns portal access. Public Auth entry
routes are limited to login, forgot-password, confirmation, and callback. `/admin/set-password`
requires both a verified active staff session and a signed, short-lived invite or recovery marker.

Invite and recovery links are single-use and unavailable to deactivated staff. Bearer values stay
in the URL fragment until the confirmation page parses and removes them. Password change,
metadata-only audit, and fresh-session failures remain distinct so the UI never claims an
unchanged password after Auth committed it.

Hosted SMTP, templates, redirect allowlists, expiry, cooldown, site URL, and public-signup policy
are Supabase project configuration. Preview and Production are configured and verified
separately; the operator checklist lives in
[`CONTRIBUTING.md`](CONTRIBUTING.md#shipping-to-production).

### Email

`src/lib/portal/email/email.ts` defines one provider-neutral, text-only application interface.
`email-provider.ts` adapts it to Resend. New-request pings, recipient confirmation, and staff setup
use this interface. Supabase Auth recovery uses hosted SMTP instead.

Application sends use bounded deadlines, stable idempotency keys, normalized outcomes, and logs
that exclude recipients, content, bearer links, provider errors, message IDs, and idempotency
keys. `accepted` means the provider returned a message ID, not that an inbox received the message.
The queue remains authoritative.

### Patient-site telemetry

`POST /api/telemetry` accepts only allowlisted event, route template, locale, and device class
values. It shares the database throttle with intake under a separate HMAC domain, then atomically
increments `private.analytics_daily`. The payload has no free text, raw URL, patient field, client
timestamp, or visitor identity. Counts are directional aggregates, not a forensic event log.

### Protected review artifacts

Approved review-flyer binaries stay under `private/review-flyers/`.
`src/lib/reviews/review-targets.json` is the destination, filename, and hash manifest. Authenticated
asset routes serve the bytes after their own authorization: one file at a time, or one flyer's PDF,
SVG and PNG as a stored .zip built on request from the same files, so no archive is kept. Do not move
the files to `public/` or regenerate an approved PDF as a routine edit.

## Patient-request data lifecycle

Website submissions create temporary intake records. Registered patients, appointments, and
optional clinical and billing records have separate lifecycles; the intake scheduler never
deletes them. Clinic adoption of those records as its authoritative system is a separate
operational and cutover decision. Names, contact details, patient-supplied reasons, and staff
notes remain sensitive even though the public form asks patients not to submit medical details.

| Data | Retention rule |
| --- | --- |
| Legitimately open request | No automatic deletion |
| Closed without an appointment (`unconverted`) | 180 days after classified closure |
| Booked request (`converted`) | One year after both the booking confirmation and the scheduled appointment time; unknown appointment times stay protected |
| Request notes and notification or receipt events | Follow the parent request |
| Receipt-token hash | One hour; the receipt is valid for 15 minutes |
| Expired throttle buckets | Next hourly lifecycle run |
| Audit rows | Six years unless a legal hold protects the related request |

- Closing requires an explicit front-desk outcome. Reopening clears the outcome and its clock.
  Pre-policy closed rows remain unclassified and cannot be deleted automatically until staff
  classify them; migrations never guess.
- Legal holds block scheduled and exceptional deletion. Exceptional early deletion requires a
  non-PHI authorization reference from the privacy or records custodian, refuses held requests,
  writes minimized audit evidence, and deletes the request with its child evidence.
- Audit metadata may contain identifiers, staff identity, state changes, closure outcomes,
  authorization references, and counts. It must not contain patient names, contact details,
  intake text, or appointment-request notes.
- The application keeps no duplicate patient-data archive.
- Backups are recovery copies, not archives. Lifecycle scheduling remains off until privacy,
  custody, security, test, Preview, and approval gates are complete.

## External interfaces

### GitHub App

The Website surface reads repository custody and maintainer state live from GitHub. The
clinic-owned GitHub App has Repository Administration read/write and Metadata read, with no
webhook. Server code mints short-lived installation tokens pinned to the numeric owner and
repository IDs. It exposes only read, invite, cancel-invitation, and revoke operations.

Never reintroduce a database-backed software registry, substitute a personal access token, call
GitHub from a client module, or log JWTs, tokens, or environment values. A code rollback is not a
privilege rollback: granted repository access survives until the owner changes it.

### Hosting and linked services

Vercel serves the apex canonical site and deploys the application from `main`. The portal displays
hosting custody as a static fact and never manages Vercel or DNS. Registrar, account ownership,
access, and handoff status belong in `README.md`.

Hushforms and healow are external patient links, not application interfaces. Review destinations
come from `review-targets.json`; map embeds send no referrer. Unverified patient-service URLs do
not ship.

## Proof map

Tests pin the main contracts:

| Contract | Primary proof |
| --- | --- |
| Dictionary parity and static route assembly | Typecheck / `npm run build` |
| Portal domain logic, DB helpers, verifier boundaries | `npm run test:unit` (`test/unit/`) |
| Activity reads, RPC calls, session role and grants, pooler TLS, error scrubbing | `npm run test:db` (`test/db/`) |
| Schema, grants, RLS, RPC definitions, and Preview write probes | `scripts/verify-schema.mjs` (read-only on Production; sign-in and write probes run on Preview only) |
| Drizzle vs PostgREST RPC parity | `npm run db:parity` (`scripts/verify-drizzle-parity.mjs`) |
| Destructive-test isolation from Production | `scripts/target-guard.ts` |
| Fixture-script isolation from Production, Auth admin calls, and fictional-data marks | `scripts/fixtures/`, proved by `test/unit/scripts/fixtures.test.ts` |
| One declaration per contract vocabulary; product files an agent can load whole | `anti-slop/no-contract-vocabulary-redeclaration` (oxlint) |
| Review-flyer destination and byte integrity | `scripts/verify-review-flyers.mjs` |
| Markdown link and anchor integrity | `npm run docs:check` (`scripts/check-docs-links.mjs`) |

The exact command set and change-type check matrix live in
[`CONTRIBUTING.md`](CONTRIBUTING.md#verification).

## Common starting points

Start from the owner of the behavior, then follow its imports toward the route and its calls toward
the adapter or database. The matching change-type check matrix is
[`CONTRIBUTING.md`](CONTRIBUTING.md#by-change-type). `P/` is `src/app/admin/(portal)/` and `L/` is
`src/lib/portal/`.

### Patient website

| To change | Open first | Then |
| --- | --- | --- |
| Wording on a page | `src/lib/patient-site/localization/dictionaries/en.ts` | The other four languages; the build fails until they match |
| Practice facts, office hours, phone numbers | `src/lib/site.ts` | `src/lib/patient-site/providers.ts`, `services.ts`, `resources.ts`, `testimonials.ts` beside it |
| A page's layout | The route under `src/app/[locale]/` | `src/components/patient/`, `src/components/patterns/` |
| Articles, prep instructions, documents | `src/lib/patient-site/content/` | `src/lib/patient-site/documents.ts`, `src/app/sitemap.ts` |
| Language detection or the chooser | `src/proxy.ts` | `src/lib/patient-site/localization/locale-preference.ts`, `src/components/patient/navigation/LanguageChooser.tsx` |
| SEO, canonical URLs, redirects | `src/lib/patient-site/metadata.ts` | `src/lib/site.ts`, `src/app/sitemap.ts`, `src/app/robots.ts`, `next.config.ts` |
| Telemetry | `src/lib/telemetry/telemetry.ts` | `telemetry-client.ts`, `telemetry-transport.ts`, `server.ts`, then the analytics database function |

### Appointment requests

| To change | Open first | Then |
| --- | --- | --- |
| Intake fields or persistence | `L/contracts.ts` | `AppointmentForm.tsx`, both handlers under `src/app/api/requests/`, `L/requests/intake/intake.ts`, `intake-notification.ts`, the owning database function |
| States, commands, or what a status is called | `L/requests/workflow/contracts.ts` | `machine.ts`, `commands.ts`, `P/requests/_workflow/workflow-actions.ts`, `portal_execute_request_command` |
| The record card's questions and Save | `P/requests/_workflow/record-card-model.ts` | `record-card.tsx`, `use-record-commit.ts`, `record-card-save.ts` |
| Queue order and attention groups | `L/requests/worklist/queue-attention.ts` | `P/requests/_queue/queue.ts`, `portal_read_request_worklist` |
| What a line says | `P/requests/_queue/home-line-for.ts` | `P/requests/_queue/home-line.ts`, `P/requests/_presentation/format.ts` |
| Home's list, rows, or detached card | `P/(home)/_worklist/` | `P/(home)/_dashboard/home-dashboard.tsx` |
| Filters | `L/requests/filters/index.ts` | `P/(home)/_filters/`, which the print sheet also uses |
| The full-record sheet or its history | `P/requests/_record/record-sections.ts`, `request-history.ts` | `full-record-sheet.tsx`, `L/requests/record/reads.ts`; the printed page renders the same sections |
| Booking from a record | `P/requests/_booking/use-record-booking.ts` | `booking-actions.ts`, `L/patients/register.ts`, `L/scheduling/service.ts` |
| Adding a request | `P/requests/new/staff-request-form.tsx` | `P/requests/new/actions.ts`, `portal_create_staff_request` |
| Printing requests | `L/requests/printing/request-print.ts` | `P/requests/print/page.tsx`, `P/requests/print/_selection/` |

### Schedule, patients, and records

| To change | Open first | Then |
| --- | --- | --- |
| Booking rules, availability, appointment commands | `L/scheduling/contracts.ts` | `L/scheduling/service.ts`, the owning database function |
| What Day and Week draw | `P/schedule/_grid/schedule-week-model.ts` | `P/schedule/_day/`, `P/schedule/_week/`, `L/scheduling/grid-contracts.ts` |
| The Month view | `P/schedule/_month/schedule-model.ts` | `schedule-month.tsx`, `L/scheduling/read-contracts.ts` |
| Appointment cards, reschedule, cancel, Undo | `P/schedule/_appointments/week-card-model.ts` | `week-appointment-card.tsx`, `week-actions.ts` |
| Dragging an appointment | `P/schedule/_day/day-drag-model.ts` | `day-drag.tsx`, `canPlaceAppointment` in `week-actions.ts` |
| Hours for one day | `P/schedule/_day/hours/day-hours-model.ts` | `day-hours-actions.ts`, `L/scheduling/day-hours-contracts.ts` |
| Keyboard shortcuts | `L/help/schedule-shortcut-list.ts` | `P/schedule/_navigation/schedule-shortcuts.tsx`; Help prints the same list |
| Finding people | `P/schedule/_search/schedule-search-model.ts` | `schedule-search.tsx`, `schedule-people.tsx`, `L/patients/reads.ts` |
| A patient's record | `P/schedule/_records/patient-record-model.ts` | `patient-record-sheet.tsx`, `readSchedulePatient` in `week-actions.ts` |
| Patient identity, demographics, linking | `L/patients/contracts.ts` | `L/patients/commands.ts`, `src/app/api/admin/patients/` |
| Clinical notes and document references | `L/clinical/contracts.ts` | `L/clinical/service.ts`, `src/app/api/admin/clinical/route.ts` |
| The billing ledger | `L/billing/contracts.ts` | `L/billing/service.ts`, `src/app/api/admin/billing/route.ts` |

### Administration and the rest of the portal

| To change | Open first | Then |
| --- | --- | --- |
| Providers, offices, visit types, weekly hours | `L/scheduling/settings-contracts.ts` | `P/settings/_shared/use-settings-command.ts`, the pane under `P/settings/` |
| Staff accounts and notification recipients | `L/administration/management.ts` | `P/settings/_actions/actions.ts`, `P/settings/staff/`, `P/settings/notifications/` |
| Repository maintainers | `L/website/maintainers.ts` | `integrations.ts`, `maintainer-operation.ts`, `P/settings/software/` |
| Sign-in, sessions, authorization | `L/auth/auth.ts` | `L/infrastructure/server.ts`, `src/proxy.ts`, `src/app/admin/_auth/actions.ts`, `staff_profiles` |
| Navigation and the page frame | `P/layout.tsx` | `P/_shell/navigation/` |
| Tours | `L/onboarding/tours.ts` | `P/_shell/onboarding/`, `P/help/page.tsx` |
| The release announcement | `L/releases/release-briefing-content.ts` | `P/_shell/releases/` |
| Activity sentences and filters | `P/audit/_activity/audit-sentences.ts`, `L/activity/activity-contracts.ts` | `L/activity/activity.ts` (the read, scoped by role), `P/audit/_activity/activity-model.ts` |
| The administrator's Technical record | `P/audit/_technical/technical-record-rows.ts` | `P/audit/page.tsx` |
| Review flyers | `src/lib/reviews/review-targets.json` | `src/lib/reviews/review-flyers.ts`, `P/review-flyers/`, `private/review-flyers/`, `scripts/verify-review-flyers.mjs` |
| Email | `L/requests/intake/intake-notification.ts` or `L/administration/management-email.ts` for the words | `L/email/email.ts` for the interface, `L/email/email-provider.ts` for the adapter |

### Across both products

- **A new portal page or mutation:** the route under `src/app/admin/`, `requireRole` at the
  protected interface, a Server Action in the owning private folder, the matching `src/lib/portal/`
  service (`contracts.ts` defines its public input/output contract), and an atomic database function
  when records must agree.
- **A table, column, RLS policy, database function, or fixture:** a forward-compatible timestamped
  migration, `scripts/verify-schema.mjs`, seed files when fixtures change, and every reader
  or writer of the changed interface.
- **JSON boundary decoding:** `src/lib/json.ts` owns the `Json` value type and the Zod helpers
  used before route or portal code branches on untrusted data.
- **Design and shared UI:** `DESIGN.md`, `src/app/globals.css`, `src/components/ui/`,
  `src/components/patterns/`, `src/lib/fonts/`, and the affected `ui-reference/` capture surfaces
  (generated on demand).
- **CI and dependency automation:** `.github/workflows/`,
  `.github/scripts/dependency-automation.cjs`, and `.github/scripts/production-verification.cjs`;
  each executable policy and its regression test change together.
- **Lint and format:** `.oxlintrc.json` and `.oxfmtrc.json`.
