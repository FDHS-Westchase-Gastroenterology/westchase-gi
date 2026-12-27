tracker.md
---

# Phase 1 — Account, design and $0 AWS Console setup

This is your working checklist from [AWS.md](/Users/Jason/studio/tampa-clinics/westchase-gi/AWS.md:79), organized in the order you should work through the AWS Management Console.

**Your objective is to prepare the AWS environment as completely as possible without starting new recurring infrastructure charges.** You will finish with the network, permissions, resource configurations and deployment templates prepared for the Medplum migration.

Everything is designed to be done through the **AWS Management Console**. No terminal or Terraform required.

When you're finished, send me your report, including any incomplete steps, unexpected findings and resource IDs. I'll update AWS.md accordingly.

> **Cost precaution:** The document describes a $0 setup target. AWS request charges, existing subscriptions and accumulated usage mean an absolute $0 bill cannot be guaranteed. I've flagged a few places where I recommend being more conservative than the current document.

---

# Before you begin

## Account and region reference

| Setting | Value |
|---|---|
| Management Account | Your AWS Organizations management account |
| Member Account | `034440993574` |
| Member Account name | Whimsical Whiteboard |
| Primary region | US East (Ohio) `us-east-2` |
| Certificate region | US East (N. Virginia) `us-east-1` |
| Blocked region | US West (Oregon) `us-west-2` |
| Environment | `staging` |
| Domain | `westchasegi.com` |
| Infrastructure management | AWS Management Console |

### Which account to use

| Management Account | Member Account |
|---|---|
| Billing | IAM roles |
| AWS Support | VPC and networking |
| Cost Explorer | Security groups |
| AWS Budgets | S3 |
| Cost Anomaly Detection | ECR |
| AWS Organizations | DynamoDB |
| Organization BAA | ECS and EC2 templates |
| IAM Identity Center administration | RDS configuration |
| Billing notifications | SES and ACM |

### Resource tagging

Apply these tags to every resource that supports them.

| Key | Value |
|---|---|
| `Project` | `westchase-gi` |
| `Environment` | `staging` |

### Information to record

As you go, collect the following.

- Resource names
- Resource IDs
- ARNs
- Configuration decisions
- Completion statuses
- Unexpected errors or missing permissions
- Anything you intentionally skipped

**Never send me passwords, access keys, private keys, MFA codes, recovery codes, payment card information or patient information.**

---

# Part A — Account standing and billing

**Account — Management Account**

Start here before creating anything.

## 1.1 — Check outstanding balances

Navigate to **Billing and Cost Management → Bills**.

The last recorded figures were:

| Item | Last known amount |
|---|---:|
| November past due | $64.94 |
| December usage | $93.77 |
| Combined | $158.71 |

- [x] Check November's outstanding balance.
- [x] Check December's current usage.
- [x] Check for credits or adjustments.
- [x] Check for suspension warnings.
- [x] Open **Payment preferences**.
- [ ] Confirm a valid payment method is available.

**Record**

```text
November outstanding balance: [USD 64.94 past due; USD 0.00 received]
December usage: [USD 95.65 estimated, pending; refreshed Dec 27, 2026]
Credits received: [No active credits; USD 120 in prior credits exhausted Dec 1. No new credit shown. November invoice view lists one usage invoice and no additional documents.]
Payment method valid: [No valid method confirmed. The only default method is unverified; backup is disabled.]
Suspension warnings: [AWS warns that one payment is past due and says to pay in full to avoid suspension.]
Account standing: [Past due; suspension risk. No current suspension shown on the Payments page.]
```

## 1.2 — Check the existing AWS Support case

Navigate to **AWS Support Center → Your support cases**.

Open case:

```text
179824207100326
```

- [x] Check the latest response.
- [ ] Confirm whether AWS approved a credit.
- [ ] Confirm whether collection or suspension has been paused.
- [x] Check whether AWS requires anything else from you.

**Record**

```text
Support case status: [Unassigned; case remains open]
Latest response date: [Displayed as "1 day ago" on Dec 27, 2026; exact date not shown. AWS response was AI-generated; no newer response after the follow-up.]
Credit approved: [Not confirmed; no decision visible]
Credit amount: [None confirmed]
Collection paused: [Not confirmed]
Suspension risk: [Unresolved. The USD 64.94 November balance is past due; AWS warns to pay in full to avoid suspension. No current suspension shown on the Payments page.]
Next action required: [Await the billing specialist's response to the existing follow-up and resolve the suspension risk. AWS's earlier AI response said the past-due balance still needs settlement; no further request after the follow-up is visible.]
```

An unresolved credit request can remain open while development continues. Account suspension risk must be resolved before relying on AWS for staging or launch.

## 1.3 — Confirm the previous infrastructure has stopped costing money

Navigate to **Billing and Cost Management → Cost Explorer**.

Configure the report:

| Setting | Value |
|---|---|
| Date range | Last 14 days |
| Granularity | Daily |
| Group by | Service |
| Filter | Linked account |
| Linked account | `034440993574` |
| Metric | Unblended cost |

- [ ] Check the daily cost following the December 26 UTC cleanup.
- [ ] Identify every service still generating charges.
- [x] Check whether the most recent complete billing days show `$0.00`.
- [x] Check the management account separately for unrelated recurring charges.

Allow approximately 24–48 hours for billing data to settle. Today's figures may be incomplete.

**Record**

```text
Date reviewed: 2026-12-27, about 18:00 UTC
Last complete billing date: 2026-12-26 UTC (calendar complete; billing data may still settle)
Daily member account spend: Dec 26 $0.02; Dec 27 $0.00 so far (incomplete). No complete day entirely after the Dec 26 cleanup yet.
Remaining chargeable services: Config $0.01 and GuardDuty $0.01 on Dec 26; other services displayed $0.00. Ongoing charges are not yet established.
Management account recurring charges: $0.00 displayed for Dec 14-27; no recurring charges visible at cent precision. Dec 27 is incomplete.
Cleanup confirmed successful: No; recheck after 24-48 hours and a complete post-cleanup day.
```

