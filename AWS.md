# AWS

Reviewed 2026-12-26 UTC (2026-12-25 local). This is a point-in-time record of the exploratory AWS cleanup in member account 034440993574 (Whimsical Whiteboard), not an exhaustive inventory or proof of zero cost or compliance.

AWS remains the intended platform for future infrastructure. Migration and safeguards are deferred to the backlog; the exploratory Terraform setup was not a final architecture decision.

## Current state
- Ohio: the five interface endpoints, S3 gateway endpoint, NAT gateway, Elastic IP, exploratory wgi VPC and associated network resources were deleted. The Ohio ECR westchase-gi repository was also deleted.
- The versioned Terraform state bucket westchase-gi-tfstate-use2 and audit bucket wgi-audit-034440993574-us-east-2-an were emptied and deleted, including their stored state and audit records.
- The multi-region wgi-account-trail, Ohio CloudWatch audit log group, related alarms and SNS topic, and the reviewed EventBridge security-finding rules were deleted. GuardDuty was disabled in Ohio and N. Virginia; the two reviewed regional IAM Access Analyzers were deleted. Ohio customer-managed AWS Config recording was off.
- The reviewed WGI GitHub OIDC provider, GitHub roles, security forwarding roles and 15 unused WGI customer-managed IAM policies were deleted. IAM Identity Center sign-in and the wgi-breakglass-production role were retained.
- Six Ohio customer-managed KMS keys were pending deletion at review. Three (wgi-tfstate, wgi-audit-logs and wgi-alerts) were scheduled with a 30-day waiting period. Pending-deletion keys are disabled; their deletion is not immediate and cannot be reversed after it occurs.
- Default VPCs remain in Ohio and N. Virginia. The general-purpose S3 bucket list showed zero buckets after cleanup. These observations and the regional scans were not an exhaustive inventory of every service or region.
- Oregon: targeted read-only checks found no resources in the services checked while a temporary exception was in place. The original organization SCP was then restored and again denies Oregon actions for the member account. Oregon remains restricted for future use; the checks were not exhaustive.

## Billing and follow-up

At the last check, the November invoice had $64.94 past due and December month-to-date charges were $93.77. These are separate amounts. AWS support case 179824207100326 is reviewing the credit request and whether collection or suspension can be paused; neither a credit nor a hold has been granted. A past-due balance may result in suspension.

1. Watch the support case for AWS's response and address the past-due balance.
2. Recheck daily usage and Cost Explorer after 1–2 days, allowing for billing lag. Investigate any continuing charges; zero ongoing cost has not yet been verified.
3. Check the six KMS keys' scheduled deletion dates and confirm their final deletion after the waiting period.
4. Before configuring AWS later, review account status and the Oregon restriction. Complete the remaining regional and service inventory as needed.

## Deferred work

Migration from Vercel and Supabase, the future AWS architecture, and security and HIPAA safeguards are backlog work. The exploratory cleanup did not establish HIPAA compliance. The deleted trail, monitoring, alerts and audit records are not a production security baseline; design and implement the required controls before using AWS for production workloads.

