# Architecture: Westchase GI

This document explains how the repository is put together, what runs during a request, and which
files own each behavior. It is for maintainers who need a correct map before changing code.

For setup, verification, pull requests, and release procedure, use
[`CONTRIBUTING.md`](CONTRIBUTING.md). Hard agent rules live in [`AGENTS.md`](AGENTS.md), and custody
facts in [`README.md`](README.md).

This file records intended design. Executable contracts show current behavior. If they disagree,
treat the disagreement as a defect and fix both in the same change. Neither source is
automatically right.

**Paths in tables and diagrams are relative to `src/`** unless they start at another top-level
folder such as `scripts/` or `docs/`.

## System in one page

One Next.js 16 App Router application runs on Vercel. It is a public website and nothing else: it
has no database, no sign-in, no email, no secrets, and no interface that accepts patient
information.

| Surface | Route | Runtime |
| --- | --- | --- |
| Patient website | `/{en,es,vi,ko,ar}/**` | Prerendered React Server Components, five typed locales, Arabic RTL |
| Review hub | `/review` | Public, locale-less, stable target for the printed master QR |
| Simulated forms | `/preview/forms/**` | Local and Preview builds only; `404` on Production |
| Health check | `GET /api/health` | Answers `{"status":"ok"}` |
| Retired staff portal | `/admin/**` | `410 Gone` from the proxy |

A patient's request never passes through this application:

```text
patient browser
  ├─ page ──────────────────► typed dictionaries and content modules (prerendered)
  ├─ call or text ──────────► the clinic's phone and staffed text line
  ├─ patient portal link ───► eClinicalWorks, the clinic's own system
  └─ online form link ──────► Hushforms, under the clinic's own account and BAA
                              (off until the clinic's forms are verified)
```

## Source tree

A directory names the responsibility of the code inside it. Under `src/app` every folder is part of
a URL, and nothing but the files Next.js gives a meaning to lives there.

```text
westchase-gi/
├── src/
│   ├── app/                    web addresses only: page, layout, route
│   │   ├── [locale]/           patient website, five languages
│   │   ├── review/             public review hub, the target of the printed QR code
│   │   ├── preview/forms/      simulated forms for the clinic's walkthrough
│   │   ├── api/health/         liveness check
│   │   └── globals.css · robots.ts · sitemap.ts
│   ├── site/                   patient website
│   │   ├── components/         navigation, appointment panel, locations, physicians, articles
│   │   ├── content/            blog, education, prep articles, documents, services, metadata
│   │   ├── localization/       dictionaries, 404 copy, locale fonts, remembered language
│   │   ├── preview-forms/      the simulated forms' fields, validation, and screens
│   │   └── review-hub/         the page behind the printed QR code
│   ├── domains/practice/       facts about the practice: offices, hours, providers, form links
│   ├── design/                 ui recipes, icons, fonts (one module per non-Latin script), motion
│   └── proxy.ts                locale redirect, legacy-query scrubbing, retired addresses
├── public/                     public static assets and patient PDFs
├── private/review-flyers/      the approved review-flyer files, never served
├── docs/hushforms-blueprint.md what the clinic builds and verifies in Hushmail
├── test/unit/                  isolated tests
├── scripts/                    verification commands
└── ui-reference/               on-demand visual baseline catalog (PNGs gitignored)
```

### Which layer may import which

Imports run one way. A module may import from its own layer or a later one, never an earlier one:

```text
app ──► site ──► domains/practice
          └────► design
```

| Layer | May import | Notes |
| --- | --- | --- |
| `app` | Everything below it | A page validates its locale and renders |
| `site` | `domains`, `design` | |
| `domains` | None of these layers | Facts and pure functions; no `.tsx` file and no `"use client"` |
| `design` | None of these layers | Colors, recipes, icons, and motion only; the one layer that imports `@ui-sdk/react/<component>` |
| `proxy.ts` | `domains` | Reads the locale list and the form mode |

Imports use `./` inside a folder and `@/` everywhere else; `../` is a lint error. Import the
module that defines a thing: there are no barrel files that re-export a directory.

`app/globals.css` is the only stylesheet: brand tokens, motion, base elements, and the
reduced-motion reset. Each root layout loads it. Popups and dialogs render in place, in the
browser's top layer: they stack by the order they opened, never by `z-index`, and they inherit from
the element that holds them.

## Assembly and request execution

### Build-time assembly

- `next.config.ts` owns legacy redirects and the security headers sent on every response. Configured
  redirects run before `src/proxy.ts`.
- `app/[locale]/layout.tsx` fixes the patient route set through `generateStaticParams` and
  `dynamicParams = false`. It installs the patient shell, metadata base, structured data, language
  handling, notice, and Vercel's page analytics.
- `site/localization/dictionaries/en.ts` defines the dictionary type. `site/localization/i18n.ts`
  requires ES, VI, KO, and AR to satisfy the same shape, so missing patient copy fails the build.
- `app/[locale]/layout.tsx`, `app/review/layout.tsx`, and `app/preview/forms/layout.tsx` are separate
  root layouts. The review hub and the simulated forms carry no patient-site chrome or analytics.

### Request dispatch

`src/proxy.ts` is a narrow front door. Its explicit matcher covers four jobs:

1. `/` chooses the `wgi-locale` cookie, then `Accept-Language`, then English. The `307` response is
   non-cacheable and varies on language and cookie.
2. The old site's form fields (`name`, `phone`, `email`, `location`, `time`, `message`) are stripped
   from contact and appointment addresses with a `301`, before a page or third-party resource can
   load them.
3. `/admin` and everything under it answers `410` with `no-store` and `noindex`, and sets no cookie.
4. `/preview/forms/**` answers `404` unless the simulated forms are in force. Otherwise it passes
   through with `no-store`, `noindex`, and `no-referrer`.