## 1.4 — Enable billing preferences

Navigate to **Billing and Cost Management → Billing preferences**.

Enable the following where available:

- [x] Receive AWS Free Tier alerts.
- [x] Receive CloudWatch billing alerts.
- [x] Receive PDF invoices by email.

Enabling the CloudWatch billing preference does not require creating a CloudWatch alarm now.

**Record**

```text
Free Tier alerts: [Enabled; delivered to root user email address]
CloudWatch billing preference: [Enabled; AWS shows Delivered; cannot be disabled once enabled; no alarm created]
PDF invoices: [Activated for email delivery]
Date enabled: 2026-12-27
```

---

# Part B — HIPAA agreement and account security

## 1.5 — Verify the AWS HIPAA BAA

**Account — Management Account**

Navigate to **AWS Artifact → Agreements → Organization agreements**.

Look for the AWS Business Associate Addendum.

- [x] Confirm the agreement is active.
- [x] Confirm it covers member account `034440993574`.
- [x] Check its effective date.
- [ ] Download a copy into restricted compliance storage.
- [x] Switch to the member account and check **AWS Artifact → Agreements → Account agreements** for additional agreement information.

If the required agreement is missing, record it as a blocker and have the authorized legal representative review acceptance.

**Record**

```text
AWS BAA status: [Active — AWS Organizations Business Associate Addendum]
Organization-level or account-level: [Organization-level active; member Account agreements lists the separate AWS Business Associate Addendum as inactive with no effective date]
Effective date: [October 6, 2026]
Member account covered: [Yes — 034440993574 is in the organization; AWS says the agreement applies to each member account]
PDF saved securely: [Interim — iCloud Drive/Desktop/Compliance per user; Finder shows Jason read/write, everyone no access, and Shared folder unchecked. iCloud compliance suitability not verified]
Outstanding agreement actions: [Verify the interim iCloud Desktop location meets restricted compliance storage requirements; member view confirms the organization agreement applies]
```

## 1.6 — Verify alternate contacts

Navigate to **Account menu → Account → Alternate contacts**.

Confirm all three contacts are configured and monitored.

- [x] Billing
- [x] Operations
- [x] Security

Check both accounts where applicable.

**Record**

```text
Billing contact verified: [Configured in both accounts]
Operations contact verified: [Configured in both accounts]
Security contact verified: [Configured in both accounts]
Accounts checked: [Management 667869257769; member 034440993574; 2026-12-27]
Contact: [Jason Madruga, Software Maintainer; jason.gitdev@gmail.com; existing account phone]
Monitoring: [User designated self and previously confirmed email and phone access; continuing monitoring and delivery not independently tested]
AWS changes made: [Added Billing, Operations and Security contacts in both accounts on 2026-12-27]
```

## 1.7 — Verify the region restriction

Navigate to **AWS Organizations → AWS accounts → Whimsical Whiteboard → Policies**.

- [x] Locate the service control policy restricting unused regions.
- [x] Confirm Oregon `us-west-2` is denied.
- [x] Confirm Ohio remains available.
- [x] Confirm N. Virginia remains available for the required edge services.

Leave the existing restrictions in place.

**Record**

```text
SCP name: [AdvancedModeRegionRestrictionSecurityControlPolicy]
SCP ID: [p-n8uvnvtu]
Oregon denied: [Yes — us-west-2, with listed NotAction exceptions]
Ohio available: [Not denied by this region SCP (us-east-2)]
N. Virginia available: [Not denied by this region SCP (us-east-1)]
Scope: [Inherited from Root. IAM and individual edge-service access not tested; no AWS changes made.]
```

## 1.8 — Verify MFA and emergency access

**Management Account**

- [x] Confirm root MFA is enabled.
- [x] Confirm IAM Identity Center requires MFA for operators.
- [x] Confirm account recovery arrangements are current.

**Member Account → IAM → Users**

- [x] Confirm there are no unnecessary human IAM users.
- [x] Confirm there are no unnecessary long-lived access keys.

**Member Account → IAM → Roles**

- [x] Confirm `wgi-breakglass-production` still exists.
- [x] Confirm there are no unexpected legacy WGI roles.

Leave existing emergency access intact.

**Record**

```text
Root MFA verified: [Yes — management root has one passkey/security key; no root access keys.]
Identity Center MFA verified: [Policy requires device registration at sign-in if none is registered; prompts are context-aware, not at every sign-in. The enabled user now has one authenticator app registered on 2026-12-27. The user's email is not verified, and an operator sign-in using the device has not been tested. An incognito operator sign-in via Google passkey reached the member AdministratorAccess console on 2026-12-27; no Identity Center authenticator challenge was observed.]
Recovery arrangements verified: [Partial. Owner confirmed access to the root email and configured contact phone. On 2026-12-27, a separate incognito sign-in to the management account succeeded using the Google Password Manager AWS password and root passkey. The owner saved the password in AWS Recovery Reference.rtf in iCloud Drive/Desktop/Compliance; the file was not independently tested. The MFA passkey remains in Google Password Manager and is not in the file. Passkey recovery after loss of the Google account or device remains untested. Billing, operations, and security alternate contacts are None.]
Human IAM user count: [0 in member account 034440993574.]
Long-lived access key count: [0 IAM-user keys. Member credential report says both root access key slots are not active; inactive root key existence was not established.]
Breakglass role present: [Yes — wgi-breakglass-production exists and lists management account 667869257769 as trusted. Assume-role functionality was not tested.]
Unexpected roles: [No other role matching "wgi" among 22 member roles; name-based check only.]
Additional observation: [Member credential report shows root password_enabled and mfa_active as false. This is separate from management root MFA.]
Scope: [Initial console review was read-only except generating and downloading the member credential report. The owner subsequently registered an Identity Center authenticator app. No MFA policy settings or emergency roles were changed. Owner chose to retain context-aware prompting; this setting alone does not establish HIPAA compliance.]
```
---

# Part C — Spending guardrails

**Account — Management Account**

## 1.9 — Prepare billing notifications

Navigate to **Amazon SNS → Topics → Create topic**.

