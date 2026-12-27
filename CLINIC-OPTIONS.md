# Clinic Options: HIPAA-Compliant AWS Portal vs. Zero-PHI Static Website

> See [AWS.md](AWS.md) for the AWS architecture, $0 Console setup checklist, operating cost breakdown and launch runbook.

**December 27, 2026** — This document owns the business strategy, compliance framing, clinic presentation guide, zero-PHI fallback design, and proactive **two-fork PR #224** execution plan for FDHS Westchase Gastroenterology (`westchasegi.com`).

> **Scope note:** This document provides technical and regulatory framing based on HIPAA (45 CFR Parts 160 and 164) and the repository's historical risk register (`2157e981:docs/compliance/risk-analysis.md`). It is not formal legal advice; the clinic and its compliance officer/counsel make all formal legal, clinical and launch determinations.

---

## 1. Strategic Objective & Preferred Outcome

**Preferred path: Option 1 (Move to AWS and keep the custom `/admin` portal).**

- **Why AWS is the target outcome:** Giving Westchase GI a fast, 5-language website paired with a genuinely HIPAA-compliant, custom staff portal at roughly **$52–$65/month** in infrastructure cost (vs. **$1,100+/month** to add HIPAA BAAs to the current Vercel + Supabase stack) delivers enterprise-grade clinic infrastructure at a fraction of normal healthcare SaaS pricing.
- **Portfolio & partnership upside:** Successfully landing a clean, low-cost HIPAA deployment with this partner clinic creates a concrete, referenceable case study. Once word spreads inside FDHS and across neighboring practices that Westchase GI runs a compliant custom intake/workflow portal at unheard-of operating costs, it opens the door to scaling services and building repeatable clinic engagements.
- **Why we are preparing both paths up front (the two-fork PR #224 strategy):** Writing and maintaining software is inexpensive relative to the stress of waiting on an uncertain billing decision or scrambling afterward. Instead of stalling on one path, we keep **[PR #224](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/224)** (`portal/appointment-workflow-experience`) as **Fork A** and cut **Fork B** (**[PR #560](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/560)**, `site/zero-phi-retire-portal` → `main`) directly off PR #224 so both branches are ready to ship:
  1. **Fork A (Preferred — [PR #224](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/224), `portal/appointment-workflow-experience`):** Continues directly on PR #224 to ship the HIPAA-covered AWS setup described in [AWS.md](AWS.md).
  2. **Fork B (Fallback — [PR #560](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/560), `site/zero-phi-retire-portal` → `main`):** Completely removes PHI, `/admin`, `/api/requests`, Supabase, and Resend from the codebase and Vercel, replacing the custom intake form with the clinic's own HIPAA-covered **Hushforms** (Hushmail for Healthcare) and/or **eCW/healow** + **Call/Text** workflow.
- Whichever path the clinic chooses, the winning PR is already built and ready to execute immediately—and **neither path leaves the current non-compliant status quo running.**

### Hard Non-Goals (Out of Scope for Both Paths)

- **No eClinicalWorks (eCW) API integration.** We do not seek eCW API access or embed custom code inside their EHR. (Linking to a clinic-provided public `healow` Open Access URL requires zero API work and is fine if the clinic provides one.)
- **No Microsoft 365 administration or mailbox hacking.** We do not request access to the clinic's M365 tenant, configure Exchange transport rules, or build workflows inside their corporate email system.

---

## 2. Why the Current Setup Cannot Continue

### Name + phone number on a GI appointment form IS HIPAA PHI

Under HIPAA (45 CFR 160.103), Protected Health Information (PHI) is any individually identifiable information relating to past, present, or future health conditions **or the provision of healthcare to an individual**.

- When a prospective patient submits their **name and phone number** on a gastroenterology clinic's website to request an appointment, that record directly links their identity to seeking GI medical care.
- The current intake contract (`src/domains/requests/contract/intake.ts`, removed on Fork B) collects `name`, `phone`, optional `email`, `location`, `time`, and an optional 2,000-character free-text `message` where patients routinely include medical details even when warned not to.
- The repository's historical risk register (`2157e981:docs/compliance/risk-analysis.md`) already classifies every appointment request as ePHI and flags the current hosting stack as open high-severity gaps (**R-01**: Vercel and Supabase handling ePHI without BAAs; **R-23**: no signed BAA between FDHS and the operator).

**Bottom line:** Every vendor that **receives, transmits, or stores** an appointment request on the clinic's behalf must be covered by a signed Business Associate Agreement (BAA) and HIPAA safeguards. Continuing to accept requests through the current Vercel + Supabase stack is not an option.

### Why "just route the form directly to their Microsoft 365 email" does not solve HIPAA

Even if the clinic's destination inbox (`fdhswestchase@fdhs.com`) sits inside Microsoft 365 under a Microsoft BAA, routing our website form into that inbox **still violates HIPAA** and recreates operational failures:

1. **Every intermediary hop needs a BAA.** If the patient submits a form hosted on **Vercel** (`/api/requests`) and the server emails it via **Resend**, Vercel touches ePHI in transit without a BAA and Resend explicitly prohibits PHI and refuses to sign BAAs (`2157e981:docs/compliance/vendors.md`). Putting M365 at the end of the chain does not sanitize non-BAA middlemen in front of it.
2. **Standard email transit & inbox gaps.** Standard SMTP over the public internet relies on opportunistic TLS rather than guaranteed end-to-end encryption, and an ordinary email inbox provides no structured status queue, access-audit log, or reliable follow-up tracking.
3. **The clinic's own email inbox isn't reliably monitored.** As documented in [src/domains/practice/site.ts](src/domains/practice/site.ts): *"Staff do not reliably monitor `fdhswestchase@fdhs.com`, so appointment requests must not depend on this inbox."*

*(A raw `mailto:` link where the patient's own mail app sends directly to the clinic keeps our servers out of the PHI path, but it is poor UX on mobile/shared devices, sends unencrypted patient email, and lands in an unmonitored inbox—it is not a managed appointment workflow.)*

---

## 3. Current Costs vs. Compliant Options

What the clinic and consultant accounts currently run (from [README.md](README.md) and `2157e981:docs/compliance/vendors.md`):

| Service | Current Account Holder | Current Spend (Approx.) | HIPAA BAA Today? | Cost to Run HIPAA-Compliantly |
| --- | --- | --- | --- | --- |
| **Porkbun** (`westchasegi.com`) | Clinic | ~$11/yr (~$1/mo) | Not needed (registrar/DNS only) | **$0 extra** |
| **Vercel** | Clinic | $0 (Hobby) or ~$20/mo (Pro) | **None** | **+$350/mo** HIPAA BAA add-on on Pro |
| **Supabase** | Consultant-managed | $0 (Free) or $25/mo (Pro) | **None** | **$599/mo** Team plan + HIPAA add-on + ~$100+/mo PITR (**$700–$1,000+/mo**) |
| **Resend** | Consultant-managed | $0 (Free) or $20/mo (Pro) | **Never** (does not sign BAAs) | Cannot carry PHI at all |
| **GitHub** | Clinic org | $0 | **None** (no PHI allowed) | **$0** (code/CI only; never touches PHI) |
| **Option 1: AWS Target** ([AWS.md](AWS.md)) | AWS Org (BAA active) | — | **Active AWS Org BAA** | **$52.33/mo** baseline on-demand (**$42.28/mo** 1-yr no upfront; **$64.60–$76.28/mo** if resized; plan **$100/mo** worst-case ceiling) |
| **Option 2: Zero-PHI Site + Hushforms** | Clinic (Vercel + Porkbun + existing Hushmail) | Existing Vercel + Porkbun + existing Hushmail | **Hushmail BAA** (clinic's existing vendor); zero PHI on Vercel | **$0–$20/mo** incremental (likely **$0 extra** if current Hushmail plan has form capacity) |

**Key cost takeaway:** Today feels like "pennies" *only* because Vercel and Supabase have no BAAs and Supabase/Resend live on consultant accounts. Keeping `/admin` legally on the current Vercel + Supabase stack would cost **$1,100+/month**. Moving to AWS is not "$0 → $65/mo"—it is **$1,100+/mo engineered down to ~$52–$65/mo**.

---

## 4. Option 1 (Preferred): Move to AWS & Keep the Admin Portal

Everything technical for Option 1 is owned by [AWS.md](AWS.md). At a high level, the clinic gets:

- **Full HIPAA infrastructure custody:** AWS Organizations BAA active, private VPC, encrypted database and audit logs, KMS keys, WAF, CloudTrail, GuardDuty, and HIPAA-eligible Amazon SES for PHI-free alerts.
- **Full `/admin` staff portal preserved:** 5-language native appointment intake (EN/ES/VI/KO/AR + RTL), durable request queue (`New → Contacted → Booked → Closed`), callback scheduling, staff notes, activity/audit history, printable packets, review-flyer hub, and room to expand clinic features over time.
- **Predictable low cost:** **$52.33/mo** on-demand target (with a **$65/mo** planning ceiling and **$76.28–$100/mo** conservative upper bound if workloads ever need resizing).

### Required Clinic & Operator Commitments for Option 1

Before crossing the paid AWS cost boundary or moving live patient data:
1. **Clinic approves recurring AWS billing** (~$52–$65/mo target, up to ~$100/mo worst-case buffer) and establishes billing ownership / payment method.
2. **Signed BAA between FDHS and the operator's legal entity** (confirming alignment with the AWS BAA entity) plus clinic sign-off on HIPAA administrative/workforce responsibilities.
3. **Operator maintenance & support terms agreed** (patching, upgrades, backups/restores, access/log reviews, incident response) so ongoing HIPAA operational ownership is clear and sustainable.
4. **Authorized Porkbun registrar/DNS access** for Phase 5 cutover.

---

## 5. Option 2 (Fallback): Kick PHI Out of the Codebase & Vercel (Retire `/admin`)

If the clinic does not want the billing change, BAA governance, or cognitive load of moving to AWS, **we completely shut down `/admin` and remove all PHI handling from our application and Vercel**.

Shutting down the custom `/admin` portal does **not** have to mean patients cannot request appointments online. By handing form submissions directly from the patient's browser to a **HIPAA-covered tool the clinic already owns under its own BAA**, **zero PHI ever passes through Vercel, our server routes, or any consultant-managed account**.

### Three Zero-PHI Ways Patients Can Still Request Appointments

These can be combined cleanly on the `/appointment` and `/contact` pages without touching eCW APIs or Microsoft 365:

#### 5A. Hushforms (Hushmail for Healthcare) — Primary Non-AWS Recommendation

> **Update, December 27, 2026 (Fork B, PR #560).** This replaces the assumptions below about live packets and embedding:
>
> - Both New Patient Packet URLs listed here returned HTTP 404 ("No such form"), so the clinic has no confirmed working Hushforms today. Fork B removed them from the site.
> - Fork B links to Hushforms and never embeds them in an iframe.
> - The PR #560 Preview links to simulated forms that send and store nothing, so staff can see the patient flow and a sample inbox message. They cannot run on Production.
> - Before real links go live, the clinic confirms its Hushmail for Healthcare account, signed BAA, and monitored inbox, builds and approves the forms, and verifies delivery with fictional data. [docs/hushforms-blueprint.md](docs/hushforms-blueprint.md) has the field lists and checklists. Without the account and BAA, neither online form runs on Production, and the site offers call, text, the eCW patient portal, and front-desk paperwork.

Look at [src/domains/practice/site.ts](src/domains/practice/site.ts): the clinic **already pays for and uses Hushforms** for its New Patient Packets:
- `https://hushforms.com/37276-new-pt-packet-form-english`
- `https://hushforms.com/37276-new-pt-packet-form-spanish`

**How it works:**
- Hushmail for Healthcare includes a signed HIPAA BAA and ships a built-in **"Request an Appointment"** secure form template.
- The clinic creates/publishes a "Request an Appointment" form inside their existing Hushmail account and gives us either its **hosted URL** or **iframe embed snippet**.
- On `westchasegi.com/{locale}/appointment` (and `/contact`), we embed the Hushform `<iframe>` (or render a clear primary button linking directly to `hushforms.com/...`).
- When a patient submits the form, their browser sends the data **directly to Hushmail's encrypted servers**, and it lands in the clinic's encrypted Hushmail inbox—the exact same place staff already retrieve New Patient Packets.
- **Compliance & custody:** Zero PHI ever hits Vercel, Next.js server functions, our logs, or any consultant account. No BAA is required for Vercel or for the website developer.
- **Cost:** Likely **$0 extra** if their existing Hushmail plan has available form slots (otherwise roughly **$10–$20/mo** to upgrade their Hushmail tier).
- **Trade-offs vs. Option 1 (AWS `/admin`):**
  - No custom staff queue (`New → Contacted → Callback date → Booked → Closed`), no staff notes/accountability trail, no integrated scheduling view, and no print-packet workflow.
  - Staff manage requests out of their Hushmail inbox instead of a dedicated queue.
  - Native 5-language form UX (EN/ES/VI/KO/AR + Arabic RTL) is harder to maintain unless the clinic builds separate Hushforms per language (at minimum English + Spanish, matching their existing New Patient Packets).

#### 5B. eClinicalWorks / healow Open Access Hosted Link — Zero API Required

The clinic already uses eCW (`https://mycw140.ecwcloud.com/portal19634/jsp/100mp/login_otp.jsp` in [src/domains/practice/site.ts](src/domains/practice/site.ts)).
- If FDHS has **healow Open Access** enabled in eCW, their eCW administrator can copy a single **hosted booking/request URL** (or standard HTML button link) from eCW settings—zero API integration, zero developer access to eCW.
- We place a "Request / Book Online via healow" button on `/appointment` and `/contact`; requests land directly inside eCW where the front desk already works.
- **Caveat:** Depends on whether corporate FDHS IT already licenses/enables healow Open Access and can provide the URL promptly.

#### 5C. Pure Call & Text Fallback — $0, Zero Forms, Zero Dependencies

Even if the clinic doesn't want to set up a Hushform or wait on healow Open Access right away, the `/appointment` and `/contact` pages still convert cleanly using channels the clinic already staffs:
- **Call:** `(813) 920-8882` (`tel:+18139208882`)
- **Text (human-staffed, answered within 24h):** `(813) 564-0315` (`sms:+18135640315`)
- **Existing Patients:** direct link to the eCW Patient Portal
- **New Patients:** direct links to English & Spanish Hushforms New Patient Packets

---

## 6. Two-Fork PR #224 Execution Strategy

Rather than waiting passively for a clinic meeting before deciding what to engineer, we keep **[PR #224](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/224)** (`portal/appointment-workflow-experience`) as **Fork A** and branch **Fork B** (**[PR #560](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/560)**, `site/zero-phi-retire-portal`) directly off PR #224 against `main` (so Fork B inherits all 5-language patient-site and design-system improvements without duplicating work):

```text
main (current production)
  ├── Fork A (Preferred): PR #224 — portal/appointment-workflow-experience
  │     └── Keeps /admin & 5-language intake, targets AWS stack (see AWS.md)
  │         Cost boundary stays $0 until clinic approves Option 1
  │
  └── Fork B (Fallback): PR #560 (Draft) — site/zero-phi-retire-portal (branched from PR #224 → main)
        └── Removes /admin, /api/requests, Supabase & Resend completely
            Replaces intake form with Hushforms embed/link + healow slot + Call/Text
            Deploys cleanly as a static-first, zero-PHI Vercel site
```

### What Fork A Does (PR #224 — `portal/appointment-workflow-experience`)

- Continues directly on **PR #224** (`portal/appointment-workflow-experience`)—no separate branch needed.
- Follows [AWS.md](AWS.md) end-to-end.
- Keeps all AWS provisioning strictly at **$0.00/mo** (Phase 1 `$0` Console checklist) until the clinic approves Option 1, billing standing is cleared, and BAA sign-off is on track.
- Merges and cuts over only after staging verification, HIPAA readiness review, and clinic launch approval.

### What Fork B Does (PR #560 — `site/zero-phi-retire-portal` → `main`)

Fork B strips **100% of PHI collection, storage, authentication, and backend database dependencies** out of the application so the entire site runs as a clean, static-first public website on Vercel + Porkbun.

#### 1. What Stays Intact (Zero PHI, High Value)
- All **5-language patient pages** (`src/app/[locale]/**`) — English, Spanish, Vietnamese, Korean, and Arabic (RTL).
- All **procedure preps** (printable on-site), **17 patient-education topics**, **16 blog posts**, **provider bios**, **office hours/locations/maps** (referrer-free embeds), and the **honest PDF document registry**.
- The public **`/review` hub** for the printed master QR codes.
- **Privacy hygiene in [src/proxy.ts](src/proxy.ts):** Keep root `/` locale negotiation AND keep `scrubLegacyPatientQuery()` (which `301`-strips legacy GET query parameters like `name`, `phone`, `email`, `message` on `/appointment` and `/contact` before any page or analytics script can load).
- **Static build & health endpoint** (`GET /api/health`) and `src/domains/practice/` source-owned clinic facts.

#### 2. What Gets Removed Completely
- **Entire staff portal UI & routes:** `src/app/admin/**`, `src/portal/**`, and admin auth/session handling inside [src/proxy.ts](src/proxy.ts). *(Return `410 Gone` or redirect `/admin/**` cleanly if desired, or let `/admin` 404—no sign-in form, no cookies, no server reads.)*
- **All intake & DB-backed API routes:** `src/app/api/requests/**`, `src/app/api/preview-environment/**`, `src/app/api/telemetry/**` (if Supabase-backed), and `src/app/[locale]/appointment/received/**`.
- **Custom intake form component:** `src/site/components/appointment/AppointmentForm.tsx` (replaced with a zero-PHI action/embed component).
- **PHI-bearing server domains & database/email plumbing:** `src/domains/{requests,patients,scheduling,booking,clinical,billing,staff,notifications,website,releases,activity,telemetry}/`, `src/platform/{database,session,email}/`, `supabase/`, and DB-dependent scripts/tests.
- **Unused dependencies & env vars:** Remove `@supabase/ssr`, `@supabase/supabase-js`, `drizzle-orm`, `postgres`, `resend` from `package.json`; clear all Supabase/Resend/GitHub-App portal environment variables from Vercel.
- **Review flyers handoff:** Since `/admin/review-flyers` goes away with the portal, deliver the approved review-flyer PDFs/QR zip directly to the clinic once (e.g., via their shared drive) so they always have printable copies without needing a login.

#### 3. What Replaces the Intake Form on `/appointment` and `/contact`
Update [src/app/[locale]/appointment/page.tsx](src/app/[locale]/appointment/page.tsx) and [src/app/[locale]/contact/page.tsx](src/app/[locale]/contact/page.tsx) with a dedicated, 5-language **Zero-PHI Appointment Request Panel** driven by config in [src/domains/practice/site.ts](src/domains/practice/site.ts):
- **Configurable Hushforms slot:**
  - When the clinic supplies their Hushforms "Request an Appointment" URL(s) (or embed code), render a clean primary CTA button and/or sandboxed `<iframe>` pointing directly to `hushforms.com` (with locale-aware fallback—e.g., Spanish URL for `es`, English URL with clear label for other locales, or per-locale URLs if they build them).
  - Until the clinic supplies a Hushforms appointment-request URL, gracefully fall back to the Call / Text / eCW Portal / New Patient Forms layout with zero broken UI.
- **Optional healow Open Access button slot:** Ready to flip on with one URL in `site.ts` if FDHS provides it later.
- **Prominent Call & Text cards:** Highlight `(813) 920-8882` (Call) and `(813) 564-0315` (Text, answered by a real person within 24h) across all 5 languages.

#### 4. Mandatory Data Closeout & Decommissioning (If Clinic Chooses Option 2)
Merging Fork B removes the portal from the web, **but existing records in Supabase must still be closed out cleanly**:
1. **Notify clinic & freeze intake** before deploying Fork B so no new requests enter Supabase during export.
2. **Export & hand off any open/required records** from production Supabase directly to the clinic through a clinic-approved encrypted channel (e.g., encrypted transfer or clinic-controlled Hushmail/OneDrive—never plain unencrypted email, never left on a developer laptop).
3. **Obtain written clinic confirmation** that they have received what they need and authorize decommissioning the legacy database.
4. **Decommission consultant-managed accounts:** Delete the Supabase production & preview projects, revoke/delete the Resend API keys and domain records (if unused), remove Supabase/Resend env vars from Vercel, and update GitHub branch protection so `supabase-integration` is retired cleanly without bypassing checks.

---

## 7. How to Present Both Options to the Clinic

### Side-by-Side Comparison (For the Practice Manager)

| Factor | Option 1: Move to AWS *(Recommended)* | Option 2: Stay on Vercel + Retire Admin Portal |
| --- | --- | --- |
| **HIPAA compliance** | **Compliant** (AWS BAA + encrypted private stack + audit logs) | **Compliant** (website stores/touches zero PHI; Hushforms/eCW handle PHI under clinic's existing BAAs) |
| **Est. monthly hosting cost** | **~$52–$65/mo** target *(worst-case ~$76–$100/mo)* | **$0–$20/mo** *(existing Vercel + Porkbun + existing Hushmail)* |
| **Compare to making current Vercel+Supabase HIPAA-compliant** | Saves **~$1,000+/month** | Saves **~$1,100+/month** |
| **Custom `/admin` staff portal** | **Kept & upgraded** (queue, notes, callbacks, booking, audit log, flyers) | **Permanently shut down** (removed completely) |
| **Online appointment requests** | Native 5-language form straight into `/admin` queue | Via clinic's **Hushforms** (same inbox as New Patient Packets), **healow link** (if enabled), and **Call/Text** |
| **5-language website, preps, PDFs, review QR** | **Kept** | **Kept** |
| **Clinic action needed** | Approve AWS billing (~$52–$65/mo), sign BAA, coordinate Porkbun DNS | Confirm portal retirement, optionally create 1 Hushform appointment-request link, receive export of existing requests |

### Conversation Script / Talking Points

> *"I want to give you two clean, honest options so we close a compliance gap on the website before it ever becomes an issue.*
>
> *Right now, when a patient submits their name and phone number on `westchasegi.com` to request a GI appointment, HIPAA treats that as Protected Health Information. Our current site and `/admin` portal are running on standard web hosting (Vercel and Supabase) that doesn't include a HIPAA Business Associate Agreement. Leaving appointment requests running there isn't something we can keep doing.*
>
> *Normally, adding HIPAA agreements to Vercel and Supabase costs over **$1,100/month**. I've engineered a dedicated HIPAA-compliant AWS setup that brings the whole thing down to about **$52–$65/month** (and under $100/month even in a worst-case growth scenario).*
>
> *Because we can't stay on the current setup as-is, you have two clear choices—and I'm preparing both versions right now so whichever you pick, we can switch smoothly:*
>
> 1. **Option 1 — Move to AWS (~$52–$65/month) and keep the Admin Portal (Recommended):**
>    *We move the site and `/admin` onto AWS under a signed HIPAA BAA. Your team keeps the 5-language appointment form, the live request queue, callback tracking, notes, and audit trail—and we can keep building useful tools for the clinic on top of a compliant foundation at a fraction of normal healthcare software costs.*
>
> 2. **Option 2 — Keep hosting cheap/simple and retire the Admin Portal completely:**
>    *If you don't want new AWS billing or the overhead of managing a HIPAA portal, we will permanently shut down `/admin` and remove our custom appointment form so the website touches zero patient data. You keep the fast 5-language website, procedure preps, and working PDFs on Vercel/Porkbun. For appointment requests, we point the page directly to **your existing Hushforms account** (the same HIPAA-compliant tool you already use for New Patient Packets), your **eCW/healow link** if you want to share one, and your **phone and text line**. We'll hand off any open requests from the old portal and shut it down cleanly.*
>
> *Which direction works best for the clinic?"*

---

## 8. Decision Checklist

Once the clinic answers, execute the matching fork:

- [ ] **Clinic decision recorded:** `[ ] Option 1 (AWS Portal — Merge PR #224 / portal/appointment-workflow-experience)` · `[ ] Option 2 (Zero-PHI Site / Retire Portal — Merge PR #560 / site/zero-phi-retire-portal)`
- [ ] **If Option 1 (Fork A):**
  - [ ] Clinic confirms recurring AWS budget (~$52–$65/mo baseline, up to ~$100/mo ceiling) and billing ownership.
  - [ ] Operator maintenance/retainer terms and FDHS BAA entity/sign-off confirmed.
  - [ ] Follow [AWS.md](AWS.md) through remaining Phase 1 blockers, staging verification, and Phase 5 DNS cutover.
- [ ] **If Option 2 (Fork B):**
  - [ ] Clinic confirms permanent retirement of `/admin` and custom intake queue.
  - [ ] Clinic provides Hushforms "Request an Appointment" URL / embed snippet (and optional healow Open Access URL), OR confirms Call/Text-only fallback.
  - [ ] Export and hand off existing open requests from Supabase through a clinic-approved secure channel and log clinic confirmation.
  - [ ] Merge Fork B, verify zero PHI paths on Vercel, retire Supabase & Resend projects, and remove obsolete Vercel env vars and `supabase-integration` branch-protection requirement.
