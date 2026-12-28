# Westchase Gastroenterology — westchasegi.com

The website of **FDHS Westchase Gastroenterology** (Florida Digestive Health Specialists
network), serving Tampa and Lutz, FL. Live at **https://westchasegi.com** since the
2026-07-18 move off the old vendor platform; `www` redirects to the apex address.

This is a faithful rebuild of the practice's former site — same identity, verified facts,
everything the old site broke now repaired — in **English, Spanish, Vietnamese, Korean, and
Arabic**, with an appointment-request pipeline that staff actually see, and a private staff
portal for working those requests.

If you are looking for the practice: call or text **(813) 564-0315** — a real person staffs
that line.

## What the site does for patients

- **Request an appointment** (`/appointment` or `/contact` in any of the five languages).
  The request is saved to a durable queue **before** any confirmation is shown — if anything
  goes wrong, the site says so honestly and points to the call/text line instead of faking
  success. The form asks for callback details only (name, phone, optional email, office/time
  preference, an optional brief reason) and asks patients not to include medical details.
- **Read every procedure prep the practice currently prescribes**, printable on-site in all
  five languages, plus 17 patient-education topics and the practice's 16 blog posts.
- **Download patient documents** when a current PDF exists — otherwise the site says how to
  get it from the office rather than linking a dead file.
- **Confirm hours, locations, providers, and credentials**, with per-office maps, in their
  own language (Arabic renders fully right-to-left).

## What staff get

A private portal at `/admin` where front-desk staff and the practice manager:

- work the appointment-request queue (new → contacted → scheduled → closed, with notes and a
  full activity history — nothing accumulates unseen),
- keep the practice's schedule: open times, bookings, moves, cancellations, and visits by
  provider and office, with a 15-minute Undo,
- look up a registered patient with their visits, requests, and notes,
- choose who receives the new-request email ping (the ping itself carries no patient
  details — the queue is the record),
- manage staff sign-ins, print the approved review-QR flyers, and see who can change the
  website.

Everyone signs in with a password and a code from an authenticator app. The portal records who
changed what and who looked at whom.

## What this rebuild fixed (vs. the old vendor site)

- **33 dead patient-PDF links** replaced by an honest document registry: a download appears
  only when a current PDF exists, and procedure preps moved on-site entirely.
- **Appointment requests that vanished** into a vendor queue the practice didn't know to
  monitor. Requests are now durable, staff are notified, and the whole operation runs from
  `/admin`.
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
- **Hosting, records, and email** — this version is built for the clinic's own AWS account: the
  site and portal, a private Medplum server that holds the records, and Amazon SES for email.
  [`AWS.md`](AWS.md) tracks that account and what is set up in it.

### What is live today

Until the move to that account, **https://westchasegi.com** runs the version before this one. It is
served by the clinic-owned Vercel project `westchase-gi`, with its database at Supabase and its
email through Resend, both in consultant-managed accounts branded for the clinic. The move brings
all three under the practice's control. It happens once, on a day the owner approves, together with
the records; the remaining acceptance work is in issue
[#24](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/issues/24).

### Getting access

- **Staff portal** — an administrator invites you under Settings → Staff. The link in the email
  works once, for an hour, and leads through a password and an authenticator app. An administrator
  can send a new one, or reset both after a lost phone.
- **The code** — an administrator invites a GitHub account under Settings → Software, and can take
  the access back there.
- **AWS, the domain, and the GitHub organization** — the clinic owner.

## Run it on your computer

Requires [Node.js](https://nodejs.org) 24 and npm:

```bash
npm ci
npm run dev                  # open http://localhost:3000
```

That's enough to look around, and needs no account and no settings. The portal at
http://localhost:3000/admin opens with an invented practice and the sign-in the command prints;
everything in it is fictional and gone when you stop it. Real development — tests, verification, how
changes ship — is covered in `CONTRIBUTING.md`.

## Where things live

| Document                   | For whom         | What it covers                                                                 |
| -------------------------- | ---------------- | ------------------------------------------------------------------------------ |
| `README.md`                | Everyone         | This page: what the project is, who owns what, open practice questions         |
| `ARCHITECTURE.md`          | Developers       | System design, module interfaces, external systems, where logic lives          |
| `CONTRIBUTING.md`          | Developers       | Setup, verification, commit/PR/merge rules, shipping, what to do when something is wrong |
| `AWS.md`                   | Whoever runs it  | The clinic's AWS account: design, cost, setup, and launch                      |
| `docs/medplum-port-map.md` | Developers       | The specification of the move to Medplum                                       |
| `test/README.md`           | Developers       | What each test tier needs and where it runs                                    |
| `ui-reference/` | Developers | On-demand visual baseline catalog; PNGs are gitignored |