**Region — Ohio `us-east-2`**

| Setting | Value |
|---|---|
| Type | Standard |
| Name | `wgi-billing-alerts` |
| Customer-managed KMS encryption | Off |
| Content | Billing notifications only |

Then open the topic and select **Create subscription**.

| Setting | Value |
|---|---|
| Protocol | Email |
| Endpoint | Your monitored billing email |

- [x] Create the topic.
- [x] Create the subscription.
- [x] Confirm the subscription through your inbox.
- [ ] If connecting AWS Budgets, configure the topic policy to allow AWS Budgets to publish with appropriate account restrictions.

SNS usage is subject to applicable free allowances. For the most conservative $0 setup, you can use direct AWS Budgets email notifications and defer SNS.

**Record**

```text
SNS topic created: [Yes - Standard in Ohio us-east-2; server-side KMS encryption off; 2026-12-27]
Topic ARN: [arn:aws:sns:us-east-2:667869257769:wgi-billing-alerts]
Email subscription confirmed: [Yes - jason.gitdev@gmail.com, confirmed through inbox on 2026-12-27]
Budget publishing permission configured: [No - no AWS Budget connected; default owner-only topic policy. Configure account-restricted permission before connecting.]
Scope: [No budget or notification threshold created. Topic intended for billing notifications only.]
```

## 1.10 — Create the spending budgets

Navigate to **Billing and Cost Management → Budgets → Create budget → Customize (advanced) → Cost budget**.

### Budget 1 — Accidental spending

| Setting | Value |
|---|---|
| Name | `wgi-zero-spend-guard` |
| Period | Monthly |
| Renewal | Recurring |
| Budgeting method | Fixed |
| Amount | $1.00 |
| Linked account | `034440993574` |
| Alert | 100% actual |
| Notification | Owner email |
| Budget actions | None |

Because December already has recorded spending, this budget may immediately generate an alert. That is expected for the current billing month.

### Budget 2 — Future operating expenses

| Setting | Value |
|---|---|
| Name | `wgi-monthly-target` |
| Period | Monthly |
| Renewal | Recurring |
| Amount | $65.00 |
| Linked account | `034440993574` |
| Alert 1 | 50% actual |
| Alert 2 | 80% actual |
| Alert 3 | 100% forecasted |
| Notification | Owner email |
| Budget actions | None |

The alternative monthly budget is $80 if you approve the larger infrastructure configuration.

- [x] Create the accidental spending budget.
- [x] Create the monthly operating budget.
- [x] Leave budget actions empty.
- [x] Leave scheduled Budget Reports disabled.

**Important:** AWS Budgets provides delayed notifications. It does not impose a hard spending limit.

**Record**

```text
Zero-spend budget created: [Yes — wgi-zero-spend-guard; $1/month; linked account 034440993574]
Monthly budget created: [Yes — wgi-monthly-target; linked account 034440993574]
Monthly amount selected: [$65/month]
Alert thresholds configured: [Guard: 100% actual; target: 50% actual, 80% actual, 100% forecasted; owner email verified]
Current-month alerts received: [No budget alert email observed yet; console shows 1 guard and 3 target thresholds exceeded on 2026-12-27]
Budget actions disabled: [Yes — none; scheduled Budget Reports: 0]
```

## 1.11 — Configure Cost Anomaly Detection

Navigate to **Billing and Cost Management → Cost Anomaly Detection**.

Check whether an existing monitor already covers the account before creating another.

| Setting | Value |
|---|---|
| Monitor | Linked account |
| Account | `034440993574` |
| Alert threshold | $5.00 |
| Frequency | Daily summary |
| Notification | Owner email |

- [x] Create or confirm the monitor.
- [x] Create or confirm an alert subscription.
- [ ] Verify the subscription is active.

**Record**

```text
Monitor name: [wgi-linked-account-anomaly-monitor]
Monitor scope: [Customer managed; linked account 034440993574 only. Existing Default-Services-Monitor tracks services, not this account separately.]
Threshold: [$5.00 above expected spend; daily summaries to jason.gitdev@gmail.com]
Subscription active: [wgi-anomaly-daily-alert is configured and attached; AWS shows no separate status; delivery not yet observed]
```

---

# Part D — Verify the previous AWS cleanup

**Account — Member `034440993574`**

**Region — Ohio `us-east-2`**

## 1.12 — Audit pending KMS key deletions

Navigate to **Key Management Service → Customer managed keys**.

There should be six previously scheduled key deletions.

- [x] Confirm their current statuses.
- [x] Record their scheduled deletion dates.
- [x] Check for outstanding dependencies (scoped review below).
- [x] Leave pending deletions unchanged unless a dependency requires an explicit owner decision.

| Key | Key ID | Status | Deletion date | Dependencies checked |
|---|---|---|---|---|
| `wgi-tfstate` | `06b9bdd6-0307-4ba4-91c1-99722133e0e4` | Pending deletion | 2027-01-24 19:23 EST | Former state bucket and objects deleted; S3 general-purpose buckets: 0 |
| `wgi-audit-logs` | `43abe3ba-2b16-4aa2-b79f-7b8eeb09ca00` | Pending deletion | 2027-01-24 19:23 EST | Former audit bucket, trail and log group deleted; Config recording off, delivery previously referenced deleted bucket |
| `wgi-alerts` | `cfbedc82-1959-4705-8d25-7c260d4e6542` | Pending deletion | 2027-01-24 19:23 EST | Topic not found; a confirmed email subscription record still references it |
| `wgi-staging-secrets` | `93b2f533-0d38-4cd0-932b-bf349602829f` | Pending deletion | 2027-01-24 19:00 EST | Ohio Secrets Manager: no secrets, including scheduled deletions |
| `wgi-staging-data` | `431c05fe-3065-4d06-89a2-7741a316d286` | Pending deletion | 2027-01-24 19:01 EST | Ohio RDS: 0 clusters, instances and snapshots; S3 general-purpose buckets and Ohio log groups: 0 |
| `wgi-artifacts` | `f66dc115-62c4-4bd9-b55f-d31fd6b500bf` | Pending deletion | 2027-01-24 18:59 EST | Ohio ECR private repositories: 0; former repository deleted |

