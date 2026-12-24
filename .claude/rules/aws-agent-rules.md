---
paths:
  - "infra/**"
  - "terraform/**"
  - "docs/initiatives/**"
  - ".github/workflows/infrastructure.yml"
---

# AWS agent rules

Account facts, BAA status, Region SCPs, and `aws login` recovery live in [docs/initiatives/AWS-ACCESS.md](../../docs/initiatives/AWS-ACCESS.md).

- **IaC:** Use Terraform (per INIT-1), not AWS CDK or CloudFormation, and avoid direct mutating CLI commands when Terraform owns the resource.
- **AWS MCP & skills:** Prefer the `aws-mcp` server (`--profile wgi`) for auditability; fall back to `aws … --profile wgi` if unavailable. Load relevant global AWS skills before non-trivial tasks and verify unfamiliar API parameters against docs.
- **Naming:** Do not use em dashes in AWS resource names or descriptions; use hyphens.
- **Secret safety:** Load the `aws-secrets-manager` skill first for any secret/credential task. Never call `secretsmanager get-secret-value` or `batch-get-secret-value` directly, and never hit the Secrets Manager Agent daemon directly. Use `{{resolve:secretsmanager:secret-id:SecretString:json-key}}` with `asm-exec` so secrets stay out of context. (`aws-core` PreToolUse hook is not installed, so agents enforce this directly.)
