# Westchase Gastroenterology — westchasegi.com

The website of **FDHS Westchase Gastroenterology** (Florida Digestive Health Specialists
network), serving Tampa and Lutz, FL. Live at **https://westchasegi.com** since the
2026-07-18 move off the old vendor platform; `www` redirects to the apex address.

This is a faithful rebuild of the practice's former site — same identity, verified facts,
everything the old site broke now repaired — in **English, Spanish, Vietnamese, Korean, and
Arabic**. It is a public website only: it has no sign-in, keeps no database, and never receives
patient information.

If you are looking for the practice: call or text **(813) 564-0315** — a real person staffs
that line.

## What the site does for patients

- **Request an appointment** (`/appointment` or `/contact` in any of the five languages) by
  calling, texting the staffed line, or opening the clinic's eClinicalWorks patient portal. The
  pages can also link to the clinic's own secure Hushforms, which stay off until the clinic has
  verified them ([docs/hushforms-blueprint.md](docs/hushforms-blueprint.md)).
- **Read every procedure prep the practice currently prescribes**, printable on-site in all
  five languages, plus 17 patient-education topics and the practice's 16 blog posts.
- **Download patient documents** when a current PDF exists — otherwise the site says how to
  get it from the office rather than linking a dead file.
- **Confirm hours, locations, providers, and credentials**, with per-office maps, in their
  own language (Arabic renders fully right-to-left).

## What this rebuild fixed (vs. the old vendor site)

- **33 dead patient-PDF links** replaced by an honest document registry: a download appears
  only when a current PDF exists, and procedure preps moved on-site entirely.
- **Appointment requests that vanished** into a vendor queue the practice didn't know to
  monitor. The site now sends patients only to channels the clinic staffs, and never takes a
  request itself.
- **The blog and education library moved on-site** (same titles and dates, original bodies —
  the old text was vendor-licensed), in all five languages, with old URLs redirecting.
- **The daily full-screen popup** became a dismissible banner shown once per visitor.
- **Search and sharing hygiene:** a real title and description per page (the old site reused
  one on all 64 pages), physician/office structured data, sitemap, and redirects for every
  mapped legacy URL.
- **Privacy hardening:** map embeds send no referrer, legacy patient-bearing links are
  scrubbed before anything third-party loads, and an executable check proves no secret
  material sits in the project's history.

## Who owns what

The practice controls its own infrastructure:

- **Domain** — `westchasegi.com` is registered at Porkbun in the clinic's account, DNS live
  since 2026-07-18.
- **Code** — this repository is owned by the clinic-controlled GitHub account
  `FDHS-Westchase-Gastroenterology`; the implementation consultant (ASTXRTYS) has Write
  access only, which is revoked when the engagement ends.
- **Hosting** — the clinic-owned Vercel project `westchase-gi` deploys the site automatically
  when changes merge.
- **Online forms and the patient portal** — Hushmail (Hushforms) and eClinicalWorks are the
  clinic's own accounts, under the clinic's own agreements. The website only links to them.
- **Retired services** — the earlier staff portal used Supabase and Resend in consultant-managed
  accounts. This code no longer uses either; closing those accounts, after the clinic has its
  records, is a separate step for the owner.

## Run it on your computer

Requires [Node.js](https://nodejs.org) and npm:

```bash
npm install
npm run dev                  # open http://localhost:3000
```

No configuration is needed. Real development — tests, verification, how changes ship — is
covered in `CONTRIBUTING.md`.

## Where things live

| Document                   | For whom         | What it covers                                                                 |
| -------------------------- | ---------------- | ------------------------------------------------------------------------------ |
| `README.md`                | Everyone         | This page: what the project is, who owns what, open practice questions         |
| `ARCHITECTURE.md`          | Developers       | System design, module interfaces, external systems, where logic lives          |
| `CONTRIBUTING.md`          | Developers       | Setup, verification, commit/PR/merge rules, shipping to production, operations |
| `docs/hushforms-blueprint.md` | The clinic and developers | The online forms to build in Hushmail, and how to verify them |
| `AGENTS.md` | AI coding agents | Hard rules and fast ramp-up for autonomous work |
| `ui-reference/` | Developers | On-demand visual baseline catalog; PNGs are gitignored |