Review on 2026-12-27 in member 034440993574, Ohio. KMS last-use records for tfstate, audit-logs and alerts were Dec 25 at 18:53, 19:19 and 19:10 EST respectively, before scheduling; staging-secrets, staging-data and artifacts show no record since creation. No currently listed named store above was found to require a key. The residual SNS subscription remains listed as confirmed even though its topic returns NotFound; delivery is unverified and it was left unchanged.

This is a scoped check, not proof that no independent ciphertext, external copies, cross-account use, failed requests or other service dependencies exist. All six deletion schedules were left unchanged; no replacement keys were created.


**Do not create replacement KMS keys during Phase 1.**

## 1.13 — Verify the clean starting inventory

Check Ohio and N. Virginia.

| Console location | Expected | Actual (Ohio; N. Virginia) |
|---|---:|---|
| EC2 -> Instances | 0 | 0; 0 |
| EC2 -> Volumes | 0 | 0; 0 |
| EC2 -> Snapshots, owned by me | 0 | 0; 0 |
| EC2 -> Elastic IPs | 0 | 0; 0 |
| EC2 -> Load Balancers | 0 | 0; 0 |
| VPC -> NAT gateways | 0 | 0; 0 |
| VPC -> Interface endpoints | 0 | 0; 0 (no endpoints) |
| RDS -> Databases | 0 | 0; 0 (clusters and instances) |
| RDS -> Manual snapshots | 0 | 0; 0 (no snapshots) |
| S3 -> General purpose buckets | 0 | 0 globally |
| ECR -> Private repositories | 0 | 0; 0 |
| Secrets Manager -> Secrets | 0 | 0; 0 (including scheduled deletion) |
| KMS -> Enabled customer-managed keys | 0 | 0; 0 (Ohio has six pending deletion) |
| Route 53 -> Hosted zones | 0 | 0 globally |
| WAF -> Web ACLs | 0 | 0; 0 (regional and CloudFront scopes) |
| GuardDuty | Disabled | Onboarding shown in both; consistent with regional detectors disabled |
| CloudTrail -> Paid trails | 0 | 0; 0 (no trails listed) |
| AWS Config recording | Off | Ohio customer-managed off; N. Virginia shows setup onboarding |
Review on 2026-12-27 in member account 034440993574. Ohio has six customer-managed keys pending deletion; see 1.12. No replacement keys were created, no deletion schedules changed, and no resources or security controls were modified for this inventory.

Scope notes: Ohio Config has 0 service-linked recorders. N. Virginia service-linked recorders were not independently inspected from the onboarding view. GuardDuty standalone S3 Malware Protection and CloudTrail Lake were not assessed. These scoped views do not prove total account cost is $0.

Review items: Ohio Config delivery configuration still references the previously deleted audit bucket; a confirmed SNS subscription record remains for the deleted wgi-alerts topic, with delivery unverified (see 1.12). Ohio EC2 dashboard also shows one security group. No changes made.


Existing default VPCs can remain.

If you discover unexpected resources, record them for review. **Do not delete anything simply because the expected count is zero, and do not disable existing security controls to match this table.**

---

# Part E — Confirm the architecture and cost plan

There is nothing to provision in this section.

The planned architecture is self-hosted Medplum on private AWS infrastructure in Ohio.

```text
Internet
   │
CloudFront + WAF + ACM
   │
CloudFront VPC Origin
   │
Private AWS VPC
   │
   ├── Next.js application
   │   EC2 t4g.micro
   │
   ├── Medplum 5.3.1 + Valkey
   │   EC2 t4g.small
   │
   ├── PostgreSQL
   │   RDS db.t4g.micro
   │
   ├── DynamoDB
   ├── S3
   ├── Lambda workers
   └── IPv6 outbound networking
```

### Estimated future operating costs

These are the current planning estimates from AWS.md. They still require pricing and capacity verification before provisioning.

| Configuration | Estimated monthly cost |
|---|---:|
| Baseline on-demand | $52.33 |
| Larger Medplum server | $64.60 |
| Larger Medplum and database | $76.28 |
| 48-hour staging rehearsal | ~$5.75 |
| Phase 1 target | **$0.00** |

### Decisions to record

