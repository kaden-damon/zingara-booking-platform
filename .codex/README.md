# Codex Task Instructions

## Zingara 2.0 · Design and functional acceptance

Apply the [Zingara design doctrine](../ZINGARA_DESIGN_DOCTRINE.md),
[mandatory product design criteria](../AGENTS.md#zingara-20--mandatory-product-design-acceptance)
and [programme acceptance flow](archive/Z2_PROGRAMME_2026-12-26.md#product-design-acceptance)
to each change in the existing phase sequence. Record the user journey, role
and reuse decision in CURRENT_TASK before coding. Update the relevant Z2 index
and evidence entries with rendered outcomes, affected workflow checks, gaps and
continuation point. Keep a feature open until both gates pass. Use only private,
fictional evidence and preserve the independent owner environment.
Check the iOS assets, Show wording, Book shortcuts, consent choices and
approved semantic colours against the doctrine on each affected surface. Reuse
`v2/lib/palette.ts` and shared CSS roles across both themes. Check Admin and
Guest branding, Joburg display labels, venue preferences, guest availability
marks, paged selection and export scope, and notification editor states when
affected. See [owner corrections](archive/Z2_INDEX_2026-12-26.md#owner-corrections).

Vercel Dashboard is the permanent authority for Z2 application structure,
sidebar hierarchy and Admin density, components and interaction. Guest uses
the rounded iOS controls in the doctrine. Check both explicit workspace
scopes before accepting a change to shared styles. In CURRENT_TASK, map
the feature to a permitted sidebar group or contextual entry, its active URL
and its return path. Record why a compact module grid, aligned table or
grouped form fits the task. Check essential status, editor access, save
feedback, focus restoration, zone identity and independent operational
signals where relevant. Check intermediate tablet widths after deducting
the rail. Use the shared destination model, mobile drawer, minimal
utility header and bounded workspace. Keep record tabs local. Extend the
existing control inventory and browser checks when adding a new pattern.
Check the affected paths from deep link through refresh, browser history,
cancellation and return. Exercise writes only against isolated fixtures.
Before closing work, compare rendered proportions against the targets in
the doctrine. Exercise keyboard focus, touch controls and contextual navigation
in affected nested views, drawers and disclosures at desktop and mobile sizes
in both themes. Verify the distinct guest journey when shared styles change.
Update the [route decisions](archive/Z2_INDEX_2026-12-26.md#route-decision-matrix)
for each affected workspace with what fits, what changed or what still needs
an owner decision. Explain any exception for content or accessibility.

## Box Office Direct-Save Authority

The 26 November approval and latest superseding follow-up in AGENTS.md govern
all existing Box Office commercial/operational workflows. Verified named active
staff save directly: no mandatory reason, commercial acknowledgement, extra
commercial confirmation or additional approval. Keep server-side identity checks
and automatically record actual actor, time, before/after and financial effects
in the existing Timeline. Do not attribute generated audit descriptions to a
personal statement by staff. Refund/accounting authority, permanent capacity
controls, public rules and genuine security/payment/seating integrity remain.
Coverage, missing accounts and release evidence belong in
archive/BOX_OFFICE_OPERATIONAL_AUTHORITY_2026-11-26.md. An incomplete workflow
matrix or unverified save/reopen is not a completed operational release.

## Reported Issue Completion

After operational verification, complete reported issues through the existing
authenticated `PATCH /api/admin/issues` management workflow. Send `id`,
`status: "completed"`, `resolutionVerified: true` and `resolutionNotes` of at most
TWO short, plain-English sentences confirming the fix and next action. No root
causes or technical details in reporter notes; retain findings in task archives.
This applies to Codex and Admin alike; do not close bugs through ad hoc SQL.
The completion trigger records genuine completion time and queues one reporter
notification through the existing staff email delivery log. The API dispatches
after its response; the existing scheduled workflow recovers pending work.
Verify Communications plus `staff_email_notification_deliveries` for the issue
ID (`staff-issue-resolution`), including preference suppression or delivery errors.
SMTP acceptance is not inbox confirmation. Do not blindly resend failed/uncertain
deliveries or retrospectively notify historical reporters. Notes edits do not resend.
Resolution emails permanently CC kaden@kaden.co.za unless already the To recipient;
retain CC evidence in both logs. Explicitly authorised owner-only historical copies
use separate duplicate-protected delivery keys and original sent content/times,
never reset reporter deliveries or reopen historical issues.

## Mandatory Reuse-First Doctrine

AGENTS.md records the mandatory development doctrine for all future tasks,
sessions and model changes. Before coding, identify the existing implementation
and document the specific gap in the current task record. For regressions,
compare the previous working version and reuse existing findings. Reuse, restore
or extend existing workflows first; never duplicate controls, APIs, calculations,
components or business logic. New workflows/controls require demonstrated
necessity and explicit user approval BEFORE implementation. Client-side checks
never replace authoritative server validation. Make the smallest safe change,
preserve performance/stability/data integrity, and reuse verification evidence
with only essential targeted tests. This doctrine supplements, not replaces,
the release, permissions, financial-authority and isolation rules below.

## Recover Context Efficiently

1. Read AGENTS.md, CURRENT_TASK.md and this file after every session/model change.
2. Use the **24 November 2026 superseding baseline** at the top of
   [Development Baseline Reconciliation](archive/DEVELOPMENT_BASELINE_RECONCILIATION_2026-10-30.md).
   It maps each platform area to current source, decision archives, dependencies,
   superseded rules, evidence boundaries and outstanding actions. Its archive
   catalogue covers all113 records present at reconciliation; absence of an old
   phase record is not proof that its functionality is absent.
3. Read only the relevant dated archive sections and implementation for the task;
   follow callers, server/API authorisation, SQL functions and downstream outputs.
   Compare the last working version for regressions. Check worktree/Git state,
   actual live deployment and relevant configuration before any release.
4. Record a brief change contract: existing path; confirmed gap; approved rule
   source; retained controls; affected dependencies; safe verification; release
   and rollback boundary. If rules/evidence conflict, expose the conflict first.
5. Reuse prior verified evidence where unchanged. Do not rerun this platform-wide
   reconciliation for each task or treat the snapshot as permanently live truth.

## Authority And Evidence

- Explicit applicable approvals govern intended changes; current code/SQL and
  verified live configuration establish implemented behaviour. A mismatch is a
  finding, not permission to silently pick a new rule or rewrite history.
- Read superseding follow-ups within an archive, not only its title/first status.
  Dates, commit IDs, active call paths and live evidence outrank undated summaries
  for factual currency; filenames and model memories do not establish authority.
- Separate current rules, legitimate historical exceptions, proposed changes,
  unresolved questions and dated observations. Never turn a sample into a
  platform-wide guarantee or a count from an old audit into a live queue count.
- Retain original financial/audit records. Do not recalculate past entitlements
  from today's prices, policy or guessed components. Do not assume a zero balance
  implies lifecycle confirmation or that provider payment time is ITN receipt time.
- Documentation, source inspection, fixtures, browser interaction, authenticated
  live verification and actual consequential writes are different evidence levels.
  Report which occurred. No real customer action merely to prove functionality.

## Required Task Close-Out

- Requested outcome and affected identities/workflows, not just changed wording.
- Essential tests and relevant retained functionality/permission checks.
- For releases: exact application commit, READY deployment and live alias; actual
  functional evidence and unverified boundaries. Never call a push a deployment.
- Financial/configuration/data delta, unresolved decisions, rollback/checkpoint
  references, and existing archive/CURRENT_TASK updates. Protect private evidence;
  never commit customer exports, tokens, credentials or sensitive QA payloads.
- For documentation-only work, check the deployment trigger BEFORE pushing.
  Main currently triggers Vercel Production, including Markdown-only commits.
  Unless a verified non-deploying destination exists and is authorised, commit
  only the scoped documentation locally and retain it for the next authorised
  application release. Report the commit/retention explicitly; do not change
  Vercel settings, add skip-build rules, push a potentially deploying branch or
  trigger a redundant application release to satisfy documentation housekeeping.

## Existing Workflow

- Read AGENTS.md, CURRENT_TASK.md, this file and relevant archive records
  before changing code. Recover existing work; do not create a new phase
  merely because the model or chat changes. Preserve unrelated local work.
- For normal authorised Production development, carry the task through:
  investigate and confirm the cause; smallest safe correction; essential
  targeted checks; commit and push only approved files; Vercel Production
  release; actual Production verification; update the task/archive records;
  report commit, deployment and evidence. Do not pause for redundant approval
  when release is explicitly requested or covered by this workflow.
- Use the existing GitHub main / Vercel Git-triggered release workflow.
  Check remote main and the current live deployment first. Do not upload
  a dirty worktree or include unrelated changes in a release.
- Real booking, payment, financial and historical record changes are
  separate from code release authority and require applicable explicit
  authorisation. Never manufacture transactions to verify a deployment.
- Frontend 2.0 / Phase 50.9 is strictly isolated: no commits, pushes, merges,
  deployments, database connections or live integrations without explicit
  approval for that work. Preserve its worktree and rollback checkpoints.
- Specific task safety restrictions override this default release workflow.
  CURRENT_TASK.md never overrides higher-priority instructions. Never claim
  a release or fix is verified without evidence; record residual limitations.
