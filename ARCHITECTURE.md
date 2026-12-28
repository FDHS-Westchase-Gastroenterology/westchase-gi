# Architecture: Westchase GI

This document explains how the repository is put together, what runs during a request, where
state lives, and which files own each behavior. It is for maintainers who need a correct map
before changing code. Someone new to the repository should be able to start at a control on a
screen and follow it here to the stored record it changes.

For setup, verification, pull requests, and release procedure, use
[`CONTRIBUTING.md`](CONTRIBUTING.md), and custody facts in [`README.md`](README.md).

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
- [Behavior-owning subsystems](#behavior-owning-subsystems) covers the Medplum client, sign-in, the
  workers, email, telemetry, and protected artifacts.
- [Definitions and the operator's tool](#definitions-and-the-operators-tool) covers what a
  deployment brings to the Medplum server, and in which order.
- [Proof map](#proof-map) shows where the architecture is tested.

**Paths in tables and diagrams are relative to `src/`** unless they start at another top-level
folder such as `scripts/` or `medplum/`.

## System in one page

One Next.js 16 App Router application runs in a container. It carries two products in one
deployment: the patient website and the staff portal. A third root route tree supports the public
review hub. Patient records live in a private Medplum 5.3.1 server that only this application's
server code can reach.

| Surface | Route | Runtime |
| --- | --- | --- |
| Patient website | `/{en,es,vi,ko,ar}/**` | Static-first React Server Components, five typed locales, Arabic RTL; the two pages with the appointment form render for each visit |
| Staff portal | `/admin/**` | Dynamic React Server Components, Server Actions, and route handlers behind a password and an authenticator code |
| Review hub | `/review` | Public, locale-less, stable target for the printed master QR |
| HTTP interfaces | `/api/**` and selected route handlers | Intake, telemetry, liveness and readiness, and protected flyer assets |

The code is layered, and each layer has one job:

```text
app                 web addresses: which screen answers, and who may open it
  │
  ├─ site           the patient website and the review hub
  └─ portal/screens one folder per staff screen
       │
     portal/parts   interface more than one screen uses: the record card, booking, filters
       │
     domains        business rules, Server Actions, and what each record looks like in FHIR
       │
     platform       Medplum, the app's own tables, sessions, email, time: no business rules
                                                    design: the visual system, used by every
                                                    interface layer
```

The request topology is:

```text
patient browser
  ├─ localized page ───────────────► typed dictionaries and content modules
  ├─ appointment form ─────────────► route handler ─► requests domain
  │                                                    ├─► Medplum: request + outbox, one transaction
  │                                                    └─► SES + delivery evidence, after the reply
  └─ telemetry beacon ─────────────► route handler ─► telemetry domain ─► aggregate counter

staff browser
  └─ /admin/** ─► proxy session check ─► page ─► requireRole
                                           ├─► domain read ─► Medplum, as the person who asks
                                           ├─► Server Action ─► requireRole ─► domain command
                                           │                                   └─► one guarded
                                           │                                       transaction
                                           └─► website domain ─► GitHub bridge ─► GitHub App API

outside the web process
  ├─ routine worker ───► deliveries still waiting, reconciliation, the retention preview
  ├─ account worker ───► the account changes the portal wrote down
  └─ GitHub bridge ────► a short list of questions to GitHub, asked by the portal only
```

| System | Role |
| --- | --- |
| Medplum | The clinical record: requests, patients, visits, availability, clinical notes, ledger, staff access, receipts, and the business audit. Also staff passwords and authenticators |
| DynamoDB | The app's own state that is not clinical: sealed sessions, throttles, one-use secrets, and daily site totals |
| Amazon SES | Adapter behind the application-owned, text-only email interface |
| GitHub App (`wgi-portal`) | Live repository-maintainer reads and mutations, through a function outside the private network |

The application, the workers, and the definitions in `medplum/` are deployed separately, in a
[fixed order](#definitions-and-the-operators-tool). [AWS.md](AWS.md) owns the infrastructure they
run on and its state.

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
│   ├── platform/               medplum · store · session · email · http · time · text · json.ts ·
│   │                           readiness.ts
│   ├── design/                 ui recipes, icons, fonts (one module per non-Latin script), motion,
│   │                           reads that drop a stale answer
│   └── proxy.ts                locale redirect, legacy-query scrubbing, the portal's session check
│                               and content policy
├── public/                     public static assets
├── private/                    protected artifacts: the approved review-flyer files
├── medplum/
│   ├── definitions/ · policies/    profiles, extensions, terminology, searches; one access policy
│   │                           per identity
│   ├── settings.json · manifest.json   server and project settings; the digest of all of it
│   ├── operator/               the tool that deploys, checks, and opens a project
│   ├── importer/               the move from the former portal, and its comparison
│   ├── seeds/                  a fictional practice
│   └── local/                  a Medplum inside this process, for development and tests
├── workers/                    routine · account-admin · github-bridge, one bundle each
├── test/unit/                  tests that need no server and also run on a real one
├── test/integration/           tests that need the real servers, several processes, or a browser
├── scripts/                    operational and verification commands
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
| `design` | None of these layers | Colors, recipes, icons, and motion only; the one layer that imports `@ui-sdk/react/<component>` |
| `proxy.ts` | `domains`, `platform` | Reads the locale list and the intake field names |

| Part | May import |
| --- | --- |
| `request-record` | `booking`, `request-filters` |
| `print-requests` | `request-record`, `request-filters`, `shell` |
| `shell`, `booking`, `request-filters`, `add-request` | No other part |

Five more rules keep the layers honest:

- **The clinical record has one door.** Only `domains/*/server/` and `platform/` import
  `platform/medplum/`; a page may import its `access-evidence.ts`, to record a printed packet. In
  the app, only `platform/medplum/` imports `@medplum/*`, and only `platform/` imports
  `@aws-sdk/*`. The lint rules refuse anything else.
- **Server files say so.** Every file in `domains/*/server/` starts with `import "server-only";`, so
  pulling one into the browser fails the build.
- **Domains have no interface.** Neither `domains` nor `platform` holds a `.tsx` file or
  `"use client"`.
- **Server Actions live in domains.** `"use server"` appears nowhere else.
- **Every file has a layer.** Keep every file inside these layers rather than adding a new
  top-level folder under `src/`.

These tables for layers, parts, and domains are the architectural policy. A new dependency is an
edit here, reviewed in the pull request.

`workers/` and `medplum/` sit beside `src/`. A worker imports domains and `platform`. The
operator's tool and the importer import `platform` and the record files of the domains, so a record
is written the same way whoever writes it. Nothing in `src/` imports from either, except the digest
in `medplum/manifest.json`.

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
| `server/*-record.ts` and its like | How one record is read from FHIR and written to it. Nothing else knows its extensions and codes |

Imports use `./` inside a folder and `@/` everywhere else; `../` is a lint error. Import the
module that defines a thing: there are no barrel files that re-export a directory.

### Stylesheets

A component imports the stylesheet for the classes it wears, so a screen never depends on another
one having loaded. When two files style one element, the owner's selector carries the higher
specificity, and load order never decides. Popups, dialogs, and toasts render in place, in the
browser's top layer: they stack by the order they opened, never by `z-index`, and they inherit from
the element that holds them.

| Stylesheet | Styles | Loaded by |
| --- | --- | --- |
| `app/globals.css` | Brand tokens, motion, base elements, the reduced-motion reset | The three root layouts |
| `portal/parts/shell/portal-workbench.css` | The portal's frame, forms, and glass dialogs | `app/admin/layout.tsx` |
| `portal/parts/shell/interaction-states.css`, `screen-chrome.css`, `wgi-paints.css` | Focus, press, and selection states; shared screen canvas/header/search chrome; shared `--wgi-*` paints | `app/admin/(portal)/layout.tsx` |
| `portal/parts/shell/header-commands.css` | The command buttons in a screen's header | Home, the Schedule's search, and the print sheet |
| `portal/parts/{request-record,booking,request-filters,print-requests}/*.css` | Each part's own classes | The part's components, and screens that wear those classes |
| `portal/screens/**/*.css` | One screen | That screen |

## Domains

Each domain owns one responsibility and the records behind it. The import column is the whole list:
anything missing from it is refused, apart from two exceptions below the table. Durable state is in
Medplum unless the column says otherwise, and `Basic` stands for a record this practice defines,
named by its code.

| Domain | Owns | May import | Durable state |
| --- | --- | --- | --- |
| `practice` | Facts about the practice: offices, hours, providers, languages, review destinations | — | None; facts are in source |
| `activity` | The Activity read, the names of every audited action, and the cases that need an administrator | `staff`, `notifications`, `requests`, `scheduling`, `patients`, `website` | `Basic` recovery cases. The business `AuditEvent` entries are written by whichever command they belong to |
| `clinical` | Clinical notes, document references, signing | `staff` | `DocumentReference` with its versions, `Provenance`, `Basic` signer grants |
| `billing` | Charges, payments, refunds, balances | `staff` | `Account`, `ChargeItem`, `Basic` ledger entries |
| `releases` | The release announcement and who has seen it | — | `Basic` release engagement |
| `telemetry` | Anonymous patient-site counts | `practice` | DynamoDB daily totals |
| `staff` | Accounts, roles, sign-in, passwords, tours | — | `Practitioner`, `PractitionerRole`, `Basic` staff intents and member state; Medplum's own accounts |
| `notifications` | Who is told about a new request, and telling them | — | The practice `Organization`'s contacts, `Communication` deliveries |
| `website` | Repository maintainers and website custody | — | GitHub; attempts are `Basic` external intents |
| `requests` | An appointment request: intake, the queue, contact attempts, closing, history, printing, retention | `practice`, `staff`, `notifications` | `Task`, `Person`, `QuestionnaireResponse`, `Basic` legal holds and dispositions |
| `scheduling` | Appointments, availability, provider hours, scheduling settings | `practice`, `requests`, `staff` | `Appointment`, `Slot`, `Schedule`, `HealthcareService`, `Location`, `Practitioner`, `Basic` practice configuration and preferences |
| `patients` | Lasting identity, demographics, request links | `requests`, `scheduling`, `clinical`, `staff` | `Patient` |
| `booking` | Turning a request into a patient and an appointment | `practice`, `patients`, `scheduling`, `requests` | None of its own |

- **Every domain may import `activity/contract/audit-actions.ts`**, the list of names a command may
  be recorded under.
- **Two record files are read across the table.** `scheduling` reads a patient's name and state
  through `patients/server/patient-record.ts`, and the early disposal in `requests` unlinks a visit
  through `scheduling/server/records/visit-record.ts`. Both files only translate a record.

`billing`, and in `clinical` everything but the list read, have no screen yet. Their contracts and
server functions are complete, and a screen reaches them through a Server Action in the same
domain.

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
| Business event | Evidence of an operation, without patient text, committed with it | The command that made it; read by `domains/activity/` |

- A request needs no patient. A request belongs to at most one patient; a patient can have several
  requests.
- A patient needs no request, appointment, clinical record, or bill.
- An appointment always belongs to one patient. Its source request is optional and must be linked
  to that same patient.
- Clinical records and billing entries belong to a patient. Any appointment they cite must be that
  patient's.
- **Only the booking calendar books a request.** `bookFromCard` reserves a slot, creates the
  appointment, and marks the request Booked in one transaction. Older history also holds booking
  handoffs, which recorded a time staff entered and made no appointment.
- Each entity has its own lifetime. Disposing of a request removes its links and leaves the
  patient, appointments, clinical records, and ledger in place
  ([Patient-request data lifecycle](#patient-request-data-lifecycle)).

## Screens and parts

A page in `app/admin/(portal)/` calls `requireRole`, reads through a domain, and renders one screen.
The screen changes state only by calling Server Actions.

| Screen | Reads on load | Changes state through |
| --- | --- | --- |
| Home, `/admin` → `portal/screens/home/` | `readHomeList` in `domains/requests/server/home-list.ts`; undelivered notices from `domains/notifications/server/deliveries.ts`; for an administrator, how many cases are open, from `domains/activity/server/recovery/recovery.ts` | The record card, booking, and Add request parts |
| Schedule, `/admin/schedule` → `portal/screens/schedule/` | `grid.ts`, `month.ts`, and `week-provider.ts` in `domains/scheduling/server/calendar/`, for the view being shown | `domains/scheduling/actions.ts`; a record opened here uses the same parts as Home, and its notes use `domains/requests/actions.ts` |
| Settings: providers, locations, appointment types → `portal/screens/settings/` | `readSchedulingSettings` in `domains/scheduling/server/settings/settings-read.ts` | `portal/screens/settings/shared/use-settings-command.ts` → `domains/scheduling/actions.ts` |
| Settings: staff | `domains/staff/server/staff-list.ts` | `domains/staff/actions.ts` |
| Settings: notifications | `domains/notifications/server/recipients.ts` | `domains/notifications/actions.ts` |
| Settings: software | `domains/website/server/maintainers.ts` | `domains/website/actions.ts` → GitHub |
| Activity, `/admin/audit` → `portal/screens/activity/` | `domains/activity/server/activity.ts`; an administrator also sees what needs attention, from `recovery/recovery.ts` beside it, and the Technical record, from `technical-record.ts` and `domains/releases/server/release-engagement.ts` | Closing a case that was dealt with: `domains/activity/actions.ts` |
| Print packet, `/admin/requests/print` | `domains/requests/server/request-print.ts` | One audit event, before anything prints |
| Review flyers → `portal/screens/flyers/` | `portal/screens/flyers/review-flyers.ts`, from `private/review-flyers/` | Nothing |
| Help → `portal/screens/help/` | Nothing; its words are in `portal/parts/shell/help-topics.ts` and `domains/staff/contract/tours.ts` | Replaying a tour: `domains/staff/tour-actions.ts` |
| Sign-in, the authenticator, and account setup → `portal/screens/sign-in/` | The session, or how far a sign-in has come | `domains/staff/sign-in-actions.ts` |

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
JSON API: a route handler exists only where a browser needs an address, such as a form post or a
protected file.

### HTTP interfaces

| Interface | Handler | Delegates to | Caller |
| --- | --- | --- | --- |
| `POST /api/requests` | `app/api/requests/route.ts` | `domains/requests/server/intake.ts` | The appointment form |
| `POST /api/requests/form` | `app/api/requests/form/route.ts` | `domains/requests/server/intake.ts`, then a `303` to the receipt page | The same form without JavaScript |
| `POST /api/telemetry` | `app/api/telemetry/route.ts` | `domains/telemetry/server/telemetry.ts` | The patient-site reporter |
| `GET /api/health` | `app/api/health/route.ts` | Nothing | The load balancer and the container's own check |
| `GET /api/ready` | `app/api/ready/route.ts` | `platform/readiness.ts` | A deployment, before it sends people here, and an operator afterwards |
| `GET /admin/review-flyers/assets/[filename]` | `app/admin/(portal)/review-flyers/assets/[filename]/route.ts` | `portal/screens/flyers/review-flyers.ts` | Flyer previews, printing, single-file downloads |
| `GET /admin/review-flyers/zip/[key]` | `app/admin/(portal)/review-flyers/zip/[key]/route.ts` | `portal/screens/flyers/store-zip.ts` | A flyer's "All three, as one .zip" |

`/api/health` says only that the process answers, so an outage of another system never takes down
the servers that would report it. `/api/ready` answers `200` when every setting is there, Medplum
lets in each identity, the project is this environment's own and has the definitions the app was
built with, and every table answers. Otherwise it answers `503`. It names which check failed and
never why; the reason goes to the log, without a value. `held` says that an operator is holding
writes, which does not make the app unready.

### Server Actions

Every action that touches protected data calls `requireRole` before it reads or writes, and passes
the staff member it returns to the server function. A command then checks that person's access
again, together with everything else it decides from, inside the
[guarded transaction](#the-guarded-command).

| File | Actions | Called from | Reaches |
| --- | --- | --- | --- |
| `domains/requests/actions.ts` | `commandRequest`, `addRequestNote` | The record card, through `use-record-commit.ts`; the note composer on the Schedule's patient and request records | `server/commands.ts` |
| the same file | `createStaffRequest` | The Add request dialog | `server/staff-request.ts` |
| the same file | `readFullRecord`, `readWeekRecordLine` | The full-record sheet and the print preview; a request opened on the Schedule | `server/record-reads.ts`; `server/home-line-for.ts` |
| `domains/booking/actions.ts` | `readCardMonth`, `bookFromCard` | The booking calendar, on Home and on the Schedule | `domains/scheduling/server/calendar/month.ts`; `server/book.ts`, with `server/register.ts` for a requester who is no patient yet |
| `domains/scheduling/actions.ts` | `readWeekAppointment`, `weekAppointmentCommand`, `undoAppointmentChange`, `readRescheduleTimes`, `canPlaceAppointment` | Appointment cards and Day dragging | `server/visits/` |
| the same file | `readOpenTimeTypes`, `readOpenTimeFit`, `bookOpenTime` | The card on an open time | `server/settings/settings-read.ts`, `server/visits/` |
| the same file | `readDayHoursFor`, `setDayHours`, `undoDayHours` | The Day view's Hours sheet | `server/settings/day-hours-read.ts`, `server/settings/day-hours.ts` |
| the same file | `rememberWeekProvider` | The Week view's provider choice | `server/calendar/week-provider.ts` |
| the same file | `applySettingsCommand` (administrators) | Settings: providers, locations, and appointment types, through `use-settings-command.ts` | `server/settings/command.ts` |
| `domains/patients/actions.ts` | `searchWeekPatients`, `findSchedulePeople`, `readSchedulePatient` | The open-time card, the Schedule's search, and the patient record it opens | `server/reads.ts`, `server/find-people.ts`, `domains/clinical/server/reads.ts` |
| `domains/notifications/actions.ts` | `addNotificationRecipient`, `toggleNotificationRecipient`, `updateRecipientLabel`, `removeNotificationRecipient`, `sendTestNotification` (administrators) | Settings: notifications | `server/recipients.ts` |
| `domains/staff/actions.ts` | `inviteStaff`, `resendStaffInvite`, `deactivateStaff`, `changeStaffRole`, `resetStaffSignIn`, `copyStaffSetupLink` (administrators) | Settings: staff | `server/management.ts` |
| `domains/staff/sign-in-actions.ts` | `loginAction`, `verifyFactorAction`, `restartSignInAction`, `logoutAction`, `endIdleSessionAction`, `requestPasswordResetAction`, `confirmAuthLinkAction`, `setPasswordAction`, `recoverPasswordAction` | The sign-in screens; the portal frame, to sign out | `server/sign-in.ts`, `server/own-account.ts`, `server/setup-links.ts`, `platform/session/` |
| `domains/staff/tour-actions.ts` | `startTourAction`, `endTourAction` | Help, and the tour | `server/own-account.ts` |
| `domains/website/actions.ts` | `inviteMaintainer`, `cancelMaintainerInvite`, `revokeMaintainer`, `checkMaintainerChanges` (administrators) | Settings: software | `server/maintainers.ts` → the GitHub bridge |
| `domains/activity/actions.ts` | `readActivityPage`, `reviewRecoveryCase` | The Activity feed as it scrolls; a case that needs an administrator | `server/activity.ts`, `server/recovery/recovery.ts` |
| `domains/releases/actions.ts` | `openPortalReleaseAction`, `acknowledgePortalReleaseAction`, `hidePortalReleaseAction`, `recordPortalReleaseGuideOpenAction`, `recordPortalReleaseDismissAction` | The release announcement | `server/release-briefing.ts` |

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
- The build needs no setting and no server. It carries the digest of the definitions it was written
  for (`medplum/manifest.json`), and the running app refuses to write to a project that has others.
- `scripts/build-workers.mjs` bundles each worker into one file. A worker's secrets are not in it:
  it reads them when it starts (`workers/settings.ts`).

### Request dispatch

`src/proxy.ts` is a narrow front door, not a global application layer. Its explicit matcher covers
the root locale redirect, legacy patient-query scrubbing on contact and appointment routes, and
the `/admin` subtree.

It performs three jobs:

1. `/` chooses `wgi-locale`, then `Accept-Language`, then English. The `307` response is
   non-cacheable and varies on language and cookie.
2. Legacy patient-bearing query parameters are removed with a `301` before a page or third-party
   resource can load them.
3. Admin requests get the portal's Content-Security-Policy with a new nonce, and an optimistic
   session check that keeps a live session from running out. The sign-in screens are open to
   everybody, and protected flyer assets answer for themselves.

All other routing belongs to the App Router. React Server Components are the default. Client
components own browser interaction, not durable business state. Route handlers validate their
own input even when the browser and proxy have already checked it.

## Main execution paths

### From a control to its durable state

Seven paths cover most of the application. Each starts at something visible and ends at the records
it changes. The sections after this one hold the contracts and guarantees behind each path.
`answerCommand` is the [guarded command](#the-guarded-command): besides the records named here,
every one of them writes a receipt and a business event and replaces the practice revision.

**A patient sends the appointment form.**

```text
AppointmentForm                                      site/components/appointment/AppointmentForm.tsx
  └─ POST /api/requests                              app/api/requests/route.ts
      └─ processIntake()                             domains/requests/server/intake.ts
          ├─ verifySubmission()                      the identity the page was handed out with
          ├─ gatePublicRateLimit()                   throttle
          ├─ answerCommand()  ─────────────────────► Task, Person, QuestionnaireResponse,
          │                                          one Communication per recipient
          └─ after the reply: deliver()              domains/notifications/server/deliveries.ts
              └────────────────────────────────────► email
```

Without JavaScript the form posts to `/api/requests/form`, which calls the same `processIntake`
and answers with a one-time receipt. The new request appears on Home at its next read.

**Staff open Home.**

```text
/admin                                               app/admin/(portal)/(home)/page.tsx, after requireRole
  └─ readHomeList()                                  domains/requests/server/home-list.ts
      ├─ readRows()  ◄────────────────────────────── every open request, in attention order
      │   └─ orderQueueRows()                        domains/requests/server/queue-attention.ts
      ├─ readClosedRows()  ◄──────────────────────── the 60 newest closed ones
      ├─ recordAccess()  ──────────────────────────► AuditEvent: who saw a list, and how long it was
      └─ lineFor()                                   domains/requests/server/home-line-for.ts
          └─ HomeWorkbench ─► HomeDashboard ─► LineList ─► LineRow
```

A link to a request outside both windows is read by itself through `readWorkedRow`. A failed
read shows as a failure, never as an empty list.

**Staff record a contact attempt and press Save.**

```text
RecordCard                                           portal/parts/request-record/record-card.tsx
  └─ useRecordCommit()                               portal/parts/request-record/use-record-commit.ts
      └─ commandRequest()                            domains/requests/actions.ts, requireRole
              └─ executeRequestCommand()             domains/requests/server/commands.ts
                  └─ answerCommand()  ─────────────► Task
```

No call and Close request take the same path. Appointment scheduled opens the booking calendar
instead.

**Staff book an appointment from a record.**

```text
BookingStrip / booking calendar                      portal/parts/booking/, on Home and on the Schedule
  ├─ useCardMonth() ─► readCardMonth()               domains/scheduling/server/calendar/month.ts
  └─ useCardBooking() ─► bookFromCard()              domains/booking/actions.ts, requireRole
      └─ bookCard()                                  domains/booking/server/book.ts
          ├─ patientForRequest()                     server/register.ts, when no patient is known
          │   └─ answerCommand()  ─────────────────► Patient, and the Task now refers to it
          └─ executeAppointmentCommand()             domains/scheduling/server/visits/command.ts
              └─ answerCommand()  ─────────────────► Appointment, its Slots, and the source Task
```

Registering the requester and booking are two commands. If the booking is refused, the patient
stays registered and linked, and trying again books that patient. Booking another visit for a
known patient takes the same path with no source request. Booking an open time on the grid uses
`bookOpenTime` in `domains/scheduling/actions.ts` and the same command.

**Staff look up a patient on the Schedule.**

```text
Schedule search                                      portal/screens/schedule/search/schedule-search.tsx
  └─ findSchedulePeople()                            domains/patients/actions.ts, requireRole
      └─ findPeople()                                domains/patients/server/find-people.ts
          │
          ├─ a patient ─► PatientRecordSheet         portal/screens/schedule/records/patient-record-sheet.tsx
          │    └─ readSchedulePatient()              domains/patients/actions.ts
          │        ├─ readPatient()                  demographics, visits, linked requests
          │        ├─ listClinicalRecords()          notes, then document references
          │        └─ readHomeLine()                 the latest linked request, as a Home line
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
          └─ executeSchedulingSettingsCommand()      domains/scheduling/server/settings/command.ts
              └─ answerCommand()  ─────────────────► Practitioner, Location, HealthcareService,
                                                      Schedule, Slot, the practice configuration

Staff                                                portal/screens/settings/staff/
  └─ inviteStaff(), …                                domains/staff/actions.ts, administrators
      └─ inviteAccount(), …                          domains/staff/server/management.ts
          ├─ answerCommand()  ─────────────────────► Practitioner, PractitionerRole, a staff intent
          └─ then the account worker  ─────────────► the Medplum account, and the setup email

Notifications                                        portal/screens/settings/notifications/
  └─ addNotificationRecipient(), …                   domains/notifications/actions.ts, administrators
      └─ addRecipient(), …                           domains/notifications/server/recipients.ts
          └─ answerCommand()  ─────────────────────► the practice Organization

Software                                             portal/screens/settings/software/
  └─ inviteMaintainer(), …                           domains/website/actions.ts, administrators
      └─ sendInvitation(), …                         domains/website/server/maintainers.ts
          ├─ answerCommand()  ─────────────────────► an external intent, before anything is asked
          ├─ askGitHub()  ─────────────────────────► the bridge ─► GitHub
          └─ answerCommand()  ─────────────────────► how it ended, by what GitHub lists
```

**Staff print requests.**

```text
PrintRequestsSheet                                   portal/parts/print-requests/print-requests-sheet.tsx
  └─ /admin/requests/print?ids=… or ?status=…        app/admin/(portal)/requests/print/page.tsx, requireRole
      ├─ prepareIdRequestPrintPacket(), …            domains/requests/server/request-print.ts
      │   └─ readFullRecords()  ◄─────────────────── requests with their notes, history, and emails
      ├─ recordAccess()  ──────────────────────────► AuditEvent, before any patient detail renders
      └─ PrintPacket                                 portal/parts/print-requests/print-packet.tsx
```

### The guarded command

Every change to the clinical record goes through `runCommand` in `platform/medplum/command.ts`.
`docs/medplum-port-map.md`, section 6.1, is its specification. Medplum has transactions and
conditional updates, but no lock that covers a decision made from several records, so the practice
has one record that stands for all of them: the practice revision.

1. The screen sends the command with a key it made once. The server signs what was asked for with
   `WORKFLOW_COMMAND_HMAC_KEY` and leaves an unresolved handle in DynamoDB.
2. It reads the revision first, then the access record of whoever asked. Someone without access
   gets no answer, not even an earlier one.
3. It looks for the receipt of this key. When there is one and the signature matches, that recorded
   answer is given again, before anything is found out of date. The same key with other work is
   refused.
4. It refuses to go on while an operator holds writes, or when the project has other definitions
   than this app was built with.
5. It reads everything the decision depends on, and decides.
6. One FHIR transaction then carries every change, the append-only receipt, the business event,
   and a new revision, on condition that the revision is still the one from step 2. Every changed
   record carries its own version condition as well.
7. When another command was first, this one starts again from step 2, and finds either its own
   receipt or what the winner left. When no answer came, it asks again with the same key.

Two commands that read the same state can therefore never both commit, whatever they read. The
price is that commands of the practice take turns; `test/integration/timing.test.ts` measures it.

A command ends in one of three ways: its answer, a refusal with nothing changed, or **pending**,
when the outcome could not be proven in time. Pending is said in those words, and the screen sends
the same command with the same key until it knows. `portal/parts/shell/feedback/confirm-save.ts`
keeps the key and the work on screen meanwhile. Someone who leaves gets the outcome from the
[reconciliation job](#recovery) instead.

A transaction updates at most 50 records, which is Medplum's own limit. The commands that reach
the most are changes to a visit type, to the booking interval, and to a provider's visit types,
because each visit type is stored once per office and each provider once per period of hours. A
practice of 12 providers with two periods each and 12 visit types fits
(`test/unit/scheduling/limits.test.ts`). A larger change is refused whole, with nothing saved.

### How a screen reads

`answerRead` in `platform/session/answer-read.ts` is how the portal's screens read. A read that is
asked something is declared with `readerOf`, which checks the question first. `answerRead` reads with
the token of the person who asks, so their own access policy has a say. When the revision moved
between its first read and its last, it reads again, so a page never pairs a visit from before a
command with its request from after it. Before anything about a patient is shown, it stores who saw
it: an entry that cannot be kept means a page that is not shown. Reads are searches sent as
`POST`, which keeps names and numbers out of addresses and server logs.

A search follows every page to its end or fails. No screen shows part of an answer as all of it.

### Localized patient reads

A route under `app/[locale]/` validates its locale, loads the typed dictionary, and combines it with
source-owned facts from `domains/practice/` or content from `site/content/`. Patient pages read
their copy from this repository and from nowhere else. The pages that carry the appointment form are
rendered for each visit, because each form gets its own signed identity; the rest are static.
Metadata helpers, sitemap generation, legacy redirects, and page links share the canonical apex
origin from `domains/practice/site.ts`.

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
2. `requestInputSchema` validates the wire payload, field limits included.
3. The submission identity must be one this server signed when it rendered the form, and no older
   than 24 hours. It is what makes sending a form twice safe.
4. A domain-separated HMAC of the visitor's address enters the shared rate limiter in DynamoDB. The
   address itself is never stored.
5. One guarded transaction writes the request, the requester, the answers, and one message record
   for each notification recipient. The identity that writes them cannot read any request.
6. Only a confirmed transaction may be answered with success. An outcome nobody can confirm is
   `pending`: the form keeps what was typed and sends the same submission again.
7. The no-JavaScript path issues a one-time receipt, then returns `303` to a localized receipt
   page. The URL contains only an opaque token; DynamoDB keeps its hash, and opening the page
   uses it up.
8. Once the reply has been sent, `after()` from `next/server` attempts PHI-free notification
   delivery. Delivery failure never removes or downgrades the accepted request. A graceful stop
   finishes this work first; a server killed before it finishes leaves the messages waiting for the
   [routine worker](#workers), and Home's delivery warning counts any still waiting after five
   minutes.

The request stays authoritative even when email delivery is ambiguous or fails.

### Portal identity, authorization, and reads

The proxy turns away a request whose session has ended and keeps a live one from running out, but
every protected page, handler, and Server Action authorizes again through `requireRole` in
`platform/session/auth.ts`.

`requireRole` opens the session behind the cookie, then reads the person's own access record, a
`PractitionerRole`, with that person's own Medplum token. The record supplies active state, role,
and onboarding, and the moment before which every sign-in is over. Nothing the browser sends is an
authorization source, and a clinician on the calendar has no access unless their record says so.

When the session store or Medplum gives no answer, `requireRole` throws `PortalUnavailableError`
(`platform/session/availability.ts`) instead of treating staff as signed out. It fails closed:
nothing is read, run, or shown. Pages answer with `src/app/admin/error.tsx`, private handlers with
503, and the proxy refuses in the same way when it cannot read the session itself.

Reads go through `platform/http/bounded-reads.ts`: one retry after 150 ms, and a deadline of 4 s
for the authorization reads and 10 s for page data. Writes are sent once, because a write that
timed out may still have happened; the [guarded command](#the-guarded-command) finds out.

What `requireRole` returns is the actor every staff operation takes first. The account, recipient,
and maintainer operations also call `assertAdmin(actor)`, so a mistake in their actions cannot open
them. Every command then reads the access record again, under the practice revision its transaction
depends on, so access taken away a moment earlier stops the command.

A read assembled from several records decodes each of them with its owner's contract before the UI
branches on it. A record that does not read is an incident: the read fails, and the
[recovery job](#recovery) opens a case. A failed read stays distinct from an empty queue or empty
history.

Request worklists come from `readRows` in `domains/requests/server/queue.ts`, which puts rows in
attention order with the newest activity and who did it. `readRequestWorklist` in
`domains/requests/server/worklist.ts` pages over the same rows with exact status counts and the
matching Previous and Next neighbors. Search is a literal, case-insensitive match against name,
phone, and email. Status, attention group, location, and received-time filters apply before paging;
equal sort times use the request ID as a stable tie breaker. Home loads every open request, because
its filters operate on already-loaded rows, and the 60 newest closed ones beneath them.

### Appointment-request commands

A command says what staff chose. The server decides whether the request may take it:

```text
domains/requests/actions.ts commandRequest()
  └─► requireRole(), contract/command.ts                who is asking, and a command that exists
      └─► server/commands.ts                            signs the choice, resolves its date
          └─► server/workflow-rules.ts workAfter()      which states take it, and what it leaves
              └─► answerCommand()                       receipt, version, transaction
```

`workAfter` is the only copy of the rules. The record card, a visit booked, moved or cancelled for a
request, and Undo all go through it. Each decision stays on the request's `Task` with its author,
its time, and where the request stood before; notes are records of their own. Successful actions
revalidate the affected portal routes. Date choices are signed as staff made them, before they are
resolved. A retry after midnight or after an explicit date passes replays its original stored result
instead of choosing a new date or rejecting a save that already succeeded.

Undo of a request adds a compensating decision and puts back where the request stood, only while the
decision it takes back is still the latest and no older than 15 minutes. It never deletes history.
No portal surface issues it for a request alone: it runs as part of an appointment's Undo.

Read `workflow.ts` and `command.ts` in `domains/requests/contract/`, and `workflow-rules.ts` in
`domains/requests/server/`, before changing states, commands, queue ordering, history, Undo,
staff-facing labels, or workflow controls.

Contact completion is the explicit `record_contact_and_close` command. It carries the contact
result (`reached`, `voicemail`, or `no_answer`) and an optional note. It is legal from New and
Contacted. One transaction saves the contact fact, closes the request with `no_further_contact`,
clears its callback, and raises the request's version once.

`No call` is this explicit completion intent. A missing callback on `record_contact_attempt`
remains invalid; it never implicitly closes a request. A changed save against a stale version
is rejected. Concurrent copies of the same save return the same receipt. The completion reason is
not available through ordinary close or legacy classification commands, since those commands do not
record the required contact fact.

### Staff-authored appointment intake

The Add request dialog (`portal/parts/add-request/staff-request-form.tsx`), opened from Home and
from the Schedule's search, uses the patient field contract but has its own command,
`addStaffRequest` in `domains/requests/server/staff-request.ts`. It writes the request, its staff
origin, the event, and the receipt together. Exact retries return the original request. Reusing the
key with different details conflicts and changes nothing.

This path sends no notification because staff already created the queue record. It does not create a
separate patient or appointment.

### Patient registry

A `Patient` gives a person a stable identity independent of an intake request. A name is required;
birth date, phone, and email are optional. Registration never requires an appointment, clinical
entry, or bill. The intake paths create requests independently: someone who only sent a form is a
`Person`, the requester, and not yet a patient.

`executePatientCommand` in `domains/patients/server/commands.ts` accepts the strict command contract
in `domains/patients/contract.ts`. Active, onboarded staff can register patients, update
demographics, and explicitly link or unlink a request. Only administrators can archive or restore
a patient. Archiving preserves history and blocks demographic edits and new request links.
An update sends the complete demographic fields; omitted optional fields become null.

The command verifies the actor, the expected patient version, and who the request belongs to before
changing anything. Every version of the record says which command made it, by whom and when, so the
server's own history is the record's history. A request belongs to at most one patient. Staff must
explicitly unlink it before choosing a different patient. Registration never automatically merges
identities or changes the intake's submitted details.

A search is a Server Action, which keeps identifying search terms and name cursors out of URLs, and
goes to Medplum in the body of a request rather than its address. `readPatient` returns the patient,
up to 50 versions, up to 50 linked requests, and up to 100 visits, with totals.

Disposing of a request removes its link without deleting the patient or the patient's history.
Nothing deletes a registered patient; a patient retention policy and any destructive cleanup require
a separate contract.

### Patient billing

`executeBillingCommand` in `domains/billing/server/commands.ts` and `readPatientBilling` in
`domains/billing/server/reads.ts` follow the strict contract in `domains/billing/contract.ts`. No
screen or action calls them yet. The ledger records charges and payments already handled by the
practice, in integer USD cents. It does not process payments or store card credentials. A patient
can be registered, linked to an intake request, and scheduled without a billing account. Reading a
patient with no ledger returns a zero balance, version zero, and empty history without creating
records.

A charge is a `ChargeItem`; a payment, refund, adjustment, or reversal is a record of its own; the
`Account` holds the balance the last entry left. Every read adds the entries up again, and a ledger
that does not add up is an incident, never a balance. Every entry belongs to one patient, and the
command checks that an appointment or an earlier entry it names belongs to the same one. Staff can
record charges and payments; refunds, signed adjustments, and reversals require an active, onboarded
administrator. An archived patient's balance can still be settled.

A billing command requires the account's current version, independent of patient and appointment
versions. No command edits or deletes a recorded entry. A reversal appends the opposite amount and
names the original entry. A payment can only be refunded up to its unrefunded amount; its
outstanding refunds must be corrected before the payment itself can be reversed.

Reads return the balance and up to 100 entries, newest account version first, with a cursor for
older entries and an exact total. Retention never removes billing records. Billing screens compose
these functions through Server Actions; payment processing, insurance claims, imported balances, and
billing retention require their own contracts.

### Optional clinical records

`domains/clinical/server/` offers the contract in `domains/clinical/contract.ts` to active,
onboarded staff. The Schedule's patient record lists a patient's records; the commands, the full
read, and the signer list have no screen yet. A registered patient can have no clinical records. A
record permanently belongs to its patient; an optional appointment and any amended record must
belong to that same patient.

A record is a `DocumentReference`: a note, whose words are its attachment, or a pointer to a
document kept elsewhere. A pointer names the source system, its document identifier, and an optional
supplied SHA-256 value. The app does not fetch an arbitrary URL, provide public document access, or
establish that a source document has been copied or verified. Document access and import require
their own verified contracts.

An author edits a draft using its current version. Only an explicitly enabled clinical signer
can sign their own draft. Administrator access does not imply signing authority; administrators
assign or revoke that permission for an active, onboarded staff member. The permission is a record
of its own, read under the same revision as the signature it allows.

Signing preserves the content and author, and writes a `Provenance` beside the record that no
identity of the portal can change. Corrections create a new draft amendment whose source version and
patient remain fixed. Only one non-erroneous direct amendment can exist for a record; subsequent
amendments follow the signed correction. Entering a record in error retains its content and prior
signature with an explicit reason. Authors may correct their own drafts; signed records require the
author's signing permission or an administrator's explicit entered-in-error action. Nothing deletes
a clinical record or erases a version.

Patient lists return up to 100 summaries without note text. Detail history pages contain up to 20
versions to bound large clinical-text responses, with a cursor for all older ones. Clinical
retention, source-document custody, practice adoption, and Production rollout remain explicit
operational decisions.

### Appointment scheduling

`domains/scheduling/server/` holds the visits (`visits/`), the calendar's reads (`calendar/`), the
settings (`settings/`), and how each is stored (`records/`), with the contract in
`domains/scheduling/contract/`. Administrators maintain scheduling providers, locations,
appointment types, recurring hours, and dated exceptions. These records are independent of the
approved provider biographies and location copy on the patient website. No hours or providers
are inferred from public content.

Active, onboarded staff can book, reschedule, cancel, check in, complete, or mark an appointment
as a no-show. Each appointment permanently belongs to one registered patient. Clinical and billing
records are optional. A source request must already be linked to that patient; removing the intake
link preserves the appointment. A new booking with a source request also requires its reviewed
version. The command reserves the appointment and marks the request Booked in one transaction.

A visit that holds time holds it as `Slot`s: the visit with its preparation on the provider's
calendar, and the visit itself at the office. A visit booked from a request moves the request with
it, both in the same transaction or neither (`visits/coordination.ts`):

| What staff do | The visit | The request |
| --- | --- | --- |
| Book | Reserved | Booked, at the visit's time |
| Reschedule | The new time; the old one is free again | Still Booked, at the new time |
| Cancel, and call again | Cancelled, and its time is free | Contacted, with the chosen practice day at 8 a.m. to call again |
| Cancel, and close | Cancelled, and its time is free | Closed, because the patient won't schedule |
| Check in, complete, no-show | The new status, and its time stays held | Unchanged |
| Undo | As it was before the change, if its time is still free | As it was before the change, if that change is still its latest |

A cancellation of a visit booked from a request has to say which of the two it is; one without
an answer is refused. Separate request commands that would split an active coordinated appointment
are refused as well. The appointment read returns the current request version and the corresponding
change evidence.

Appointment types supply duration and provider preparation time. Each booking saves those values;
later type edits leave existing reservations unchanged. Rescheduling keeps the saved values unless
staff explicitly select a type and its current version. `visits/reservation.ts` refuses provider
overlaps across locations, including preparation time, and patient overlaps across providers. It
reads both under the practice revision its transaction depends on, so of two bookings that want the
same time only one is ever saved. Cancelled appointments release capacity. Completed and no-show
appointments retain their historical slots.

Recurring hours use America/New_York. One-off availability can extend those hours; an overlapping
unavailable exception takes precedence. The entire provider reservation must fit one available
window. A change of hours cannot strand a future scheduled or checked-in appointment, and time off
or a closed day names the visits it covers instead of cancelling them. The server accepts absolute
local dates and minute times, rejecting missing or repeated daylight-saving times. A new booking or
reschedule must start in the future.

Open times come from Medplum's own `$find` (`discovery.ts`) and are checked against the same records
read directly. When the two disagree, no time is offered. The answer covers one day or one month and
applies hours, exceptions, buffers, provider reservations, and the selected patient's appointments.
A rescheduling query can exclude the appointment being moved and preserve its duration. Availability
is a read at a stated time; saving checks it again.

Undo compensates the latest appointment command within 15 minutes and rechecks any reservation it
restores. An Undo cannot be undone. Check-in requires the appointment's practice date; completion
requires check-in; no-show requires the start time to have passed.

Calendar filtering uses interval overlap, including appointments that begin before the visible
range. Settings are read whole, because the practice is small. One save changes at most 50 stored
records, which is Medplum's limit for a transaction; `test/unit/scheduling/limits.test.ts` holds the
largest settings changes to it for twelve providers with twelve appointment types. Retention never
removes appointments or scheduling configuration; their retention requires a separate decision.

## State and persistence

### Sources of truth

Medplum holds the practice's records as FHIR resources, one project per environment. DynamoDB holds
what the portal needs to run and nobody needs to keep. The names, systems, and codes the portal adds
to FHIR live in `platform/medplum/names.ts` and are defined in `medplum/definitions/`.

What a record keeps in the practice's own extensions is one table in the file that maps it, built
with `platform/medplum/record-fields.ts`. The record's type, its check, and both directions of the
mapping come from that table, so a new fact is one new row. Only facts that FHIR has an element for
are mapped by hand.

| Concern | Source of truth | Main access path |
| --- | --- | --- |
| Practice facts | `domains/practice/` | Static/RSC reads |
| Patient copy | `site/localization/dictionaries/`, `site/content/` | Static/RSC reads |
| Review destinations and approved flyer bytes | `review-targets.json` and `private/review-flyers/` | `portal/screens/flyers/review-flyers.ts` and the protected asset routes |
| Whether a change went through | The practice revision and the append-only receipts, each a `Basic` | `platform/medplum/revision.ts`, `platform/medplum/receipt.ts` |
| Staff passwords and authenticators | Medplum's accounts | `platform/session/identity-provider.ts`, and the account worker |
| Staff access, role, and preferences | `PractitionerRole`, beside the person's `Practitioner` | `platform/session/member.ts` |
| Account changes under way | A staff intent (`Basic`) | `domains/staff/server/staff-intent.ts`, and the account worker |
| Appointment requests and every decision on them | `Task`; the requester is a `Person`, the answers a `QuestionnaireResponse` | `domains/requests/server/` |
| Request notes, and emails to staff with what became of them | `Communication` | `domains/requests/server/`, `domains/notifications/server/deliveries.ts` |
| Patient identity and its history | `Patient` and its versions | `domains/patients/server/` |
| Appointments and the time they hold | `Appointment`, `Slot` | `domains/scheduling/server/visits/` |
| Providers, offices, visit types, and hours | `Practitioner`, `Location`, `HealthcareService`, `Schedule`, `Slot` | `domains/scheduling/server/settings/` and `records/` |
| Booking interval, and the order and icons of visit types | The practice configuration (`Basic`) | `domains/scheduling/server/records/configuration-record.ts` |
| Clinical records and signatures | `DocumentReference`, `Provenance` | `domains/clinical/server/` |
| Who may sign | A permission of its own (`Basic`) | `domains/clinical/server/signers.ts` |
| Patient balances and permanent billing entries | `Account`, `ChargeItem`, and ledger entries (`Basic`) | `domains/billing/server/` |
| Notification destinations | The practice `Organization` | `domains/notifications/server/recipients.ts` |
| Portal release engagement | One record per person (`Basic`) | `domains/releases/server/` |
| Who did what, and who saw what | `AuditEvent` | Written with each command and by `platform/medplum/access-evidence.ts`; read by `domains/activity/server/` |
| Trouble somebody has to look at | Recovery cases (`Basic`) | `domains/activity/server/recovery/` |
| Repository maintainer state | GitHub | Live reads through the bridge; only the intent to change it is stored |
| Portal sessions, setup links, and unresolved commands | DynamoDB `sessions`, sealed, with an end | `platform/session/`, `platform/store/operations.ts` |
| Throttles and one-time receipts | DynamoDB `rate-limits`, `confirmations` | `platform/store/` |
| Patient-site aggregates | DynamoDB `telemetry` | `domains/telemetry/server/telemetry.ts` |

Browser storage contains preferences and interaction state only. The locale cookie selects a
language, local storage remembers notice dismissal, and the session cookie holds a random handle
that says nothing by itself. None is authoritative business state.

### Atomicity and uncertain external outcomes

Everything that would mislead if partly applied is one [guarded command](#the-guarded-command): the
records, the receipt, and the business event are saved together or not at all. What Medplum's
transaction cannot reach is written down first and carried out after:

| Outside | What is written first | Who carries it out | When the outcome is unclear |
| --- | --- | --- | --- |
| Medplum's account system | A staff intent, with the access it takes away at once | The account worker | Every step looks before it acts, so it is tried again |
| Email | A message record with a version of its own | `deliver()` after the reply, or the routine worker | `unconfirmed`, and never sent again |
| GitHub | An external intent | The web process, through the bridge | It stays open until a read of GitHub settles it |

A role that is taken away stops working when the command is saved. A role that is given works once
the account worker has given it.

The print packet follows the same honesty rule at a different boundary. It is read-only: the route
(`app/admin/(portal)/requests/print/page.tsx`) prepares either every request in the chosen statuses
or exactly the chosen request ids (`ids` wins over `status`) through
`domains/requests/server/request-print.ts`. That reads whole records from one moment
(`domains/requests/server/record-reads.ts`), checks every record against the choice, orders them
oldest first by creation time, then id, and fails the whole packet when a read fails or a chosen id
is missing. It then stores one event (`requests.print_new`: `row_count`, `status_filter` or null for
chosen ids, and `request_ids` in print order) before any patient detail renders; an event that
cannot be stored shows the failure page instead of the packet. Opening or cancelling the browser
print dialog changes nothing. The live queue remains authoritative after the snapshot.

### Definitions and the operator's tool

`medplum/` is the reviewed description of a project: extensions, profiles, questionnaires,
terminology, and search parameters in `definitions/`, one access policy per identity in `policies/`,
and the server's and the project's settings in `settings.json`. `manifest.json` holds one digest
over all of them. `npm run -s medplum -- manifest` writes it, and
`test/unit/medplum/definitions.test.ts` fails while it is out of date.

The app is built with that digest. It refuses every change while the project it talks to was
deployed from other definitions, and `/api/ready` answers 503, so a half-finished release cannot
write. Reads go on.

`npm run -s medplum -- help` lists what an operator can do. The ones a release uses:

| Command | What it does |
| --- | --- |
| `hold`, `open` | Stops and allows every change, for the practice and its workers alike. `open` refuses while a check finds a difference or an import is unverified |
| `deploy` | Brings a held project to this checkout's definitions. Running it twice changes nothing the second time |
| `check` | Compares the project with the checkout: definitions, policies, features, and who is a member. `--hold` holds writes when they differ |
| `canary` | Sends transactions that must fail at each step and proves that nothing of them stayed |
| `grant`, `revoke` | Creates and removes the short-lived identities for an import, a custodian, or an operator. One that is a day old counts as a difference |
| `administrator` | Invites the first administrator, or lets the only one start over |

A definition only grows: add an extension, a code, or a search parameter first, deploy the app that
uses it, and take the old one out in a later release. The order of a release is hold, deploy the
definitions, deploy the app and the workers built with them, check, open.
[`CONTRIBUTING.md`](CONTRIBUTING.md#changing-the-definitions) has the steps for a change.

### Moving the former portal's records

The portal before this one kept its records in Postgres. `medplum/importer/` moves them once, while
both sides are held: `legacy/freeze.sql` makes the former database refuse every write,
`legacy/export.sql` exports it, and `import` and `reconcile` build and compare the records. Every
record keeps the id staff and links know it by, its history, and its author. An import that is run
twice or interrupted continues where it stopped, and one that differs from its source by anything
unexplained leaves the project held. `test/integration/move.test.ts` runs all of it on fictional
records, an Undo across the move included. `medplum/importer/legacy/unfreeze.sql` gives the former
database back.

### Recovery

The routine worker's reconciliation job looks for changes that did not end the way they should. It
is a guarded command itself: once its transaction has replaced the revision, a change that was cut
off before it can no longer arrive. It then settles every unresolved handle by its receipt and
compares the records:

- each receipt has its business event, and no key was recorded for two changes;
- no provider and no patient is in two places at once, and every visit holds its time and nothing
  else does;
- a request and the visit booked from it say the same;
- every record reads.

What it finds becomes a recovery case. Home tells administrators how many are open, and Activity
says what each is about. It never repairs anything, and never guesses an actor or an outcome. A case
about records closes when the job finds them whole again; one that nothing can prove right later,
such as a change that was never saved, closes when an administrator says it was dealt with. The log
carries only `recovery-case-opened` and a random code, for an alarm. Account and GitHub changes that
stay open for more than ten minutes are listed there too.

Backups are the hosting account's: point-in-time recovery of Medplum's database and of the
`telemetry` table. Sessions, throttles, and receipts are not restored; people sign in again.

### Classes of data

| Class | Where it may be | Where it must never be |
| --- | --- | --- |
| Patient data: names, contact details, reasons, notes, appointments, clinical and billing records | Medplum, and the portal's pages for signed-in staff | Logs, URLs, emails, DynamoDB, telemetry, GitHub, events, recovery alerts |
| Staff data: names, work email addresses, roles | Medplum, the portal, and the recipient of an email. Medplum's own log names the address of a failed or finished sign-in, so that log is as private as the staff list | Telemetry, the public site, this app's logs |
| Credentials: tokens, setup links, keys | Tokens sealed in DynamoDB; keys in the environment of the one process that needs each | Browsers, images, logs, this repository |
| Evidence: receipts, events, and the events Medplum stores of its own for each call | Medplum. Ids, codes, counts, and times, never words anyone wrote: `redactAuditEvents` in `medplum/settings.json` keeps names out of Medplum's own | Anywhere it could be changed: no identity may update or delete it |
| Aggregates: page views by day | DynamoDB `telemetry` | Joined with anything about a person |

Fictional data is marked as such (`@mock.com`, `555-01xx`), and is the only data development and
tests use.

## Trust boundaries

- **Five locales move together.** `en.ts` defines the patient dictionary type. Patient-facing
  copy changes land in EN, ES, VI, KO, and AR; localized content uses the same paired shape.
- **The proxy is not authorization.** It keeps sessions alive and rejects obvious unauthenticated
  requests. Every protected interface still calls `requireRole`.
- **An unanswered check is a refusal.** An outage of Medplum or the session store never grants
  access and is never reported as a sign-out.
- **Authorization is server-owned.** The person's `PractitionerRole` is the source of role and
  active state, and nobody can write their own. Never authorize from anything the browser sends.
- **Medplum is private.** Only this app's servers and workers reach it, over TLS with a pinned
  certificate authority. No page, script, or browser knows its address.
- **Staff read as themselves; commands write as their domain.** A person's own policy grants no
  write. Each domain has an identity that may touch only its own kinds of records, and past receipts
  and events not at all. `platform/medplum/clients.ts` lists them, and
  `test/unit/medplum/denial.test.ts` asks as each for what it must not get.
- **No standing administrator.** The web process holds no credential that can create an account or
  change a policy. The account worker does, takes no instructions from outside, and runs apart from
  everything else. An account without exactly one role's policy is closed by the next round.
- **Patient data stays inside protected portal records.** Patient fields never enter notification
  emails, URLs, logs, event details, analytics, GitHub, or provider diagnostics.
- **Success follows durable persistence.** Intake and portal actions never present a saved state
  before Medplum confirms it. Failure and unknown remain distinct.
- **Staff work is accountable.** A change and the event that names its author are one transaction.
  A page with patient data is shown only once the record of who sees it is stored.
- **Secrets remain server-only.** Nothing uses `NEXT_PUBLIC_*`. Client identities, encryption,
  signing, email, and GitHub App credentials must not reach client modules, and each worker gets
  only its own.
- **The portal runs only its own scripts.** `platform/http/portal-policy.ts` gives every `/admin`
  page a strict Content-Security-Policy with a nonce of its own.
- **Every HTTP boundary validates.** Route handlers, Server Actions, provider responses, and stored
  records are untrusted until decoded by their owning contract.

[`.env.example`](.env.example) is the exact variable inventory, by the process that reads each. The
delivery identity is the only one that two processes hold: the web process sends a new request's
email right after its reply, and the routine worker sends what was left.

## Behavior-owning subsystems

### The Medplum client

`platform/medplum/` is the only code that talks to Medplum, and `connection.ts` the only place an
SDK client is built. Its caches, retries, batching, and logging are off: a cached answer could
decide a booking, a repeated write could make two, and a logged request could name a patient. Lint
refuses `@medplum/*` and `@aws-sdk/*` anywhere else in `src/`.

| Module | What it is for |
| --- | --- |
| `clients.ts`, `user-client.ts` | A connection as one of the app's identities, or as the signed-in person |
| `search.ts`, `search-form.ts` | Searches that are complete or fail, sent as `POST` |
| `transaction.ts` | Collects one command's changes, checks their number, and believes an answer only when it accounts for every one |
| `command.ts`, `command-signature.ts`, `receipt.ts`, `revision.ts` | The [guarded command](#the-guarded-command) |
| `fhir.ts`, `names.ts` | Reading and writing elements and extensions; every system, code, and extension address |
| `access-evidence.ts` | Stores who saw what |
| `failure.ts` | What went wrong as a kind, never in the server's words, because those can quote a record |

`command-signature.ts` signs commands. The receipt keeps the signature beside the key, so the same
key with different work is refused. Signatures outlive a deploy: the bytes must not change, and
`test/unit/medplum/command-signature.test.ts` holds them. A key signed before the move from the
former portal is refused as a conflict instead of being carried out twice.

### Staff authentication

Medplum owns passwords and authenticators; the portal owns the screens, the session, and access. The
browser never speaks to Medplum. Signing in takes a password and then a code from an authenticator
app; nobody has a session before both, and nobody can go on without setting an authenticator up
(`domains/staff/server/sign-in.ts`). Every way of not getting in gives the same answer, except an
outage, which says so. Tries are counted per account and per address, and a try that cannot be
counted is refused.

A session is a random handle in an `HttpOnly` cookie. DynamoDB files it under the handle's hash with
Medplum's tokens sealed, so neither the table nor the cookie alone opens anything. It ends after 30
minutes without use, after 12 hours in any case, when the person signs out, and when their access
record says every earlier sign-in is over. An open screen signs itself out after the same 30
minutes, with a warning first.

Invitation and reset links work once, for an hour, and a newer one replaces them. The secret stays
in the URL fragment until the confirmation page removes it and the person presses a button. A
password change whose end nobody saw is told as such.

Only the account worker can create an account, give it a role, or make it forget an authenticator.
The first administrator, and an only administrator who lost their authenticator, come in through
`npm run -s medplum -- administrator`; no screen leads there.

### Workers

Three small functions run beside the web process. `npm run build:workers` bundles each from
`workers/`, and none of them listens to the internet.

| Worker | Started by | What it does |
| --- | --- | --- |
| `workers/routine/` | A schedule per job, each naming its job in the event | `deliveries` sends emails that are still waiting; `reconciliation` is the [recovery](#recovery) job; `retention-preview` counts what the retention rules would apply to, and removes nothing |
| `workers/account-admin/` | A schedule, every minute | Closes any account that is not held to exactly one role's policy, then carries out the staff intents that are due. It needs a time limit of at least two minutes |
| `workers/github-bridge/` | The web process | Asks GitHub one of a fixed list of things. It holds the GitHub App's key and nothing of the clinic's records |

Every job may be started twice or cut off anywhere: it claims a record by its version before acting,
and the next round finishes what is left. What a run says about itself is counts and codes. In
production each reads its own keys from Parameter Store (`workers/settings.ts`), so one worker
cannot read another's.

### Email

`platform/email/email.ts` defines one provider-neutral, text-only application interface.
`platform/email/email-provider.ts` adapts it to Amazon SES. New-request pings and recipient tests
(`domains/notifications/`) and account setup and reset links (`domains/staff/`) use this interface.

A message for staff about a request is written down in the transaction that saves the request.
Whoever sends it claims it first. It is tried again after 1, 5, 30, and 120 minutes, and only when
the provider said that it was not sent; a send whose end nobody saw is `unconfirmed` and never
repeated. `accepted` means the provider returned a message ID, not that an inbox received the
message. Logs exclude recipients, content, links, provider errors, and message IDs. The queue
remains authoritative.

### Patient-site telemetry

`POST /api/telemetry` accepts only allowlisted event, route template, locale, and device class
values. It shares the throttle with intake under a separate HMAC domain, then adds one to that day's
total in DynamoDB. The payload has no free text, raw URL, patient field, client timestamp, or
visitor identity. Counts are directional aggregates, not a forensic event log.

### Health and readiness

`/api/health` answers for the process alone and calls nothing. `/api/ready` answers 200 only when
Medplum and DynamoDB answer and the project's definitions are the ones this build expects, and names
what is missing as a code. A new release takes no traffic before it is ready.

### Protected review artifacts

Approved review-flyer binaries stay under `private/review-flyers/`.
`domains/practice/review-targets.json` is the destination, filename, and hash manifest.
Authenticated asset routes serve the bytes after their own authorization: one file at a time, or one
flyer's PDF, SVG and PNG as a stored .zip built on request from the same files, so no archive is
kept. Do not move the files to `public/` or regenerate an approved PDF as a routine edit.

### What Medplum does not do for us

Each part of our own beside a Medplum feature is there for something the pinned version lacks. This
is the list to go through when the pin moves.

| Our part | What Medplum does | What is missing | Proved by | Take it out when |
| --- | --- | --- | --- | --- |
| The practice revision and receipts, `platform/medplum/command.ts` | Transactions, version conditions, conditional creates | A decision made from several records that no other command can change meanwhile; an answer to a repeated command | `test/unit/medplum/command.test.ts`, `test/integration/processes.test.ts` | A transaction can depend on what was searched, and a key can be repeated safely |
| The canary, and the check of the project's features, `medplum/operator/` | Runs a transaction as a batch when the project lacks the feature, and answers as if it had not | Refusing instead | `test/integration/atomicity.test.ts` | It refuses |
| Reserving a visit's time, `domains/scheduling/server/visits/` | `$book`, `$reschedule`, `$cancel` | Each has a transaction of its own, so the request, the receipt, and the event cannot join it. They leave the calendar as ours does | `test/integration/native-scheduling.test.ts` | They can run inside a transaction |
| Checking `$find`, `domains/scheduling/server/discovery.ts` | `$find` | One window at a time, a clock time that comes twice, a finer grid for staff | `test/unit/scheduling/discovery.test.ts` | It has all three |
| Business and access events in the command, `platform/medplum/access-evidence.ts` | Stores an event for each call, after the answer | Knowing the event is stored before anything is shown, and naming the person when an identity of the app acts for them | `test/unit/medplum/command.test.ts`, `test/unit/scheduling/calendar.test.ts` | Its own events are stored first and can name both |
| Portal sessions, `platform/session/` | Access and refresh tokens | Keeping them out of the browser, an idle limit, and ending every earlier sign-in at once | `test/unit/session/sessions.test.ts` | It offers sessions held by the server |
| The account worker, `workers/account-admin/` | Invitations, roles, and resets for a project administrator | A right to do one of them. The administrator's credential can do everything | `test/unit/workers/account-admin.test.ts` | A policy can allow one of them alone |
| Setup links, `domains/staff/server/setup-links.ts` | Links that carry the right to set a password | A link that works once, for an hour, and in the portal's own words | `test/unit/session/sign-in.test.ts` | Its links can |
| The outbox, `domains/notifications/server/deliveries.ts` | Subscriptions and bots | Never sending twice, and saying when the end is unknown | `test/unit/portal/deliveries.test.ts` | A subscription can promise that |
| The list of members without a policy, in the worker and `check` | Gives an account without a policy the run of the project | Refusing it | `test/unit/workers/account-admin.test.ts` | It refuses |

## Patient-request data lifecycle

Website submissions create temporary intake records. Registered patients, appointments, and
optional clinical and billing records have separate lifecycles; the retention rules never apply to
them. Clinic adoption of those records as its authoritative system is a separate
operational and cutover decision. Names, contact details, patient-supplied reasons, and staff
notes remain sensitive even though the public form asks patients not to submit medical details.

| Data | Retention rule |
| --- | --- |
| Legitimately open request | None |
| Closed without an appointment (`unconverted`) | 180 days after classified closure |
| Booked request (`converted`) | One year after both the booking confirmation and the scheduled appointment time; unknown appointment times stay protected |
| Request notes and emails | Follow the request |
| Receipt-token hash | One hour; the receipt is valid for 15 minutes |
| Throttle buckets | Expire by themselves |
| Events | Six years unless a legal hold protects the request |

- Nothing is removed automatically. The routine worker counts what the rules would apply to, and
  `npm run -s medplum -- retention` prints the same count. Turning removal on needs its own
  approval.
- Closing requires an explicit front-desk outcome. Reopening clears the outcome and its clock.
  Closed rows from before there were outcomes remain unclassified and are never counted until staff
  classify them.
- Legal holds and early disposal belong to the records custodian. `hold-request`, `release-request`,
  and `dispose-request` run with an identity that is granted for the task. A hold blocks disposal.
  Early disposal requires a non-PHI authorization reference and refuses held requests.
- Disposal empties the request and everything that hangs on it, and leaves that it was disposed of,
  when, by whom, and on whose authority. The registered patient and the visit stay. Earlier versions
  inside Medplum and copies in backups are for whoever keeps the server; no identity of this app can
  purge.
- Events may contain identifiers, staff identity, state changes, closure outcomes,
  authorization references, and counts. They must not contain patient names, contact details,
  intake text, or appointment-request notes.
- The application keeps no duplicate patient-data archive. Backups are recovery copies, not
  archives.

## External interfaces

### GitHub App

The Software settings screen reads repository custody and maintainer state live from GitHub. The
clinic-owned GitHub App has Repository Administration read/write and Metadata read, with no webhook.
The bridge mints short-lived installation tokens pinned to the numeric owner and repository IDs. It
exposes only read, invite, cancel-invitation, and revoke operations. On a developer's computer the
same code runs inside the web process against a stand-in; in production there is no way around the
bridge.

Never add a stored software registry, substitute a personal access token, call
GitHub from a client module, or log JWTs, tokens, or environment values. A code rollback is not a
privilege rollback: granted repository access survives until the owner changes it.

### Hosting and linked services

This tree builds one standalone container and three worker bundles for the clinic's own AWS account.
[`AWS.md`](AWS.md) owns that account's topology, cost, and setup, and [`README.md`](README.md) says
what answers at the public address today, who holds each account, and how to get access. The portal
displays hosting custody as a static fact and never manages hosting or DNS.

Hushforms and healow are external patient links, not application interfaces. Review destinations
come from `review-targets.json`; map embeds send no referrer. Unverified patient-service URLs do
not ship.

## Proof map

Tests pin the main contracts. The unit tests run on an in-process Medplum and again, unchanged, on
the pinned server in CI:

| Contract | Primary proof |
| --- | --- |
| Dictionary parity and static route assembly | Typecheck / `npm run build` |
| One winner, one result per key, nothing saved by a refused command | `test/unit/medplum/command.test.ts` and each domain's own tests; across processes, `test/integration/processes.test.ts` |
| Retry signatures keep their exact bytes | `test/unit/medplum/command-signature.test.ts` against recorded vectors |
| Coordinated visits, both cancellation outcomes, and Undo | `test/unit/scheduling/coordinated-visits.test.ts` |
| What each identity and role must not get | `test/unit/medplum/denial.test.ts` |
| Sessions, sign-in, and an outage that is not a sign-out | `test/unit/session/` |
| Definitions, policies, and the digest the app is built with | `test/unit/medplum/definitions.test.ts` |
| Deployment, drift, holding, and the canary | `test/unit/medplum/operator.test.ts`, `test/integration/operator.test.ts` |
| The move from the former portal | `test/unit/medplum/importer.test.ts`, `test/unit/medplum/move.test.ts`, `test/integration/move.test.ts` |
| Workers, as the bundles that ship | `test/unit/workers/` |
| A patient's words stay out of URLs, logs, emails, events, receipts, and DynamoDB, also when an error repeats them | `test/unit/portal/patient-words.test.ts` |
| No page gets patient data out of the browser | `test/unit/http/portal-policy.test.ts`, `test/integration/content-policy.test.ts` |
| The in-memory table behaves like DynamoDB | `test/support/table-contract.ts`, run on both |
| Fixture-script isolation from Production, and fictional-data marks | `test/unit/scripts/fixtures.test.ts` |
| Review-flyer destination and byte integrity | `scripts/verify-review-flyers.mjs` |
| Markdown link and anchor integrity | `npm run docs:check` (`scripts/check-docs-links.mjs`) |

The exact command set and change-type check matrix live in
[`CONTRIBUTING.md`](CONTRIBUTING.md#verification).

## Common starting points

Start from the owner of the behavior, then follow its imports toward the route and its calls toward
the adapter or the stored records. The matching change-type check matrix is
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
| Telemetry | `domains/telemetry/contract.ts` | `site/telemetry/`, `domains/telemetry/server/telemetry.ts`, `platform/store/telemetry.ts` |

### Appointment requests

| To change | Open first | Then |
| --- | --- | --- |
| Intake fields or persistence | `domains/requests/contract/intake.ts` | `site/components/appointment/AppointmentForm.tsx`, both handlers under `app/api/requests/`, `domains/requests/server/intake.ts`, and `request-intake.ts` beside it for the records |
| States, commands, or what a status is called | `domains/requests/contract/workflow.ts` | `command.ts` beside it, `domains/requests/server/workflow-rules.ts`, `domains/requests/server/commands.ts`, `domains/requests/actions.ts` |
| The record card's questions and Save | `portal/parts/request-record/record-card-model.ts` | `record-card.tsx`, `use-record-commit.ts` |
| Queue order and attention groups | `domains/requests/server/queue-attention.ts` | `domains/requests/server/queue.ts`, `domains/requests/server/worklist.ts` |
| What a line says | `domains/requests/server/home-line-for.ts` | `home-line.ts` and `format.ts` in `domains/requests/contract/` |
| Home's list, rows, or record card | `portal/screens/home/worklist/` | `portal/screens/home/dashboard/home-dashboard.tsx` |
| Filters | `domains/requests/contract/filters.ts` | `portal/parts/request-filters/`, which the print sheet also uses |
| The full-record sheet or its history | `portal/parts/request-record/record-sections.ts` | `full-record-sheet.tsx`, `domains/requests/server/record-reads.ts`; the printed page renders the same sections |
| Booking from a record | `portal/parts/booking/use-record-booking.ts` | `domains/booking/actions.ts`, `domains/booking/server/book.ts` and `register.ts`, `domains/scheduling/server/visits/command.ts` |
| Adding a request | `portal/parts/add-request/staff-request-form.tsx` | `domains/requests/server/staff-request.ts` |
| Printing requests | `domains/requests/server/request-print.ts` | `app/admin/(portal)/requests/print/page.tsx`, `portal/parts/print-requests/` |

### Schedule, patients, and records

| To change | Open first | Then |
| --- | --- | --- |
| Booking rules and appointment commands | `domains/scheduling/contract/commands.ts` | `reservation.ts`, `coordination.ts`, and `command.ts` in `domains/scheduling/server/visits/` |
| Which times are open | `domains/scheduling/server/openings.ts` | `hours-rules.ts` and `discovery.ts` beside it, `domains/scheduling/server/visits/availability.ts` |
| What Day and Week draw | `portal/screens/schedule/grid/schedule-week-model.ts` | `portal/screens/schedule/day/`, `portal/screens/schedule/week/`, `domains/scheduling/contract/grid-contracts.ts` |
| The Month view | `portal/screens/schedule/month/schedule-model.ts` | `schedule-month.tsx`, `domains/scheduling/contract/read-contracts.ts` |
| Appointment cards, reschedule, cancel, Undo | `portal/screens/schedule/appointments/week-card-model.ts` | `week-appointment-card.tsx`, `domains/scheduling/actions.ts` |
| Dragging an appointment | `portal/screens/schedule/day/day-drag-model.ts` | `day-drag.tsx`, `canPlaceAppointment` in `domains/scheduling/actions.ts` |
| Hours for one day | `portal/screens/schedule/day/hours/day-hours-model.ts` | `day-hours-sheet.tsx`, `domains/scheduling/contract/day-hours-contracts.ts` |
| Keyboard shortcuts | `portal/parts/shell/schedule-shortcut-list.ts` | `portal/screens/schedule/navigation/schedule-toolbar.tsx`; Help prints the same list |
| Finding people | `portal/screens/schedule/search/schedule-search-model.ts` | `schedule-search.tsx`, `schedule-people.tsx`, `domains/patients/server/reads.ts` |
| A patient's record | `portal/screens/schedule/records/patient-record-model.ts` | `patient-record-sheet.tsx`, `readSchedulePatient` in `domains/patients/actions.ts` |
| Patient identity, demographics, linking | `domains/patients/contract.ts` | `domains/patients/server/commands.ts`, `domains/patients/server/patient-record.ts` |
| Clinical notes and document references | `domains/clinical/contract.ts` | `domains/clinical/server/commands.ts`, `clinical-record.ts` beside it |
| The billing ledger | `domains/billing/contract.ts` | `domains/billing/server/commands.ts`, `ledger.ts` beside it |

### Administration and the rest of the portal

| To change | Open first | Then |
| --- | --- | --- |
| Providers, offices, visit types, weekly hours | `domains/scheduling/contract/settings-contracts.ts` | `portal/screens/settings/shared/use-settings-command.ts`, the pane under `portal/screens/settings/` |
| Staff accounts | `domains/staff/server/management.ts` | `domains/staff/actions.ts`, `portal/screens/settings/staff/`, `workers/account-admin/changes.ts` |
| Notification recipients | `domains/notifications/server/recipients.ts` | `domains/notifications/actions.ts`, `portal/screens/settings/notifications/` |
| Repository maintainers | `domains/website/server/maintainers.ts` | `integrations.ts` beside it, `domains/website/contract/github-bridge.ts`, `workers/github-bridge/`, `portal/screens/settings/software/` |
| Sessions and authorization | `platform/session/auth.ts` | `sessions.ts` and `member.ts` beside it, `src/proxy.ts` |
| Signing in and passwords | `domains/staff/sign-in-actions.ts` | `portal/screens/sign-in/`, `domains/staff/server/sign-in.ts`, `platform/session/identity-provider.ts` |
| Navigation and the page frame | `portal/parts/shell/portal-frame.tsx` | `portal/parts/shell/navigation/`, `app/admin/(portal)/layout.tsx` |
| Tours | `domains/staff/contract/tours.ts` | `portal/parts/shell/onboarding/`, `portal/screens/help/help-screen.tsx` |
| The release announcement | `domains/releases/contract.ts` | `portal/parts/shell/releases/` |
| Activity sentences and filters | `portal/screens/activity/audit-sentences.ts`, `domains/activity/contract/activity-contracts.ts` | `domains/activity/server/activity.ts` (the read, scoped by role), `portal/screens/activity/activity-model.ts` |
| The administrator's Technical record | `domains/activity/server/technical-record.ts` | `portal/screens/activity/technical/technical-record.tsx` |
| What needs an administrator | `domains/activity/contract/recovery.ts` | `domains/activity/server/recovery/`, `portal/screens/activity/recovery/` |
| Review flyers | `domains/practice/review-targets.json` | `portal/screens/flyers/`, `private/review-flyers/`, `scripts/verify-review-flyers.mjs` |
| Email | `domains/notifications/server/messages.ts` or `domains/staff/server/setup-email.ts` for the words | `platform/email/email.ts` for the interface, `platform/email/email-provider.ts` for the adapter |

### Across both products

- **A new portal screen or operation:** a `page.tsx` under `app/admin/` that calls `requireRole` and
  renders a screen from `portal/screens/`; a contract, a server function, and a Server Action in the
  owning domain. A change goes through `answerCommand`, and a read through `answerRead`.
- **A dependency between two domains or two parts:** the table in [Domains](#domains) or
  [Which layer may import which](#which-layer-may-import-which).
- **A kind of record, extension, code, search parameter, or access policy:** `medplum/definitions/`
  or `medplum/policies/`, `platform/medplum/names.ts`, `npm run -s medplum -- manifest`, and every
  reader or writer of the changed record; [Changing the
  definitions](CONTRIBUTING.md#changing-the-definitions).
- **A scheduled job or something only a worker may do:** `workers/`, the domain function it calls,
  and `test/unit/workers/`.
- **An environment variable:** the code that reads it, `.env.example`, and `platform/readiness.ts`
  when the portal cannot work without it.
- **JSON boundary decoding:** `platform/json.ts` owns the `Json` value type and the Zod helpers
  used before route or domain code branches on untrusted data.
- **What a domain's contract is written with:** `platform/contract.ts` owns the version, date and
  count schemas, the envelope of a command, and the shape of an outcome and a failure.
- **Design and shared UI:** `app/globals.css`, `design/ui/`, `design/icons/`, `design/fonts/`, and
  the affected `ui-reference/` capture surfaces (generated on demand).
- **Component behavior:** the pinned `@ui-sdk/core` and `@ui-sdk/react`, wrapped in `design/ui/`;
  [Adding a component from ui-sdk](CONTRIBUTING.md#adding-a-component-from-ui-sdk).
- **CI and dependency automation:** `.github/workflows/`,
  `.github/scripts/dependency-automation.cjs`, and `.github/scripts/production-verification.cjs`;
  each executable policy and its regression test change together.
- **Lint and format:** `.oxlintrc.json` and `.oxfmtrc.json`.