All other routing belongs to the App Router. React Server Components are the default. Client
components own browser interaction only.

### Localized patient reads

A route under `app/[locale]/` validates its locale, loads the typed dictionary, and combines it with
source-owned facts from `domains/practice/` or content from `site/content/`. Metadata helpers,
sitemap generation, legacy redirects, and page links share the canonical apex origin from
`domains/practice/site.ts`.

### Online form links

`externalForms` in `domains/practice/site.ts` holds one mode and the clinic's published addresses.
`domains/practice/external-forms.ts` turns them into links, and the appointment panel, the contact
and new-patients pages, the header, and the footer all ask it.

| Mode | Links lead to |
| --- | --- |
| `preview-poc` | The simulated forms. When `VERCEL_ENV` is `production` this mode counts as `disabled` |
| `live` | Each verified `https://hushforms.com/...` address. A language left `null` or invalid is off |
| `disabled` | Nowhere: call, text, the patient portal, and the front desk remain |

Localized pages are prerendered, so they read `VERCEL_ENV` at build time. The proxy and the
simulated forms read it at request time.

The simulated forms run entirely in the browser. Submitting one shows a sample of the message staff
would receive; nothing is sent or stored.
[`docs/hushforms-blueprint.md`](docs/hushforms-blueprint.md) carries the same questions to the clinic
and lists what is verified before `live`.

## Trust boundaries

- **Five locales move together.** `en.ts` defines the patient dictionary type. Patient-facing
  copy changes land in EN, ES, VI, KO, and AR; localized content uses the same paired shape.
- **Patient information never reaches this application.** No page has a form that submits here, and
  no route accepts one. `test/unit/patient-site/zero-phi-boundary.test.ts` checks the source.
- **Old links are scrubbed first.** The proxy removes the old form's fields from an address before
  the page loads.
- **The simulated forms fail closed.** The link resolver, the proxy, and the forms' own layout each
  refuse them on Production.
- **There are no secrets.** The site builds and runs without environment variables
  ([`.env.example`](.env.example)).

### Review artifacts

Approved review-flyer binaries stay under `private/review-flyers/` and no route serves them.
`domains/practice/review-targets.json` is the destination, filename, and hash manifest that
`scripts/verify-review-flyers.mjs` checks them against. Do not move the files to `public/` or
regenerate an approved PDF as a routine edit.

### Hosting and linked services

Vercel serves the apex canonical site and deploys the application from `main`. Registrar, account
ownership, access, and handoff status belong in `README.md`.

Hushforms, eClinicalWorks, and healow are external patient links, not application interfaces. Review
destinations come from `review-targets.json`; map embeds send no referrer. Unverified patient-service
URLs do not ship.

## Proof map

| Contract | Primary proof |
| --- | --- |
| Dictionary parity and static route assembly | Typecheck / `npm run build` |
| Locale redirect, query scrubbing, retired and simulated addresses | `test/unit/patient-site/proxy.test.ts` |
| Form modes, languages, and failing closed on Production | `test/unit/patient-site/external-forms.test.ts` |
| No patient forms, stored answers, or retired services in the source | `test/unit/patient-site/zero-phi-boundary.test.ts` |
| Dictionaries and content stay out of the browser bundle | `test/unit/patient-site/page-weight.test.ts` |
| The container image serves the site without configuration | `.github/workflows/container-image.yml` |
| The live site after a deploy | `.github/scripts/production-verification.cjs` |
| Review-flyer destination and byte integrity | `scripts/verify-review-flyers.mjs` |
| Markdown link and anchor integrity | `npm run docs:check` (`scripts/check-docs-links.mjs`) |

The exact command set and change-type check matrix live in
[`CONTRIBUTING.md`](CONTRIBUTING.md#verification).

## Common starting points

| To change | Open first | Then |
| --- | --- | --- |
| Wording on a page | `site/localization/dictionaries/en.ts`; for the 404 page, `site/localization/not-found-copy.ts` | The other four languages; the build fails until they match |
| Practice facts, office hours, phone numbers | `domains/practice/site.ts` | `domains/practice/providers.ts`; `services.ts`, `resources.ts`, and `testimonials.ts` in `site/content/` |
| Online form links | `externalForms` in `domains/practice/site.ts` | `domains/practice/external-forms.ts`, `site/components/appointment/`, `site/components/navigation/FormChannelLink.tsx` |
| The simulated forms | `site/preview-forms/fields.ts` | `docs/hushforms-blueprint.md`, which lists the same questions |
| A page's layout | The route under `app/[locale]/` | `site/components/`, `site/components/patterns/` |
| Articles, prep instructions, documents | `site/content/` | `site/content/documents.ts`, `app/sitemap.ts` |
| Language detection or the chooser | `src/proxy.ts` | `site/localization/locale-preference.ts`, `site/components/navigation/LanguageChooser.tsx` |
| SEO, canonical URLs, redirects | `site/content/metadata.ts` | `domains/practice/site.ts`, `app/sitemap.ts`, `app/robots.ts`, `next.config.ts` |
| Design and shared UI | `app/globals.css`, `design/ui/` | `design/icons/`, `design/fonts/`, and the affected `ui-reference/` captures |
| Component behavior | The pinned `@ui-sdk/core` and `@ui-sdk/react`, wrapped in `design/ui/` | [Adding a component from ui-sdk](CONTRIBUTING.md#adding-a-component-from-ui-sdk) |
| CI and dependency automation | `.github/workflows/` | `.github/scripts/`; each executable policy and its regression test change together |
| Lint and format | `.oxlintrc.json` and `.oxfmtrc.json` | |