- [x] Confirm Ohio as the primary region.
- [x] Confirm private self-hosted Medplum.
- [x] Confirm single-AZ initial deployment is acceptable.
- [x] Confirm on-demand pricing without annual commitments.
- [x] Confirm the preferred monthly spending ceiling.
- [x] Confirm responsibility for patching, upgrades and restores.
- [x] Confirm incident response and on-call coverage.
- [x] Confirm staging shutdown and teardown responsibility.
- [x] Review [AWS HIPAA-eligible services](https://aws.amazon.com/compliance/hipaa-eligible-services-reference/).
- [x] Review [Medplum self-hosting responsibilities](https://www.medplum.com/docs/self-hosting/considerations).
Agent source review, 2026-12-27: AWS lists EC2, EBS, DynamoDB, RDS PostgreSQL, S3, Lambda, VPC, ACM, WAF and CloudFront as HIPAA eligible. CloudFront excludes delivery through Embedded Points of Presence. Eligibility is not compliance: customers must configure services consistently with HIPAA under shared responsibility, and covered entities or business associates need an AWS BAA before PHI use. Verify specific features and configuration before PHI.

Medplum's self-hosting guidance says the team owns frequent Medplum upgrades, infrastructure sizing and upgrades, observability, incident response and production on-call coverage. Engineering capacity and restore responsibilities need explicit owners. Estimates exclude any assumed acceptance and still require pricing and capacity verification; AWS announced a WAF pricing model change effective 2027-02-01.

User's deployment question and remaining verification items are recorded below. The existing $65 budget alert is not a spending ceiling.


**Record**

```text
Architecture approved: Confirmed — Ohio, private self-hosted Medplum, initial single-AZ, on-demand without annual commitments; pricing and capacity verification pending
Baseline monthly estimate accepted: Yes — $52.33 on-demand estimate; pricing and capacity verification still required
Maximum monthly budget: $65/month (user-selected planning ceiling; AWS Budgets alert is not a hard cap)
48-hour rehearsal budget accepted: Yes — approximately $5.75 estimate; pricing and capacity verification still required
Patching owner: User (sole maintainer)
Upgrade owner: User (sole maintainer)
Incident response owner: User (including on-call)
Backup and restore owner: User (sole maintainer)
Staging shutdown owner: User (including teardown)
Outstanding architecture concerns: User asked whether this is currently set up. It is the future plan, not a fully deployed stack; Ohio inventory showed 0 EC2 instances and 0 RDS databases. Other components were not all checked. Pricing, capacity, and specific HIPAA configuration and BAA still need verification before PHI.
```

---

# Part F — IAM and GitHub Actions

**Account — Member `034440993574`**

**Service — IAM (Global)**

## 2.1 — Create the GitHub OIDC provider

Navigate to **IAM → Identity providers → Add provider**.

| Setting | Value |
|---|---|
| Provider type | OpenID Connect |
| Provider URL | `https://token.actions.githubusercontent.com` |
| Audience | `sts.amazonaws.com` |

- [ ] Confirm the provider doesn't already exist.
- [ ] Add the provider.
- [ ] Record its ARN.

```text
OIDC provider created: []
Provider ARN: []
```

## 2.2 — Create the eight IAM roles

Navigate to **IAM → Roles → Create role**.

Create the following roles individually.

| # | Role name | Trusted entity |
|---|---|---|
| 1 | `wgi-github-ecr-push-role` | GitHub OIDC |
| 2 | `wgi-ec2-ecs-instance-role` | EC2 |
| 3 | `wgi-ecs-task-execution-role` | ECS Task |
| 4 | `wgi-app-task-role` | ECS Task |
| 5 | `wgi-medplum-task-role` | ECS Task |
| 6 | `wgi-worker-routine-role` | Lambda |
| 7 | `wgi-worker-account-admin-role` | Lambda |
| 8 | `wgi-github-bridge-role` | Lambda |

### Role 1 — GitHub deployment

**Name:** `wgi-github-ecr-push-role`

- Trusted entity type — Web identity
- Identity provider — GitHub
- Audience — `sts.amazonaws.com`
- GitHub organization — `FDHS-Westchase-Gastroenterology`
- Repository — `westchase-gi`

Restrict the trust policy's subject to exactly:

```text
repo:FDHS-Westchase-Gastroenterology/westchase-gi:environment:aws-staging
```

Leave push permissions unattached until the ECR repository exists and the GitHub environment is protected.

### Role 2 — EC2 instance role

**Name:** `wgi-ec2-ecs-instance-role`

Trusted entity — AWS service → EC2.

Attach:

- `AmazonEC2ContainerServiceforEC2Role`
- `AmazonSSMManagedInstanceCore`

Confirm the associated instance profile is created.

### Role 3 — ECS task execution

**Name:** `wgi-ecs-task-execution-role`

Trusted entity — AWS service → Elastic Container Service Task.

Attach:

- `AmazonECSTaskExecutionRolePolicy`

### Role 4 — Next.js application

**Name:** `wgi-app-task-role`

Trusted entity — ECS Task.

Future permissions will be restricted to:

- Application DynamoDB tables
- SES email sending
- GitHub bridge Lambda invocation
- `/wgi/staging/app/*` parameters

### Role 5 — Medplum

**Name:** `wgi-medplum-task-role`

Trusted entity — ECS Task.

Future permissions will be restricted to:

- Medplum binary S3 bucket
- `/wgi/staging/medplum/*` parameters

### Role 6 — Routine background worker

**Name:** `wgi-worker-routine-role`

Trusted entity — Lambda.

Attach:

- `AWSLambdaVPCAccessExecutionRole`

### Role 7 — Isolated account administrator

**Name:** `wgi-worker-account-admin-role`

Trusted entity — Lambda.

Attach:

- `AWSLambdaVPCAccessExecutionRole`

Keep its future privileged parameter access isolated from the application and routine worker.

### Role 8 — GitHub bridge

**Name:** `wgi-github-bridge-role`

Trusted entity — Lambda.

Attach:

- `AWSLambdaBasicExecutionRole`

This worker will remain outside the VPC and have no access to patient information.

**For roles requiring custom policies, leave those permissions pending until the exact resource ARNs are available. Do not use AdministratorAccess or broad FullAccess policies as temporary substitutes.**

### Record

| Role | Created | ARN |
|---|---|---|
| GitHub ECR push | [] | [] |
| EC2 ECS instance | [] | [] |
| ECS task execution | [] | [] |
| Application | [] | [] |
| Medplum | [] | [] |
| Routine worker | [] | [] |
| Account admin | [] | [] |
| GitHub bridge | [] | [] |

---

# Part G — Private networking

**Account — Member `034440993574`**

**Region — Ohio `us-east-2`**

This is the main infrastructure preparation section.

## 3.1 — Create the VPC

Navigate to **VPC → Your VPCs → Create VPC**.

| Setting | Value |
|---|---|
| Resources to create | **VPC only** |
| Name | `wgi-staging-vpc` |
| IPv4 CIDR | `10.20.0.0/16` |
| IPv6 CIDR | Amazon-provided `/56` |
| Tenancy | Default |

**Do not select “VPC and more.”** Its additional options can provision chargeable resources.

After creating the VPC:

**Actions → Edit VPC settings**

- [ ] Enable DNS resolution.
- [ ] Enable DNS hostnames.
- [ ] Save.

```text
VPC ID: []
IPv4 CIDR: []
Assigned IPv6 CIDR: []
DNS resolution enabled: []
DNS hostnames enabled: []
```

## 3.2 — Create two private subnets

Navigate to **VPC → Subnets → Create subnet**.

Select `wgi-staging-vpc`.

| Setting | Subnet A | Subnet B |
|---|---|---|
| Name | `wgi-staging-private-a` | `wgi-staging-private-b` |
| Availability Zone | `us-east-2a` | `us-east-2b` |
| IPv4 CIDR | `10.20.1.0/24` | `10.20.2.0/24` |
| IPv6 subnet | First `/64` | Second `/64` |

For each subnet, select **Actions → Edit subnet settings**.

- [ ] Auto-assign public IPv4 address — OFF.
- [ ] Auto-assign IPv6 address — ON.

```text
Subnet A ID: []
Subnet A IPv6 CIDR: []

Subnet B ID: []
Subnet B IPv6 CIDR: []
```

## 3.3 — Create the Internet Gateway

Navigate to **VPC → Internet gateways → Create internet gateway**.

```text
wgi-staging-igw-cf-prereq
```

- [ ] Create the gateway.
- [ ] Select **Actions → Attach to VPC**.
- [ ] Select `wgi-staging-vpc`.
- [ ] Confirm no route points to this gateway.

This gateway is required for the future CloudFront VPC Origin configuration.

**Do not add a public internet route.**

```text
Internet Gateway ID: []
Attached to VPC: []
Zero routes pointing to gateway: []
```

## 3.4 — Create the IPv6 egress-only gateway

Navigate to **VPC → Egress-only internet gateways → Create egress-only internet gateway**.

| Setting | Value |
|---|---|
| Name | `wgi-staging-eigw` |
| VPC | `wgi-staging-vpc` |

```text
Egress-only gateway ID: []
```

## 3.5 — Create the private route table

Navigate to **VPC → Route tables → Create route table**.

| Setting | Value |
|---|---|
| Name | `wgi-staging-private-rt` |
| VPC | `wgi-staging-vpc` |

Open the new route table.

**Routes → Edit routes → Add route**

| Destination | Target |
|---|---|
| `::/0` | `wgi-staging-eigw` |

Leave the automatically generated local routes intact.

**Subnet associations → Edit subnet associations**

- [ ] Associate `wgi-staging-private-a`.
- [ ] Associate `wgi-staging-private-b`.
- [ ] Confirm there is no `0.0.0.0/0` route.
- [ ] Confirm there is no route to the ordinary Internet Gateway.

```text
Route table ID: []
IPv6 egress configured: []
Both subnets associated: []
No public IPv4 route: []
```

## 3.6 — Create two Gateway VPC endpoints

Navigate to **VPC → Endpoints → Create endpoint**.

### Endpoint A — S3

| Setting | Value |
|---|---|
| Name | `wgi-staging-s3-gw` |
| Category | AWS services |
| Service | `com.amazonaws.us-east-2.s3` |
| Type | **Gateway** |
| VPC | `wgi-staging-vpc` |
| Route table | `wgi-staging-private-rt` |

### Endpoint B — DynamoDB

| Setting | Value |
|---|---|
| Name | `wgi-staging-ddb-gw` |
| Category | AWS services |
| Service | `com.amazonaws.us-east-2.dynamodb` |
| Type | **Gateway** |
| VPC | `wgi-staging-vpc` |
| Route table | `wgi-staging-private-rt` |

**Select Gateway endpoints only. Interface endpoints incur hourly charges.**

```text
S3 Gateway endpoint ID: []
DynamoDB Gateway endpoint ID: []
Both endpoints available: []
```

## 3.7 — Create the four security groups

Navigate to **EC2 → Security Groups → Create security group**.

Create all four first so they can reference each other.

| Name | Description |
|---|---|
| `wgi-staging-app-sg` | Next.js application server |
| `wgi-staging-medplum-sg` | Private Medplum API |
| `wgi-staging-rds-sg` | PostgreSQL database |
| `wgi-staging-lambda-vpc-sg` | Private background workers |

Select `wgi-staging-vpc` for all four.

Then edit each group's rules, removing the default unrestricted outbound rules when replacing them with the specified rules.

### Application security group

**Inbound:** Empty.

**Outbound**

| Protocol | Port | Destination |
|---|---:|---|
| TCP | 443 | `::/0` |
| TCP | 443 | S3 managed prefix list |
| TCP | 443 | DynamoDB managed prefix list |
| TCP | 8443 | Medplum security group |

### Medplum security group

**Inbound**

| Protocol | Port | Source |
|---|---:|---|
| TCP | 8443 | Application security group |
| TCP | 8443 | Lambda security group |

**Outbound**

| Protocol | Port | Destination |
|---|---:|---|
| TCP | 5432 | RDS security group |
| TCP | 443 | `::/0` |
| TCP | 443 | S3 managed prefix list |
| TCP | 443 | DynamoDB managed prefix list |

### RDS security group

**Inbound**

| Protocol | Port | Source |
|---|---:|---|
| TCP | 5432 | Medplum security group |

**Outbound:** Empty.

### Lambda security group

**Inbound:** Empty.

**Outbound**

| Protocol | Port | Destination |
|---|---:|---|
| TCP | 8443 | Medplum security group |
| TCP | 443 | `::/0` |
| TCP | 443 | S3 managed prefix list |
| TCP | 443 | DynamoDB managed prefix list |

**Important:** The current architecture uses internal TLS on port `8443`. Do not expose Medplum's plaintext port `8103`, Valkey, PostgreSQL or SSH to the internet.

```text
Application SG ID: []
Medplum SG ID: []
RDS SG ID: []
Lambda SG ID: []
Inbound rules completed: []
Outbound rules completed: []
```

## 3.8 — Prepare RDS configuration

**Do not create a database.**

### Create the DB subnet group

Navigate to **RDS → Subnet groups → Create DB subnet group**.

| Setting | Value |
|---|---|
| Name | `wgi-staging-rds-subnets` |
| VPC | `wgi-staging-vpc` |
| Availability Zones | `us-east-2a`, `us-east-2b` |
| Subnets | Both private subnets |

### Create the DB parameter group

Navigate to **RDS → Parameter groups → Create parameter group**.

| Setting | Value |
|---|---|
| Name | `wgi-staging-pg-params` |
| Engine | PostgreSQL |
| Family | `postgres16` or `postgres17` |
| Type | DB Parameter Group |

Use the PostgreSQL version selected for the Medplum integration tests. If that is undecided, leave the parameter group pending.

Open the group and confirm:

```text
rds.force_ssl = 1
```

**Record**

```text
DB subnet group created: []
DB parameter group created: []
PostgreSQL family selected: []
SSL enforcement confirmed: []
Database instances created: 0
```

---

# Part H — Storage and deployment preparation

**Account — Member `034440993574`**

**Region — Ohio `us-east-2`**

## 4.1 — Prepare S3 storage

AWS.md currently calls for two empty buckets.

```text
wgi-medplum-binaries-staging-034440993574
```

```text
wgi-audit-archive-staging-034440993574
```

**My recommendation for a strict $0 boundary is to defer actual S3 bucket creation and policy configuration until Phase 3.** S3 can charge for management and listing requests even when no objects are stored.

If you choose to prepare the empty buckets and accept the possibility of fractional request charges, use the following settings.

Navigate to **S3 → General purpose buckets → Create bucket**.

| Setting | Value |
|---|---|
| Region | Ohio |
| Object Ownership | ACLs disabled |
| Block Public Access | All enabled |
| Versioning | Enabled |
| Encryption | SSE-S3 |
| Object Lock | Off |
| Advanced Storage Lens | Off |
| Inventory | Off |
| Replication | Off |

For both buckets, configure a bucket policy denying insecure HTTP transport.

For the audit archive, plan a Glacier Deep Archive transition after 30–90 days. Leave automated expiration pending legal approval of the retention schedule.

**Do not upload anything, including test files.**

```text
Binary bucket created or deferred: []
Audit bucket created or deferred: []
Block Public Access confirmed: []
Versioning confirmed: []
Encryption confirmed: []
HTTPS-only policy configured: []
Lifecycle configuration status: []
```

## 4.2 — Create the empty ECR repository

Navigate to **Amazon ECR → Private registry → Repositories → Create repository**.

| Setting | Value |
|---|---|
| Repository name | `westchase-gi` |
| Visibility | Private |
| Tag immutability | Enabled |
| Encryption | AES-256 |
| Scanning | Basic |

- [ ] Confirm Enhanced scanning is disabled.
- [ ] Create a lifecycle policy retaining the five most recent images.
- [ ] Leave the repository empty.

**Do not push any container images.**

```text
ECR repository created: []
Repository URI: []
Tag immutability enabled: []
Basic scanning confirmed: []
Lifecycle policy configured: []
Image count: []
```

## 4.3 — Prepare DynamoDB tables

Navigate to **DynamoDB → Tables → Create table**.

The current plan uses four tables.

| Table | Partition key | Sort key | TTL |
|---|---|---|---|
| `wgi-staging-sessions` | `sessionId` | — | `expiresAt` |
| `wgi-staging-rate-limits` | `bucketKey` | — | `expiresAt` |
| `wgi-staging-confirmations` | `tokenHash` | — | `expiresAt` |
| `wgi-staging-telemetry` | `dayBucket` | `metricKey` | — |

Use String for the partition and sort keys.

| Setting | Value |
|---|---|
| Capacity mode | On-demand |
| Encryption | Owned by Amazon DynamoDB |
| Global tables | Off |
| Secondary indexes | None |
| Streams | Off |
| Point-in-time recovery | Defer until Phase 3 |

I recommend deferring PITR activation until paid staging, and deferring table creation if the application schemas are still subject to change.

Do not insert, scan or query test data.

```text
Sessions table status: []
Rate limits table status: []
Confirmations table status: []
Telemetry table status: []
TTL configured: []
On-demand confirmed: []
PITR status: []
```

## 4.4 — Create the empty ECS cluster

Navigate to **Amazon ECS → Clusters → Create cluster**.

| Setting | Value |
|---|---|
| Cluster name | `wgi-staging-cluster` |
| EC2 instances | 0 |
| Auto Scaling Group | None |
| Container Insights | Off |
| Services | 0 |
| Tasks | 0 |

Create only the logical cluster. If the EC2 configuration requires creating an Auto Scaling Group or launching instances, use the empty cluster option and defer EC2 attachment.

```text
Cluster created: []
Cluster ARN: []
Registered instances: []
Running tasks: []
Container Insights disabled: []
```

## 4.5 — Create EC2 launch templates

First locate the Bottlerocket AMI.

Navigate to **Systems Manager → Parameter Store → Public parameters**.

Search for:

```text
/aws/service/bottlerocket/aws-ecs-2/arm64/latest/image_id
```

Record the AMI ID.

Then navigate to **EC2 → Launch Templates → Create launch template**.

Create these two templates.

| Setting | Application | Medplum |
|---|---|---|
| Template name | `wgi-staging-app-lt` | `wgi-staging-medplum-lt` |
| AMI | Bottlerocket ARM64 ECS | Same |
| Instance type | `t4g.micro` | `t4g.small` |
| Key pair | Don't include | Don't include |
| Security group | App SG | Medplum SG |
| Data volume target | 15 GB gp3 | 15 GB gp3 |
| Encryption | Enabled | Enabled |
| Public IPv4 | Disabled | Disabled |
| Credit specification | **Standard** | **Standard** |
| Metadata version | V2 only | V2 only |

Preserve the Bottlerocket AMI's required block-device mappings.

Under **Advanced details**, select the IAM instance profile:

```text
wgi-ec2-ecs-instance-role
```

For both templates, paste the following into **User data**.

```toml
[settings.ecs]
cluster = "wgi-staging-cluster"
```

- [ ] Create the application launch template.
- [ ] Create the Medplum launch template.
- [ ] Verify both use Standard CPU credits.
- [ ] Verify both require IMDSv2.
- [ ] Verify neither includes an SSH key.

**Do not click “Launch instance from template.”**

```text
Bottlerocket AMI ID: []

App launch template ID: []
App template version: []

Medplum launch template ID: []
Medplum template version: []

Standard credits confirmed: []
IMDSv2 confirmed: []
Instances launched: 0
```

## 4.6 — Activate cost allocation tags

Switch back to the **Management Account**.

Navigate to **Billing and Cost Management → Cost allocation tags**.

Find and activate:

- [ ] `Project`
- [ ] `Environment`

New tag keys may take approximately 24 hours to appear.

```text
Project tag active: []
Environment tag active: []
Activation date: []
```

---

# Part I — Email and TLS certificates

## 5.1 — Prepare Amazon SES

**Account — Member `034440993574`**

**Region — Ohio `us-east-2`**

Navigate to **Amazon SES → Configuration → Identities → Create identity**.

| Setting | Value |
|---|---|
| Identity type | Domain |
| Domain | `westchasegi.com` |
| Authentication | Easy DKIM |
| DKIM key length | RSA 2048 |
| Dedicated IPs | Off |
| Virtual Deliverability Manager | Off |
| Mail Manager | Off |

- [ ] Create the domain identity.
- [ ] Record the generated DKIM CNAME records.
- [ ] Confirm whether you have Porkbun access.
- [ ] If authorized and available, add only the required validation records.
- [ ] Preserve existing mail, SPF, DMARC and website routing records.
- [ ] Once verified, request SES production sending access if the intended sending use case is ready.

Do not send test emails yet.

```text
SES domain identity created: []
DKIM records generated: []
Porkbun access available: []
DNS validation records added: []
Domain verification status: []
DKIM status: []
SES sandbox status: []
Production sending access status: []
```

## 5.2 — Request the CloudFront TLS certificate

**Switch region to US East (N. Virginia) `us-east-1`.**

Navigate to **AWS Certificate Manager → Request a certificate → Request a public certificate**.

| Setting | Value |
|---|---|
| Domain 1 | `westchasegi.com` |
| Domain 2 | `www.westchasegi.com` |
| Validation | DNS validation |
| Key algorithm | RSA 2048 |
| Export | **Disable export** |

Select a standard **non-exportable public certificate** for use with CloudFront.

Do not create a Private Certificate Authority or request a paid exportable certificate.

- [ ] Request the certificate when DNS validation can be completed.
- [ ] Save the generated CNAME records.
- [ ] Add the validation records through Porkbun if authorized.
- [ ] Confirm the certificate reaches `Issued`.

If Porkbun access is unavailable, defer the request. ACM validation requests can time out after 72 hours.

Do not change nameservers or website traffic routing.

```text
ACM certificate requested: []
Certificate ARN: []
Region: []
Domains included: []
Export disabled: []
DNS records added: []
Validation status: []
```

---

# Part J — Final $0 verification

## 6.1 — Review your inventory

Navigate to **Resource Groups & Tag Editor → Tag Editor**.

Select:

- Ohio `us-east-2`
- N. Virginia `us-east-1`
- Tag `Project = westchase-gi`

Review the resources you created. Supplement Tag Editor with the individual service consoles because some resources may be untagged or unsupported.

### Expected prepared resources

| Resource | Expected quantity |
|---|---:|
| GitHub OIDC provider | 1 |
| New IAM roles | 8 |
| Staging VPC | 1 |
| Private subnets | 2 |
| Internet Gateway | 1 |
| Egress-only Internet Gateway | 1 |
| Custom private route table | 1 |
| Gateway endpoints | 2 |
| Custom security groups | 4 |
| RDS subnet groups | 1 |
| RDS parameter groups | 0–1 |
| Empty S3 buckets | 0–2 |
| Empty ECR repositories | 1 |
| Empty DynamoDB tables | 0–4 |
| Empty ECS clusters | 1 |
| EC2 launch templates | 2 |
| SES domain identities | 0–1 |
| ACM public certificates | 0–1 |
| AWS Budgets | 2 |

### Expected paid-resource inventory

| Resource | Expected | Actual |
|---|---:|---|
| EC2 instances | 0 | [] |
| EBS volumes | 0 | [] |
| Elastic IPs | 0 | [] |
| NAT gateways | 0 | [] |
| Interface endpoints | 0 | [] |
| RDS instances | 0 | [] |
| Active customer-managed KMS keys | 0 | [] |
| Secrets Manager secrets | 0 | [] |
| WAF Web ACLs | 0 | [] |
| Route 53 hosted zones | 0 | [] |
| ECR container images | 0 | [] |
| S3 stored objects | 0 | [] |
| DynamoDB records | 0 | [] |
| ECS running tasks | 0 | [] |
| CloudFront distributions | 0 | [] |

## 6.2 — Check billing again after 48 hours

Return to **Management Account → Cost Explorer**.

- [ ] Review daily spend by service.
- [ ] Filter to member account `034440993574`.
- [ ] Confirm there are no new recurring infrastructure charges.
- [ ] Investigate any unexpected usage.
- [ ] Check your budget notifications.

```text
Setup completion date: []
48-hour verification date: []
Daily spend: []
Unexpected charges: []
Services responsible: []
Recurring charges confirmed zero: []
```

You can give me your initial report immediately after setup and provide this final billing verification separately.

---

# 🛑 STOP — The cost boundary

**Do not proceed past this point during Phase 1.**

The following actions belong to paid Phase 3 staging.

| Do not create or enable yet | Estimated future cost |
|---|---:|
| Two customer-managed KMS keys | $2.00/mo |
| Secrets Manager rotation secret | $0.40/mo |
| CloudWatch logs and alarms | ~$1.36/mo |
| CloudTrail delivery and data events | ~$0.20+/mo |
| GuardDuty | ~$2.30/mo |
| RDS PostgreSQL instance | ~$13.98/mo |
| Both EC2 servers and planned EBS storage | ~$20.79/mo |
| AWS WAF | ~$7.90/mo |
| Route 53 hosted zone | $0.50/mo |
| NAT Gateway | ~$32.85/mo plus usage |
| Interface VPC endpoints | ~$7.30/mo each |
| Public IPv4 addresses | ~$3.65/mo each |
| Container pushes, storage, email and traffic | Usage-based |

These are planning estimates. Some services begin charging on creation, while others begin charging through usage.

---

