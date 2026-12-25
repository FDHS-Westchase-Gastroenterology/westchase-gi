# Architecture: Westchase GI

This document explains how the repository is put together, what runs during a request, where
state lives, and which files own each behavior. It is for maintainers who need a correct map
before changing code. Someone new to the repository should be able to start at a control on a
screen and follow it here to the database row it changes.

For setup, verification, pull requests, and release procedure, use
[`CONTRIBUTING.md`](CONTRIBUTING.md). Hard agent rules live in [`AGENTS.md`](AGENTS.md), and custody
facts in [`README.md`](README.md).

This file records intended design. Executable contracts show current behavior. If they disagree,
treat the disagreement as a defect and fix both in the same change. Neither source is
automatically right.

Find your way around:

- [System in one page](#system-in-one-page) names the surfaces, layers, and external systems.
- [Source tree](#source-tree) is the directory map, the rule for which layer may import which, and
  the place for a new module.
- [Domains](#domains) says what each business responsibility owns, what it may import, and how the
  business entities relate.
- [Screens and parts](#screens-and-parts) says what stands behind each staff screen.
- [Interfaces](#interfaces) lists every HTTP interface and Server Action.
- [Common starting points](#common-starting-points) maps a change to the file to open first.

Understand how it runs:

- [Assembly and request execution](#assembly-and-request-execution) explains build-time assembly
  and request dispatch.
- [Main execution paths](#main-execution-paths) follows patient reads, intake, and staff work.
- [State and persistence](#state-and-persistence) identifies each source of truth.
- [Trust boundaries](#trust-boundaries) collects the rules that may not be weakened.
- [Behavior-owning subsystems](#behavior-owning-subsystems) covers the database client, Auth, email,
  telemetry, and protected artifacts.
- [Proof map](#proof-map) shows where the architecture is tested.

**Paths in tables and diagrams are relative to `src/`** unless they start at another top-level
folder such as `scripts/` or `supabase/`.

## System in one page

One Next.js 16 App Router application runs on Vercel. It carries two products in one deployment:
the patient website and the staff portal. A third root route tree supports the public review hub.

| Surface | Route | Runtime |
| --- | --- | --- |
| Patient website | `/{en,es,vi,ko,ar}/**` | Static-first React Server Components, five typed locales, Arabic RTL |
| Staff portal | `/admin/**` | Dynamic React Server Components, Server Actions, route handlers, Supabase Auth |
| Review hub | `/review` | Public, locale-less, stable target for the printed master QR |
| HTTP interfaces | `/api/**` and selected route handlers | Intake, telemetry, Preview attestation, Auth callbacks, and protected flyer assets |

The code is layered, and each layer has one job:

```text
app                 web addresses: which screen answers, and who may open it
  │
  ├─ site           the patient website and the review hub
  └─ portal/screens one folder per staff screen
       │
     portal/parts   interface more than one screen uses: the record card, booking, filters
       │
     domains        business rules, Server Actions, and the database functions behind them
       │
     platform       the database client, sessions, email, time: no business rules
                                                    design: the visual system, used by every
                                                    interface layer
```

The request topology is:

```text
patient browser
  ├─ localized page ───────────────► typed dictionaries and content modules
  ├─ appointment form ─────────────► route handler ─► requests domain
  │                                                    ├─► Postgres request + outbox
  │                                                    └─► email adapter + delivery evidence
  └─ telemetry beacon ─────────────► route handler ─► telemetry domain ─► aggregate counter

staff browser
  └─ /admin/** ─► proxy session refresh ─► page ─► requireRole
                                           ├─► domain read ─► call() ─► Postgres
                                           ├─► Server Action ─► requireRole ─► domain command
                                           │                                   └─► atomic RPC
                                           └─► website domain ─► GitHub App API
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

A directory names the responsibility of the code inside it. Under `src/app` every folder is part of
a URL, except a folder in parentheses, which groups routes without adding to the path. Nothing but
the files Next.js gives a meaning to lives there.

### Directory map

```text
westchase-gi/
├── src/
│   ├── app/                    web addresses only: page, layout, route, loading, error
│   │   ├── [locale]/           patient website, five languages
│   │   ├── review/             public review hub, the target of the printed QR code
│   │   ├── admin/              staff portal; (portal)/ holds the signed-in routes
│   │   ├── api/                HTTP interfaces
│   │   └── globals.css · robots.ts · sitemap.ts
│   ├── site/                   patient website
│   │   ├── components/         navigation, appointment form, locations, physicians, articles
│   │   ├── content/            blog, education, prep articles, documents, services, metadata
│   │   ├── localization/       dictionaries, 404 copy, locale fonts, locale guard, remembered language
│   │   ├── telemetry/          the browser's side of anonymous counts
│   │   └── review-hub/         the page behind the printed QR code
│   ├── portal/
│   │   ├── screens/            home · schedule · settings · activity · help · flyers · sign-in
│   │   └── parts/              shell · request-record · booking · request-filters ·
│   │                           add-request · print-requests
│   ├── domains/                requests · patients · scheduling · booking · clinical · billing ·
│   │                           staff · notifications · website · releases · activity ·
│   │                           telemetry · practice
│   ├── platform/               database · session · email · http · time · text · json.ts
│   ├── design/                 ui recipes, icons, fonts (one module per non-Latin script), motion, dialog focus
│   └── proxy.ts                locale redirect, legacy-query scrubbing, admin session refresh
├── public/                     public static assets
├── private/                    protected artifacts: the approved review-flyer files
├── supabase/                   migrations and seed data (retired rollbacks in Git history)
├── test/unit/                  isolated tests, no database
├── test/db/                    read-only tests against the Preview Branch or a local cluster
├── scripts/                    operational and verification commands
├── tools/                      development tooling, including the lint rules
└── ui-reference/               on-demand visual baseline catalog (PNGs gitignored)
```

### Which layer may import which

Imports run one way. A module may import from its own layer or a later one, never an earlier one:

```text
app ──► site | portal/screens ──► portal/parts ──► domains ──► platform
```

| Layer | May import | Notes |
| --- | --- | --- |
| `app` | Everything below it | A page authorizes, reads, and hands the result to a screen |
| `site`, `portal/screens` | `portal/parts`, `domains`, `platform`, `design` | A screen never imports another screen |
| `portal/parts` | `domains`, `platform`, `design` | From other parts, only what the table below allows |
| `domains` | `platform` | From other domains, only what [Domains](#domains) allows |
| `platform` | Nothing above it | Knows no business rule |
| `design` | None of these layers | Colors, recipes, icons, and motion only |
| `proxy.ts` | `domains`, `platform` | Reads the locale list and the intake field names |

| Part | May import |
| --- | --- |
| `request-record` | `booking`, `request-filters` |
| `print-requests` | `request-record`, `request-filters`, `shell` |
| `shell`, `booking`, `request-filters`, `add-request` | No other part |

Five more rules keep the layers honest:

- **The database has one door.** Only `domains/*/server/` and `platform/session/` import
  `platform/database/`. Only `platform/` and `proxy.ts` import `@supabase/*`.
- **Server files say so.** Every file in `domains/*/server/` starts with `import "server-only";`, so
  pulling one into the browser fails the build.
- **Domains have no interface.** Neither `domains` nor `platform` holds a `.tsx` file or
  `"use client"`.
- **Server Actions live in domains.** `"use server"` appears nowhere else.
- **Every file has a layer.** A new top-level folder under `src/` is refused.

`anti-slop/architecture-boundaries` in `tools/oxlint/` enforces all of this on every kind of import,
type-only ones included. Its tables for layers, parts, and domains are the policy. A new dependency
is an edit there and here, reviewed together.

### Where a module goes

1. **Something one screen shows** goes in `portal/screens/<screen>/`, in the folder named for its
   job.
2. **Interface two screens show** goes in `portal/parts/<part>/`, never in either screen.
   `portal/parts/shell/` holds what surrounds every screen.
3. **A rule, a read, a write, or a call to another system** goes in the domain that owns the data.
4. **An operation that needs two domains** goes in the one the tables already let import the other.
   Booking from a request, for example, has its own domain because it needs patients and scheduling.
5. **A helper that knows nothing about the practice** goes in `platform/`; if it draws something, in
   `design/`.
6. **A new address** is a `page.tsx` or `route.ts` in `app/` and nothing more.

Each domain has the same shape, and only the files it needs:

| File | Holds |
| --- | --- |
| `contract.ts` or `contract/` | Accepted inputs, outputs, types, validation schemas, and pure decisions; safe to import in the browser |
| `actions.ts` or `*-actions.ts` | Server Actions: `requireRole` first, then the server functions, then revalidation. Signing in is the exception, because no one is signed in yet |
| `server/` | One exported function per operation: `(actor, input)` in, a typed outcome out |
| `server/rows.ts` or `server/*-rows.ts` | Schemas that decode what the database returned |

Imports use `./` inside a folder and `@/` everywhere else; `../` is a lint error. Import the
module that defines a thing: there are no barrel files that re-export a directory.

### Stylesheets

A component imports the stylesheet for the classes it wears, so a screen never depends on another
one having loaded. When two files style one element, the owner's selector carries the higher
specificity, and load order never decides.

| Stylesheet | Styles | Loaded by |
| --- | --- | --- |
| `app/globals.css` | Brand tokens, motion, base elements, the reduced-motion reset | The three root layouts |
| `portal/parts/shell/portal-workbench.css` | The portal's frame, forms, and glass dialogs | `app/admin/layout.tsx` |
| `portal/parts/shell/interaction-states.css`, `wgi-paints.css` | Focus, press, and selection states; the shared `--wgi-*` paints | `app/admin/(portal)/layout.tsx` |
| `portal/parts/shell/header-commands.css` | The command buttons in a screen's header | Home, the Schedule's search, and the print sheet |
| `portal/parts/{request-record,booking,request-filters,print-requests}/*.css` | Each part's own classes | The part's components, and screens that wear those classes |
| `portal/screens/**/*.css` | One screen | That screen |

## Domains

Each domain owns one responsibility and the rows behind it. The import column is the whole list:
anything missing from it is refused.

| Domain | Owns | May import | Durable state |
| --- | --- | --- | --- |
| `practice` | Facts about the practice: offices, hours, providers, languages, review destinations | — | None; facts are in source |
| `activity` | What staff did: the audit writer and the Activity read | — | `audit_log`; the view `portal_activity_entries` decides which changes the log shows |
| `clinical` | Clinical notes, document references, signing | — | `patient_clinical_records`, `patient_clinical_revisions`, `clinical_signers`, `clinical_command_receipts` |
| `billing` | Charges, payments, refunds, balances | — | `patient_billing_accounts`, `patient_billing_entries`, `patient_billing_receipts` |
| `releases` | The release announcement and who has seen it | — | `portal_release_states` |
| `telemetry` | Anonymous patient-site counts | `practice` | `private.analytics_daily` |
| `staff` | Accounts, roles, sign-in, passwords, tours | `activity` | Supabase Auth, `staff_profiles`, `staff_tours` |
| `notifications` | Who is told about a new request, and telling them | `activity` | `notification_recipients`, `notification_outbox` delivery |
| `website` | Repository maintainers and website custody | `activity` | GitHub; attempts are in `audit_log` |
| `requests` | An appointment request: intake, the queue, contact attempts, closing, history, printing | `practice`, `staff`, `notifications` | `requests`, `request_transitions`, `request_events`, `notification_outbox`, `request_command_receipts`, `staff_request_receipts` |
| `scheduling` | Appointments, availability, provider hours, scheduling settings | `practice`, `requests` | `appointments`, `scheduling_changes`, `scheduling_command_receipts`, `scheduling_providers`, `scheduling_locations`, `appointment_types`, `provider_hours`, `provider_time_exceptions` |
| `patients` | Lasting identity, demographics, request links | `requests`, `scheduling`, `clinical`, `staff` | `patients`, `patient_request_links`, `patient_revisions`, `patient_command_receipts` |
| `booking` | Turning a request into a patient and an appointment | `practice`, `patients`, `scheduling` | None of its own |

`billing`, and in `clinical` everything but the list read, have no screen yet. Their contracts,
server functions, and database functions are complete, and a screen reaches them through a Server
Action in the same domain.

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
| Appointment request | Someone asking for an appointment: contact attempts, follow-up, notes, outcome | `domains/requests/` |
| Patient | A lasting identity, with demographics and request links | `domains/patients/` |
| Appointment | A reserved visit with a provider, office, and time | `domains/scheduling/` |
| Clinical record | A note or document reference, with revisions and a signature | `domains/clinical/` |
| Billing entry | A charge, payment, adjustment, refund, or reversal on a patient's ledger | `domains/billing/` |
| Staff member | A person who can sign in, and their role | `domains/staff/` |
| Audit record | Evidence of a staff operation, without patient text | `domains/activity/` |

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

## Screens and parts

A page in `app/admin/(portal)/` calls `requireRole`, reads through a domain, and renders one screen.
The screen changes state only by calling Server Actions.

| Screen | Reads on load | Changes state through |
| --- | --- | --- |
| Home, `/admin` → `portal/screens/home/` | `readHomeList` in `domains/requests/server/home-list.ts`; undelivered notices from `domains/notifications/server/delivery.ts` | The record card, booking, and Add request parts |
| Schedule, `/admin/schedule` → `portal/screens/schedule/` | `domains/scheduling/server/service.ts`, for the view being shown | `domains/scheduling/actions.ts`; a record opened here uses the same parts as Home, and its notes use `domains/requests/actions.ts` |
| Settings: providers, locations, appointment types → `portal/screens/settings/` | `readSchedulingSettings` in `domains/scheduling/server/service.ts` | `portal/screens/settings/shared/use-settings-command.ts` → `domains/scheduling/actions.ts` |
| Settings: staff | `domains/staff/server/staff-list.ts` | `domains/staff/actions.ts` |
| Settings: notifications | `domains/notifications/server/recipients.ts` | `domains/notifications/actions.ts` |
| Settings: software | `domains/website/server/maintainers.ts` | `domains/website/actions.ts` → GitHub |
| Activity, `/admin/audit` → `portal/screens/activity/` | `domains/activity/server/activity.ts`; an administrator's Technical record adds `domains/activity/server/technical-record-rows.ts` and `domains/releases/server/release-engagement.ts` | Nothing |
| Print packet, `/admin/requests/print` | `domains/requests/server/request-print.ts` | One audit row, before anything prints |
| Review flyers → `portal/screens/flyers/` | `portal/screens/flyers/review-flyers.ts`, from `private/review-flyers/` | Nothing |
| Help → `portal/screens/help/` | Nothing; its words are in `portal/parts/shell/help-topics.ts` and `domains/staff/contract/tours.ts` | Replaying a tour: `domains/staff/tour-actions.ts` |
| Sign-in and account setup → `portal/screens/sign-in/` | The session | `domains/staff/sign-in-actions.ts` |

| Part | Is | Shown by |
| --- | --- | --- |
| `shell` | Navigation, tours, the release announcement, saved-result feedback, help buttons | Every signed-in page |
| `request-record` | The record card, the full-record sheet, and the history beside it | Home, the Schedule |
| `booking` | The booking month, its day popover, and the strip that books | The record card, the Schedule's patient record |
| `request-filters` | Filter bar, filter editing, the empty state, and the status badge | Home, the print sheet; the badge also on the Schedule |
| `add-request` | Adding a request for a caller | Home, the Schedule's search |
| `print-requests` | Choosing requests to print, the preview, and the printed page | Home, `/admin/requests/print` |

`portal/parts/request-record/record-address.ts` owns the open record's address, `?request=` and
`?patient=`, so reload and Back work on both screens. `sheet-coexistence.ts` beside it holds the
dismissal rules the sheet, the card, and Home's rows share. Check both screens before changing
either.

## Interfaces

Staff screens read through their page and change state through Server Actions. There is no staff
JSON API: a route handler exists only where a browser needs an address, such as a form post, an Auth
return, or a protected file.

### HTTP interfaces

| Interface | Handler | Delegates to | Caller |
| --- | --- | --- | --- |
| `POST /api/requests` | `app/api/requests/route.ts` | `domains/requests/server/intake.ts` | The appointment form |
| `POST /api/requests/form` | `app/api/requests/form/route.ts` | `domains/requests/server/intake.ts`, then a `303` to the receipt page | The same form without JavaScript |
| `POST /api/telemetry` | `app/api/telemetry/route.ts` | `domains/telemetry/server/telemetry.ts` | The patient-site reporter |
| `GET /api/health` | `app/api/health/route.ts` | Nothing | Liveness checks |
| `GET /api/preview-environment` | `app/api/preview-environment/route.ts` | `domains/requests/server/preview-schema.ts` | CI, to confirm which database a Preview uses |
| `GET /admin/auth/callback` | `app/admin/auth/callback/route.ts` | `platform/session/` | Supabase Auth's PKCE return; invite and recovery links open `/admin/auth/confirm` |
| `GET /admin/review-flyers/assets/[filename]` | `app/admin/(portal)/review-flyers/assets/[filename]/route.ts` | `portal/screens/flyers/review-flyers.ts` | Flyer previews, printing, single-file downloads |
| `GET /admin/review-flyers/zip/[key]` | `app/admin/(portal)/review-flyers/zip/[key]/route.ts` | `portal/screens/flyers/store-zip.ts` | A flyer's "All three, as one .zip" |

### Server Actions

Every action that touches protected data calls `requireRole` before it reads or writes, and passes
the staff member it returns to the server function. The database function rechecks the actor,
version, and retry key wherever a command can conflict.

| File | Actions | Called from | Reaches |
| --- | --- | --- | --- |
| `domains/requests/actions.ts` | `recordContactAttempt`, `recordContactAndClose`, `confirmBookingHandoff`, `closeRequest` | The record card, through `use-record-commit.ts` | `server/commands.ts` → `portal_execute_request_command` |
| the same file | `addRequestNote` | The note composer on the Schedule's patient and request records | `server/commands.ts` → `portal_add_request_note` |
| the same file | `createStaffRequest` | The Add request dialog | `server/staff-request.ts` → `portal_create_staff_request` |
| the same file | `readFullRecord`, `readWeekRecordLine` | The full-record sheet and the print preview; a request opened on the Schedule | `server/record-reads.ts`; `server/queue.ts` |
| `domains/booking/actions.ts` | `readCardMonth`, `bookFromCard` | The booking calendar, on Home and on the Schedule | `domains/scheduling/server/service.ts` → `portal_schedule_month_availability`, `portal_execute_appointment_command`; `server/register.ts` for a requester who is no patient yet |
| `domains/scheduling/actions.ts` | `readWeekAppointment`, `weekAppointmentCommand`, `undoAppointmentChange`, `readRescheduleTimes`, `canPlaceAppointment` | Appointment cards and Day dragging | `server/service.ts` → `portal_read_appointment`, `portal_execute_appointment_command`, `portal_available_appointment_slots`, `portal_can_place_appointment` |
| the same file | `readOpenTimeTypes`, `readOpenTimeFit`, `bookOpenTime` | The card on an open time | `server/service.ts` |
| the same file | `readDayHoursFor`, `setDayHours`, `undoDayHours` | The Day view's Hours sheet | `server/service.ts` → `portal_day_hours`, `portal_set_provider_day_hours`, `portal_undo_provider_day_hours` |
| the same file | `rememberWeekProvider` | The Week view's provider choice | `server/service.ts` → `portal_remember_week_provider` |
| the same file | `applySettingsCommand` (administrators) | Settings: providers, locations, and appointment types, through `use-settings-command.ts` | `server/service.ts` → `portal_save_scheduling_settings`, `portal_set_booking_interval` |
| `domains/patients/actions.ts` | `searchWeekPatients`, `findSchedulePeople`, `readSchedulePatient` | The open-time card, the Schedule's search, and the patient record it opens | `server/reads.ts` → `portal_search_patients`, `portal_find_people`, `portal_read_patient`; `domains/clinical/server/service.ts` |
| `domains/notifications/actions.ts` | `addNotificationRecipient`, `toggleNotificationRecipient`, `updateRecipientLabel`, `removeNotificationRecipient`, `sendTestNotification` (administrators) | Settings: notifications | `server/recipients.ts` |
| `domains/staff/actions.ts` | `inviteStaff`, `resendStaffInvite`, `deactivateStaff`, `changeStaffRole` (administrators) | Settings: staff | `server/management.ts` |
| `domains/staff/sign-in-actions.ts` | `loginAction`, `logoutAction`, `requestPasswordResetAction`, `confirmAuthLinkAction`, `setPasswordAction`, `recoverPasswordAction` | The sign-in screens; the portal frame, to sign out | Supabase Auth; `server/password-setup.ts` → `portal_complete_staff_onboarding`, `portal_record_staff_password_reset` |
| `domains/staff/tour-actions.ts` | `startTourAction`, `endTourAction` | Help, and the tour | `server/tours.ts` → `portal_set_staff_tour` |
| `domains/website/actions.ts` | `inviteMaintainer`, `cancelMaintainerInvite`, `revokeMaintainer` (administrators) | Settings: software | `server/maintainers.ts` → GitHub |
| `domains/activity/actions.ts` | `readActivityPage` | The Activity feed as it scrolls | `server/activity.ts` → `portal_read_activity` |
| `domains/releases/actions.ts` | `openPortalReleaseAction`, `acknowledgePortalReleaseAction`, `hidePortalReleaseAction`, `recordPortalReleaseGuideOpenAction`, `recordPortalReleaseDismissAction` | The release announcement | `server/release-briefing.ts` → `portal_*_staff_release*` |

## Assembly and request execution

### Build-time assembly

- `next.config.ts` owns legacy redirects and includes protected review-flyer files in the relevant
  server function bundle. Configured redirects run before `src/proxy.ts`.
- `app/[locale]/layout.tsx` fixes the patient route set through `generateStaticParams` and
  `dynamicParams = false`. It installs the patient shell, metadata base, structured data,
  language handling, notice, and patient-site telemetry.
- `site/localization/dictionaries/en.ts` defines the dictionary type. `site/localization/i18n.ts`
  requires ES, VI, KO, and AR to satisfy the same shape, so missing patient copy fails the build.
- `app/admin/layout.tsx`, `app/[locale]/layout.tsx`, and `app/review/layout.tsx` are separate root
  layouts. The portal and review hub do not inherit patient chrome.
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

Seven paths cover most of the application. Each starts at something visible and ends at the rows
it changes. The sections after this one hold the contracts and guarantees behind each path.

**A patient sends the appointment form.**

```text
AppointmentForm                                      site/components/appointment/AppointmentForm.tsx
  └─ POST /api/requests                              app/api/requests/route.ts
      └─ processIntake()                             domains/requests/server/intake.ts
          ├─ portal_check_intake_rate_limit          throttle
          ├─ portal_create_request_with_outbox  ───► requests, request_events, notification_outbox
          └─ after the reply:
             createAppointmentNotificationEvents()   domains/notifications/server/intake-notification.ts
              └────────────────────────────────────► email
```

Without JavaScript the form posts to `/api/requests/form`, which calls the same `processIntake`
and answers with a one-time receipt. The new request appears on Home at its next read.

**Staff open Home.**

```text
/admin                                               app/admin/(portal)/(home)/page.tsx, after requireRole
  └─ readHomeList()                                  domains/requests/server/home-list.ts
      ├─ fetchAttentiveOpenRows()                    domains/requests/server/queue.ts
      │   ├─ readRequestWorklist()                   domains/requests/server/worklist.ts
      │   │   └─ portal_read_request_worklist  ◄──── requests
      │   └─ orderQueueRows()                        domains/requests/server/queue-attention.ts
      ├─ fetchClosedRows()                           the recent closed window, read separately
      └─ lineFor()                                   domains/requests/server/home-line-for.ts
          └─ HomeWorkbench ─► HomeDashboard ─► LineList ─► LineRow
```

A link to a request outside both windows is read by itself through `fetchWorkedRow`. A failed
read shows as a failure, never as an empty list.

**Staff record a contact attempt and press Save.**

```text
RecordCard                                           portal/parts/request-record/record-card.tsx
  └─ useRecordCommit()                               portal/parts/request-record/use-record-commit.ts
      └─ saveCardCommand()                           portal/parts/request-record/record-card-save.ts
          └─ recordContactAttempt()                  domains/requests/actions.ts, requireRole
              └─ executeRequestCommand()             domains/requests/server/commands.ts, saved receipt first
                  ├─ resolveRequestCommand()         domains/requests/contract/command-intent.ts
                  ├─ decide()                        domains/requests/contract/machine.ts
                  └─ portal_execute_request_command ► requests, request_transitions, request_events,
                                                      audit_log, request_command_receipts
```

No call, Booked by hand, and Not actionable take the same path through `recordContactAndClose`,
`confirmBookingHandoff`, and `closeRequest`.

**Staff book an appointment from a record.**

```text
BookingStrip / booking calendar                      portal/parts/booking/, on Home and on the Schedule
  ├─ useCardMonth() ─► readCardMonth()               portal_schedule_month_availability
  └─ useCardBooking() ─► bookFromCard()              domains/booking/actions.ts, requireRole
      ├─ patientForRequest()                         domains/booking/server/register.ts, when no patient is known
      │   └─ portal_execute_patient_command  ──────► patients, patient_request_links
      └─ executeAppointmentCommand()                 domains/scheduling/server/service.ts
          └─ portal_execute_appointment_command  ──► appointments, scheduling_changes, audit_log,
                                                      scheduling_command_receipts, and the source request
```

Registering the requester and booking are two commands. If the booking is refused, the patient
stays registered and linked, and trying again books that patient. Booking another visit for a
known patient takes the same path with no source request. Booking an open time on the grid uses
`bookOpenTime` in `domains/scheduling/actions.ts` and the same service.

**Staff look up a patient on the Schedule.**

```text
Schedule search                                      portal/screens/schedule/search/schedule-search.tsx
  └─ findSchedulePeople()                            domains/patients/actions.ts, requireRole
      └─ findPeople() ─► portal_find_people          domains/patients/server/reads.ts
          │
          ├─ a patient ─► PatientRecordSheet         portal/screens/schedule/records/patient-record-sheet.tsx
          │    └─ readSchedulePatient()              domains/patients/actions.ts
          │        ├─ portal_read_patient            demographics, visits, linked requests
          │        ├─ portal_list_patient_clinical_records     notes, then document references
          │        └─ fetchWorkedRow()               the latest linked request, as a Home line
          │
          └─ a request only ─► RequestRecordSheet    portal/screens/schedule/records/request-record-sheet.tsx
               └─ readWeekRecordLine()               the line Home would show, with the same RecordCard
```

`portal/screens/schedule/search/schedule-people.tsx` holds the open record in the address as
`?patient=` or `?request=`. The search text never enters the address.

**An administrator changes a setting.**

```text
Providers · Locations · Appointment types            portal/screens/settings/{providers,locations,appointment-types}/
  └─ useSettingsCommand()                            portal/screens/settings/shared/use-settings-command.ts
      └─ applySettingsCommand()                      domains/scheduling/actions.ts, administrators
          └─ executeSchedulingSettingsCommand()      domains/scheduling/server/service.ts
              └─ portal_save_scheduling_settings ──► scheduling_providers, scheduling_locations,
                                                      appointment_types, provider_hours, …

Staff                                                portal/screens/settings/staff/
  └─ inviteStaff(), …                                domains/staff/actions.ts, administrators
      └─ inviteAccount(), …                          domains/staff/server/management.ts
          └────────────────────────────────────────► Supabase Auth, staff_profiles, audit_log

Notifications                                        portal/screens/settings/notifications/
  └─ addNotificationRecipient(), …                   domains/notifications/actions.ts, administrators
      └─ addRecipient(), …                           domains/notifications/server/recipients.ts
          └────────────────────────────────────────► notification_recipients, audit_log

Software                                             portal/screens/settings/software/
  └─ inviteMaintainer(), …                           domains/website/actions.ts, administrators
      └─ sendInvitation(), …                         domains/website/server/maintainers.ts
          └─ runMaintainerOperation()                domains/website/contract/maintainer-operation.ts
              ├─ pending, then resolved  ──────────► audit_log
              └─ GitHub App API  ──────────────────► GitHub
```

**Staff print requests.**

```text
PrintRequestsSheet                                   portal/parts/print-requests/print-requests-sheet.tsx
  └─ /admin/requests/print?ids=… or ?status=…        app/admin/(portal)/requests/print/page.tsx, requireRole
      ├─ prepareIdRequestPrintPacket(), …            domains/requests/server/request-print.ts
      │   └─ fetchFullRecords()  ◄────────────────── requests, request_transitions, request_events
      ├─ recordAudit()  ───────────────────────────► audit_log, before any patient detail renders
      └─ PrintPacket                                 portal/parts/print-requests/print-packet.tsx
```

### Localized patient reads

A route under `app/[locale]/` validates its locale, loads the typed dictionary, and combines it with
source-owned facts from `domains/practice/` or content from `site/content/`. Patient pages do not
read their copy from Postgres. Metadata helpers, sitemap generation, legacy redirects, and page
links share the canonical apex origin from `domains/practice/site.ts`.

The patient layout reports only allowlisted, aggregate telemetry. `/admin` and `/review` live
outside that layout and do not report patient-site events.

### Patient appointment intake

Both browser paths enter the same function in `domains/requests/server/intake.ts`:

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
6. The no-JavaScript path issues a one-time receipt, then returns `303` to a localized receipt
   page. The URL contains only an opaque token; its hash lives in `request_events`.
7. Once the reply has been sent, `after()` from `next/server` attempts PHI-free notification
   delivery through the email interface, records one outcome per recipient, and updates the outbox.
   Delivery failure never removes or downgrades the accepted queue record. A graceful stop
   finishes this work first; a server killed before it finishes leaves the outbox rows `pending`,
   and Home's delivery warning counts any row still `pending` after five minutes.

`public.requests` remains authoritative even when email delivery is ambiguous or fails.

### Portal identity, authorization, and reads

The proxy refreshes the Supabase session, but every protected page, handler, and Server Action
authorizes again through `requireRole` in `platform/session/auth.ts`.

`requireRole` verifies the cookie-bound Auth user, then reads `public.staff_profiles` with the
server-only service client. The profile supplies active state and role. User-editable Auth
metadata is not an authorization source.

When Auth or that read gives no answer, `requireRole` throws `PortalUnavailableError`
(`platform/session/availability.ts`) instead of treating staff as signed out. It fails closed:
nothing is read, run, or shown. Pages answer with `src/app/admin/error.tsx`, private handlers with
503, and the proxy refuses in the same way when it cannot check the session itself.

Supabase reads go through `platform/http/bounded-reads.ts`: one retry after 150 ms, and a deadline
of 4 s for the two authorization reads and 10 s for page data. Writes pass through it untouched,
because a write that timed out may still have happened.

What `requireRole` returns is the actor every staff operation takes first. The account, recipient,
and maintainer operations also call `assertAdmin(actor)`, so a mistake in their actions cannot open
them. Database commands check the staff member again, and scheduling settings are refused there as
well as in their action.

Portal pages read Postgres on the server. Boundary modules decode provider rows before the UI
branches on them. Read models such as `fetchRequestWorkSurface` combine current request state,
append-only transitions, notes, notification evidence, and Undo eligibility into one UI-facing
result. A failed read stays distinct from an empty queue or empty history.

Request worklists use `portal_read_request_worklist`. It returns a bounded page, exact status
counts, and matching Previous/Next neighbors from one database snapshot. Search is a literal,
case-insensitive match against name, phone, and email. Status, attention group, location, and
received-time filters apply before paging; equal sort times use the request ID as a stable tie
breaker. Index-backed reads select the latest request activity and latest named actor directly,
so long audit histories do not truncate either value. Only the returned rows pay for those reads,
plus the contacted requests with no call-again day, whose attention group depends on them.

`readRequestWorklist` in `domains/requests/server/worklist.ts` is the only caller. Home loads the
entire open set because its filters operate on already-loaded rows: one server-side read of up to
5,000 rows, and further pages past that. Its closed tail is a 60-row working window. Server paging
can use the same function without changing ordering rules.

### Appointment-request commands

The staff workflow has a read side and a command side:

```text
domains/requests/contract/workflow.ts ─► legal controls rendered by the UI

domains/requests/actions.ts
  └─► requireRole()
      └─► server/commands.ts                            durable retry lookup
          └─► contract/command-intent.ts                resolves the staff's date choice, one clock
              └─► contract/machine.ts decide()          pure policy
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

Read `workflow.ts` and `machine.ts` in `domains/requests/contract/` before changing states,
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

The Add request dialog (`portal/parts/add-request/staff-request-form.tsx`), opened from Home and
from the Schedule's search, uses the patient field contract but has a separate atomic write path.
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

`executePatientCommand` in `domains/patients/server/commands.ts` accepts the strict command contract
in `domains/patients/contract.ts`. Active, onboarded staff can register patients, update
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

A search is a Server Action, which keeps identifying search terms and name cursors out of URLs. The
database filters and pages by name and ID with a complete match count. `readPatient` returns the
patient, up to 50 revisions, and up to 50 linked requests, with totals and separate continuation
cursors. Browser database roles cannot read these tables or execute their RPCs directly.

Intake cleanup removes its link without deleting the patient or revision history. It does not
increment the patient's version. The request lifecycle scheduler does not delete registered
patients; a patient retention policy and any destructive cleanup require a separate contract.

### Patient billing

`executeBillingCommand` and `readPatientBilling` in `domains/billing/server/service.ts` follow the
strict contract in `domains/billing/contract.ts`. No screen or action calls them yet. The ledger
records charges and payments already handled by the practice, in integer USD cents. It does not
process payments or store card credentials. A patient can be registered, linked to an intake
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
No command edits or deletes a recorded entry. A reversal appends the opposite amount and names
the original entry. A payment can only be refunded up to its unrefunded amount; its outstanding
refunds must be corrected before the payment itself can be reversed. Current staff authority is
checked again when a prior command is retried.

Reads return the balance and up to 100 entries, newest account version first, with a cursor for
older entries and an exact total. Anonymous and signed-in browser database roles have no access to
the tables or RPCs. The intake cleanup scheduler does not remove billing records. The retired
migration rollback in Git history refused a ledger containing recorded entries. Billing screens
compose these functions through Server Actions; payment processing, insurance claims, imported
balances, and billing retention require their own contracts.

### Optional clinical records

`domains/clinical/server/service.ts` offers the contract in `domains/clinical/contract.ts` to
active, onboarded staff. The Schedule's patient record lists a patient's records; the commands, the
full read, and the signer list have no screen yet. A registered patient can have no clinical
records. A record permanently belongs to its patient; an optional appointment and any amended record
must belong to that same patient. Intake cleanup never deletes clinical records, their corrections,
or their protected history.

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
entered-in-error action. Nothing deletes a clinical record or erases a revision.

Each command commits its record or permission change, history, minimized audit evidence, and
actor-bound HMAC retry receipt together. Stale versions are rejected. Database triggers preserve
patient ownership and signed content even if another server writer bypasses the commands. Patient
lists return up to 100 summaries without note text. Detail history pages contain up to 20 revisions
to bound large clinical-text responses, with a cursor for all older revisions. Browser database
roles cannot read or write the clinical tables or execute their RPCs. The retired rollback in Git
history refused populated records or signer permissions. Clinical retention, source-document
custody, practice adoption, and Production rollout remain explicit operational decisions.

### Appointment scheduling

`domains/scheduling/server/service.ts` offers one function per operation, with the contract in
`domains/scheduling/contract/`. Administrators maintain scheduling providers, locations,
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
range. Browser database roles have no direct access. The request cleanup scheduler does not delete
appointments or scheduling configuration; their retention and any production promotion require
separate decisions.

## State and persistence

### Sources of truth

| Concern | Source of truth | Main access path |
| --- | --- | --- |
| Practice facts | `domains/practice/` | Static/RSC reads |
| Patient copy | `site/localization/dictionaries/`, `site/content/` | Static/RSC reads |
| Review destinations and approved flyer bytes | `review-targets.json` and `private/review-flyers/` | `portal/screens/flyers/review-flyers.ts` and the protected asset routes |
| Staff identity | Supabase Auth | Cookie-bound Supabase server client |
| Staff authorization | `public.staff_profiles` | `platform/session/auth.ts` through the service client |
| Appointment requests | `public.requests` | `domains/requests/server/` reads and atomic RPCs |
| Patient identity and request ownership | `public.patients`, `public.patient_request_links` | `domains/patients/server/` and atomic commands |
| Patient revisions and replay results | `public.patient_revisions`, `public.patient_command_receipts` | Patient command and read RPCs |
| Appointment ownership and reservations | `public.appointments` | `domains/scheduling/server/` and atomic commands |
| Provider availability and appointment types | `public.scheduling_providers`, `public.scheduling_locations`, `public.provider_hours`, `public.provider_time_exceptions`, `public.appointment_types` | Administrator scheduling commands and staff availability reads |
| Scheduling history and replay results | `public.scheduling_changes`, `public.scheduling_command_receipts` | Scheduling command and read RPCs |
| Clinical records, revisions, and signing permissions | `public.patient_clinical_records`, `public.patient_clinical_revisions`, `public.clinical_signers`, `public.clinical_command_receipts` | `domains/clinical/server/` and atomic commands |
| Patient balances and permanent billing entries | `public.patient_billing_accounts`, `public.patient_billing_entries`, `public.patient_billing_receipts` | `domains/billing/server/` and atomic commands |
| Workflow history | `public.request_transitions` | Workflow command and read modules |
| Notes, receipts, and notification evidence | `public.request_events` | Intake, request-note, and read modules |
| Intended notification delivery | `public.notification_outbox` | Intake RPC and delivery updates |
| Staff-intake idempotency | `public.staff_request_receipts` | `portal_create_staff_request` |
| Workflow-command idempotency | `public.request_command_receipts` | `executeRequestCommand` and its RPC |
| Notification destinations | `public.notification_recipients` | `domains/notifications/server/recipients.ts` and atomic RPCs |
| Portal release engagement | `public.portal_release_states` | `domains/releases/server/` |
| Staff and external-operation audit | `public.audit_log` | Atomic RPCs and `domains/activity/server/audit.ts` |
| Shared request throttles | `private.intake_rate_limits` | Database rate-limit RPC |
| Patient-site aggregates | `private.analytics_daily` | `domains/telemetry/server/telemetry.ts` and a privileged rollup query |
| Repository maintainer state | GitHub | Live GitHub App reads; never mirrored into Postgres |

Browser storage contains preferences and interaction state only. The locale cookie selects a
language, local storage remembers notice dismissal, and Supabase cookies carry the Auth session.
None is authoritative business state.

### Atomicity and uncertain external outcomes

Operations that would become misleading if partly applied use one Postgres RPC. This includes
intake, staff-authored intake, workflow commands, patient, scheduling, clinical, and billing
commands, recipient changes, release engagement, legal holds, and deletion.

A staff-account change spans Supabase Auth and `staff_profiles`, which one transaction cannot cover.
`domains/staff/server/management.ts` undoes the earlier step when a later one fails.

GitHub cannot participate in a Postgres transaction. A maintainer mutation therefore writes a
`pending` audit row before the provider call, then resolves it as `succeeded`, `failed`, or
`unconfirmed`. An unclear provider result remains unclear and leaves evidence for an operator.

The print packet follows the same honesty rule at a different boundary. It is read-only: the
route (`app/admin/(portal)/requests/print/page.tsx`) prepares either every request in the
chosen statuses or exactly the chosen request ids (`ids` wins over `status`) through
`domains/requests/server/request-print.ts`. That reads full records in one batched pass
(`fetchFullRecords` and `fetchFullRecordsByStoredStatus` in
`domains/requests/server/record-reads.ts`): requests, then their transitions and events by request
id, in chunks of 100 ids and pages checked against an exact count, so the Data API's row cap
cannot truncate a record. The server re-checks every record against the choice, orders them oldest
first (`created_at`, then `id`), and fails the whole packet when a read fails or a chosen id is
missing. It then writes one audit row (`requests.print_new`: `row_count`, `status_filter` or null
for chosen ids, and `request_ids` in print order) before any patient detail renders; a failed
audit write shows the failure page instead of the packet. The page writes that row itself, because
`requests` may not import `activity`. Opening or cancelling the browser print
dialog causes no database mutation. The live queue remains authoritative after the snapshot.

### Schema evolution

Migrations are forward-only and timestamped in `supabase/migrations/`. Schema changes follow
expand-and-contract discipline: when old and new application versions can overlap, add
backward-compatible schema changes first, deploy the application, and contract later in a follow-up
migration. Recovery relies on forward corrective migrations plus verified database
backups/point-in-time recovery (owner-preserving, so `SECURITY DEFINER` ownership such as
`audit_retention` on `private.portal_delete_expired_audits` stays intact). The former
`supabase/rollbacks/` scripts were retired in W5-02 after a local PostgreSQL 17 backup-and-restore
rehearsal; all 43 historical files remain recoverable in Git history. Cloud RDS backups and PITR
arrive in INIT-1 step 3.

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

### The database client

`platform/database/call.ts` is how a domain runs a database function. `call(name, args, schema)`
answers with the value the schema accepted, or `{ ok: false, code: "unavailable" }`. `attempt(name,
args, schema)` also keeps the SQLSTATE, for the few callers whose answer depends on it, such as a
duplicate. Both stop waiting after ten seconds, and neither lets the database's message out of the
file, because it can quote row values.

`call.ts` is also the only place that chooses a connection. `portal_read_activity` runs over the
direct Postgres connection in `database.ts`; every other function runs through the Supabase service
client. `functions.ts` is generated by `npm run db:generate`: every function's arguments and SQL
types. `function-types.ts` derives each call's TypeScript arguments from it.

`command-signature.ts` signs commands. The database stores the signature beside the retry key, so
the same key with different work is refused. Stored signatures outlive a deploy: the bytes must not
change, and `test/unit/db/command-signature.test.ts` holds them.
`command.ts` signs and sends one command with `callCommand`.

`from-row.ts` decodes a row with the contract it becomes: `fromRow(contract)` reads each
`snake_case` column into the `camelCase` field of the same name, and takes a second argument for the
fields named another way.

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

`platform/email/email.ts` defines one provider-neutral, text-only application interface.
`platform/email/email-provider.ts` adapts it to Resend. New-request pings and recipient confirmation
(`domains/notifications/`) and staff setup (`domains/staff/`) use this interface. Supabase Auth
recovery uses hosted SMTP instead.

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
`domains/practice/review-targets.json` is the destination, filename, and hash manifest.
Authenticated asset routes serve the bytes after their own authorization: one file at a time, or one
flyer's PDF, SVG and PNG as a stored .zip built on request from the same files, so no archive is
kept. Do not move the files to `public/` or regenerate an approved PDF as a routine edit.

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

The Software settings screen reads repository custody and maintainer state live from GitHub. The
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
| Layers, domain and part dependencies, the database's one door, no stray file under `src/` | `anti-slop/architecture-boundaries` (oxlint), proved by `test/unit/lint/architecture-boundaries.test.ts` |
| Retry signatures keep their exact bytes | `test/unit/db/command-signature.test.ts` against recorded vectors |
| Portal domain logic, DB helpers, verifier boundaries | `npm run test:unit` (`test/unit/`) |
| Activity reads, RPC calls, session role and grants, pooler TLS, error scrubbing, the booking calendar's month matching the time picker's day | `npm run test:db` (`test/db/`) |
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
[`CONTRIBUTING.md`](CONTRIBUTING.md#by-change-type).

### Patient website

| To change | Open first | Then |
| --- | --- | --- |
| Wording on a page | `site/localization/dictionaries/en.ts`; for the 404 page, `site/localization/not-found-copy.ts` | The other four languages; the build fails until they match |
| Practice facts, office hours, phone numbers | `domains/practice/site.ts` | `domains/practice/providers.ts`; `services.ts`, `resources.ts`, and `testimonials.ts` in `site/content/` |
| A page's layout | The route under `app/[locale]/` | `site/components/`, `site/components/patterns/` |
| Articles, prep instructions, documents | `site/content/` | `site/content/documents.ts`, `app/sitemap.ts` |
| Language detection or the chooser | `src/proxy.ts` | `site/localization/locale-preference.ts`, `site/components/navigation/LanguageChooser.tsx` |
| SEO, canonical URLs, redirects | `site/content/metadata.ts` | `domains/practice/site.ts`, `app/sitemap.ts`, `app/robots.ts`, `next.config.ts` |
| Telemetry | `domains/telemetry/contract.ts` | `site/telemetry/`, `domains/telemetry/server/telemetry.ts`, then the analytics database function |

### Appointment requests

| To change | Open first | Then |
| --- | --- | --- |
| Intake fields or persistence | `domains/requests/contract/intake.ts` | `site/components/appointment/AppointmentForm.tsx`, both handlers under `app/api/requests/`, `domains/requests/server/intake.ts`, the owning database function |
| States, commands, or what a status is called | `domains/requests/contract/workflow.ts` | `machine.ts` beside it, `domains/requests/server/commands.ts`, `domains/requests/actions.ts`, `portal_execute_request_command` |
| The record card's questions and Save | `portal/parts/request-record/record-card-model.ts` | `record-card.tsx`, `use-record-commit.ts`, `record-card-save.ts` |
| Queue order and attention groups | `domains/requests/server/queue-attention.ts` | `domains/requests/server/queue.ts`, `portal_read_request_worklist` |
| What a line says | `domains/requests/server/home-line-for.ts` | `home-line.ts` and `format.ts` in `domains/requests/contract/` |
| Home's list, rows, or detached card | `portal/screens/home/worklist/` | `portal/screens/home/dashboard/home-dashboard.tsx` |
| Filters | `domains/requests/contract/filters/index.ts` | `portal/parts/request-filters/`, which the print sheet also uses |
| The full-record sheet or its history | `record-sections.ts` and `request-history.ts` in `portal/parts/request-record/` | `full-record-sheet.tsx`, `domains/requests/server/record-reads.ts`; the printed page renders the same sections |
| Booking from a record | `portal/parts/booking/use-record-booking.ts` | `domains/booking/actions.ts`, `domains/booking/server/register.ts`, `domains/scheduling/server/service.ts` |
| Adding a request | `portal/parts/add-request/staff-request-form.tsx` | `domains/requests/server/staff-request.ts`, `portal_create_staff_request` |
| Printing requests | `domains/requests/server/request-print.ts` | `app/admin/(portal)/requests/print/page.tsx`, `portal/parts/print-requests/` |

### Schedule, patients, and records

| To change | Open first | Then |
| --- | --- | --- |
| Booking rules, availability, appointment commands | `domains/scheduling/contract/commands.ts` | `domains/scheduling/server/service.ts`, the owning database function |
| What Day and Week draw | `portal/screens/schedule/grid/schedule-week-model.ts` | `portal/screens/schedule/day/`, `portal/screens/schedule/week/`, `domains/scheduling/contract/grid-contracts.ts` |
| The Month view | `portal/screens/schedule/month/schedule-model.ts` | `schedule-month.tsx`, `domains/scheduling/contract/read-contracts.ts` |
| Appointment cards, reschedule, cancel, Undo | `portal/screens/schedule/appointments/week-card-model.ts` | `week-appointment-card.tsx`, `domains/scheduling/actions.ts` |
| Dragging an appointment | `portal/screens/schedule/day/day-drag-model.ts` | `day-drag.tsx`, `canPlaceAppointment` in `domains/scheduling/actions.ts` |
| Hours for one day | `portal/screens/schedule/day/hours/day-hours-model.ts` | `day-hours-sheet.tsx`, `domains/scheduling/contract/day-hours-contracts.ts` |
| Keyboard shortcuts | `portal/parts/shell/schedule-shortcut-list.ts` | `portal/screens/schedule/navigation/schedule-shortcuts.tsx`; Help prints the same list |
| Finding people | `portal/screens/schedule/search/schedule-search-model.ts` | `schedule-search.tsx`, `schedule-people.tsx`, `domains/patients/server/reads.ts` |
| A patient's record | `portal/screens/schedule/records/patient-record-model.ts` | `patient-record-sheet.tsx`, `readSchedulePatient` in `domains/patients/actions.ts` |
| Patient identity, demographics, linking | `domains/patients/contract.ts` | `domains/patients/server/commands.ts`, `portal_execute_patient_command` |
| Clinical notes and document references | `domains/clinical/contract.ts` | `domains/clinical/server/service.ts` |
| The billing ledger | `domains/billing/contract.ts` | `domains/billing/server/service.ts` |

### Administration and the rest of the portal

| To change | Open first | Then |
| --- | --- | --- |
| Providers, offices, visit types, weekly hours | `domains/scheduling/contract/settings-contracts.ts` | `portal/screens/settings/shared/use-settings-command.ts`, the pane under `portal/screens/settings/` |
| Staff accounts | `domains/staff/server/management.ts` | `domains/staff/actions.ts`, `portal/screens/settings/staff/` |
| Notification recipients | `domains/notifications/server/recipients.ts` | `domains/notifications/actions.ts`, `portal/screens/settings/notifications/` |
| Repository maintainers | `domains/website/server/maintainers.ts` | `integrations.ts` beside it, `domains/website/contract/maintainer-operation.ts`, `portal/screens/settings/software/` |
| Sessions and authorization | `platform/session/auth.ts` | `platform/session/server-client.ts`, `src/proxy.ts`, `staff_profiles` |
| Signing in and passwords | `domains/staff/sign-in-actions.ts` | `portal/screens/sign-in/`, `domains/staff/server/password-setup.ts` |
| Navigation and the page frame | `portal/parts/shell/portal-frame.tsx` | `portal/parts/shell/navigation/`, `app/admin/(portal)/layout.tsx` |
| Tours | `domains/staff/contract/tours.ts` | `portal/parts/shell/onboarding/`, `portal/screens/help/help-screen.tsx` |
| The release announcement | `domains/releases/contract/release-briefing-content.ts` | `portal/parts/shell/releases/` |
| Activity sentences and filters | `portal/screens/activity/audit-sentences.ts`, `domains/activity/contract/activity-contracts.ts` | `domains/activity/server/activity.ts` (the read, scoped by role), `portal/screens/activity/activity-model.ts` |
| The administrator's Technical record | `domains/activity/server/technical-record-rows.ts` | `portal/screens/activity/technical/technical-record.tsx` |
| Review flyers | `domains/practice/review-targets.json` | `portal/screens/flyers/`, `private/review-flyers/`, `scripts/verify-review-flyers.mjs` |
| Email | `domains/notifications/server/intake-notification.ts`, `domains/notifications/server/recipient-email.ts`, or `domains/staff/server/management-email.ts` for the words | `platform/email/email.ts` for the interface, `platform/email/email-provider.ts` for the adapter |

### Across both products

- **A new portal screen or operation:** a `page.tsx` under `app/admin/` that calls `requireRole` and
  renders a screen from `portal/screens/`; a contract, a server function, and a Server Action in the
  owning domain; and an atomic database function when records must agree.
- **A dependency between two domains or two parts:** the tables in
  `tools/oxlint/anti-slop/rules/architecture-boundaries.ts`, its unit test, and the table in
  [Domains](#domains) or [Which layer may import which](#which-layer-may-import-which).
- **A table, column, RLS policy, database function, or fixture:** a forward-compatible timestamped
  migration, `npm run db:generate`, `scripts/verify-schema.mjs`, seed files when fixtures change,
  and every reader or writer of the changed interface.
- **JSON boundary decoding:** `platform/json.ts` owns the `Json` value type and the Zod helpers
  used before route or domain code branches on untrusted data.
- **Design and shared UI:** `app/globals.css`, `design/ui/`, `design/icons/`, `design/fonts/`, and
  the affected `ui-reference/` capture surfaces (generated on demand).
- **CI and dependency automation:** `.github/workflows/`,
  `.github/scripts/dependency-automation.cjs`, and `.github/scripts/production-verification.cjs`;
  each executable policy and its regression test change together.
- **Lint and format:** `.oxlintrc.json`, `.oxfmtrc.json`, and the repository's own rules in
  `tools/oxlint/`.
