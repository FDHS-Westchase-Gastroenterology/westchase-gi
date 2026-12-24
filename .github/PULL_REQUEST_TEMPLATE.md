## Summary / why

<!-- One or two sentences: what changed and why it matters for patients, staff, or the practice. -->

## Scope

<!-- Routes, components, locales, content areas, or config touched. ARCHITECTURE.md "Common starting points" lists module owners. -->

## Verification

No-credentials checks mirroring CI `quality`:

- [ ] `npm run gates` (`oxlint`, `oxfmt --check`, `react-doctor` at 100, `npm run build`)
- [ ] `npm run test:unit`
- [ ] `npm run local-only:check && npm run local-only:verify && npm run docs:check`

Preview database checks (when applicable; "Not run" is acceptable, never imply a pass):

- Database owner / project reference / intended merge destination:
- [ ] `supabase-integration` passed on the exact head
- [ ] `Vercel` Preview uses the selected database project reference

<!-- Paste command output, CI links, or manual checks that back the boxes above. -->

## UI screenshots

<!-- Include before/after screenshot(s) — or a short clip for multi-step workflows — for meaningful visible UI changes (fictional identity only, never Production or the sign-in form). Refresh covered ui-reference/ images when needed. N/A for non-UI work. -->

## Medical / content provenance

<!-- When copy, credentials, hours, prep instructions, or compliance-sensitive text changes: cite the source. Provider credentials are verbatim (src/lib/patient-site/providers.ts). N/A otherwise. -->

## Risk / rollback

<!-- What could break, how to detect it, and the rollback path. -->

## Deployment impact

<!-- Does this merge to `main` trigger production? Any migration, env, DNS, or Vercel follow-up? -->
