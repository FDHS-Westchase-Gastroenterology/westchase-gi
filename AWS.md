# AWS

**December 26, 2026** — This is the working plan for moving Westchase GI from Vercel and
Supabase to AWS and Medplum. The clinic owns the clinical, legal and launch decisions.
The migration is proposed. The [cleanup record](#current-state) describes what was removed.

**Start now with the Medplum port and the HIPAA risk review.** The owner has contacted AWS
Support and is monitoring the billing case. No new AWS resources or Porkbun access are needed
for that work. While registrar access is pending, the target is a tested release candidate
on an isolated staging endpoint, with a rehearsed migration and recovery plan.

## What depends on what

| Phase | Work that can start now | What needs to be in place to finish |
| --- | --- | --- |
| [1. Account and design](#phase-1--account-and-design) | Monitor billing, price the design and draft infrastructure as code. | Confirm account standing, acceptable cost and an operator before provisioning. |
| [2. Medplum port](#phase-2--medplum-port) | Implement locally and run unit tests with fictional data, in parallel with phase 1. | Run integration tests on a real Medplum server in isolated CI. This can run independently of AWS. |
| [3. AWS staging](#phase-3--aws-staging) | Design the network, deployment pipeline and safeguards. | Provision after phase 1 clears. Infrastructure work can overlap phase 2. Deploy the integrated candidate once the port is ready. |
| [4. HIPAA readiness and rehearsal](#phase-4--hipaa-readiness-and-rehearsal) | Review existing exposure, contracts, policies and risks alongside phases 1 and 2. | Test deployed controls, restore and cutover on phase 3 staging. Obtain clinic sign-off. |
| [5. DNS and launch](#phase-5--dns-and-launch) | Plan the switch and build maintenance controls for the old service. | DNS changes need authorized access. Launch needs a verified candidate, completed rehearsal and owner approval. |

## Current state

The AWS review on December 26 UTC (December 25 local) covered exploratory work in member
account `034440993574` (Whimsical Whiteboard). The inventory was partial. Ongoing spend,
current agreement coverage and operational safeguards still need verification.

- **Ohio networking and registry.** The five interface endpoints, S3 gateway endpoint, NAT
  gateway, Elastic IP, exploratory WGI VPC, associated network resources and `westchase-gi`
  ECR repository were deleted.
- **State and audit history.** The versioned Terraform state bucket `westchase-gi-tfstate-use2`
  and audit bucket `wgi-audit-034440993574-us-east-2-an` were emptied and deleted, including
  their stored state and audit records.
- **Monitoring.** The multi-region `wgi-account-trail`, Ohio CloudWatch audit log group, related
  alarms and SNS topic, reviewed EventBridge security rules and two regional IAM Access
  Analyzers were deleted. GuardDuty was disabled in Ohio and N. Virginia. Ohio customer-managed
  AWS Config recording was off.
- **Identity.** The reviewed WGI GitHub OIDC provider, GitHub roles, security forwarding roles
  and 15 unused WGI customer-managed IAM policies were deleted. IAM Identity Center sign-in
  and the `wgi-breakglass-production` role were retained.
- **Keys.** Six Ohio customer-managed KMS keys were disabled pending deletion. Three
  (`wgi-tfstate`, `wgi-audit-logs`, `wgi-alerts`) had a 30-day waiting period. Final deletion
  is irreversible.
- **Regions.** Default VPCs remained in Ohio and N. Virginia. The general-purpose S3 bucket
  list was empty. Targeted Oregon checks found no resources in the services checked during
  a temporary exception. The restored organization service control policy again denies
  Oregon actions for this member account.

### Application and release baseline

At review, [PR #224](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/224)
was open against `main`. GitHub reported 10 passes and no failures at `69ecad61`. Local commit
`8cb3275d` updated the cleanup record. Recheck the actual release commit before launch.

- The [backend](ARCHITECTURE.md#trust-boundaries) still uses Supabase Auth, Postgres and
  SQL functions. The Medplum design has yet to be proven on a running server.
- The [container job](.github/workflows/container-image.yml) builds and scans images when
  in scope. Publishing to ECR and deploying to AWS still need implementation.
- The [release workflow](.github/workflows/production-verification.yml) expects Vercel after
  a push to `main`. [Application and database promotion](CONTRIBUTING.md#shipping-to-production)
  are separate operations today.

## Phase 1 — Account and design

### Billing and follow-up

The last check showed **$64.94 past due for November** and **$93.77 in December usage to
date**. The owner is monitoring AWS Support case `179824207100326` for a credit and a pause
on collection or suspension. Neither was confirmed at review. A past-due balance puts the
account at risk of suspension.

- [ ] Confirm the current balance, account access and suspension risk. Recheck daily usage
  and Cost Explorer after 1–2 days of billing lag. Investigate continuing charges.
- [ ] Check all six KMS deletion dates and dependencies before the waiting periods expire.
  Record the final status. Review remaining services and regional restrictions.
- [ ] Price an idle month and a migration rehearsal. Include compute, database, cache, load
  balancer, network gateways and endpoints, traffic, logs, storage and backups. Agree on a
  spending limit, review dates and a shutdown plan. [Budget alerts can lag](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html).

**Decision to provision.** Record confirmation that the account can operate reliably and
that the owner accepts the cost and operating plan. The credit decision is separate. An open
refund case alone does not prevent development or establish that the account is safe to use.

### Proposed architecture

Keep Next.js, ui-sdk and server-side authorization. Put the Next.js container behind an AWS
HTTPS entry point. Run a pinned Medplum server privately with PostgreSQL, a supported
Redis-compatible cache and private object storage. Limit Medplum access to the application
and authorized operators. Prove OAuth, callbacks, MFA and recovery work across that boundary.

- [ ] Draft infrastructure as code, environment isolation, delivery and monitoring without
  applying changes. Check supported versions, [AWS installation caveats](https://www.medplum.com/docs/self-hosting/install-on-aws),
  service eligibility and cost before selecting managed services.
- [ ] Assign owners for account access, patching, upgrades, incidents, on-call response and
  restores. Review [Medplum's self-hosting responsibilities](https://www.medplum.com/docs/self-hosting/considerations).
  If coverage is unavailable, evaluate managed hosting and its agreement requirements.

## Phase 2 — Medplum port

**Local implementation.** Replace Supabase identity and data access behind existing server
interfaces. Keep the current validation, rate limiting, role checks, PHI-free errors and RLS
on the existing path. Use one authoritative store per environment throughout the transition.

- [ ] Port intake, request transitions, patient management, scheduling and audit behavior.
  Keep long-lived service credentials on the server. Give staff, intake and background
  services distinct least-privilege access policies.
- [ ] Start with two simultaneous submissions sharing a request key. Expect one durable
  request and the same result on retry after a lost response. Deny unauthorized reads and
  changes. A permitted transition must produce one business audit entry without exposing
  patient details in logs or notifications.
- [ ] Build a repeatable importer with stable source IDs, reference checks, counts, audit
  preservation and an exception report. Run it twice on fictional fixtures and reconcile
  the results. Obtain an authorized record of source schema versions. Branch migrations
  alone cannot establish which changes reached Production.

**Integration proof without AWS.** Use mocks locally for fast feedback. Set up a real pinned
Medplum server with disposable PostgreSQL and Valkey in isolated CI. This machine has no
Docker installation. Do not install Docker here.

- [ ] Test denied access directly at the API for missing policies, revoked memberships and
  expired sessions. Verify actual scheduling and transaction behavior on the real server.
- [ ] Race two bookings for one slot. Test stale changes, interruption between writes,
  cancellation and duplicate notification attempts. Require one winner, recoverable state,
  durable audit evidence and no duplicate effects. Where writes cannot be atomic, prove
  retry and repair before extending the approach to other workflows.
- [ ] Add Medplum and migration checks while keeping existing required checks working.

## Phase 3 — AWS staging

Start provisioning only after the [account and design decision](#phase-1--account-and-design).
Staging can use a private endpoint with trusted TLS or an isolated HTTPS hostname independent
of `westchasegi.com`. Use fictional fixtures and an email sink.

- [ ] Establish isolated nonproduction access, least-privilege GitHub Actions OIDC roles,
  protected infrastructure state, encryption, audit trails, monitoring, budget notifications
  and scheduled resource reviews. Keep the database, cache and Medplum API private.
- [ ] Build, scan and publish an immutable container image. Record its digest, source tree,
  deployment configuration and schema versions. Deploy the candidate with Supabase variables
  removed and Vercel and Supabase unreachable.
- [ ] Check telemetry, analytics, background jobs, invitation and recovery email, links,
  redirects, proxy headers, trusted origins and runtime flags. Prove development authentication
  stays disabled in production configuration.
- [ ] Keep the [health endpoint](src/app/api/health/route.ts) for process liveness. Add
  dependency readiness checks and run the phase 2 intake and audit test through staging.

## Phase 4 — HIPAA readiness and rehearsal

### Start immediately

- [ ] Ask the clinic's privacy and security owner to verify current electronic protected
  health information (ePHI) flows through intake, portal, email, analytics and logging.
  Check safeguards and agreements using configuration and owner attestations. Escalate
  existing gaps immediately, even while the migration is underway.
- [ ] Confirm legal entities, business associates, subcontractors and applicable signed
  business associate agreements (BAAs). Verify account coverage in [AWS Artifact](https://aws.amazon.com/compliance/hipaa-compliance/)
  and check each service and feature handling ePHI against the [AWS eligibility list](https://aws.amazon.com/compliance/hipaa-eligible-services-reference/).
- [ ] Update the risk analysis, security responsibilities, physical and workstation
  safeguards, workforce training, access reviews, vendor access, incident response and
  notification procedures. Record control owners, review dates, test results and open risks
  in a restricted clinic-approved location alongside signed agreements.
- [ ] Obtain clinic decisions on migration scope, protected archives, retention, legal holds,
  calendar ownership, staff MFA onboarding, downtime, acceptable data loss and the fallback
  for incoming requests during maintenance. The six-year HIPAA documentation rule applies
  to required documentation. Clinical record retention needs its own assessment.

Git snapshot `2157e981` contains 24 risk IDs, five policies, a vendor inventory, a security
official designation and a BAA template. It recorded an AWS Organizations BAA in place and
the FDHS agreement unsigned. The AWS CLI session expired during the December 26 review, so
current coverage remains unverified. Inspect the historical material without restoring it.

```sh
git ls-tree -r --name-only 2157e981 -- docs/compliance
git show 2157e981:docs/compliance/README.md
git show 2157e981:docs/compliance/risk-analysis.md
git show 2157e981:docs/compliance/vendors.md
```

### Complete on AWS staging

- [ ] Verify least privilege, MFA and audit coverage on the deployed stack. Use fictional
  markers to detect leaks in application and Medplum logs, URLs, traces, edge systems,
  notifications and error reporting. Disable third-party analytics on sensitive flows
  unless specifically cleared. Confirm alerts reach the responsible operator.
- [ ] Restore the database and objects into a separate isolated environment. Reconcile
  records, time recovery and compare against clinic objectives. Rehearse migration and both
  [rollback cases](#rollback) with fictional data.
- [ ] Review evidence and remaining risks with the clinic before any approved production
  use. Staging results alone cannot establish HIPAA compliance.

Security Rule references for review include [administrative](https://www.law.cornell.edu/cfr/text/45/164.308),
[physical](https://www.law.cornell.edu/cfr/text/45/164.310) and [technical safeguards](https://www.law.cornell.edu/cfr/text/45/164.312),
[organizational requirements](https://www.law.cornell.edu/cfr/text/45/164.314) and
[documentation](https://www.law.cornell.edu/cfr/text/45/164.316).

## Phase 5 — DNS and launch

### Before the release window

- [ ] The clinic owner rotates exposed credentials, restores MFA, stores recovery codes
  securely and arranges individual delegated access. Confirm registrar lock, renewal,
  recovery contacts and who can change DNS.
- [ ] Export all zone records, including mail, verification, CAA and DNSSEC settings. Save
  a controlled rollback copy. Validate [ACM certificates](https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html)
  for the apex and `www`. Lower relevant TTLs early enough for old values to expire.
- [ ] If [moving DNS to Route 53](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/migrate-dns-domain-in-use.html),
  copy all records and keep traffic on Vercel initially. Rehearse DNSSEC handling, obtain
  delegation approval and verify resolution and mail. Registration can stay at Porkbun.
  Alternatively retain Porkbun DNS with a supported apex target. Verify final clinic
  certificates, redirect URLs, cookies and sending-domain records.
- [ ] Prepare maintenance mode on the existing service **before** the launch merge. It must
  stop old writes through cached clients, direct deployment URLs and background jobs.

### PR #224 as the proposed release trigger

This sequence is for authorized operators during an approved release. Merging code, deploying
an image and accepting live traffic are separate events.

1. **Before merge** — Run `npm run gates`, verify actual branch protection and passing
   required checks on the exact head, resolve reviews and confirm rollback evidence. Keep
   Vercel Preview and Supabase integration checks while required. Coordinate replacement
   checks without bypassing protection. Prevent automatic Vercel promotion of the new
   `main` commit. Confirm the previous release can serve maintenance mode. Obtain owner approval.
2. **On merge** — Have the AWS workflow verify the merged tree against the tested image
   and configuration, or rebuild and revalidate the exact merge. Halt on mismatch. Deploy
   with live traffic and writes disabled. Keep DNS and destructive operations separate.
3. **At cutover** — Activate the clinic fallback, pause jobs, stop old writes and drain
   in-flight operations. Take a recoverable backup and reconcile the final changes inside
   the protected production environment. Stop on any unexplained discrepancy. Switch
   traffic, verify HTTPS, routing and dependencies, then enable AWS writes only after
   confirming that the old system cannot accept writes.
4. **After launch** — Verify staff access, intake continuity, email, audit review, alerts
   and backups. Confirm cached DNS and direct URLs cannot reach an old writer. Once caches
   drain, retire obsolete Vercel routing and Supabase runtime access under change control.
   Preserve required records. Any deletion needs separate approval.

### Rollback

- **Before the first AWS write**, block the candidate from accepting traffic and writes,
  verify the previous release and data, then resume the previous service.
- **After the first AWS write**, keep one authoritative store. Stop affected writes and
  repair forward or reconcile through a tested reverse migration before reopening the old
  service. Reversing DNS alone can lose requests.

## Agent rules

Follow [AGENTS.md](AGENTS.md). Use the `wgi` profile for authorized AWS work. If the session
has expired, the account operator can renew it with `aws login --region us-east-2 --profile wgi`.

- Never target Production, use real patient or staff data, or record or submit the sign-in
  form. Use fictional data in all nonproduction environments.
- Never retrieve secret values with `secretsmanager get-secret-value` or `batch-get-secret-value`.
- Get explicit owner approval before modifying Terraform state, destroying infrastructure,
  deleting resources or database objects, or rewriting remote branches.
