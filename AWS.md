# AWS

> See [CLINIC-OPTIONS.md](CLINIC-OPTIONS.md) for the clinic decision framework, zero-PHI fallback option (PR #560) and two-fork PR #224 strategy.

**December 27, 2026** — This is the single owner for AWS account standing, **AWS Management
Console setup and configuration**, operating cost, operator administration, HIPAA readiness,
DNS and launch for moving Westchase GI from Vercel and Supabase to AWS and self-hosted Medplum.
The clinic owns the clinical, legal and launch decisions. The migration is proposed. The
[cleanup record](#current-state) describes what was removed. Codebase porting rules, FHIR
mappings, transaction protocols and test suites live in
[docs/medplum-port-map.md](docs/medplum-port-map.md).

**Operating model: AWS Management Console first.** This guide assumes you drive AWS directly
through the **AWS Management Console web interface** rather than the AWS CLI or Terraform.
Every setup, verification, resize, teardown and operator inspection step below uses Console
screens (including in-browser **Systems Manager Session Manager** instead of SSH). GitHub
Actions handles container builds and pushes automatically through an IAM OIDC role you create
in the Console—no local AWS CLI workflow or Terraform state is required. (Adding Infrastructure
as Code later remains optional, not assumed.)

**Start now with the Medplum port, the HIPAA risk review, and the [$0 Console setup checklist](#zero-cost-aws-console-setup-checklist).**
The owner has contacted AWS Support and is monitoring the billing case. Everything in the
zero-cost checklist stops strictly before any hourly or monthly AWS charge starts. While
registrar access is pending, the target is a tested release candidate on an isolated staging
endpoint, with a rehearsed migration and recovery plan.

## What depends on what

| Phase | Work that can start now | What needs to be in place to finish |
| --- | --- | --- |
| [1. Account, design & $0 setup](#phase-1--account-design-and-0-console-setup) | Monitor billing, verify the BAA, and complete the [$0 Console checklist](#zero-cost-aws-console-setup-checklist) (guardrails, IAM/OIDC, private network shell, empty storage/registry/tables, email/TLS prep). | Confirm account standing, acceptable cost and an operator before crossing the [cost boundary](#the-cost-boundary-stop-here-until-ready-to-spend). |
| [2. Medplum port](#phase-2--medplum-port) | Implement locally and run unit tests with fictional data, in parallel with phase 1. | Run integration tests on a real Medplum server in isolated CI. This can run independently of AWS. |
| [3. AWS staging](#phase-3--aws-staging) | Keep compute, RDS, KMS CMKs, WAF and GuardDuty unprovisioned until ready to spend. | Cross the cost boundary in the Console after phase 1 clears. Deploy and soak-test the integrated candidate once the port is ready, then tear down staging via Tag Editor. |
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
  is irreversible. Keys in **Pending deletion** incur **$0** while disabled—do **not** cancel
  deletion unless a verified dependency needs one.
- **Regions.** Default VPCs remained in Ohio and N. Virginia. The general-purpose S3 bucket
  list was empty. Targeted Oregon checks found no resources in the services checked during
  a temporary exception. The restored organization service control policy again denies
  Oregon (`us-west-2`) actions for this member account.

### Application and release baseline

At review, [PR #224](https://github.com/FDHS-Westchase-Gastroenterology/westchase-gi/pull/224)
was open against `main`. GitHub reported 10 passes and no failures at `69ecad61`. Local commit
`8cb3275d` updated the cleanup record. Recheck the actual release commit before launch.

- The [backend](ARCHITECTURE.md#trust-boundaries) still uses Supabase Auth, Postgres and
  SQL functions. The Medplum design has yet to be proven on a running server.
- The [container job](.github/workflows/container-image.yml) currently builds an `amd64` image
  and scans it when in scope without pushing. Switching it to `linux/arm64` (to match `t4g`
  Graviton), assuming the GitHub OIDC role, publishing to ECR and deploying to AWS still need
  implementation.
- The [release workflow](.github/workflows/production-verification.yml) expects Vercel after
  a push to `main`. [Application and database promotion](CONTRIBUTING.md#shipping-to-production)
  are separate operations today.

## Phase 1 — Account, design and $0 Console setup

### Billing and follow-up

The December 27, 2026 check showed **$64.94 past due for November** ($0.00 received) and
**$95.65 estimated December usage** (pending; prior $120 credits exhausted Dec 1, no active
credits, default payment method unverified, backup disabled, suspension warning active). AWS
Support case `179824207100326` remains open and unassigned with no credit or collection/suspension
pause confirmed. A past-due balance puts the account at risk of suspension.

- [ ] **Billing & Support check (Management Account Console):** Confirm current balance, payment
  method, suspension risk and case `179824207100326`. In **Cost Explorer** (UI is $0), filter
  to Linked Account `034440993574` by **Daily** granularity and **Service** after 1–2 days of
  billing lag to confirm daily spend has dropped to **$0.00/day**. Investigate any remaining
  non-zero service line immediately. *(Checked 2026-12-27: past-due balance, unverified payment
  method and support case remain open; Dec 26 still showed $0.02 [Config $0.01, GuardDuty $0.01]
  and Dec 27 is incomplete—recheck after 24–48h.)*
- [x] **KMS pending-deletion check (`034440993574`, Ohio `us-east-2`):** In **KMS → Customer
  managed keys**, record all six keys, their scheduled deletion dates, and confirm zero active
  dependencies before the waiting periods expire. Leave them pending deletion ($0). *(Verified
  2026-12-27; all six keys scheduled for 2027-01-24 EST, scoped dependency review recorded in
  [Step 1.9](#step-1--account-standing-hipaa-baa--0-billing-guardrails), none canceled.)*
- [x] **Budget & shutdown agreement:** Confirm the clinic/owner accepts the **$52.33/month**
  target (up to **$76.28/month** if soak tests require resizing) and the rehearsal budget
  (**~$5.75 / 48-hour drill**), plus spending alert thresholds, review cadence and staging
  teardown plan. [Budget alerts can lag](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html).
  *(Recorded 2026-12-27: owner approved $52.33/mo baseline, ~$5.75 rehearsal, $65/mo planning
  ceiling and sole-maintainer teardown ownership; $76.28/mo fallback exceeds $65/mo and requires
  re-approval; pricing/capacity verification and clinic production sign-off remain pending.)*

**Decision to provision.** Record confirmation that the account can operate reliably and
that the owner accepts the cost and operating plan. The credit decision is separate. An open
refund case alone does not prevent development or establish that the account is safe to use.

### Target architecture and operating cost

**Decision: 3-Tier All-Private Single-AZ in US East (Ohio, `us-east-2`), running self-hosted
Medplum 5.3.1 (ARM64) on demand with zero annual prepayment.** Start at **$52.33/month on demand**
($0 upfront, cancel any day). If Phase 3 staging soak tests show memory or connection pressure,
resize only the constrained tier in the Console (**EC2 → Actions → Instance settings → Change
instance type** or **RDS → Modify**)—up to **$64.60/month** (4 GiB Medplum) or **$76.28/month**
(4 GiB Medplum + 2 GiB RDS). Defer any **1-year No Upfront** monthly commitment
(**$42.28/month** at baseline sizing; **$58.52/month** at 4 GiB/2 GiB) until staging and a
representative production month confirm actual capacity.

```text
Internet ── Route 53 / Porkbun DNS ── CloudFront (PAYG, Embedded POPs off) + AWS WAF + ACM TLS
                                                        │
                                       CloudFront VPC Origin (private IPv4, $0)
                                                        │
                          ┌─────────────────────────────┴─────────────────────────────┐
                          │   100% Private VPC Subnets (zero Internet Gateway route)  │
                          │                                                           │
                          │  App VM (t4g.micro, Bottlerocket ECS-on-EC2)              │
                          │    └─ Caddy (Let's Encrypt DNS-01 TLS 1.3) → Next.js      │
                          │                                  │                        │
                          │  Clinical API VM (t4g.small, Bottlerocket ECS-on-EC2)     │
                          │    └─ Medplum 5.3.1 (ARM64) + local AOF Valkey 8          │
                          │                                  │                        │
                          │  Database (RDS PostgreSQL Single-AZ db.t4g.micro, gp3)    │
                          │                                                           │
                          │  VPC Lambdas (EventBridge Scheduler):                     │
                          │    ├─ Routine sweeps (outbox, reconciliation, retention)    │
                          │    └─ Ephemeral D13 Account Worker (isolated IAM + SSM)   │
                          │                                                           │
                          │  Egress-Only IPv6 Gateway + S3/DynamoDB Gateway Endpoints │
                          └──────────────────────────┬────────────────────────────────┘
                                                     │ lambda.us-east-2.api.aws (IPv6)
                                                     ▼
                           Non-VPC Lambda (PHI-free GitHub App API bridge → api.github.com)
```

#### Why this configuration

- **Hard private boundary without ALB or IPv4 charges.** CloudFront VPC Origins connect over
  private IPv4 at $0 feature cost and $0 origin-fetch cost, keeping *every* EC2 instance in a
  100% private subnet with **zero subnet routes to an Internet Gateway** (eliminating the ALB's
  $16.83/mo base fee and $7.30/mo public IPv4 charges). *(AWS requires attaching an unused
  Internet Gateway object to the VPC for VPC Origin control-plane validation; leaving zero
  routes pointing to it in every subnet route table preserves the 100% private boundary at $0.)*
  CloudFront's origin-to-EC2 hop uses end-to-end TLS 1.3 via a tiny Caddy sidecar on the
  `t4g.micro` app box auto-renewing a Mozilla-trusted Let's Encrypt certificate via DNS-01 over
  IPv6, backed by a `<21 days` cert-expiry CloudWatch alarm. *(If AWS-managed ACM origin
  certificates are later preferred over Caddy DNS-01, inserting a private internal ALB adds
  **+$16.83/month** with no other topology change.)*
- **Zero NAT Gateway trap (`api.github.com` is IPv4-only).** All required AWS dual-stack
  endpoints in `us-east-2` (`ecr`, `*.dkr-ecr.*.on.aws`, `secretsmanager`, `ssm`, `ssmmessages`,
  `kms`, `logs`, `s3`, `dynamodb`, `email`, `sts`, `lambda`, `route53.global.api.aws`),
  `api.porkbun.com` and `acme-v02.api.letsencrypt.org` resolve over IPv6.
  `api.github.com` ([integrations.ts](src/domains/website/server/integrations.ts#L17)) does not.
  Isolating only the PHI-free Settings → Software GitHub App call in a narrowly scoped non-VPC
  Lambda invoked over `lambda.us-east-2.api.aws` avoids the **$73/month** dual NAT Gateway
  fallback while keeping all ePHI strictly inside the private VPC. Email moves off Resend to
  HIPAA-eligible AWS SES (`email` dual-stack endpoint) under clinic AWS custody.
- **3-tier hypervisor isolation without Fargate or ElastiCache tax.** Running **ECS on EC2**
  with **AWS Bottlerocket** (immutable, read-only, shell-less container OS; $0 ECS control plane)
  preserves per-task IAM roles, read-only root filesystems, non-root users and zero SSH while
  avoiding Fargate's small-task premium. Separate VMs isolate untrusted public HTTP traffic
  (`t4g.micro` Next.js) from clinical Medplum (`t4g.small`) and AWS-managed RDS. Because WGI
  sessions, rate limits, one-use confirmations and PHI-free telemetry live in DynamoDB, Valkey
  serves only Medplum's BullMQ queues and cache—running pinned `valkey:8` (`appendonly yes`,
  `noeviction`, SSM password) on KMS-encrypted EBS beside Medplum eliminates ElastiCache
  ($18.69/month).
- **Single-AZ aligns with accepted Risk R-12 and 4-hour RTO.** HIPAA prescribes no specific
  instance count (45 CFR 164.306(b)(2)). For a 5-provider, ~10-staff practice where clinic
  phones and the clinic's scheduling system serve as emergency mode (4-hour RTO, ~5-minute RPO),
  Single-AZ RDS (`db.t4g.micro`, automated minor patching, 20 GB free automated backups, 5-min
  PITR) matches the already-accepted Risk R-12 (`2157e981:docs/compliance/risk-analysis.md`).
  Nitro `t4g` instances include free EC2 Simplified Automatic Recovery (~2–4 min hardware
  recovery); full AZ failure restores from PITR into the second private subnet's AZ well inside
  the 4-hour RTO. Multi-AZ remains a single toggle in **RDS → Modify → Availability &
  durability** if requirements change.
- **Event-driven workers strengthen D13 privilege isolation.** Notification retries,
  reconciliation sweeps and retention previews run via EventBridge Scheduler → private VPC
  Lambda instead of a 24/7 idle container. The privileged `ProjectMembership.admin` account
  worker runs as a separate, ephemeral on-demand VPC Lambda with its own IAM role and SSM path,
  never resident in web compute.
- **Lean HIPAA security controls & end-to-end encryption in transit (45 CFR 164.312(e)(1)).**
  Every ePHI network hop is encrypted at TLS 1.2+/1.3 at $0/month extra AWS cost: CloudFront
  VPC Origin → App VM Caddy (TLS 1.3 via DNS-01), App VM & VPC Lambdas → Medplum API VM
  (internal TLS 1.3 terminating on a local Caddy sidecar with an operator-managed private CA
  pinned via `NODE_EXTRA_CA_CERTS` in SSM Parameter Store—avoiding paid VPC Encryption Controls
  and $400/mo AWS Private CA), and Medplum → RDS PostgreSQL (`rds.force_ssl=1` with TLS
  `verify-full` against the AWS RDS CA bundle). At rest and for audit: two KMS CMKs (data/app +
  audit/logs, 30-day deletion waiting period), AWS Systems Manager Parameter Store
  `SecureString` ($0/month Standard tier, HIPAA-eligible, KMS-encrypted, path-scoped IAM,
  CloudTrail-audited) plus one optional Secrets Manager secret ($0.40/month) for RDS rotation,
  CloudWatch Logs Infrequent Access ($0.25/GB, HIPAA-eligible, KMS CMK encrypted at creation,
  30-day retention) with 10 native high-signal alarms, S3 Glacier Deep Archive ($0.00099/GB-mo)
  for 6-year HIPAA audit retention, CloudTrail management + S3 ePHI data events, GuardDuty
  foundational detection and SES for PHI-free notifications.

#### Monthly operating cost (US East Ohio, 730 hours, USD)

All prices are verified `us-east-2` catalog rates with no expiring 12-month free-tier promos and
no annual prepayment.

| Component | Sizing and pricing basis | On demand | 1-yr No Upfront¹ |
| --- | --- | ---: | ---: |
| App compute (EC2) | 1 × `t4g.micro` (2 vCPU, 1 GiB, Bottlerocket ECS): Next.js + Caddy TLS. $0.0084/hr OD ($0.00528/hr 1-yr Instance SP). | $6.13 | $3.85 |
| Clinical API compute (EC2) | 1 × `t4g.small` (2 vCPU, 2 GiB, Bottlerocket ECS): Medplum 5.3.1 + local AOF `valkey:8`. $0.0168/hr OD ($0.01055/hr 1-yr Instance SP). | $12.26 | $7.70 |
| Database (RDS PostgreSQL) | Single-AZ `db.t4g.micro` (2 vCPU, 1 GiB), $0.016/hr OD ($0.0116/hr 1-yr RI) + 20 GB gp3 ($0.115/GB = $2.30) + 20 GB free automated backups & 5-min PITR. | $13.98 | $10.77 |
| EBS storage | 2 × 15 GB KMS-encrypted `gp3` at $0.08/GB-month (OS, logs, Valkey AOF, encrypted swap). | $2.40 | $2.40 |
| Edge ingress, WAF & DNS | CloudFront PAYG (excl. Embedded POPs, ~$0.90 conservative allowance) + free VPC Origin + AWS WAF ($7.90 post-Feb-2027 incl. $0.01/resource-hr) + Route 53 zone ($0.50; $0 if Porkbun DNS). | $9.30 | $9.30 |
| Workers & GitHub bridge | EventBridge Scheduler + private VPC Lambdas (routine + ephemeral D13 account worker) + non-VPC GitHub Lambda. | $0.25 | $0.25 |
| Application state (DynamoDB) | Isolated WGI tables for encrypted sessions, atomic rate limits, one-use confirmations and PHI-free telemetry + PITR. | $0.50 | $0.50 |
| Object storage & ECR | S3 Standard + Glacier Deep Archive 6-yr audit archive + ECR (5-image lifecycle, ~2 GB). | $0.90 | $0.90 |
| KMS & secrets | 2 KMS CMKs ($2.00 + ~$0.15 reqs) + SSM Parameter Store `SecureString` ($0.00) + 1 Secrets Manager secret for RDS rotation ($0.40). | $2.55 | $2.55 |
| CloudWatch & alerts | 10 native high-signal alarms ($1.00) + 1 GB CloudWatch Logs Infrequent Access ($0.25) + 30-day storage & SNS ($0.11). | $1.36 | $1.36 |
| CloudTrail, GuardDuty & SES | Free first management trail + S3 ePHI data events (~$0.20) + foundational GuardDuty (~$2.30) + SES (<2,000 generic notices, $0.20). | $2.70 | $2.70 |
| **Target total (one environment)** | **Sum before rounding** | **$52.33** | **$42.28** |

¹ **$0 upfront, billed monthly**, optional 12-month contractual commitment—buy only after staging
and a representative live month plus restore drill prove exact instance sizes.

| Sizing fallback / add-on | Monthly On Demand | 1-yr No Upfront¹ | When to use |
| --- | ---: | ---: | --- |
| Baseline target (`t4g.small` Medplum + `db.t4g.micro` RDS) | **$52.33** | **$42.28** | Default if staging soak passes with headroom |
| Bump Medplum only → `t4g.medium` (4 GiB) | **$64.60** | **$49.98** | If Medplum 5.3.1 heap/validation spikes past 2 GiB |
| Bump both → `t4g.medium` (4 GiB) + `db.t4g.small` (2 GiB) | **$76.28** | **$58.52** | If both Medplum and Postgres need full 4 GiB / 2 GiB |
| Optional private internal ALB (ACM origin cert) | **+$16.83** | **+$16.83** | If AWS-managed ACM origin TLS is preferred over Caddy DNS-01 |
| Rehearsal drill (48h staging + 12h restore, torn down via Tag Editor) | **~$5.75 / drill** | — | Keep local dev & CI off AWS; delete paid staging resources after drill |

Operator coverage (on-call retainer, patching, upgrades, access/log reviews, incidents and
restores) is priced separately and must be confirmed before self-hosting launch. Exclude growth
beyond light clinic traffic, extra GuardDuty plans, paid AWS Support, tax and old-provider
overlap until measured. Never rely on a billing alert to cap spend or automatically stop live
care.

#### Ruled-out alternatives (do not re-introduce without new evidence)

- **Multi-AZ Fargate + ALB + ElastiCache ($192.54/mo; ~$266/mo with NAT):** Unnecessary 2-AZ,
  Fargate and ElastiCache overhead for 5 providers / ~10 staff with accepted Risk R-12.
- **Single-box self-managed Postgres (~$34.13/mo):** Saves $18.20/mo on paper, but shares one
  Linux kernel between public Next.js and Postgres and shifts Postgres patching/WAL toil onto a
  small operator—false economy against $13.98/mo managed RDS.
- **CloudFront Flat-Rate Free (-$9.30/mo):** Does not support VPC Origins (requires a public IPv6
  origin with `X-Origin-Verify` rotation, caps WAF at 5 rules and soft-throttles above 1M reqs).
- **Next.js on Lambda + CloudFront OAC / REST API:** Lambda Function URL + OAC requires client
  `x-amz-content-sha256` on POST bodies (breaking no-JavaScript `/api/requests/form`), and REST
  API + OpenNext/adapter upkeep is not worth ~$7/mo over `t4g.micro`.
- **Aurora Serverless v2 scale-to-0 / Medplum on Lambda:** Medplum's BullMQ heartbeats prevent
  Aurora auto-pause ($43.80/mo > `db.t4g.micro`), and cold starts violate the 4s/10s read limits.
- **Night/weekend shutdown:** Breaks 24/7 patient appointment intake or introduces a second write
  store. Use ephemeral spin-up/teardown strictly for staging and rehearsals.
- **Non-BAA hosts & Medplum Cloud:** Cloudflare Free/Tunnel, AWS Lightsail, Hetzner, DigitalOcean
  and Fly.io lack HIPAA BAAs at these tiers (recreating Risk R-01). Medplum Cloud with BAA starts
  around ~$2,000/mo.

---

### Zero-cost AWS Console setup checklist

Every step below is **100% AWS Management Console** and **$0.00/month** when followed as
written. Stop at [The cost boundary](#the-cost-boundary-stop-here-until-ready-to-spend) until
Phase 1 clears and Phase 2 is ready for staging.

#### Ground rules before clicking

- **Know which account you are in:**
  - **Management Account** (AWS Organizations payer): billing, Cost Explorer, Support cases,
    AWS Artifact Organization BAA, Budgets, Cost Anomaly Detection, Organizations SCPs, IAM
    Identity Center administration.
  - **Member Account `034440993574` (Whimsical Whiteboard)** via your **IAM Identity Center**
    sign-in portal: IAM roles/OIDC, VPC, S3, ECR, DynamoDB, RDS prep, ECS cluster, SES, ACM.
- **Watch the top-right Region selector on every screen:**
  - **US East (Ohio) `us-east-2`:** All regional application, network, storage, database,
    email and compute resources.
  - **US East (N. Virginia) `us-east-1`:** **Only** the public ACM certificate for CloudFront
    (and CloudFront/WAF later).
  - **US West (Oregon) `us-west-2`:** Never use (blocked by Organization SCP).
- **Tag every resource you create ($0):** Add two tags to every resource that supports tagging:
  `Project = westchase-gi` and `Environment = staging` (use `production` when building the
  production environment later). Tags let you list and tear down an entire environment from one
  screen in **Resource Groups & Tag Editor**.
- **Save a Console Configuration Record:** Because you are not using Terraform, fill in the
  [Operator checklist and state tracker](#operator-checklist-and-state-tracker-0-setup) at the
  bottom of this file with each non-secret status, decision, resource name, ID and ARN as you
  go (so future sessions and agents stay in sync). Keep IAM policy JSONs and Launch Template
  user-data notes alongside it, and **never** save secret values, recovery codes or real PHI in
  Git.

#### Step 1 — Account standing, BAA & $0 billing guardrails

*(Start in **Management Account Console**, then switch to **`034440993574`** where noted.)*

- [x] **1.1 Check bills, payment method & Support case** *(Management Account → Global)*
  - Open **Billing and Cost Management → Bills** and **Payment preferences**: confirm status of
    the **$64.94** November past-due balance, **$93.77** December usage, payment method and any
    suspension banner.
  - Open **AWS Support Center → Support cases** → open case **`179824207100326`** and note the
    current response.
  - **Status (2026-12-27):** Check completed; November's $64.94 remains past due ($0 received). AWS warns to pay to avoid suspension; current suspension was not confirmed. December's pending estimate is $95.65. Default Visa ending 7099 is unverified; backup method is disabled and no payment currency is selected.
  - **Support case:** 179824207100326 shows Unassigned. The latest visible message is the user's follow-up requesting billing-specialist review, a possible credit/refund, and a collection or suspension pause; no later response or confirmed credit or pause was visible. An earlier AI-generated AWS response attributed charges through December 25 to VPC endpoints, a NAT gateway, public IPv4 and KMS, and said the past-due balance still needed settlement.
- [ ] **1.2 Confirm $0.00/day post-cleanup burn rate** *(Management Account → Global)*
  - Open **Billing and Cost Management → Cost Explorer** *(Console UI is $0; do not call the
    paid Cost Explorer API)*.
  - Set **Date range:** Last 7–14 days, **Granularity:** Daily, **Group by:** Service, **Filter
    by Linked Account:** `034440993574`. Confirm daily charges have dropped to **$0.00/day**
    after billing lag; investigate any non-zero service immediately.
  - **Status (2026-12-27):** Not yet confirmed. Cost Explorer console, daily by service for linked account `034440993574`: Dec 20–26 totals were $3.80, $3.80, $3.81, $3.81, $3.81, $3.81, and $0.02. Dec 26 showed Config $0.01 and GuardDuty $0.01; VPC and EC2-Other showed dashes, and KMS/S3 displayed $0.00. Dec 27 currently shows $0.00 with service dashes, but is incomplete and subject to billing lag. Investigation: Config reported `USE2-ConfigurationItemRecorded`; GuardDuty reported `USE2-PaidS3DataEventsAnalyzed`, `USE2-PaidEventsAnalyzed`, and `USE1-PaidEventsAnalyzed` across the period. Individual GuardDuty usage rows round to $0.00 on Dec 26 even though its total rounds to $0.01. On Dec 27, Ohio Config recording was off with zero service-linked recorders, and GuardDuty showed onboarding in Ohio and N. Virginia; an earlier Oregon check found no detector. Standalone S3 Malware Protection was not separately verified. Cleanup crossed into Dec 26 UTC, so the daily data does not establish whether these charges continued after disablement. Recheck settled days after billing lag and investigate any continuing charges.
- [x] **1.3 Enable email billing preferences** *(Management Account → Global)*
  - Open **Billing and Cost Management → Billing preferences**: enable **Receive AWS Free Tier
    alerts**, **Receive CloudWatch billing alerts** and **PDF invoices delivered by email** ($0).
- [x] **1.4 Verify active HIPAA BAA** *(Management Account → Global)*
  - Open **AWS Artifact → Agreements → Organization agreements** (and verify **Account
    agreements** in `034440993574`). Confirm an **Active** AWS BAA covers account `034440993574`
    and download a PDF copy into the clinic's restricted compliance folder ($0). *(Active Org
    BAA effective 2026-10-06 verified 2026-12-27; interim local PDF storage suitability still
    needs clinic compliance verification.)*
- [x] **1.5 Verify Alternate Contacts & Organization SCP** *(Management Account → Global)*
  - Top-right account menu → **Account → Alternate contacts**: ensure **Billing**,
    **Operations** and **Security** point to monitored owner/operator email addresses ($0).
    *(Configured 2026-12-27 in both accounts: Jason Madruga, Software Maintainer, is the Billing, Operations and Security contact using jason.gitdev@gmail.com and the existing account contact phone. AWS confirmed each addition; delivery was not independently tested.)*
  - Open **AWS Organizations → AWS accounts → `034440993574` → Policies**: confirm the SCP
    denying unused regions (including Oregon `us-west-2`) is active ($0). *(Verified 2026-12-27:
    `p-n8uvnvtu`.)*
- [x] **1.6 Create a $0 billing alert SNS topic** *(Management Account → `us-east-2`)*
  - Open **Amazon SNS → Topics → Create topic**: Type **Standard**, Name `wgi-billing-alerts`,
    leave **Encryption OFF** (no PHI; avoids KMS CMK fee).
  - Click **Create subscription**: Protocol **Email**, Endpoint = owner/operator email, then
    click **Confirm subscription** in your inbox ($0; first 1,000 emails/mo free).
- [x] **1.7 Create up to two $0 AWS Budgets** *(Management Account → Global)*
  - Open **Billing and Cost Management → Budgets → Create budget → Customize (advanced) →
    Cost budget**. Keep **Budget actions** empty and do **not** create scheduled **Budget
    Reports** ($0.01/report):
    1. **`wgi-zero-spend-guard`** — Monthly, recurring, fixed **$1.00**, filtered to Linked
       Account `034440993574`, alert at **100% actual ($1.00)** → owner email + SNS topic.
       *(Catches any accidental charge immediately while staying at $0.)*
    2. **`wgi-monthly-target`** — Monthly, recurring, fixed **$65.00** (or **$80.00** if
       budgeting for fallback sizing), filtered to `034440993574`, alerts at **50% actual**,
       **80% actual** and **100% forecasted** → owner email. *(Never attach an auto-stop
       action to production.)*
- [x] **1.8 Enable Cost Anomaly Detection** *(Management Account → Global)*
  - Open **Billing and Cost Management → Cost Anomaly Detection → Create monitor**: monitor
    Linked Account `034440993574` (or AWS Services), create an **Alert subscription** (Daily
    summary or Individual alerts, threshold **$5.00** impact) → owner email ($0).
- [x] **1.9 Audit KMS pending-deletion keys & confirm clean slate** *(Switch to Member Account
  `034440993574` → `us-east-2` Ohio)*
  - Open **Key Management Service (KMS) → Customer managed keys**: list all **6 keys in
    `Pending deletion`** (`wgi-tfstate`, `wgi-audit-logs`, `wgi-alerts` + 3 others) and record
    each scheduled deletion date. **Do NOT click Cancel key deletion** (pending-deletion keys
    cost $0; canceling resumes $1/key/mo).
  - Confirm zero paid leftovers in `us-east-2` (and spot-check `us-east-1`): **EC2 → Instances**
    (0), **EC2 → Elastic IPs** (0), **VPC → NAT gateways** (0), **VPC → Endpoints** (0),
    **RDS → Databases** (0), **S3 → Buckets** (0), **GuardDuty** (disabled—**do NOT re-enable**
    yet).

#### Step 2 — Identity, MFA & GitHub Actions OIDC ($0)

*(Member Account **`034440993574`** → **IAM** is Global)*

- [x] **2.1 Confirm MFA & clean human IAM state**
  - Verify MFA is active on the Management Account root user (never used daily) and on every
    **IAM Identity Center** operator user.
  - In `034440993574` → **IAM → Users**: confirm zero human IAM users or long-lived access keys.
  - In **IAM → Roles**: confirm `wgi-breakglass-production` is present and no stale WGI roles
    remain.
- [ ] **2.2 Add the GitHub Actions OIDC Identity Provider** *(IAM → Identity providers → Add
  provider)*
  - Provider type: **OpenID Connect**
  - Provider URL: `https://token.actions.githubusercontent.com`
  - Audience: `sts.amazonaws.com`
  - Click **Add provider** ($0).
- [ ] **2.3 Create least-privilege IAM Roles** *(IAM → Roles → Create role — tag all with
  `Project=westchase-gi`)*
  Create the role shells now (narrow resource ARNs once you create the exact ECR/S3/DynamoDB
  resources in Step 4, and add KMS CMK permissions only after creating the 2 CMKs in Phase 3):
  1. **`wgi-github-ecr-push-role`** *(Trusted entity: Web identity → GitHub OIDC, Audience
     `sts.amazonaws.com`)*: edit the Trust Policy condition so `token.actions.githubusercontent.com:sub`
     matches only `repo:FDHS-Westchase-Gastroenterology/westchase-gi:environment:aws-staging`
     (and later a separate protected `aws-production` role/environment). Grant **only** ECR login
     + push to the `westchase-gi` ECR repo (and later ECS task definition registration / service
     update). **Zero** access to S3 ePHI, RDS, DynamoDB or SSM secrets.
  2. **`wgi-ec2-ecs-instance-role`** *(Trusted entity: AWS service → EC2; creates matching
     Instance Profile automatically)*: attach AWS-managed **`AmazonEC2ContainerServiceforEC2Role`**
     and **`AmazonSSMManagedInstanceCore`** (for Bottlerocket ECS + in-browser Session Manager).
  3. **`wgi-ecs-task-execution-role`** *(Trusted entity: AWS service → Elastic Container Service
     → Elastic Container Service Task)*: attach AWS-managed **`AmazonECSTaskExecutionRolePolicy`**
     (pulls ECR images and sends container logs). Add scoped SSM/Secrets Manager read permissions
     in Phase 3 once the parameters exist.
  4. **`wgi-app-task-role`** *(Trusted entity: ECS Task)*: for the Next.js container—scope to the
     4 WGI DynamoDB tables (Step 4.3), SES `ses:SendEmail` on `westchasegi.com`, `lambda:InvokeFunction`
     on the non-VPC GitHub bridge Lambda, and read access only to `/wgi/<env>/app/*` SSM
     parameters. **Never** grant `ProjectMembership.admin` credentials or direct RDS access.
  5. **`wgi-medplum-task-role`** *(Trusted entity: ECS Task)*: for the Medplum container—scope
     to the Medplum binary S3 bucket (Step 4.1) and `/wgi/<env>/medplum/*` SSM parameters only.
  6. **`wgi-worker-routine-role`** *(Trusted entity: AWS service → Lambda)*: attach
     **`AWSLambdaVPCAccessExecutionRole`** + minimal DynamoDB/SES/`/wgi/<env>/worker-routine/*`
     SSM read permissions.
  7. **`wgi-worker-account-admin-role`** *(Trusted entity: AWS service → Lambda)*: attach
     **`AWSLambdaVPCAccessExecutionRole`** + read access **only** to the isolated
     `/wgi/<env>/account-admin/*` SSM path (enforces D13 privilege isolation).
  8. **`wgi-github-bridge-role`** *(Trusted entity: AWS service → Lambda)*: attach
     **`AWSLambdaBasicExecutionRole`** + read access **only** to `/wgi/<env>/github-app/*` SSM
     parameters (non-VPC, zero ePHI access).

#### Step 3 — Private Dual-Stack Network Shell ($0)

*(Member Account **`034440993574`** → Region: **US East (Ohio) `us-east-2`**)*
*Use `<env>` = `staging` first; repeat with `prod` (and a separate IPv4 CIDR like `10.30.0.0/16`)
when preparing production.*

- [ ] **3.1 Create the VPC ("VPC only")** *(VPC → Your VPCs → Create VPC)*
  - Select **VPC only** — **do NOT use "VPC and more"** (its defaults can add a ~$32.85/mo NAT
    Gateway).
  - Name: `wgi-<env>-vpc`
  - IPv4 CIDR block: `10.20.0.0/16` (manual)
  - IPv6 CIDR block: **Amazon-provided IPv6 CIDR block** (free `/56`)
  - After creation: select the VPC → **Actions → Edit VPC settings** → enable **DNS resolution**
    and **DNS hostnames** → Save ($0).
- [ ] **3.2 Create two private dual-stack subnets across two AZs** *(VPC → Subnets → Create
  subnet)*
  *(Two AZs are required by AWS RDS even for Single-AZ, and enable cross-AZ PITR restore.)*
  - **`wgi-<env>-private-a`**: VPC `wgi-<env>-vpc`, AZ **`us-east-2a`**, IPv4 `10.20.1.0/24`,
    IPv6 CIDR block = first `/64` (`00`).
  - **`wgi-<env>-private-b`**: VPC `wgi-<env>-vpc`, AZ **`us-east-2b`**, IPv4 `10.20.2.0/24`,
    IPv6 CIDR block = second `/64` (`01`).
  - For **both** subnets → **Actions → Edit subnet settings**: keep **Auto-assign public IPv4
    address OFF**, and turn **Auto-assign IPv6 address ON** (so dual-stack instances/Lambdas get
    IPv6 automatically for egress-only AWS API calls) ($0).
- [ ] **3.3 Attach an unused Internet Gateway (CloudFront VPC Origin prerequisite)** *(VPC →
  Internet gateways → Create internet gateway)*
  - Name: `wgi-<env>-igw-cf-prereq` → **Actions → Attach to VPC** → `wgi-<env>-vpc` ($0).
  - **Critical:** Do **NOT** add any route pointing to this IGW in any route table. AWS requires
    an IGW attached to the VPC for CloudFront VPC Origin creation checks, while zero IGW routes
    keep all subnets 100% private.
- [ ] **3.4 Create an Egress-Only Internet Gateway (IPv6 outbound)** *(VPC → Egress-only
  internet gateways → Create egress-only internet gateway)*
  - Name: `wgi-<env>-eigw`, VPC: `wgi-<env>-vpc` ($0; no hourly fee, blocks all unsolicited
    inbound IPv6 while letting private hosts reach IPv6 AWS endpoints, Let's Encrypt and
    Porkbun).
- [ ] **3.5 Create the Private Route Table** *(VPC → Route tables → Create route table)*
  - Name: `wgi-<env>-private-rt`, VPC: `wgi-<env>-vpc`.
  - **Routes → Edit routes → Add route:** Destination `::/0` → Target **Egress-only internet
    gateway** → `wgi-<env>-eigw`. Confirm there is **NO `0.0.0.0/0` route** ($0).
  - **Subnet associations → Edit subnet associations:** associate both `wgi-<env>-private-a`
    and `wgi-<env>-private-b`.
- [ ] **3.6 Add FREE Gateway VPC Endpoints for S3 & DynamoDB** *(VPC → Endpoints → Create
  endpoint)*
  - **S3 Gateway Endpoint** (`wgi-<env>-s3-gw`): Service category **AWS services**, search
    `com.amazonaws.us-east-2.s3`, verify **Type = Gateway** (**never Interface!**), VPC
    `wgi-<env>-vpc`, check `wgi-<env>-private-rt` ($0).
  - **DynamoDB Gateway Endpoint** (`wgi-<env>-ddb-gw`): search `com.amazonaws.us-east-2.dynamodb`,
    verify **Type = Gateway**, VPC `wgi-<env>-vpc`, check `wgi-<env>-private-rt` ($0).
  - **COST GUARDRAIL:** Do **NOT** create any **Interface** VPC endpoints (~$7.30/mo each),
    **NAT Gateways** (~$32.85/mo), or **Elastic IPs** ($3.65/mo).
- [ ] **3.7 Create Tiered Security Groups** *(EC2 → Security Groups → Create security group,
  all in `wgi-<env>-vpc`, $0)*
  Create all four first, then edit Inbound/Outbound rules so they can reference each other by
  Security Group ID:
  - **`wgi-<env>-app-sg`** (App VM `t4g.micro`):
    - *Inbound:* Leave **empty** now. In Phase 3, after CloudFront creates
      `CloudFront-VPCOrigins-Service-SG`, allow **TCP 443** ONLY from that security group.
    - *Outbound:* TCP 443 to `::/0` (IPv6 AWS APIs / Let's Encrypt / Porkbun), TCP 443 to the S3
      & DynamoDB managed prefix lists, and **TCP 8443** (internal TLS) to `wgi-<env>-medplum-sg`.
  - **`wgi-<env>-medplum-sg`** (Clinical API VM `t4g.small`):
    - *Inbound:* **TCP 8443** (internal TLS sidecar → localhost Medplum `:8103`) ONLY from
      `wgi-<env>-app-sg` and `wgi-<env>-lambda-vpc-sg`. *(Medplum `:8103` and local Valkey bind
      `127.0.0.1` only—no plaintext VPC inbound rule.)*
    - *Outbound:* **TCP 5432** to `wgi-<env>-rds-sg`, TCP 443 to `::/0`, and TCP 443 to the S3
      & DynamoDB prefix lists.
  - **`wgi-<env>-rds-sg`** (RDS PostgreSQL):
    - *Inbound:* **TCP 5432** ONLY from `wgi-<env>-medplum-sg` (never from `wgi-<env>-app-sg`
      or `0.0.0.0/0`).
    - *Outbound:* Restrict to VPC CIDR or leave empty.
  - **`wgi-<env>-lambda-vpc-sg`** (Routine & D13 Account Worker VPC Lambdas):
    - *Inbound:* None.
    - *Outbound:* **TCP 8443** (internal TLS) to `wgi-<env>-medplum-sg`, TCP 443 to `::/0`, and
      TCP 443 to the S3 & DynamoDB prefix lists.
- [ ] **3.8 Pre-build RDS Subnet Group & SSL-enforced Parameter Group** *(RDS → `us-east-2`, $0)*
  - **RDS → Subnet groups → Create DB subnet group:** Name `wgi-<env>-rds-subnets`, VPC
    `wgi-<env>-vpc`, AZs `us-east-2a` & `us-east-2b`, select `wgi-<env>-private-a` and
    `wgi-<env>-private-b` ($0).
  - **RDS → Parameter groups → Create parameter group:** Engine **PostgreSQL**, Family
    **`postgres16`** (or **`postgres17`**, matching your pinned Medplum 5.3.1 test target),
    Type **DB Parameter Group**, Name `wgi-<env>-pg-params`. Open it → **Edit** → verify
    `rds.force_ssl = 1` → **Save changes** ($0).
  - **Do NOT create an RDS DB instance yet.**

#### Step 4 — Empty Storage, Registry, State Tables & Compute Templates ($0)

*(Member Account **`034440993574`** → Region: **US East (Ohio) `us-east-2`**)*

- [ ] **4.1 Create Empty S3 Buckets (with Guardrails & Lifecycle Rules)** *(S3 → Create bucket,
  `us-east-2`, $0 while 0 bytes stored)*
  Create two buckets (bucket names must be globally unique):
  1. **`wgi-medplum-binaries-<env>-034440993574`** — Medplum binary storage
  2. **`wgi-audit-archive-<env>-034440993574`** — CloudTrail & 6-year HIPAA audit archive
  For **both** buckets:
  - **Object Ownership:** ACLs disabled (recommended).
  - **Block Public Access:** Keep **Block all public access** checked.
  - **Bucket Versioning:** **Enable**.
  - **Default encryption:** Keep **SSE-S3** for now ($0)—in Phase 3, switch both buckets to
    **SSE-KMS** (`wgi-data-cmk` for binaries, `wgi-audit-cmk` for audit archive) **before**
    uploading a single object or enabling CloudTrail.
  - **Permissions → Bucket policy:** Add a deny-insecure-transport statement (`Effect: Deny`,
    `Principal: *`, `Action: s3:*`, condition `aws:SecureTransport = false`).
  - On **`wgi-audit-archive-*`** only → **Management → Create lifecycle rule**: apply to all
    objects, transition current versions to **Glacier Deep Archive** after 30–90 days, expire
    only after **2,190 days (6 years)** (keep **Object Lock** off unless clinic legal counsel
    approves retention lock parameters, since Governance/Compliance lock cannot be easily undone).
  - **COST GUARDRAIL:** Leave buckets completely **empty**. Do **not** enable Storage Lens
    advanced metrics, S3 Inventory or Cross-Region Replication.
- [ ] **4.2 Create the Empty Private ECR Repository** *(Amazon ECR → Private registry →
  Repositories → Create repository, `us-east-2`, $0 while empty)*
  - Visibility: **Private**, Repository name: **`westchase-gi`**
  - **Tag immutability:** **Enabled** (immutable tags / digest pinning)
  - **Encryption:** AES-256 ($0)
  - **Registry scanning** *(Private registry → Features & settings → Scanning)*: verify **Basic
    scanning** ($0)—**do NOT enable Enhanced scanning** (Amazon Inspector incurs per-image fees).
  - Open `westchase-gi` → **Lifecycle policy → Create rule**: keep last **5** images, expire
    older images (keeps stored ECR size ~2 GB once you start pushing).
  - **Do NOT push any image yet.**
- [ ] **4.3 Create Empty On-Demand DynamoDB State Tables** *(DynamoDB → Tables → Create table,
  `us-east-2`, $0 while 0 bytes & 0 requests)*
  *(Confirm exact table/key names against your Phase 2 `src/platform/` adapters before writing
  data; recreating empty tables takes seconds at $0.)*
  Create 4 tables—all **On-demand** capacity (**never Provisioned**), **Encryption at rest =
  Owned by Amazon DynamoDB** for now (flip to `wgi-data-cmk` in *Additional settings* in Phase
  3 before writing data), and enable **Point-in-time recovery (PITR) ON** ($0 at 0 GB):
  1. **`wgi-<env>-sessions`** — Partition key `sessionId` (String); enable TTL on `expiresAt`.
  2. **`wgi-<env>-rate-limits`** — Partition key `bucketKey` (String); enable TTL on `expiresAt`.
  3. **`wgi-<env>-confirmations`** — Partition key `tokenHash` (String); enable TTL on `expiresAt`.
  4. **`wgi-<env>-telemetry`** — Partition key `dayBucket` (String), Sort key `metricKey`
     (String); no short TTL (PHI-free daily aggregates).
- [ ] **4.4 Create the Empty ECS Cluster** *(Amazon ECS → Clusters → Create cluster, `us-east-2`,
  $0 with 0 instances)*
  - Cluster name: **`wgi-<env>-cluster`**
  - Infrastructure: **Amazon EC2 instances** — uncheck / skip creating an Auto Scaling Group so
    **zero EC2 instances** are launched.
  - Monitoring: leave **Use Container Insights OFF** (prevents paid custom CloudWatch metrics).
  - Click **Create** ($0).
- [ ] **4.5 Draft EC2 Launch Templates (Without Launching Instances)** *(EC2 → Launch Templates
  → Create launch template, `us-east-2`, $0)*
  First verify the latest ARM64 Bottlerocket ECS AMI in the Console without CLI: open **Systems
  Manager → Parameter Store → Public parameters**, search
  `/aws/service/bottlerocket/aws-ecs-2/arm64/latest/image_id`, and note its value (or reference
  `resolve:ssm:/aws/service/bottlerocket/aws-ecs-2/arm64/latest/image_id` directly in the AMI
  field).
  Create two templates (**do NOT click "Launch instance from template"** yet):
  1. **`wgi-<env>-app-lt`**: AMI = Bottlerocket `aws-ecs-2` ARM64, Instance type =
     **`t4g.micro`**, Key pair = **Don't include** (zero SSH), Security group =
     `wgi-<env>-app-sg`, EBS = 15 GB **`gp3`** encrypted (update to `wgi-data-cmk` in Phase 3
     before launching). Under **Advanced details**: IAM instance profile =
     `wgi-ec2-ecs-instance-role`, **Metadata accessible = Enabled**, **Metadata version = V2
     only (token required)**, **Credit specification = `Standard`** *(critical—never leave
     `Unlimited`!)*, **User data** (paste raw TOML; Console auto-encodes):
     ```toml
     [settings.ecs]
     cluster = "wgi-staging-cluster"
     ```
  2. **`wgi-<env>-medplum-lt`**: Same settings except Instance type = **`t4g.small`**, Security
     group = `wgi-<env>-medplum-sg`, EBS = 15 GB **`gp3`** encrypted (for OS + Valkey AOF).
- [ ] **4.6 Enable Cost Allocation Tags** *(Management Account → Billing and Cost Management →
  Cost allocation tags, Global, $0)*
  - Once you have created at least one tagged resource above (allow up to 24 hours for tags to
    appear), activate user-defined cost allocation tags **`Project`** and **`Environment`** ($0).

#### Step 5 — Email & Edge TLS Preparation (Still $0; Needs DNS Access to Finish Validation)

*(Can be initiated now at **$0**; DNS CNAME/TXT validation records wait until Porkbun access is
available.)*

- [ ] **5.1 Prepare Amazon SES Domain Identity** *(Member Account `034440993574` → **Amazon SES**
  → `us-east-2` Ohio, $0 while 0 emails sent)*
  - Open **Identities → Create identity**: Identity type **Domain**, Domain = `westchasegi.com`,
    **Easy DKIM** (RSA_2048_BIT).
  - **COST GUARDRAIL:** Do **NOT** enable Dedicated IPs ($24.95/mo each), Mail Manager
    endpoints, or Virtual Deliverability Manager.
  - Save the generated DKIM CNAME records (and SPF/DMARC values) for Porkbun DNS. Once domain
    verification succeeds, open **Account dashboard → Request production access** in the SES
    Console (leaving SES sandbox costs **$0**—you still pay only per email actually sent).
- [ ] **5.2 Request the Public CloudFront TLS Certificate in `us-east-1`** *(Member Account
  `034440993574` → **Switch Region to US East (N. Virginia) `us-east-1`!**)*
  - Open **AWS Certificate Manager (ACM) → Request a certificate → Request a public
    certificate** ($0; **never** create an AWS Private CA, which is $400/mo).
  - Domain names: `westchasegi.com` and `www.westchasegi.com` (and a separate staging hostname
    if staging uses one).
  - Validation method: **DNS validation**. Save the CNAME records to add in Porkbun (or Route
    53) once DNS access is ready. *(ACM public certificates cost **$0** to request and hold.)*

#### Step 6 — Zero-Cost Verification Check

- [ ] **6.1 Verify via Tag Editor & Service Consoles** *(Member Account `034440993574` →
  `us-east-2` & `us-east-1`)*
  - Open **Resource Groups & Tag Editor → Tag Editor**: filter `us-east-2` + `us-east-1` with
    tag `Project = westchase-gi` to see your full inventory in one list.
  - Confirm **0** running/stopped EC2 instances, **0** EBS volumes, **0** Elastic IPs, **0**
    NAT Gateways, **0** Interface Endpoints, **0** RDS instances, **0** active (Enabled) KMS
    CMKs, **0** Secrets Manager secrets, **0** WAF Web ACLs, **0** Route 53 Hosted Zones,
    **0** bytes in S3/ECR/DynamoDB, CloudTrail **off**, and GuardDuty **disabled**.
  - Check **Cost Explorer** 48 hours later: confirm `034440993574` remains at **$0.00/day** and
    your `$1.00` `wgi-zero-spend-guard` budget has not fired.

---

### The cost boundary (STOP HERE until ready to spend)

**Every step above is $0.00/month.** Creating or enabling **any** item in the table below
immediately starts AWS billing—do **not** click into these until Phase 1 (account standing,
cost sign-off, operator coverage) clears and you are ready to run Phase 3 staging.

| First paid action (Console) | Cost trigger | Est. cost (Ohio) | Why wait until Phase 3 |
| --- | --- | ---: | --- |
| **KMS → Create 2 Customer Managed Keys** (`wgi-data-cmk`, `wgi-audit-cmk`) | Billed immediately on creation ($1/key/mo prorated) | **$2.00/mo** + reqs | Also required *before* creating CMK-encrypted CloudWatch Log Groups in the Console (Console cannot attach a KMS key to an existing log group). |
| **Secrets Manager → Store RDS rotation secret** *(optional)* | Billed immediately on creation | **$0.40/mo** | Not needed until RDS exists. *(Standard-tier SSM Parameter Store is $0, though storing values with a CMK waits for `wgi-data-cmk`.)* |
| **CloudWatch → Log Groups (Infrequent Access + CMK) & 10 Alarms** | Alarms past org Always Free tier ($0.10/alarm/mo); log ingestion $0.25/GB | **$1.36/mo** | Create Log Groups *with* `wgi-audit-cmk` right after creating the CMK so you never need CLI `associate-kms-key`. |
| **CloudTrail → Create trail** (Management + S3 ePHI data events) | Writes JSON logs to S3 + S3 data-event fees | **~$0.20+/mo** | Wait until `wgi-audit-cmk` is attached to the audit bucket and staging resources exist. |
| **GuardDuty → Enable GuardDuty** (foundational only, add-ons off) | **Billed immediately** (30-day free trial was already used in this account) | **~$2.30/mo** | Do not re-enable while account is idle. |
| **RDS → Create PostgreSQL DB** (`db.t4g.micro`, Single-AZ, 20 GB `gp3`) | Billed hourly immediately upon launch | **$13.98/mo** | Only run during active staging soak/rehearsal or production. |
| **EC2 → Launch from Launch Templates** (`t4g.micro` + `t4g.small` + 2×15 GB `gp3`) | Billed hourly immediately upon launch | **$20.79/mo** | Launch only when staging images are ready to deploy. |
| **AWS WAF → Create Web ACL** *(in `us-east-1` for CloudFront)* | Through Jan 31, 2027: $5/mo + $1/rule immediately. From Feb 1, 2027: $0.01/hr (~$7.30/mo) per attached distribution | **~$7.90/mo** | Create alongside CloudFront VPC Origin + Distribution in Phase 3. |
| **Route 53 → Create Hosted Zone** *(skip if staying on Porkbun DNS)* | $0.50/mo immediately (unless deleted within 12h) | **$0.50/mo** | Skip until Phase 5 DNS cutover (or keep Porkbun DNS for $0). |
| **ECR image push / S3 writes / SES sends / CloudFront traffic** | Usage-based per GB / per 1,000 emails / requests | **~$2.00+/mo** | Starts automatically once CI pushes images and staging handles test traffic. |

---

### Console configuration hygiene, administration and pre-provision proofs

Without Terraform, repeatability and auditability come from strict Console discipline: keep
every resource tagged (`Project`, `Environment`), store non-secret JSON snapshots (IAM trust &
permission policies, KMS key policies, ECS task definitions, Launch Template user-data TOML,
security group rules) in a reviewed repo or restricted operator runbook, and verify changes
through **Resource Groups & Tag Editor** and **CloudTrail**. Deliver container images with
short-lived GitHub Actions OIDC roles and protected environments; keep build jobs out of the
data plane. Pin all images by digest, scan dependencies and images with Trivy, rehearse
upgrades one minor version at a time on fictional staging, and use **AWS Console → Systems
Manager → Session Manager** (in-browser Bottlerocket control access—no SSH, no standing
`ProjectMembership.admin` credentials on web compute).

- [ ] Review supported versions, [AWS installation caveats](https://www.medplum.com/docs/self-hosting/install-on-aws),
  [HIPAA service eligibility](https://aws.amazon.com/compliance/hipaa-eligible-services-reference/)
  (including Embedded POP exclusion on CloudFront) and active BAA coverage in AWS Artifact.
  *(HIPAA service eligibility, CloudFront Embedded POP exclusion and active Organization BAA
  verified 2026-12-27; Medplum `install-on-aws` caveats and supported versions still to review.)*
- [ ] In Phase 3 staging, prove `medplum-server` 5.3.1 commit/digest parity, tune
  `database.maxConnections` (`~20`) and Node `--max-old-space-size`, verify T4g credit mode is
  `standard` with a credit-balance alarm, verify end-to-end TLS (`App VM / VPC Lambda → Medplum`
  internal TLS and RDS `verify-full`), and benchmark fictional import, dense-month `$find`,
  synchronous read-access `AuditEvent` writes (against the 4s/10s bounded-read SLA) and G1–G5
  races on `t4g.small` + `db.t4g.micro` (resizing in the Console to `t4g.medium` /
  `db.t4g.small` if any latency, memory, credit or connection target misses).
- [ ] Prove IPv6 cold starts for all AWS services, the non-VPC `api.github.com` Lambda bridge,
  CloudFront VPC Origin + WAF rules, and automated Let's Encrypt DNS-01 TLS renewal + `<21 days`
  expiry alarm before any commitment or production approval.
- [x] Assign owners for account access, patching, upgrades, incidents, on-call response and
  restores. Review [Medplum's self-hosting responsibilities](https://www.medplum.com/docs/self-hosting/considerations).
  Missing operational coverage blocks self-hosting launch. *(Recorded 2026-12-27: account owner
  assigned as sole maintainer for patching, upgrades, incident response/on-call, backup/restore
  and staging teardown; Medplum self-hosting responsibilities reviewed. Alternate contacts and
  formal clinic production sign-off remain pending.)*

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
- [ ] Replace legacy Supabase CI checks on PR #224 (`supabase-dependency-integration.yml`, `supabase/` removed from the PR tree while `main` and Git history remain untouched) with real-server Medplum and migration checks (`medplum-integration.yml`), while keeping `quality`, `react-doctor` and `container-image` passing. Swapping `main`'s GitHub branch protection stays human-gated at Phase 5.

## Phase 3 — AWS staging

Start provisioning **only** after the [account and design decision](#phase-1--account-design-and-0-console-setup)
clears and you are ready to cross the [cost boundary](#the-cost-boundary-stop-here-until-ready-to-spend).
Staging can use a private endpoint with trusted TLS or an isolated HTTPS hostname independent
of `westchasegi.com`. Use fictional fixtures and an email sink.

### Console provisioning order (crossing the cost line)

1. **Encryption & secrets (`us-east-2`):**
   - **KMS → Create key** (Symmetric, 30-day deletion window, automatic annual rotation enabled):
     create **`wgi-data-cmk`** and **`wgi-audit-cmk`**. In `wgi-audit-cmk`'s Key Policy (JSON
     tab in Console), allow `logs.us-east-2.amazonaws.com` and `cloudtrail.amazonaws.com`.
   - Switch both S3 buckets' **Default encryption** to **SSE-KMS** (`wgi-data-cmk` /
     `wgi-audit-cmk`) and all 4 DynamoDB tables' **Encryption at rest** to `wgi-data-cmk`.
   - **CloudWatch → Logs → Log groups → Create log group:** create log groups with Log class =
     **Infrequent Access**, Retention = **30 days**, and **KMS key ARN** = `wgi-audit-cmk`
     *(must be set at creation in the Console)*.
   - **Systems Manager → Parameter Store → Create parameter** (**Standard** tier,
     **SecureString**, KMS key `wgi-data-cmk`): populate `/wgi/staging/app/*`,
     `/wgi/staging/medplum/*`, `/wgi/staging/worker-routine/*`, `/wgi/staging/account-admin/*`
     and `/wgi/staging/github-app/*` (and optional 1 RDS secret in **Secrets Manager**). Update
     the Step 2 IAM roles with scoped KMS & SSM permissions.
2. **Audit & threat detection (`us-east-2`):**
   - **CloudTrail → Trails → Create trail:** multi-region management events + S3 data events on
     `wgi-medplum-binaries-*`, delivering to `wgi-audit-archive-*` with `wgi-audit-cmk` and log
     file validation enabled.
   - **GuardDuty → Enable GuardDuty:** enable foundational detection only; leave paid add-on
     protection plans (EKS, Runtime, Malware, RDS, Lambda, S3) off unless budgeted.
3. **Database & compute (`us-east-2`):**
   - **RDS → Databases → Create database:** PostgreSQL 16/17, **Single-AZ** (`db.t4g.micro`),
     20 GB `gp3` (disable storage autoscaling runaway cap or set a tight max like 30 GB),
     **Public access = No**, VPC `wgi-staging-vpc`, DB subnet group `wgi-staging-rds-subnets`,
     Security group `wgi-staging-rds-sg`, Parameter group `wgi-staging-pg-params`, Encryption
     enabled with `wgi-data-cmk`, Automated backups enabled (7–35 days), Performance Insights off.
   - Update both **EC2 Launch Templates** (new default version) so their 15 GB `gp3` EBS volumes
     use `wgi-data-cmk`, then click **Actions → Launch instance from template** for `t4g.micro`
     (App VM) and `t4g.small` (Clinical API VM) in `wgi-staging-private-a`. Confirm both
     register in **ECS → Clusters → `wgi-staging-cluster` → Infrastructure** and are reachable
     via **EC2 → Connect → Session Manager**.
4. **Images, ECS services & workers (`us-east-2`):**
   - Update [.github/workflows/container-image.yml](.github/workflows/container-image.yml) to build
     `linux/arm64`, assume `wgi-github-ecr-push-role` via OIDC, scan with Trivy and push the
     immutable digest to ECR `westchase-gi`.
   - **ECS → Task definitions → Create new task definition** (EC2 launch type, `ARM64`,
     read-only root filesystem, non-root user, pinned image digests) for the App task (Next.js +
     Caddy edge TLS sidecar, pinning the internal Medplum CA via `NODE_EXTRA_CA_CERTS`) and
     Clinical API task (Caddy internal TLS `:8443` sidecar → localhost Medplum 5.3.1 `:8103` +
     local AOF `valkey:8`, RDS TLS `verify-full`), then create the ECS Services in
     `wgi-staging-cluster`.
   - **Lambda → Create function** (`arm64`) for the routine VPC worker, ephemeral D13 account
     worker (both in `wgi-staging-private-a/b` with `wgi-staging-lambda-vpc-sg`, **Dual-stack
     IPv6 enabled**, and the pinned internal Medplum CA via `NODE_EXTRA_CA_CERTS`) and non-VPC
     GitHub bridge Lambda, plus **EventBridge Scheduler** schedules.
5. **Private edge ingress & alerts (`us-east-1` & `us-east-2`):**
   - **CloudFront → VPC origins → Create VPC origin:** point to the App VM EC2 instance
     (private IPv4, HTTPS port 443, TLSv1.2+ / TLSv1.3). Once Active, edit `wgi-staging-app-sg`
     in `us-east-2` to allow inbound **TCP 443** ONLY from the auto-created
     `CloudFront-VPCOrigins-Service-SG`.
   - **AWS WAF (`us-east-1` Global/CloudFront) → Web ACLs → Create web ACL** with managed core
     & rate rules, then **CloudFront → Distributions → Create distribution** (Pay-as-you-go,
     **Embedded POPs off**, attach the VPC Origin, attach the `us-east-1` ACM certificate and
     WAF Web ACL).
   - **CloudWatch → Alarms (`us-east-2`):** create the 10 native alarms (EC2 CPU credit balance
     on both `t4g` hosts, RDS CPU/storage/connections, health/5xx, Caddy cert `<21 days`, worker
     errors) routed to an SNS alert topic.
6. **Teardown after rehearsal (`Tag Editor`):**
   - When a staging drill finishes, open **Resource Groups & Tag Editor → Tag Editor**, filter
     by `Environment = staging`, and delete the paid resources (CloudFront distribution + WAF +
     VPC Origin, EC2 instances, RDS instance without final snapshot for fictional staging,
     GuardDuty if staging-only) so idle spend returns to ~$0.

### Staging verification checklist

- [ ] Confirm least-privilege GitHub Actions OIDC roles, KMS encryption, CloudTrail, GuardDuty,
  monitoring, budget notifications and scheduled resource reviews. Keep RDS, Valkey and the
  Medplum API private.
- [ ] Build, scan and publish an immutable ARM64 container image. Record its digest, source
  tree, deployment configuration and schema versions. Deploy the candidate with Supabase
  variables removed and Vercel and Supabase unreachable.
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
  in the Console and check each service and feature handling ePHI against the
  [AWS eligibility list](https://aws.amazon.com/compliance/hipaa-eligible-services-reference/).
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
the FDHS agreement unsigned. Inspect the historical material in GitHub (`tree/2157e981/docs/compliance`)
or locally without restoring it:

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
- [ ] Restore the database (**RDS → Automated backups → Restore to point in time** into the
  second AZ) and objects into a separate isolated environment. Reconcile records, time recovery
  and compare against clinic objectives. Rehearse migration and both [rollback cases](#rollback)
  with fictional data.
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
  a controlled rollback copy. Validate the `us-east-1`
  [ACM certificates](https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html)
  for the apex and `www`. Lower relevant TTLs early enough for old values to expire.
- [ ] If [moving DNS to Route 53](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/migrate-dns-domain-in-use.html),
  create the Hosted Zone in the Route 53 Console ($0.50/mo), copy all records and keep traffic
  on Vercel initially. Rehearse DNSSEC handling, obtain delegation approval and verify
  resolution and mail. Registration can stay at Porkbun. Alternatively retain Porkbun DNS ($0)
  with an ALIAS/ANAME record pointing to the CloudFront domain. Verify final clinic
  certificates, redirect URLs, cookies and sending-domain records.
- [ ] Prepare maintenance mode on the existing service **before** the launch merge. It must
  stop old writes through cached clients, direct deployment URLs and background jobs.

### PR #224 as the proposed release trigger

This sequence is for authorized operators during an approved release. Merging code, deploying
an image and accepting live traffic are separate events.

1. **Before merge** — Run `npm run gates`, verify actual branch protection and passing
   required checks on the exact head, resolve reviews and confirm rollback evidence. Coordinate
   replacing legacy `Vercel` and `supabase-integration` required checks on `main` with
   `medplum-integration` and `container-image` without bypassing protection. Prevent automatic
   Vercel promotion of the new `main` commit before merging so Production is never deployed to
   Vercel from the Medplum tree. Confirm the previous release can serve maintenance mode. Obtain
   owner approval.
2. **On merge** — Have the AWS workflow verify the merged tree against the tested image
   and configuration, or rebuild and revalidate the exact merge. Halt on mismatch. Deploy
   with live traffic and writes disabled. Keep DNS and destructive operations separate.
3. **At cutover** — Activate the clinic fallback, pause jobs, stop old writes and drain
   in-flight operations. Take a recoverable backup and reconcile the final changes inside the
   protected production environment. Stop on any unexplained discrepancy. Switch traffic,
   verify HTTPS, routing and dependencies, then enable AWS writes only after confirming that
   the old system cannot accept writes.
4. **After launch** — Verify staff access, intake continuity, email, audit review, alerts
   and backups. Confirm cached DNS and direct URLs cannot reach an old writer. Once caches
   drain, retire obsolete Vercel routing and Supabase runtime access under change control.
   Preserve required records. Any deletion needs separate approval.

### Rollback

- **Before the first live AWS write**, block the candidate from accepting traffic and writes,
  verify the previous release and data, then resume the previous service. A staging seed or
  controlled import is distinct from accepting live traffic.
- **After the first live AWS write**, **fix forward** and keep AWS authoritative. Pause affected
  writes, preserve the latest state and accepted-write journal, restore to an isolated instance
  in the RDS Console if needed, reconcile through the last accepted command (including lost
  responses and dispatched jobs) and recover outstanding external effects. Retain RDS PITR logs,
  S3 object versions, durable receipts and source-to-target checkpoints in independently
  recoverable storage. If the recovery chain has a gap, keep affected writes frozen and use the
  clinic phone fallback until reconciled. Never run a reverse importer, reverse DNS alone, or
  reopen Supabase. Report merged, deployed, serving traffic and accepting writes as distinct
  facts.

## Agent rules

The account owner drives AWS configuration primarily through the **AWS Management Console**. Any
authorized agent inspection or fallback CLI work uses the `wgi` profile (if the session has
expired, the operator can renew it with `aws login --region us-east-2 --profile wgi`).

- Never target Production, use real patient or staff data, or record or submit the sign-in
  form. Use fictional data in all nonproduction environments.
- Never retrieve secret values with `secretsmanager get-secret-value` or `batch-get-secret-value`
  (or inspect live secret values in the Console outside authorized operator setup).
- Get explicit owner approval before creating paid AWS resources, destroying infrastructure,
  deleting resources or database objects, or rewriting remote branches.

---

## Operator checklist and state tracker ($0 setup)

Fill in the checkboxes (`[x]`) and bracket fields (`[]`) as you work through the AWS Management
Console up to [The cost boundary](#the-cost-boundary-stop-here-until-ready-to-spend). Agents
reading this repo treat this section as the live source of truth for what has been completed,
which resource IDs/ARNs exist, and whether paid Phase 3 provisioning is approved.

> **Non-secret rule:** Record only statuses, dates, decisions, resource names, IDs and ARNs
> here. **Never** paste passwords, API keys, private keys, MFA seeds, recovery codes, or real
> patient/staff data into this file.

### Live status snapshot

| Field | Value |
| --- | --- |
| Last updated (YYYY-MM-DD) | `2026-12-27` |
| Target environment being set up | `staging` |
| Current stage / overall status | Phase 1 Parts A–E reviewed (`1.3`, `1.6`, `1.7`, `1.8`, `1.9`, `2.1` + architecture/cost plan done); billing/BAA-storage/alternate-contacts items open; Steps `2.2`–`6.2` not started — paused well before cost boundary |
| AWS Management Account ID | `667869257769` |
| AWS Member Account ID | `034440993574` (Whimsical Whiteboard) |
| Primary Region / Edge Cert Region | `us-east-2` (Ohio) / `us-east-1` (N. Virginia) |
| DNS hosting decision (Phase 5) | [] *(`Porkbun DNS ($0)` or `Route 53 ($0.50/mo)`)* |
| Porkbun registrar access status | [] |
| Operator coverage owner & status | Account owner (sole maintainer) — assigned `2026-12-27` for patching, upgrades, incident response/on-call, backup/restore and staging teardown; alternate contacts unset and clinic production sign-off pending |
| Approved to cross the cost boundary? | `No` *(billing/suspension risk open, `$0.00/day` post-cleanup recheck pending, Steps `2.2`–`6.2` not started, Phase 2 Medplum port incomplete)* |
| Open blockers / notes for agents | (1) `$64.94` Nov past due + unverified default payment method (backup disabled) + suspension warning; Support case `179824207100326` unassigned, no credit/pause confirmed. (2) Cost Explorer `$0.00/day` post-cleanup recheck pending after 24–48h (Dec 26 still showed `$0.02`: Config `$0.01`, GuardDuty `$0.01`). (3) Alternate contacts (`Billing`/`Operations`/`Security`) are `None` in both accounts. (4) Org BAA PDF is in an interim owner local folder; clinic restricted compliance storage suitability unverified. (5) Identity Center MFA uses context-aware prompting (owner retained; TOTP sign-in/email/passkey recovery/breakglass assume-role untested; member root MFA inactive). (6) Minor cleanup residuals: Ohio Config delivery still references deleted audit bucket; confirmed SNS subscription still references deleted `wgi-alerts` topic. (7) Owner ceiling is `$65/mo` (alerts are not hard caps); `$76.28/mo` fallback needs re-approval; pricing/capacity verification pending (AWS WAF pricing change `2027-02-01`). |

### Step 1 — Account standing, HIPAA BAA & $0 billing guardrails

*(Management Account Console unless noted otherwise)*

- [ ] **1.1 Bills, payment method & Support case `179824207100326`** *(Global)*
  - November past-due balance (`$64.94`) status: `Past due ($64.94 owed; $0.00 received; checked 2026-12-27)`
  - December usage (`$93.77` prior / `$95.65` refreshed) status: `$95.65 estimated, pending (refreshed 2026-12-27; prior $120 credits exhausted Dec 1, no active credits)`
  - Payment method valid & no suspension warning? `No — default payment method unverified, backup disabled; AWS warns to pay past-due balance in full to avoid suspension (no current suspension shown)`
  - Support case `179824207100326` latest status & date: `Open / unassigned (checked 2026-12-27; last AWS reply was AI-generated "1 day ago" requiring settlement; no specialist reply after follow-up; credit & collection/suspension pause unconfirmed)`
- [ ] **1.2 Cost Explorer $0.00/day post-cleanup verification** *(Global)*
  - Date verified: `2026-12-27 ~18:00 UTC (incomplete — recheck after 24–48h)` · Daily spend for `034440993574`: `Dec 26 $0.02; Dec 27 $0.00 so far (incomplete); Management account $0.00 for Dec 14–27`
  - Any lingering non-zero service found (and resolution)? `Config $0.01 and GuardDuty $0.01 on Dec 26 (no complete calendar day entirely after the Dec 26 cleanup yet; ongoing charges not yet established — recheck after 24–48h)`
- [x] **1.3 Billing email preferences enabled** *(Global)*
  - Free Tier alerts / CloudWatch billing alerts / PDF invoices ON? `Yes — all three enabled 2026-12-27 (Free Tier to root email, CloudWatch billing alerts Delivered with no alarm created, PDF invoices activated)`
- [ ] **1.4 Active HIPAA BAA verified in AWS Artifact** *(Global)*
  - Organization BAA status covering `034440993574`: `Active (AWS Organizations Business Associate Addendum, effective 2026-10-06; covers member 034440993574; member Account agreements shows separate account-level BAA inactive while confirming org agreement applies)` · Date verified: `2026-12-27`
  - PDF saved to clinic's restricted compliance storage (location label only): `Interim — owner local iCloud Drive compliance folder (owner-only permissions, unshared); clinic restricted compliance storage suitability not yet verified`
- [ ] **1.5 Alternate Contacts & Region SCP verified** *(Global)*
  - Billing / Operations / Security alternate contacts confirmed? `No — None configured in Management (667869257769) or Member (034440993574) as of 2026-12-27`
  - Oregon (`us-west-2`) deny SCP still attached to `034440993574`? `Yes — AdvancedModeRegionRestrictionSecurityControlPolicy (p-n8uvnvtu), inherited from Root; denies us-west-2 (with NotAction exceptions), allows us-east-2 & us-east-1 (verified 2026-12-27; IAM/edge-service access not individually tested)`
- [x] **1.6 Billing alert SNS topic (`wgi-billing-alerts`)** *(`us-east-2`, Encryption OFF)*
  - Topic ARN: `arn:aws:sns:us-east-2:667869257769:wgi-billing-alerts` *(Standard, KMS encryption OFF, created 2026-12-27; default owner-only policy—add account-restricted Budgets publish policy before connecting Budgets)*
  - Email subscription confirmed? `Yes — owner billing email confirmed via inbox 2026-12-27`
- [x] **1.7 AWS Budgets (max 2, no actions, no scheduled reports)** *(Global)*
  - `wgi-zero-spend-guard` (`$1.00` actual) created? `Yes — created 2026-12-27 (linked account 034440993574, 100% actual → owner email directly; SNS not connected; no actions; 0 scheduled reports)`
  - `wgi-monthly-target` amount (`$65` / `$80` / other): `$65.00/month` · Created? `Yes — created 2026-12-27 (50% actual, 80% actual, 100% forecasted → owner email directly; Dec thresholds exceeded as expected from prior spend; alert email not yet observed; alerts are not a hard cap)`
- [x] **1.8 Cost Anomaly Detection** *(Global)*
  - Monitor scope & alert threshold (`$5.00` or other): `wgi-linked-account-anomaly-monitor (customer managed, linked account 034440993574 only); wgi-anomaly-daily-alert ($5.00 above expected spend, daily summary to owner email)` · Active? `Configured and attached 2026-12-27 (AWS shows no separate status field; email delivery not yet observed)`
- [x] **1.9 KMS pending-deletion audit & clean-slate check** *(Member Account `034440993574` → `us-east-2`)*
  - Confirmed all 6 keys left in `Pending deletion` (none canceled)? `Yes — verified 2026-12-27; all 6 left pending deletion, 0 replacement keys created`
  - Confirmed 0 EC2 / 0 EBS / 0 EIPs / 0 NAT / 0 VPC Endpoints / 0 RDS / 0 S3 / GuardDuty disabled (`us-east-2` & `us-east-1`)? `Yes — verified 2026-12-27 (also 0 snapshots, 0 LBs, 0 ECR, 0 Secrets Manager secrets, 0 enabled CMKs, 0 Route 53 hosted zones, 0 WAF Web ACLs, 0 CloudTrail trails, Ohio Config off with 0 service-linked recorders, N. Virginia Config onboarding). Residuals noted: Ohio Config delivery still references deleted audit bucket; confirmed SNS subscription still references deleted wgi-alerts topic; Ohio EC2 shows 1 default SG. N. Virginia service-linked Config recorders, standalone GuardDuty S3 Malware Protection & CloudTrail Lake not independently inspected.`

  | # | Key alias | Key ID / ARN | Scheduled deletion date | 0 dependencies confirmed? |
  | --- | --- | --- | --- | --- |
  | 1 | `wgi-tfstate` | `06b9bdd6-0307-4ba4-91c1-99722133e0e4` | `2027-01-24 19:23 EST` | Scoped check (2026-12-27): former state bucket deleted; 0 S3 buckets (last used Dec 25 18:53 EST) |
  | 2 | `wgi-audit-logs` | `43abe3ba-2b16-4aa2-b79f-7b8eeb09ca00` | `2027-01-24 19:23 EST` | Scoped check: former audit bucket/trail/log group deleted; Config off, delivery still references deleted bucket (last used Dec 25 19:19 EST) |
  | 3 | `wgi-alerts` | `cfbedc82-1959-4705-8d25-7c260d4e6542` | `2027-01-24 19:23 EST` | Scoped check: topic NotFound; residual confirmed SNS email subscription still references it, left unchanged (last used Dec 25 19:10 EST) |
  | 4 | `wgi-staging-secrets` | `93b2f533-0d38-4cd0-932b-bf349602829f` | `2027-01-24 19:00 EST` | Scoped check: 0 Ohio Secrets Manager secrets incl. pending deletion (no use record since creation) |
  | 5 | `wgi-staging-data` | `431c05fe-3065-4d06-89a2-7741a316d286` | `2027-01-24 19:01 EST` | Scoped check: 0 Ohio RDS clusters/instances/snapshots, 0 S3 buckets, 0 Ohio log groups (no use record since creation) |
  | 6 | `wgi-artifacts` | `f66dc115-62c4-4bd9-b55f-d31fd6b500bf` | `2027-01-24 18:59 EST` | Scoped check: 0 Ohio ECR private repos; former repo deleted (no use record since creation) |

### Step 2 — Identity, MFA & GitHub Actions OIDC ($0)

*(Member Account `034440993574` → IAM, Global)*

- [x] **2.1 Root & operator MFA + clean IAM Users check**
  - Management Account root MFA verified? `Yes (1 passkey/security key, 0 root access keys; note: member 034440993574 credential report shows member root password_enabled=false & mfa_active=false, root key slots not active; recovery partial—root email/phone & incognito management passkey sign-in verified, passkey recovery after Google/device loss untested)` · IAM Identity Center operator MFA verified? `Yes with caveats (enabled user registered 1 authenticator app 2026-12-27; policy uses context-aware prompting retained by owner—incognito Google-passkey sign-in reached AdministratorAccess without TOTP prompt, email unverified, TOTP login untested; setting alone does not establish HIPAA compliance)`
  - Zero human IAM users / access keys confirmed? `Yes (0 human IAM users, 0 IAM-user long-lived keys in 034440993574 as of 2026-12-27)` · `wgi-breakglass-production` intact? `Yes (trusts management 667869257769; assume-role untested; 0 other wgi* roles among 22 member roles)`
- [ ] **2.2 GitHub Actions OIDC Identity Provider** (`https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`)
  - Provider ARN: []
- [ ] **2.3 Least-privilege IAM roles created** *(narrow ARNs after Step 4; add KMS permissions after Phase 3 CMKs)*

  | Role purpose | Expected name | Created? | Role ARN | Trust / scope notes |
  | --- | --- | --- | --- | --- |
  | GitHub Actions ECR push / deploy | `wgi-github-ecr-push-role` | [] | [] | GitHub env: [] *(e.g. `aws-staging`)* |
  | Bottlerocket EC2 ECS Instance Role | `wgi-ec2-ecs-instance-role` | [] | [] | Instance profile created? [] |
  | ECS Task Execution Role | `wgi-ecs-task-execution-role` | [] | [] | [] |
  | Next.js App ECS Task Role | `wgi-app-task-role` | [] | [] | [] |
  | Medplum API ECS Task Role | `wgi-medplum-task-role` | [] | [] | [] |
  | Routine Worker VPC Lambda Role | `wgi-worker-routine-role` | [] | [] | [] |
  | Ephemeral D13 Account Admin Lambda Role | `wgi-worker-account-admin-role` | [] | [] | [] |
  | Non-VPC GitHub Bridge Lambda Role | `wgi-github-bridge-role` | [] | [] | [] |

### Step 3 — Private Dual-Stack Network Shell ($0)

*(Member Account `034440993574` → `us-east-2` Ohio)*

- [ ] **3.1 VPC (`VPC only`, DNS resolution + DNS hostnames ON)**
  - VPC Name: [] · VPC ID: []
  - IPv4 CIDR (`10.20.0.0/16`): [] · Assigned IPv6 `/56` CIDR: []
- [ ] **3.2 Private dual-stack subnets** *(Auto-assign IPv4 OFF, Auto-assign IPv6 ON)*
  - `wgi-<env>-private-a` (`us-east-2a`): Subnet ID [] · IPv4 [] · IPv6 `/64` []
  - `wgi-<env>-private-b` (`us-east-2b`): Subnet ID [] · IPv4 [] · IPv6 `/64` []
- [ ] **3.3 Unused Internet Gateway (CloudFront VPC Origin prerequisite — ZERO routes)**
  - IGW ID: [] · Attached to VPC with 0 route-table routes confirmed? []
- [ ] **3.4 Egress-Only Internet Gateway (IPv6 outbound)**
  - EIGW ID: []
- [ ] **3.5 Private Route Table** (`::/0 → EIGW`, NO `0.0.0.0/0` route, associated to both subnets)
  - Route Table ID: [] · Zero `0.0.0.0/0` routes confirmed? []
- [ ] **3.6 FREE Gateway VPC Endpoints** *(Type = Gateway only; zero Interface endpoints)*
  - S3 Gateway Endpoint ID: []
  - DynamoDB Gateway Endpoint ID: []
- [ ] **3.7 Tiered Security Groups** *(internal TLS TCP 8443 to Medplum; TCP 5432 to RDS)*
  - `wgi-<env>-app-sg` ID: [] *(Inbound empty until Phase 3 VPC Origin)*
  - `wgi-<env>-medplum-sg` ID: [] *(Inbound TCP 8443 from app + lambda SGs only)*
  - `wgi-<env>-rds-sg` ID: [] *(Inbound TCP 5432 from medplum SG only)*
  - `wgi-<env>-lambda-vpc-sg` ID: [] *(Outbound TCP 8443 to medplum SG + 443 IPv6/endpoints)*
- [ ] **3.8 RDS prep (no DB instance created yet)**
  - DB Subnet Group name (`wgi-<env>-rds-subnets`): []
  - Parameter Group name (`wgi-<env>-pg-params`): [] · PostgreSQL family (`postgres16`/`postgres17`): [] · `rds.force_ssl = 1` confirmed? []

### Step 4 — Empty Storage, Registry, State Tables & Compute Templates ($0)

*(Member Account `034440993574` → `us-east-2` Ohio)*

- [ ] **4.1 Empty S3 buckets** *(Block Public Access ON, Versioning ON, deny HTTP policy, SSE-S3 until Phase 3)*
  - Medplum binaries bucket name: [] · Empty & SSE-S3 confirmed? []
  - 6-year audit archive bucket name: [] · Glacier Deep Archive + 2,190-day lifecycle set? []
- [ ] **4.2 Empty Private ECR repository** *(Tag immutability ON, Basic scanning, 5-image lifecycle, 0 images)*
  - Repository URI: [] · Basic scanning confirmed (Enhanced OFF)? []
- [ ] **4.3 Empty On-Demand DynamoDB tables** *(On-demand, PITR ON, Amazon-owned encryption until Phase 3)*
  - Sessions table (`wgi-<env>-sessions`, PK `sessionId`, TTL `expiresAt`): []
  - Rate limits table (`wgi-<env>-rate-limits`, PK `bucketKey`, TTL `expiresAt`): []
  - Confirmations table (`wgi-<env>-confirmations`, PK `tokenHash`, TTL `expiresAt`): []
  - Telemetry table (`wgi-<env>-telemetry`, PK `dayBucket`, SK `metricKey`): []
- [ ] **4.4 Empty ECS Cluster** *(EC2 type, 0 instances, Container Insights OFF)*
  - Cluster name: [] · Cluster ARN: [] · 0 instances & Container Insights OFF confirmed? []
- [ ] **4.5 EC2 Launch Templates drafted (ZERO instances launched)**
  - Bottlerocket ARM64 AMI ID / SSM parameter recorded: []
  - App VM template (`wgi-<env>-app-lt`, `t4g.micro`, Credit spec `Standard`, IMDSv2 required): ID [] · Version []
  - Clinical API template (`wgi-<env>-medplum-lt`, `t4g.small`, Credit spec `Standard`, IMDSv2 required): ID [] · Version []
- [ ] **4.6 Cost Allocation Tags activated** *(Management Account → Global)*
  - `Project` and `Environment` tags activated? [] · Date: []

### Step 5 — Email & Edge TLS Prep ($0; DNS records wait on Porkbun access)

- [ ] **5.1 Amazon SES domain identity** *(Member Account `034440993574` → `us-east-2`)*
  - Domain (`westchasegi.com`) created? [] · Dedicated IPs / VDM / Mail Manager OFF confirmed? []
  - DKIM/SPF/DMARC DNS records added & verified? [] · SES Production access status: []
- [ ] **5.2 ACM Public TLS Certificate** *(Member Account `034440993574` → **`us-east-1` N. Virginia**)*
  - Domains requested: [] *(e.g. `westchasegi.com`, `www.westchasegi.com`, staging domain if any)*
  - Certificate ARN (`us-east-1`): []
  - Validation status (`Pending validation` / `Issued`): []

### Step 6 — Zero-Cost Verification & Cost-Boundary Gate (STOP HERE)

- [ ] **6.1 Tag Editor & zero-paid-resource inventory check**
  - Date checked: []
  - Confirmed 0 EC2 / 0 EBS / 0 EIPs / 0 NAT / 0 Interface Endpoints / 0 RDS / 0 enabled CMKs / 0 Secrets Manager secrets / 0 WAF Web ACLs / 0 Route 53 Hosted Zones / 0 bytes stored / CloudTrail off / GuardDuty disabled? []
- [ ] **6.2 48-hour post-setup billing check**
  - Date checked: [] · Cost Explorer daily spend for `034440993574`: [] · `$1.00` budget alert quiet? []
- [ ] **6.3 Go / No-Go gate to cross into paid Phase 3 staging**
  - Billing & account standing cleared (no suspension risk): `No — $64.94 Nov past due, default payment method unverified, suspension warning active, Support case 179824207100326 open/unassigned, post-cleanup $0.00/day not yet confirmed (2026-12-27)`
  - Cost plan (`$52.33/mo` baseline, up to `$76.28/mo` fallback, `~$5.75/rehearsal`) approved by owner: `Partial — owner approved $52.33/mo baseline, ~$5.75 rehearsal and $65/mo planning ceiling on 2026-12-27 (subject to pricing/capacity verification; $76.28/mo fallback exceeds $65/mo ceiling and requires re-approval)`
  - Operator coverage assigned: `Yes (sole maintainer: account owner assigned 2026-12-27 for patching, upgrades, incident response/on-call, backup/restore and staging teardown; alternate contacts & clinic production sign-off still pending)`
  - Phase 2 Medplum port ready for staging deploy: `No`
  - **Explicit owner approval to cross the cost boundary:** `No` *(keep `No` until Phase 1 blockers & Phase 2 gates clear)*
