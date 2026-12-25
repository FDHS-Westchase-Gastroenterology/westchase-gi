# AWS

Single owner for AWS access, agent guardrails, HIPAA service eligibility, and INIT-1 migration status. Prior full docs (`docs/initiatives/AWS-ACCESS.md`, `docs/compliance/aws-hipaa-eligible-services.md`, `docs/initiatives/INIT-1-aws-migration.md`) remain in Git history.

## Account, BAA, and auth

- **Account:** AWS Organization (`FeatureSet: ALL`, advanced features on 2026-10-06). One member account (`wgi`, Paid plan) holds production, staging, and previews (2026-10-13 decision). Production uses its own Cognito pool, RDS server, and secrets; non-production holds fictional data only.
- **BAA:** AWS Organizations BAA active (accepted 2026-10-06; effective 2026-10-07 00:53 UTC). Covers management + all member accounts and opts out of service-improvement use (HCLS addendum unaccepted). Probe: `aws artifact list-customer-agreements --region us-east-1 --profile wgi`.
- **Regions:** `us-east-2` primary. SCP allows `us-east-1` and `us-east-2` in full, `us-west-2` for Bedrock only (unused), and denies all others. Probe: `aws ec2 describe-availability-zones --region us-east-1 --profile wgi`.
- **Sign-in & recovery:** `aws login --region us-east-2 --profile wgi` (12 h creds, 90 d refresh); check with `aws sts get-caller-identity --profile wgi`. No IAM users or access keys. Management root uses password + passkey (`jason-root-passkey`). Placeholder `wgi-nonprod`/`wgi-prod-readonly`/`wgi-prod` SSO profiles in `~/.aws/config` are unused.
- **Profiles & MCP:** `~/.claude/settings.json` and `~/.zshrc` set `AWS_PROFILE=wgi`. `aws-mcp` runs `uvx mcp-proxy-for-aws-cli@1.7.0 --profile wgi --metadata AWS_REGION=us-east-2` (`aws-mcp.us-east-1.api.aws`); reconnect `/mcp` after re-login. Global AWS skills live in `~/.claude/skills/` (`~/.agents/skills/`).

## Agent rules

- **IaC & naming:** Use Terraform (never CDK or CloudFormation) and avoid mutating CLI commands when Terraform owns the resource. Prefer `aws-mcp` (`--profile wgi`), falling back to `aws --profile wgi`. Use hyphens, not em dashes, in AWS resource names/descriptions.
- **Production boundaries:** Production changes ship only via GitHub Actions OIDC after owner approval in the protected `aws-production` environment (required reviewer, no self-review, no admin bypass, deploys from `portal/appointment-workflow-experience`, then `main`). Never deploy/modify prod resources (`prod`/`production` tags, Cognito, RDS, secrets, hosting, prod Terraform state/var files) from a local shell. Never copy prod patient data outside prod's own resources (or before cut-over go/no-go).
- **Secret safety:** No in-repo PreToolUse hook exists; agents enforce this directly. Never call `secretsmanager get-secret-value` or `batch-get-secret-value`, and never hit the Secrets Manager Agent daemon. Use `{{resolve:secretsmanager:secret-id:SecretString:json-key}}` with `asm-exec` (placing values into Secrets Manager without printing them is allowed).

## HIPAA-eligible services

Checked against AWS's [HIPAA Eligible Services Reference](https://aws.amazon.com/compliance/hipaa-eligible-services-reference/) (Sep 3, 2026); [AWS HIPAA compliance](https://aws.amazon.com/compliance/hipaa-compliance/). All ePHI stays in `us-east-2` inside `wgi`. Update this section whenever adding an AWS service and review it at each [periodic evaluation](docs/compliance/security-official.md#periodic-evaluation).

- **ePHI (eligible):** RDS (PostgreSQL), ECS/Fargate, ELB (ALB), WAF, VPC, S3 (audit/tfstate/exports; CMK-encrypted, public access blocked), CloudWatch Logs (CMK-encrypted; PHI-free by design).
- **No ePHI (eligible):** KMS (CMKs), Cognito, Lambda (custom email sender → Resend), Secrets Manager, ECR, ACM, Route 53, CloudTrail, GuardDuty (`us-east-2`/`us-east-1`), EBS (default encryption), Config, CloudWatch, EventBridge, SNS, Organizations, IAM Identity Center.
- **Not on list (no ePHI allowed):** IAM/Access Analyzer, STS, EventBridge Scheduler (created disabled), Artifact, Budgets.

## Target architecture

- **Compute & edge:** Next.js container on ECS Fargate behind ALB + WAF; Route 53 DNS; TLS + HSTS + strict security headers (full CSP pending).
- **Database:** Single-AZ RDS PostgreSQL (private, CMK-encrypted, deletion-protected, PITR; Multi-AZ later). Drizzle ORM replaces `supabase-js`, keeping SQL functions and double-booking guard in custom migrations; separate migration-owner, app, and read-only DB roles.
- **Auth & email:** Cognito with mandatory MFA (authenticator app or passkey), 8 h idle / 24 h absolute sessions, screen lock, lockout, and instant deactivation; dev sign-in exists only in non-prod behind `PORTAL_DEV_SIGN_IN=enabled` (never prod). Resend stays for **PHI-free** email only (no BAA; never add patient fields or request links); Cognito sends sign-in emails to Resend via Lambda trigger.
- **Environments & CI/CD:** GitHub Actions uses OIDC (no long-lived keys), migrations halt on failure, and CloudWatch alarms notify via SNS. At most 2 PR previews share staging's ALB/RDS (throwaway DBs, destroyed on merge/close).

## INIT-1 migration steps

**Status (last updated 2026-10-13):** Step 1 mapping done (#402); Step 2 (AWS foundation) is next. No migration code merged yet—app still runs on Supabase and Vercel. Detail map: [inventory.md](docs/migration/inventory.md).

1. **Strip & map** — `[x]` Dependency map, migration-order proof, file-date fix (#402); `[ ]` billing/Vercel analytics removal deferred (non-blocking, [inventory §12](docs/migration/inventory.md#12-removal-deferred-billing-and-analytics)).
2. **AWS foundation** — `[ ]` Terraform, KMS CMKs, VPC, CloudTrail, GuardDuty, Route 53, OIDC, empty Secrets Manager containers.
3. **DB, auth, data & email** — `[ ]` RDS + PITR, Drizzle, Cognito + MFA, access log, custom email sender Lambda → Resend.
4. **Hosting & pipeline** — `[ ]` Fargate, ALB/WAF, CSP, GitHub Actions OIDC deploy, PR previews (≤2), CloudWatch/SNS alarms.
5. **Cut-over** — `[ ]` Freeze writes, copy Supabase → RDS, verify row counts/checksums, swap DNS, hold old stack read-only.
6. **Decommission & closeout** — `[ ]` Encrypted final export in AWS, delete Supabase/Vercel, update `README.md`/`ARCHITECTURE.md`.

**Owner items pending:** FDHS BAA (gates cut-over and INIT-2), new cut-over window with Juliet, Porkbun zone export + NS swap, staff MFA notice, load Resend API key & prod Supabase DB URL into Secrets Manager, confirm SNS alarm email, post-cut-over sign-off, approve prod deploys. Done: Org, root passkey, AWS BAA, `us-east-1` SCP, one-account `wgi`, `aws-production` env (2026-10-13).
