# Cancellation Policy And Financial Workflow Update

Date: 23 November 2026. Existing task continued, no new phase.
Status: released to Production / READY; non-mutating live verification complete.

## Authority And Scope

### 26 November AVA R720 Gratuity Correction: Completed

New explicit Kaden authority supersedes the earlier R720 held-refund-review
outcome for ZNG-KBP646 only. Transfer that exact held cancelled-guest gratuity to
bar spend; preserve remaining show gratuity5040,bar gratuity1500 and all other
financial records,28 guests,seating/tickets. No refund or forfeiture authorised.

Fresh saved-state snapshot confirmed prior bar17760/held720,paid65340,outstanding0.
Guarded existing-allocation component correction applied atomically with booking
row/revision lock, active staff edit-lock check, original exact amounts and current
staff/venue financial permission validation. Existing financial audit/Timeline
records Kaden authority with System automated-maintenance attribution. No new UI,
API/function or unrestricted override, and no normal server protection disabled.

Final allocation:bar18480 (original12000 + ticket transfer5760 + newly authorised
gratuity720),remaining tickets40320,show gratuity5040,bar gratuity1500. Sum65340
matches unchanged booking total/paid. RefundReviewAmount and gratuityRefundEligible
both0; gratuityTransferred720; manualResolutionRequired false; both ticket and
gratuity forfeiture0. Original first exception retained; dated gratuity-transfer
approval appended. No actual cash/refund transaction or further money collection.

Independent Production readback verifies exact allocations and complete unchanged
payment/refund/ticket/table snapshots; all booking fields other than allocation
metadata/normal revision timestamp unchanged, including28 guests,65340 total/paid,
zero outstanding and original seating. No invoice, communication or other booking
changed. Private evidence local-evidence/ava-gratuity-correction-{before,apply-result,
final}.json and guarded SQL. Actual authenticated browser click not claimed.

Earlier references below to R720 still held are historical and superseded by this
explicit approval and completed transfer. No code, migration, deployment, global
business-rule or Frontend2 change. Final existing Markdown records committed
locally for next authorised release per README, preserving pending5bebb48 and
avoiding a documentation-only Production deployment.

### 26 November Authorised Meditech Reconciliation: Completed

This dated follow-up supersedes the previously OPEN Meditech quote/count data
exception below, not its historical investigation/evidence. Current user/Kaden
explicitly authorises ZNG-YHKCS7/JHB27Feb2027 PB60->20 at the already revised
R32400 total, R0 paid, R32400 outstanding, with GC/MR bookings unchanged. No new
phase, global rule or application development required.

Reused existing Corporate fixed-total guest-count transaction (not a second
proportional reduction). Acquired existing exclusive edit-lock record, enforced
original revision/identity/paid state, guarded against any active competing editor,
retained normal venue/staff/seating/entitlement validation. In the same authorised
atomic transaction, reconciled source components from ticket21600/gratuity10800
to ticket28800 (20x1440)/gratuity3600 (12.5%), total32400 unchanged. Synchronised
existing booking metadata and Corporate invoice outstanding field; no restoration
to97200, refund, bar allocation, payment or fake financial transaction. Original
audit records/financial history remain; new Timeline reason explicitly records
Kaden's approval and automated execution. Session lock acquired/released with audit.

Rollback-only real-row check passed before committing; pre-commit checks ensure
no payment changes, same other-zone booking rows, group260, exact target financials
and actual40-pax capacity release. Independent Production readback confirms:
- ZNG-YHKCS7:20 guests,subtotal28800,servicefee3600,total32400,paid0,balance32400,
  same identity/customer/performance/Private Booths, original pending_payment state,
  table_id still null as before. Zone entitlement now20; no booking cancellation.
- ZNG-LVGP5J GC120 and ZNG-B8UKFZ MR120 unchanged in full booking/payment/ticket/
  table snapshots. Overall group260 rather than300. Target retains all60 original
  ticket rows and QR identities; the existing reduction lifecycle leaves20 valid
  and voids40 excess tickets. No ticket deletion/duplication or booking cancellation.
  No payment/physical table change, new booking/customer, credit or refund.
- Existing show-level PB occupancy helper60->20, effective/permanent zone limit138
  unchanged:40 places released. No invented physical capacity or table assignment.
  Session edit lock released; four audit entries cover count/components/lock lifecycle.

Relevant exports verified from saved Production records using existing template,
settings and application code. Group-scoped Table Plan workbook target row28
appears once with20 guests, PaidR0 / OutstandingR32400 and charged-but-unpaid
gratuityR3600. Function Brief financial resolver reports ticket28800/full paid0/
gratuity paid0, while stored gratuity charge remains3600. No full-PDF visual QA or
authenticated Production browser click claimed; no new accounting document or
customer communication issued. Private evidence in local-evidence/meditech-
authorised-{before,rollback-results,apply-results,final}.json, guarded SQL,
meditech-export-verification.json and meditech-group-table-plan-verified.xlsx.

No application code/migration/function/global configuration change or deployment.
Frontend2 untouched; previous local documentation commit da1ecb4 retained. Final
records committed locally for next authorised release under README exception,
avoiding a redundant documentation-only Production deployment. Actual requested
amendment is complete; do not run it again from the old60-guest snapshot.

### 26 November Authorised Amendments: AVA Events And R & C Trading

Current user authorises actual Production amendments, AVA's cancellation-period
exception for delayed processing and Taylor's exact attached quote. No further
cutoff approval needed. Original/correct snapshots retained privately in
local-evidence/authorised-amendments-before.json with functions and staff identity;
no secrets/customer contacts committed. Frontend2 and other bookings untouched.

AVA Events/Alisia Van Achterburg = ZNG-KBP646, JHB2Dec17:00,32PB guests.
R65340 recorded paid/zero outstanding is supported by Vanessa's2Nov financial
reconciliation audit and Corporate payment protection. There are no payment rows
or independent bank/provider receipt here; preserve recorded tender as unknown,
do not fabricate EFT evidence. Breakdown explicitly recorded in audit/operations:
tickets46080,show gratuity5760,bar12000,bar gratuity1500. Generic basis incorrectly
includes bar/ancillary money as ticket value and falls back to10 booking fee;
neither is appropriate for this approved component-level amendment.
Approved four paid tickets5760 -> bar: tickets40320,remaining show gratuity5040,
bar17760,bar gratuity1500,cancelled gratuity720 held in existing refund-review
reserve (no refund issued), total/paid65340/outstanding0. No gratuity moved to bar.
Session-temporary clone of existing policy transaction is restricted to this exact
booking/actor/count28/request ID/paid state, with verified source components and
explicit exception reason. No permanent override/API/global cutoff change.

Taylor Lennon/R & C Trading = DP-KNDVPC, JHB28Nov18:00,24GC, imported COMP0.
Read and rendered supplied Desktop PDF, quoteVRJHB295 dated26Nov:14x1150=16100,
gratuity2012.50,gross18112.50,less trade exchange14196.23,net quote TOTAL3916.27.
Existing operational notes match exactly. One zero-value COMP payment row and one
valid group ticket, no legacy paid evidence; preserve both history and QR identity.
Trade exchange is represented as the quote's existing agreed deduction, not a
cash/EFT receipt. Keep full ticket/gratuity components and no post-deduction
gratuity recalculation. Stored net obligation/balance3916.27,cash paid0.
No Xero documents found by source booking IDs for either booking. No invoice,
refund, payment, Xero sync or customer communication generated by this task.

Save failure cause: imported-COMP correction previously required paid=total and
always created full-EFT evidence. Same form/API/RPC extended with an agreed
deduction and a tightly guarded unpaid imported-zero-COMP quote branch. Original
paid invoice signature delegates unchanged. New overload validates role/venue,
revision/edit lock, finite exact cents, source/quote sum, zero existing paid and
absence of paid/evidence records. Writes no payment/legacy-EFT evidence; audit
records gross components, deduction and source. Preserve staff permissions.
Zero-valued COMP reductions use existing guest-count delegate without invented
refund/credit. Existing conditional financial form gains one necessary deduction
field, not a duplicate workflow. Bar-gratuity allocation is retained in existing
Function Brief/Table Plan readers; no export schema/layout changes.

80 focused tests pass (BUG37/38/39, unpaid, deposits/partial/full, cutoffs,
refund/bar/balance allocation, reporting), TypeScript/targeted lint pass. Actual
authenticated form -> API -> rollback-only cloned SQL -> reopen tested:24->14,
quote16100+2012.50-14196.23=3916.27,paid0,original group QR/seating/payment row
unchanged. Seven isolated SQL security/financial guards separately checked.
Real-row rollback exercise validates both amendments through actual operational
seating/ticket safeguards: AVA28 original valid tickets and same five table claims,
Taylor1 valid group QR and same504+505 table. No permanent mutation during tests.
Final transaction adds pre-commit exact-total/payment/QR/seating assertions,
session-specific edit locks/release and System audit explaining Kaden approval.

Include pending d0ec367. Release and actual authorised data commit still pending
at this record; final evidence follows. Do not mark either amendment completed
until committed states have been independently read back and verified.

**Completed release and authorised Production data amendments:** code
7c3894d6762a57b17734dd5a6e3e844ec999cc26 (includes pending d0ec367) pushed Main;
dpl_AXbYxYiJipnEpaKxkjtuaDmJVSyd READY with actual book.zingara.co.za alias and
exact-SHA list verified. Clean budget raw1310739/1320000,gzip318580/320000,
largest169236/170000 passes unchanged limits. Live Admin200; unauthenticated
financial amendment POST401. New overloaded function migration20261126150000
alone applied and recorded; original paid12-argument function unchanged. API schema
cache notified. No unrelated ledger repair or schema/table changes.

Real amendments committed atomically26Nov2026 approximately13:50 SAST, after
rollback verification and final in-transaction safeguards for totals, original
payment rows, ticket QR identities, seating claims and actual actor permissions.
Existing lock row lifecycle used (no force takeover of an active editor), recorded
in audit; all session locks released. The narrowly restricted AVA exception
functions were session-temporary and explicitly dropped before commit. Original
global policy/basis/amendment function definitions remain byte-for-byte unchanged.

Independently read back:
- ZNG-KBP646:28 guests,recorded paid65340,total65340,outstanding0. Remaining
  ticket value40320,show gratuity5040,bar allocation17760 including new ticket
  transfer5760,bar gratuity1500. Cancelled-guest gratuity720 retained under existing
  refund-review reserve, not refunded or put on bar.28 valid original ticket
  entitlements; same five table claims1+2/14/15/16/17, capacity36 unchanged.
- DP-KNDVPC:14 guests, ticket subtotal16100,gratuity2012.50,gross quote18112.50,
  agreed trade-exchange deduction14196.23,net stored total/outstanding3916.27,
  recorded cash paid0. This matches PDF's printed TOTAL3916.27, not a fictitious
  receipt of14196.23. Original zero COMP payment row retained unchanged as history;
  original single valid groupQR and504+505 table/capacity24 retained.

Verification confirms no new payment/duplicate ticket, no customer identity or
permission changes, no accounting document or communication issued. Original
payment rows, all QR payloads and original global function hashes unchanged;
ten audit entries include the authorised exception, financial source and session
lock lifecycle. Audit reasons explicitly distinguish Kaden's authority from
automated execution; known Timeline actions retain approval wording for authorised
staff. Real authenticated Production browser clicks were not performed/claimed;
actual form/API/SQL save/reopen was fixture-tested and real committed outcomes
independently verified from Production records.

Private evidence:authorised-amendments-{before,rollback-results,apply-results,
final-verification}.json and guarded operation SQL, authorised-quote-workflow-
results.json/screenshots. R720 cancelled-guest gratuity remains held pending the
existing authorised refund-review process; no refund instruction inferred. No
remaining amendment/save blocker for the two completed bookings. Final Markdown
retained as local commit for next authorised release; no redundant docs deployment.

### 26 November Follow-Up: Unpaid Meditech Reduction

Current task authority: correct unpaid preview/save, preserve funds and cutoffs,
release safely, leave the actual three bookings unchanged. No new phase/workflow.
Reuse GuestCountReconciliationModal, guestReductionPolicy, reconciliation API,
existing policy transaction and atomic booking/ticket/seating delegates.

**Identity and actual live state:** supplied ZNG-7AUTMY is a different unpaid12GC
booking on17December2026. Matching JHB27February2027 group is GC120 ZNG-LVGP5J,
MR120 ZNG-B8UKFZ and PB60 ZNG-YHKCS7. Each has zero payment rows/amount paid0.
No invoices raised is user/operational-note evidence; Corporate creation event
"invoice-outstanding" is not proof an accounting invoice was issued.

PB original audit:18Nov created60 guests, ticket86400/gratuity10800/total97200,
no payment.26Nov12:33:53.467 SAST Vanessa financial-reconciliation changed total
97200->32400, subtotal86400->21600, paid0, balance32400; guest count remains60,
service fee10800. Her reason explicitly targets20PB/total260 at28800+3600.
Current raw proportional basis consequently gives10800 after another60->20, NOT
intended32400. This manual financial change must not be silently reverse-engineered
or auto-repaired. Operator can reconcile quote through existing financial controls
before guest reduction; no developer/Accounts-only new workflow introduced. Leave
all real bookings/payment/ticket rows unchanged as expressly requested.

**Preview/conflict evidence:** old65a5d15 helper treated all released Corporate
ticket/gratuity as paid, reproducing64800 refund from original quote. BUG39 changed
that calculation; current installed basis explicitly returns amountPaid0 and fresh
shared preview returns ticket28800/gratuity3600,total/outstanding32400,refund0.
Read-only request logs confirm three409 POSTs26Nov12:22:36/12:29:02/12:35:30 SAST
on1d92065/dpl_58qBfqYtpbZVeyMVwn6zStWMBQq6. No existing runtime rejection log or
captured request payload/browser application version proves exactly why her old
preview persisted. A stale client/form reproduces the mismatch; later financial
edit is independently confirmed and legitimately invalidates an earlier preview.
Do not claim browser cache/provider fault as established fact.

**Confirmed gaps corrected:** optional amountPaid previously defaulted to total,
silently assuming fully paid if omitted. Make payment evidence required and fail
closed at runtime for absent/invalid values. Effective UI disposition resets to
existing neutral review value when no eligible paid funds, so a hidden previous
bar/outstanding choice cannot block save. Unpaid early UI has no refund/bar choice
or zero-valued refund/forfeiture clutter. Existing server accepts omitted choice
only for validated unpaid early cases and preserves replay/preview comparison,
revision, locks, permissions and SQL guards; no retry/overwrite of genuine conflict.

Authenticated fixture also confirmed pre-fix policy wrapper persisted old service
fee and wrong subtotal while allocation already held correct remaining gratuity.
Narrow migration20261126140000 patches only that existing function, original hash
4f38a4b71037c73ce338f0f9ebfb2f86. For future early/native-or-Corporate unpaid
amendments, synchronise saved subtotal/service fee and embedded values with current
allocation. Imported accounting layouts, paid balances, late forfeitures and
Buyouts retain existing semantics. Explicit SQL guard forbids unpaid refund/bar/
gratuity credit. No schema/grant changes, historical row updates or financial events.

**Why BUG39 checks missed these:** its fresh same-version policy/SQL fixtures
supplied explicit paid values and checked total/receipts/allocations, not missing
payment evidence, retained hidden UI choice or saved service-fee/subtotal columns.
No cross-release open-browser preview evidence was captured. Existing corrected
zero-paid calculation was not itself reproduced as faulty on today's fresh code.

Verification:85 targeted tests pass including unpaid/partial/full, exact5/7-day
boundaries, refund/bar/balance choices, BUG37 components, BUG38 NYE guards, BUG39
and Table Plan/payment-link regressions. TypeScript/targeted lint pass. Existing
authenticated fixture harness reused: actual modal/API/permissions plus cloned
SQL in rollback-only temp tables, original60->20 persists32400/paid0, subtotal
28800/servicefee3600 and metadata match, no refund/credit or allocation selection,
replay and reopen pass. Link32410 preserves existing10 checkout fee distinct from
booking32400;390/1280 no overflow,401/403. Wider patched SQL matrix in progress.
No real Production customer amendment, physical iPhone or issued invoice QA claimed.
All10 existing authenticated patched-SQL regression journeys subsequently passed:
outstanding allocation, native unpaid, BUG39 partial, full-paid bar, Corporate
partial, late Corporate, imported Corporate, capped excess, Standard increase and
NYE guarded increase. Exact Corporate fixture additionally rejects old64800 refund
preview without any mutation and checks replay. Existing context now includes
updated_at (no extra query): actual changed revisions receive clear reopen guidance
before financial preview comparison, while original SQL safeguards remain final.

Private snapshots/original definitions/results/screens: local-evidence/unpaid-
corporate-*. Include pending final BUG40 documentation d58e60d in release. Known
November12 ledger discrepancy untouched; apply only new hash-guarded migration,
never broad db push. Rollback scoped app commit plus saved original function,
not financial-history rewrites. Frontend2 untouched. Release evidence to follow.

**Verified release:**091cb647d2e5f13b5cabc5d2dff3184d4eca0f39 pushed Main, including
pending d58e60d documentation. Vercel dpl_9E6GuXecX3Sah7a6uyTwhGxXcoGe READY,
exact-SHA list and book.zingara.co.za live alias verified26Nov2026. Clean build
budgets pass raw1310739/1320000,gzip318578/320000,largest169236/170000; no budget
increased (initial gzip +13 bytes over BUG40). Live /admin,/book200; unauthenticated
reconciliation POST401. Actual authenticated Production customer action not claimed.

Applied and recorded only20261126140000 after READY with original-definition hash
and marker guards. Before/after hashes identical for all4 reference/group bookings,
their payments and tickets. Other checked basis/link/amendment/ticket functions
unchanged. Installed function definitions then exercised in exact authenticated
isolated modal fixture: stale64800 preview rejected409 with no mutation, stale
revision rejected409 with clearer guidance,60->20 saves with omitted allocation
choice, paid0,subtotal28800,servicefee3600,total/balance32400; replay/reopen pass.
No refund/bar credit/receipt created; payment link32410 preserves existing checkout
fee10. Same-customer count3/total guests300 and migration-ledger entry verified.

Operational exception remains OPEN, not silently marked resolved: the real PB
booking has already been repriced while guests stayed60. Do not advise a blind
retry against the changed32400 quote; a second proportional reduction would
incorrectly produce10800. Vanessa must reconcile the quote in existing authorised
controls before the count amendment. Actual booking/price correction was expressly
excluded, and was not performed. No conclusion that issued accounting documents
do/do not exist beyond reported evidence; check any documents before price repair.
The original unpaid workflow and released code are verified, not the unresolved
manual quote correction. Final records committed locally for next authorised release
per README; no redundant Markdown-only deployment.

Read AGENTS.md/CURRENT_TASK.md/README.md and the recent cancellation/gratuity,
retained-allocation and Production release records. Management explicitly
authorised prospective cancellation workflow/disclosure changes and release.
Subsequent clarification confirms that late Corporate cancelled ticket value
AND its prepaid gratuity are forfeited. Remaining guest gratuity stays allocated.
This supersedes the previous late-Corporate contractual uncertainty only; it
does not authorise retrospective changes, Buyout overrides or genuine refunds.

Baseline main/Production: 3bc0d6adf8daba7c151417decb04becbc92bafa6 /
dpl_J9uJuqnW9NkfHnUgvUu52bb5S9bu, READY.
Unrelated dirty Markdown/evidence preserved and excluded from the release.
Frontend 2.0 and its worktree/checkpoints were not touched.

## Prospective Behaviour

- Shared existing cancellation policy evaluator supplies five-day Standard and
  seven-day Corporate boundary calculations. Exact cutoff inclusive; SAST show
  start used. Atomic database checks recompute money and current boundary before
  saving and compare the displayed preview. Opening a form does not freeze time.
- Late Standard reductions forfeit up to R550 per cancelled guest from the ticket
  value. Late Corporate reductions forfeit cancelled tickets plus proportionate
  prepaid gratuity. Remaining gratuity retains its recorded booking-specific
  proportional basis, with exact-cent residuals; no new global gratuity charge.
- Eligible non-forfeited PAID ticket value can be explicitly allocated to the
  existing bar-transfer purpose or held for the existing authorised refund
  process. Cancelled gratuity is never automatically transferred to bar.
- Before the Corporate cutoff, eligible cancelled gratuity is held for refund
  processing, not declared contractually unresolved. Historical Standard prepaid
  gratuity whose treatment remains unconfirmed is held separately for review.
- Confirmed native deposit-only cases require exactly R550 per original guest,
  persisted R550 deposit basis, ordinary native source, no gratuity/add-ons and
  a valid remaining obligation. Unpaid cancelled ticket value is removed from
  the obligation, never converted into cash/bar/refund credit. Paid receipts stay
  unchanged; outstanding is recalculated against the revised retained total.
- Fully paid native and manual-invoice imported component bases are supported.
  Existing allocations, mixed-zone pricing, unverified Corporate quote components,
  native priced add-on combinations and other ambiguous partial-payment histories
  fail closed with actionable Accounts guidance instead of invented allocations.
- Buyouts are detected using their booking identity/commercial model and retain
  their existing fixed-package guest-count workflow. Generic whole-cancellation
  tools do not apply 5/7-day policy to Buyouts or existing allocated histories;
  these require the agreed contractual/Accounts review path.
- Financial totals/receipts for fully paid reductions are retained and explicitly
  partitioned into remaining tickets/gratuity, existing bar/other value, forfeiture
  and any refund/review reserve. A reserve is NOT an executed refund. Settling it
  remains a separately authorised financial operation, not part of this release.

## Server Integrity And Reporting

- New function-only migration adds service-role-only basis and atomic policy
  reduction functions. It delegates existing operational reductions to the
  established atomic functions, preserving their capacity/table/zone/ticket rules.
  Staff permission/venue, active competing edit locks, row/revision checks,
  fresh boundary checks and operation retry identity are validated.
- Superseded all-gratuity transfer RPC now rejects old callers. Obsolete client
  calculator removed. General booking PATCH cannot bypass reduction review or
  rewrite existing allocation metadata. HTTP replay returns the original committed
  result without sending another Wallet update.
- New allocation records preserve immutable legacy receipt evidence. Further
  total-only financial edits/increases, generic whole cancellation/full-provider
  refunds and aggregate accounting prefills are guarded where they would erase
  component obligations, refund forfeitures or misclassify them as ticket sales.
  No signed exception is silently overridden; ambiguous cases remain review-only.
- Admin summaries, Table Plan K/L notes, current allocated gratuity/bar columns
  and Function Brief financials use the allocation. Retained forfeiture/review
  receipts are not double-counted as new ticket sales or additional gratuity.
  Existing Table Plan columns/formulas and secondary-table clearing retained.
- Function Briefs also correctly read historical valueAllocation without changing
  it. Original collection evidence is distinguished from current allocation.
  Historical cash-receipt reports remain historical receipt evidence, not a new
  entitlement calculation. Existing issued accounting documents are untouched.
- Public Booking & Cancellation Policy and relevant general Terms now explain
  deadlines, reductions, Corporate gratuity, no bar credit for forfeiture and
  separate Buyout/agreed terms. Existing unaffected language retained. Reused
  compact notice component appears before ordinary, Corporate and payment-link
  checkout actions. No new dependency or customer communication added.

## Verification

- 117 targeted tests pass across new policy, existing cancellation boundaries,
  reconciliation, Corporate guest changes, Table Plan financials and Function
  Brief/PDF helpers. Includes exact cutoffs, Standard deposits, native/imported
  allocation parity, no credit from unpaid values, gratuity preservation/
  forfeiture, accounting guards and public payment placement.
- 17 isolated SQL fixture cases passed. These use pg_temp tables and functions
  in a transaction ending ROLLBACK, not real bookings. Checked matching previews,
  unchanged receipts, recalculated deposit balances, permission/revision failures,
  active competing and expired locks, altered previews, failed-save rollback and
  successful same-operation retry. Existing underlying operational functions were
  stubbed only in these temp fixtures; their guards have existing regression tests.
- Test evidence: local-evidence/verify-cancellation-policy-db.mjs and
  local-evidence/cancellation-test-loader.mjs (local only).
- TypeScript passed. New/changed focused modules lint clean. Larger legacy lint
  baselines unchanged: Admin 2 errors/59 warnings; Book 10/15; Corporate Payment
  1/0. Existing unrelated warnings were not refactored.
- Local optimised build blocked by the previously recorded Turbopack CSS worker
  port-binding restriction, even with elevated execution. No false local-build
  success claimed. Git-triggered Vercel build and Admin budget must pass before
  reporting completion.
- No real booking/cancellation/refund/payment, ticket scan or customer message
  used for QA. No physical-iPhone verification claimed.

## Migration And Rollback Safety

Migration: 20261123150000_guest_reduction_cancellation_policy.sql. No tables,
columns, backfill or historical financial changes. Original function definition
and protected DP-YB9HPC / DP-FNZGQC booking hashes saved in generated
local-evidence/cancellation-release-before.json.

Migration dry run reports an unrelated existing remote-history mismatch for
20261112100000_p0_booking_payment_link_integrity.sql. Do NOT replay/include-all
or repair that unrelated item. Apply only this reviewed migration transactionally
and record only its version through the established migration repair mechanism.
Code rollback is the preceding release; database rollback restores the saved
original function and removes the two newly introduced functions if required,
without rewriting any booking. Restoring the old transfer policy would require
management consideration; do not silently resurrect the unsafe behaviour.

## Remaining Boundaries

Standard historical prepaid-gratuity exceptions and ambiguous existing contracts/
payments require authorised review. Existing eligible refunds still require
authorised settlement through the appropriate accounting/payment process. The
release does not introduce an automatic partial PayFast refund or a new pricing
engine, and does not reclassify settled financial history. DP-YB9HPC and DP-FNZGQC
must remain unchanged. Production verification must be non-mutating.

## Completed Production Release

- Commit **a347b1f9775613c20d893f15b634651014c313af** pushed to main through the
  existing Git-triggered release. Only 32 scoped source/test/migration/new-task
  record files committed; pre-existing Markdown changes and evidence excluded.
- Reviewed function-only migration applied in one transaction, without a data
  backfill or real booking mutation. Only migration version **20261123150000**
  was marked applied. The unrelated older history discrepancy was not changed.
- Vercel Production **dpl_DgGs3t4zMnooYU2LzRuEpvHjw1xd** is **READY** and aliased
  to **book.zingara.co.za**. Deployment URL:
  https://zingara-booking-platform-hv6w41bl0-kaden-damons-projects.vercel.app
- Cloud build compiled in 5.7s and completed in 52s, including TypeScript and
  the existing Admin performance budget. Raw **1,306,308 / 1,320,000** bytes;
  gzip **316,981 / 320,000**; largest gzip chunk **168,649 / 170,000**.
- Live cancellation policy, general Terms and Admin return HTTP 200. Verified
  five/seven-day wording, late Corporate prepaid-gratuity forfeiture, no refund/
  bar conversion of forfeiture and separate Buyout terms in the served policy.
  Anonymous reconciliation/refund POSTs return 401 before business actions.
- Installed basis/atomic/legacy-rejection functions deny anonymous execution.
  Definition hashes: basis `9cf7f5c641f61aac37511d4607c3d90c`; atomic reduction
  `694183f1e8a35b3201fddcf11e395aa0`; superseded RPC
  `af5b01ce3dc2a13a524c3c7d894d3271`.
- Exact protected booking hashes match before/after: DP-YB9HPC
  `f5ec8f28aff9dafaa21d868387a1ab4c`; DP-FNZGQC
  `5fe54aee06695ed679a813ffea73f2c8`. Neither record was amended.
- Generated private evidence remains local under `local-evidence/`:
  cancellation-release-before.json, cancellation-release-db-verification.json,
  cancellation-production-deployment.json, cancellation-production-build.log,
  cancellation-production-http-verification.json. Existing checkpoints preserved.
- No authenticated real Production reduction/refund or physical iPhone test was
  performed. Financial mutation correctness was verified with isolated temporary
  fixtures and regression tests, not by changing live customer bookings.
- Completion evidence appended locally; no second deployment was triggered merely
  to publish Markdown status. CURRENT_TASK and unrelated local records preserved.
# BUG-000037 — 24 November 2026

Release: b0d6576ed77e8d5ec31ff3a7ede8d9e1a4afa6fd pushed to main. Vercel
dpl_F39UNymuj13ZRgrhpNJGPWubkh8W READY, exact SHA and Production alias verified
24 November 12:38 SAST. Live /admin 200; unauthenticated reconciliation GET
401. No signed-in amendment attempted. TypeScript, focused ESLint and diff
checks pass. Release proof: local-evidence/bug37-production-release.json.
Only guestReductionServer.ts and its new test committed; all unrelated work
preserved. Documentation remains local alongside existing uncommitted records.
Post-release read-only booking hash remains fe2499744ab61c60208a607cf50ba88f:
12 guests, R19,440 total/paid, R0 outstanding; no booking changes.

- Read-only Production diagnosis: ZNG-XSUC8A is Corporate/corporate-direct,
  12 guests on 2 December 17:00 JHB, subtotal/total/paid R19,440, service fee R0.
  Stored booking hash: fe2499744ab61c60208a607cf50ba88f.
- No legacy invoice evidence; no Corporate request linked by database field or
  found by metadata request ID. Operational notes say tickets R14,960, prepaid
  bar R2,440, gratuity R2,040. These sum to total but are not verified component
  evidence. Do not turn notes into accounting authority or infer a split.
- The guard introduced in a347b1f9 is correctly protecting an ambiguous bundled
  invoice. A simple deletion would allow R19,430 ticket allocation plus an
  assumed R10 fee, contrary to recorded notes. No safe unlock established.
- Presentation-only correction in guestReductionServer translates the old
  quote/component error into an Accounts instruction naming ticket, gratuity
  and prepaid bar amounts. Preview and save share this existing loader. All
  other bases, RPC errors, request counts and monetary values preserved.
- Sixteen tests pass: three new loader tests and thirteen existing cancellation
  regressions including exact seven-day cutoff, late Corporate forfeiture,
  retained gratuity, eligible bar transfers, totals, reporting and server guards.
- Booking unchanged. No migration or financial mutation. Frontend 2.0 untouched.
- Resolution note: cause identified; clearer recovery guidance released pending
  release evidence below. BUG-000037 is NOT financially resolved: Accounts must
  verify the invoice components before a safe allocation can be authorised.

## BUG-000037 Actual Workflow Correction — Authorised Follow-Up

The message-only release above did not meet acceptance. User explicitly
authorised Sales to confirm the breakdown inline; no Accounts/developer handoff
is now required to perform an eligible guest reduction and ticket-value transfer.

- Existing Edit Guest Count now conditionally shows four blank money inputs
  (tickets, prepaid ticket gratuity, prepaid bar, other/fees), invoice reference
  and explicit reviewed confirmation. Edits reset confirmation. No default R10
  fee or gratuity reverse-calculation is used for this confirmed basis.
- Client/API/database require finite, nonnegative exact-cent components,
  positive ticket value and exact reconciliation to the stored booking total.
  Database retains priced add-ons and resolves ONLY the missing Corporate split
  guard. Existing permission, venue, paid-state, lifecycle, refund, Buyout,
  mixed-price, lock, revision and idempotency guards remain unchanged.
- Uses existing preview/request/RPC; no extra database query, API request,
  dependency or schema column. Function-only migration 20261124130000 patches
  the existing atomic function at checked markers, failing closed if unexpected.
- Server recomputes seven-day eligibility and all allocation figures. Late
  Corporate ticket/gratuity forfeiture remains; remaining gratuity is preserved.
  Before cutoff only eligible ticket value may become bar credit; eligible
  cancelled gratuity follows the existing refund process, never bar credit.
- Reviewed component/reference evidence is saved with actor/time in the existing
  allocation and audit only when the actual amendment succeeds. Original totals,
  receipts, payment rows and historical invoice evidence remain untouched.
- Twenty focused tests pass; 24 session-temporary SQL cases pass, including Sales
  permission fixture, early transfer, late forfeiture, invalid/mismatched money,
  stale saves, locks, existing refunds, atomic rollback and idempotent retry.
  Existing delegate is stubbed only in temporary fixtures: no real booking saved.
- Actual modal isolated Chromium checks 390/1280px pass, including capture of
  submitted preview, validation, reset confirmation and no horizontal overflow.
  No physical iPhone or signed-in Production mutation claimed. TypeScript,
  focused ESLint and optimised Webpack build pass.
- Function migration applied and only version 20261124130000 recorded. Prior
  function hash 694183f1e8a35b3201fddcf11e395aa0; installed hash
  1468184d88e435b54b9de7d1b9cee4e0. Protected booking hash remains
  fe2499744ab61c60208a607cf50ba88f. No booking or financial changes.
- Rollback definition: local-evidence/bug37-component-function-rollback.json.
  Temporary SQL/results and UI screenshots retained under local-evidence/bug37*.
- Commit b1cead69e6d0052b4e2dd6ddb13f4e455b7aecb0 pushed to main, seven scoped
  code/migration/test files only; unrelated Markdown and evidence not committed.
  Frontend 2.0 and all prior checkpoints remain untouched.
- Production dpl_9T3xxd8Nic2syNYx8kJDb1Maci57 READY, exact commit and live alias
  verified at 12:52 SAST. /admin 200; new controls found in live lazy-loaded
  /_next/static/immutable/chunks/3at4zlgeoc2ro.js. Unauthenticated reconciliation
  GET remains 401. Initial immediate asset scan missed the newly promoted lazy
  asset; final focused check confirms the released controls, not just READY.
- Read-only permission check confirms Michael's existing role is Super Admin
  with bookings:reconcile. Existing authorisation unchanged, no staff edits.
  Live mutation was intentionally not performed. Real delegated seating/ticket
  behaviour relies on unchanged established atomic workflow; isolated SQL tests
  verify its guarded invocation and allocation, not a real customer amendment.
- Release evidence: local-evidence/bug37-components-production-release.json and
  local-evidence/bug37-component-production-db-verification.json.
- Final resolution note: BUG-000037's operational block is removed through a
  validated self-service invoice confirmation in Edit Guest Count. Authorised
  staff can reduce guests and transfer eligible ticket value to bar without
  Accounts/developer intervention. Seven-day forfeiture and remaining gratuity
  rules remain. Michael's booking was not amended; no retrospective adjustments.

## BUG-000037 Reuse And Duplication Review — 24 November 2026

Compared a347b1f9^ (before cancellation update) to b1cead69, using actual Git
source, not only historical notes. No parallel financial workflow requiring
consolidation was found; no application changes or new deployment necessary.

| Existing path | Before policy update | b1cead69 / review conclusion |
| --- | --- | --- |
| Corporate Edit Guest Count | Fixed-total atomic guest-count change; no financial split entry | Same form/endpoint and atomic delegate, now wrapped by cancellation allocation safeguards |
| Retained Value Allocation | Read manual_invoice evidence, transfer released tickets AND all original gratuity | Existing policy preview permits eligible ticket credit only; preserving the old calculation would violate policy |
| Imported Invoice Evidence inputs | Financial correction for imported COMP with no evidence; ticket + gratuity must equal total | Not applicable to native paid Corporate bundles or separate prepaid bar; not an interchangeable component workflow |
| Imported Corporate enquiry reconciliation | Reconciles imported enquiry evidence before conversion | Not an amendment workflow for an existing native paid booking |
| Confirm invoice breakdown | Absent in original guest-count form | Conditional missing-basis extension within same form; no extra API/query, no invented amounts, source/actor audited |

The new field panel is not shown when the existing component basis is known.
Financial input concepts overlap, but there is no second applicable operational
control for Michael's booking to consolidate. Client/API/SQL validation serves
different trust boundaries; the authoritative financial policy remains unchanged.
The preceding task explicitly authorised staff-confirmed breakdown entry.

Verification reused, not rerun: 20 targeted tests, 24 temporary SQL cases,
390/1280px actual modal checks, installed function hash, live new asset and
Michael-role reconciliation permission. Eligible 12-to-11 fixture preserved
R19,440 paid, moved R1,246.67 eligible tickets to bar, retained R1,870 gratuity
and separately held R170 eligible gratuity for the existing refund process.
Those inputs were test evidence, not automatically approved live invoice values.
Michael can proceed through Edit Guest Count after checking the source invoice;
the seven-day deadline is 25 November 2026 at 17:00 SAST for this performance.
No actual live amendment made or authenticated end-to-end save claimed.

Permanent mandatory doctrine recorded in AGENTS.md and .codex/README.md; current
task updated. Documentation-only changes remain local alongside existing records.
No code/database changes, new release, repeated audit or Frontend 2.0 access.

## BUG-000039 — Ordinary Outstanding Balances — 26 November 2026

Status: released / READY; installed functional correction verified.

Original issue9007e76c-6d93-45ad-ac67-cc02406345e3 (Rasmus) explicitly reports
the Accounts block for deposits and other balances. Privately inspected attached
Guest Count.JPG (attachment5c2b7019-010f-4858-81fe-0608b7fc47ea): ZNG-AMP82L,
15->14 guests, Royal Balcony800. Read-only booking evidence: native admin Standard,
1 December17:00, totalR21094, paidR8250, balanceR12844, service feeR2344, no add-ons,
one deposit-paid receiptR8250. No booking/customer/payment/seat changes authorised.

Confirmed regression: November23 booking_guest_reduction_basis rejects non-fully-
paid bookings except exact native R550-per-guest deposits with zero service fee,
zero add-ons and explicit provenance. This ordinary deposit misses that exception
because of its recorded service fee. Prior atomic guest-count delegates have no
such blanket paid-status requirement; the new cancellation wrapper introduced it.
Do not remove the block alone: its original preview otherwise treats all released
ticket/gratuity obligations as paid money, inventing refund/bar entitlements.

Change contract: reuse GuestCountReconciliationModal, existing reconciliation API,
guestReductionPolicy.ts, existing two policy SQL functions and unchanged native/
Corporate delegates. Validate saved paid/balance/status consistency, not a blanket
fully-paid gate. Net non-forfeited released tickets against outstanding obligations
first, then cancelled unpaid gratuity. Only genuine remaining released paid value
enters the existing refund-review/bar workflow. Preserve exact previously supported
deposit allocation. Full-paid results and five/seven-day deadlines unchanged;
late Corporate tickets remain forfeited, associated prepaid gratuity forfeited,
remaining gratuity retained. Standard late applicable deposit remains forfeited.
No automatic refund, new receipt, fee invention or retrospective adjustment.

Before-cutoff reported example safely previews R19688.40 total, R8250 paid,
R11438.40 outstanding, no released paid refund/bar or Accounts requirement.
Saved historical service fee is not rewritten. Retained component allocation
continues existing reporting semantics; an optional paid-gratuity field prevents
unpaid remaining gratuity being labelled collected on Table Plans/Function Briefs.
Legacy allocations fall back to prior reporting. Final payment status/metadata
reflect balance; active payment links revoked only on changed obligation, reusing
the established payment-link integrity behaviour. No normal-screen extra requests.

All existing Buyout/contractual, previous-allocation, mixed-zone, priced-add-on,
refund and malformed-financial guards remain. BUG37's audited Corporate component
confirmation stays inside the original flow; no new controls. BUG38 ticket hook,
full-payment guard, ticket identities and seating/amendment delegates untouched.

Verification:90 targeted tests passed (42 policy/partial/server/BUG38 plus48
component/financial/reporting/added-guest checks), TypeScript and changed-file
ESLint passed.19 temporary SQL scenarios cover Standard/Corporate x unpaid/
deposit/partial/full x before/after cutoff, plus reported booking values. Actual
installed native/Corporate delegates executed against session-temporary tables;
permission/version/lock/tampered preview/refund/inconsistent balance guards,
atomic failure, successful reductions, replay and stale-link invalidation checked.
Table-fit/capacity helpers isolated as in prior tests; no actual admission, payment,
seating change or authenticated customer-booking amendment is claimed.

Migration20261126110000 patches two existing functions with verified installed
hash checks. No schema columns/tables, grants, historical rows or unrelated ledger
repair. Originals and private rollback/test evidence: local-evidence/bug39-*.
Known November12 migration-ledger discrepancy remains isolated; never db push.
Remote Main/live before release65a5d15 /dpl_9kJxC18dVWEejT7tCZ1R1NzmjvEn READY.
Pending documentation2e46ffc and b7424f1 explicitly included in this release.

### Verified Release And Close-Out

- Commit bfce278173bac1544d33077c8d9df34bfda3d6f1 pushed Main, including both
  pending documentation commits. Vercel dpl_Bni5qzeJ2UkLEA4nF5aunLEpPWcU READY;
  exact-SHA deployment and actual book.zingara.co.za alias resolve to same ID.
- Migration20261126110000 applied/recorded individually after the matching
  application became READY; no unrelated migration or ledger repair. Installed
  function definitions retested through19 temporary scenarios, including partial
  Corporate invoice confirmation before/after cutoff. No real customer mutation.
- Before/after row hashes identical for ZNG-AMP82L, ZNG-XSUC8A and ZNG-86Q76S:
  bookings, payments and tickets unchanged. Existing amendment delegates, ticket
  hook and full-payment issuance guard hashes unchanged. No permission changes.
  Actual ZNG-AMP82L basis now returns blockedReason:null, same original amounts.
- Clean Vercel build passes unchanged budgets: raw1309519/1320000,
  gzip318234/320000, largest gzip169055/170000. Added shared preview arithmetic
  changes gzip by69 bytes; no new dependencies, normal requests or data loads.
- Live /admin and /book HTTP200; unauthenticated reconciliation POST401.
  Actual installed SQL fixtures establish functional behaviour, not assets alone.
  No authenticated live customer amendment or physical device test performed.
- BUG39 completed with explicit System maintenance audit (not impersonated staff),
  no email sent. Resolution: "Guest reductions were blocked when a booking still
  had a balance to pay. This is fixed, while cancellation and payment rules still
  apply. Reopen the booking and try again."
- Rasmus may reopen/review and retry the ordinary reduction. Actual refunds,
  inconsistent saved financial amounts, missing invoice evidence, Buyout contracts
  and previous allocations retain their genuine existing review/permission guards.
  No retrospective financial correction, real booking change or Frontend2.0 access.
- Private release/snapshot/installed-test evidence: local-evidence/bug39-*.
  Rollback requires coordinated application/two-function restoration from the
  preserved originals, never rewriting customer rows. Final verification records
  committed locally and retained for next authorised release under README's
  no-redundant-documentation-deployment rule.

## Allocate Towards Outstanding Balance — 26 November 2026

Status: released / READY; installed authenticated fixture workflow verified.
Authority: current user request, Fatima approval25November. No new phase.

BUG39 prerequisite freshly verified: live bfce278 READY at
dpl_Bni5qzeJ2UkLEA4nF5aunLEpPWcU; original issue completed; ZNG-AMP82L basis
unblocked, same15 guests/R21094/R8250/R12844. Reused existing release evidence.

Existing paths: BookingReconciliationModal GuestCountReconciliationModal;
AdminDashboard saveGuestCountReconciliation; reconciliation API GET/POST;
guestReductionPolicy preview; reconcile_booking_guest_reduction_policy_atomic;
unchanged native/Corporate delegates, ticket triggers and payment-link creation.
Specific gap: refund/bar destinations exist but cannot apply a reserved eligible
paid deposit to remaining outstanding tickets. Extend their dropdown/enum only.

Eligibility: existing Standard5/Corporate7-day full-refund boundary (inclusive
exact cutoff), eligible paid ticket value >0 and remaining outstanding >0.
Reject otherwise in shared preview/API and authoritative SQL, including stale
cutoff/altered previews. Cap allocation at balance; excess remains refund review.
Never allocate forfeiture or invent receipts. Reduce retained refund reserve and
matching obligation, increase ticket paid allocation, preserve immutable payments.
Existing metadata/payment status/revocation and fee-aware outstanding-link function
reconcile current amounts; no extra normal data requests, dependencies or schema.
Existing pre-refund netting/verified deposits from BUG39 retained, not duplicated.
Buyout contractual flow and Corporate gratuity confirmation/forfeiture unchanged.

Reference, read-only: ZNG-6F3BT2 already12->9 on25Nov13:12 SAST, original total
R17280/paidR6600; current retained totalR14612.50/outstandingR8012.50. Saved allocation
remaining ticketsR12952.50, ticket paidR4950, refundable reserveR1650, otherR10.
Applying reservedR1650 to remaining tickets in a representative fixture gives
ticket paidR6600/ticket balanceR6352.50, overall totalR12962.50/balanceR6362.50.
The R10 difference is an existing saved charge, not a new transaction. User
explicitly confirmed "Preserve R10 and release" after disclosure. Never remove
the charge to force the ticket-only amount into the overall balance. Actual
booking, prior amendment, payment and refund evidence remain unchanged; no
retrospective conversion or bypass of the existing previous-allocation guard.

Checks:124 targeted tests passed, including BUG37/38/39, financial reports,
ticket identity, payment links and new cap/cutoff rules. TypeScript/targeted lint
passed. Defensive optional stored-allocation validation and final ticket-paid cap
checks pass. No full-suite/baseline lint cleanliness claim.

Complete authenticated fixture browser flow passed: sign in to isolated authority,
open via actual reconciliation GET, edit12->9 in actual modal, choose new option,
save through actual POST and SQL, close/reopen, verify persisted financial state,
create current link via actual payment-link POST and view via GET. R6362.50 link,
nine valid canonical tickets/unchanged QRs, same table, one unchangedR6600 receipt,
revoked old links, no extra payments. Unauthenticated401; restricted staff GET/POST
and link creation403.390/1280px no horizontal overflow. Screenshots and results
private: local-evidence/balance-allocation-*. No physical iPhone verification.

Fixture integrity boundary: actual serverAdmin auth/role/undertaking/permission
logic and application handlers, with a local HMAC-signed fixture authority and
fixture Supabase adapter (not a real Production identity). Actual installed SQL
and real seating compatibility, ticket population/reduction/NYE payment guards,
and payment-link functions execute only against pg_temp table copies followed by
ROLLBACK. Test-only state snapshots persist locally for subsequent reopen requests.
No real customer booking, financial transaction, seating mutation, Wallet push,
email or PayFast call. Outbound browser requests limited to localhost. Approved
Royal Balcony zone limit used in fixture capacity helper; aggregate Production
capacity triggers are unchanged and prior verified evidence reused, not re-audited.

Migration20261126120000 fail-closed patches one existing function only. No new
table/column/grant or ledger repair. Original definition and rollback-only SQL
fixtures retained privately in local-evidence/balance-*. Pending142cefc included
in the forthcoming authorised release; do not release until functional matrix
and essential checks finish successfully.

### Completed Functional And Regression Matrix

| Scenario | Result / evidence |
| --- | --- |
| Authenticated open/edit/select/save/close/reopen | PASSED: actual modal, server auth/permission logic, GET/POST and cloned atomic SQL; isolated authority/database boundary above |
| Unpaid bookings | PASSED: authenticated reduction/reopen, unchanged receipts, no fictitious paid allocation |
| Verified deposit-paid bookings | PASSED: new option allocatesR1650, retainsR6600 receipts,9 tickets, same table |
| Partially paid bookings | PASSED: native BUG39 and Corporate authenticated reductions/reopens |
| Fully paid bookings | PASSED: existing bar transfer; new balance option rejected without outstanding |
| Standard/Corporate reductions and increases | PASSED: authenticated native and Corporate increases, early/late/imported reductions and reopen; Corporate fixed totalR19440 preserved,13 valid tickets |
| Before/inside/exact5/7-day cutoff | PASSED: unit boundaries plus actual SQL frozen-clock exact boundaries; late direct balance allocation rejected atomically |
| Refund/bar/balance destinations | PASSED: existing refund reserves/bar transfer preserved; actual authenticated new-option journey |
| Excess funds | PASSED: allocation capsR460, R1190 stays refundable; paid tickets capR5400 plusR10 fee/R1190 reserve reconcilesR6600 receipt |
| Gratuity/forfeitures | PASSED: authenticated late Corporate; remaining gratuity retained, cancelled prepaid gratuity/tickets forfeited; no new balance allocation of forfeiture |
| NYE/full-payment safeguards | PASSED: authenticated3->5 saves additionalR3880 debt, original3 tickets retained; isolated settlement yields exactly5 original-identity-safe tickets, repeated settlement no duplicates |
| Historical imported bookings | PASSED: authenticated imported Corporate reduction/bar transfer using original manual-invoice evidence |
| Seating/ticket quantities | PASSED: actual fit/reduction/population functions; same table where compatible; physical booth below actual6 minimum moves unassigned/Assignment Queue with5 valid tickets, no splitting |
| Revised links/outstanding | PASSED: old links revoked; actual fee-aware create/lookup routes and SQL persist/viewR6362.50; no send/provider initiation |
| Authorised/unauthorised | PASSED: authenticated fixture role;401 no session,403 restricted GET/POST/link; direct SQL unauthorised identity rejected |
| Tampered amount/atomic failure | PASSED: altered allocation rejected; temporary booking/payment/ticket state unchanged on rejection |
| BUG37/38/39 | PASSED: focused component confirmation, NYE ticket timing and partial-payment suites; actual authenticated BUG39/NYE/imported Corporate journeys; prior BUG37 temporary confirmation evidence reused |
| Mobile/desktop | PASSED: Chromium390/1280 screenshots and no overflow; actual modal scroll; physical iPhone UNVERIFIED |
| Real Production staff save/customer payment | UNVERIFIED / intentionally not executed: destructive/financial tests isolated; no real booking, receipt, ticket or communication changes |

Eleven complete authenticated fixture journeys and eight additional SQL guard/cutoff/
queue cases passed. Final cap/fee edge independently tested after arithmetic cap
refinement; unaffected matrix not repeated. All requested operational branches
are verified through appropriate fixture/unit layers; no merely asset/build-only
completion claim. Private results: balance-allocation-workflow-results.json,
balance-allocation-server-guard-results.json, screenshots and fixture scripts.

### Verified Production Release

- Commit6203a65d5adfb8c17ef6c93bad7fb14974770bbc pushed Main, including pending
  BUG39 documentation142cefc. Vercel dpl_A2LFVitMPTwUiHvNAe28srNAyf2A READY;
  exact-SHA deployment list and actual book.zingara.co.za alias match this release.
- Migration20261126120000 applied/recorded individually after matching application
  READY. Known November12 ledger discrepancy untouched. Only the existing policy
  function changed among protected functions; original basis, native/Corporate
  delegates, ticket hooks/guard and both payment-link functions retain their hashes.
- Before/after exact row hashes identical for ZNG-6F3BT2, ZNG-AMP82L, ZNG-XSUC8A
  and ZNG-86Q76S: bookings, payments, tickets and assigned table rows unchanged.
  No refund, repricing, reference allocation conversion or customer communication.
- Actual installed SQL repeated in the authenticated local fixture smoke: actual
  modal -> actual server auth/GET/POST -> save -> close/reopen -> actual current-link
  create/lookup. Nine valid tickets, original receiptR6600/table retained, old links
  revoked, new linkR6362.50;401 unauthenticated/403 restricted staff. This is safe
  installed-function evidence, not a genuine Production staff/customer amendment.
- All requested fixture/calculation/security branches PASSED; no remaining failed
  check or operational block identified. Real Production staff mutation, provider
  payment initiation, external Wallet delivery and physical iPhone remain UNVERIFIED
  intentionally, not represented as passed. Corporate fixture Wallet notification
  lacked external configuration and was safely caught; no real delivery attempted.
- Clean Vercel build budgets pass unchanged thresholds: raw1310041/1320000,
  gzip318384/320000, largest gzip169055/170000. Versus BUG39 baseline only150 gzip
  bytes added; no new normal-screen queries, requests, dependencies or architecture.
- Live /admin and /book HTTP200; unauthenticated reconciliation POST401. Private
  evidence: balance-allocation-live-release.json, installed-verification.json,
  installed-functions.json and installed-workflow-results.json. Original function
  rollback checkpoint remains balance-allocation-original-functions.json; rollback
  must coordinate application/function versions, never rewind business records.
- Staff: Booking Details -> Edit Guest Count -> eligible reduced count ->
  Eligible ticket value only -> Allocate towards outstanding balance -> confirm.
  Choice shown only when funds/balance/cutoff permit. Existing prior allocations
  remain protected; ZNG-6F3BT2 was NOT retrospectively modified. Approved preserved
  fee distinction remains ticketR6352.50 versus overallR6362.50 if applied.
- Final verification records committed locally for next authorised release under
  the existing no-redundant-documentation-deployment rule. Frontend2.0 untouched.
# 4 December 2026 - ZNG-URCCF4 Authorised Commercial Amendment

User authorises Vanessa's30->23 guest amendment,all seven tickets transferred to
bar without penalties,total55000preserved. Existing Corporate booking
98d76863-ae6e-4afe-b075-71724aba0b8b,JHB12December17:00,PrivateBooths.
Creation audit proves ticket43200(30x1440),gratuity5400. Vanessa14November
financial-reconciliation audit records paid55000,ten wines5x248+5x258=2530,
and remaining3870bar. No payment/legacy rows;do not fabricate tender evidence.

Unitemised existing preview includeddrinks in ticket basis. Reused installed
financial component editor transaction and policy reduction with exact approved
components,temporary scopedowner wrapper/context,verifiedownerbinding/revision,
locks,sums,receipt/QR and compatibletable guards. No persistentfunction,role,
permission or capacity change. Allchanges one transaction;rollback verified first.
Cancelledgratuity retained for refundreview,not refunded/forfeited/transferred.

Final Production:23guests,33120tickets,4140showgratuity,13950barcredit
(3870existing+10080seven tickets),2530preorderedwine,1260refund-reviewreserve.
Total/paid55000,due0,no penalties. Twenty-three valid tickets;existingidentities
retained,seven surplus voided. Tables16,21+22,23+24 unchanged;combinedcapacity30,
minimum20. No new booking,payment,refund or customercommunication. Existing paid
but pending_payment lifecycle retained outside requested commercial scope.
The current reduction is before5December17:00 cutoff,so no policy bypass needed.
Six October cancellations are Vanessa's reported history,not backdated evidence.

Authenticated Booking Details reopened23/55000/55000/0;Timelineverifiedautomatic
actor/time/reason/before-after. FunctionBrief updated through existingcontrols:
guestcount23,currenttables/paid/due,originalwine instructions,newbar and separate
gratuityreserve. Unconfirmed dietary/operational fields leftunknown.
Actual TablePlan downloaded via existing Reports->OperationsReports,JHB12Dec17:00:
rows19/24/25/26/27 total23;K/L19payment/allocation, X19gratuity4140,Y19bar13950,
AB19basepaid36910,AC19due0;36910+4140+13950=55000. Secondarytable rows have no
duplicatefinancialsummary. Original formulas/formatting untouched. Download:
/Users/kadendamon/Downloads/Zingara_Table_Plan_JHB_2026-12-12.xlsx.
Private rollback/apply evidence and originalsnapshot:local-evidence/urccf4-*.
No application changes,deployment or Frontend2 interaction. Scoped records only;
unrelated existing financial investigations and changes preserved.

## 8 December 2026 - Julie Payne Allocation Correction And Prevention

Authority: Kaden's exact ZNG-YHKK2C allocation and platform-wide same-defect
correction instruction. Reused existing component editor, reconciliation API,
atomic financial amendment, Timeline and saved-allocation readers. All ten named
Box Office identities retain existing direct-save authority; no new role grants,
refund permissions, mandatory reasons, commercial acknowledgements or approvals.

### Confirmed Chronology

-26October19:08:35SAST: Lisa created20 tickets at1360, ticket27200,
 gratuity3400,total30600, invoice/EFT, no recorded booking fee.
-5November12:35:31 and17November12:02:23SAST: attendance20->17->16
 through fixed-total Corporate workflow, total/components unchanged.
 This function originates in6b1627e (14October12:16:28SAST). Fixed total itself
 is not evidence of an error; preserve legitimate agreed commercial arrangements.
-8December14:01:15SAST: genuine24480 manual EFT, INV-1760, payment
 b596ac22-4e03-458a-b968-3a45a5b8ca7f/evidence
 0a9977bd-bd7d-47c9-90e8-c7247c0d7caf, recorded by Lisa.
-14:17-14:23SAST operational notes already say16 paid/15 attending,
 remaining gratuity2550 and cancelled ticket1360/gratuity170.
-14:23:54SAST: reduction16->15 reused stale27200/3400 components and
 subtracted inferred10. Prorating27190 over16 produced1699.37 forfeiture;
3400*15/16=3187.50 remaining gratuity. Outstanding6120 caused cancelled
 gratuity212.50 to be released as unpaid, not forfeited. The blanket SQL fee
 fallback originated in a347b1f (23November16:31:10SAST). Calculation followed
 wrong inputs; cancellation eligibility/rules are not changed by this correction.
-14:42:42SAST: Lisa set total24480; existing total-only edit changed ticket
 component by the total delta while retaining incorrect gratuity/forfeiture/fee.
 No evidence this was an unauthorised staff action; recurring defect is inherited
 component provenance, not loss of Lisa's already-verified operational authority.
-15:08:56SAST: authorised owner-session UI component amendment saved/reopened:
15 guests,tickets20400,gratuity2550,ticket forfeiture1360,gratuity forfeiture170,
 other/fee0,total/paid24480,due0. Payment row/evidence unchanged; ticket and table
 identities retained. No refund, credit, bar transfer or new payment.

### Both-Venue Audit And Corrections

Read-only signature screening covered10327 bookings:4526CapeTown/5801Johannesburg.
Detailed existing audit evidence reviewed for57 saved policy allocations and88
bookings with earlier fixed-total attendance reductions (overlapping cohorts).
Ten additional exact-replay EFT fee corrections saved through the existing atomic
workflow; original commercial totals, paid aggregates and balances unchanged:
ZNG-8PDRLW, ZNG-PDZD9P, ZNG-E7N6CQ, ZNG-JWK73W, ZNG-HFHVBA,
ZNG-F46W82, ZNG-GGRB2K, ZNG-15EFF0, ZNG-58D2YZ, ZNG-K3HE9R.
Original audit before-values/disposition reproduced the old allocation exactly;
only removal/reallocation of the fictitious embedded fee was replayed. Original
cancellation exceptions retained, no revised policy applied retrospectively.
Revision, active-lock and request duplicate guards applied; each transaction
asserted complete payments, manual evidence, refunds, tickets and seating rows
unchanged. All ten committed and reread successfully; original allocations retained
in valueAllocationHistory plus before/after Timeline. Julie makes11 corrections.

Aggregate allocation delta across11: attending tickets+903.26, remaining show
gratuity-637.50,bar+8.64,inferred other fees-110.00,ticket forfeiture-335.54,
gratuity forfeiture+170.00,refund reserve+1.14 (NOT issued),gratuity reserve0.
Net component delta0; booking totals/paid/outstanding delta0; receipts/refunds0.

54 distinct records flagged, not declared incorrect or silently repriced:
-5 conflicting fee/allocation histories: ZNG-QZDE4A (partial payment/changed
 obligation),ZNG-BE4CYH (explicit later agreement),ZNG-CXL4N3 (mixed provider
 and manual payment evidence),ZNG-JLDCP6 (later attendance),ZNG-AHWAZ6 (explicit
 authorised agreement). Need original component/commercial confirmation.
-2 fee-corrected records still have an unresolved historical unit-rate mismatch:
 ZNG-PDZD9P andZNG-F46W82. Their commercial totals remain untouched.
-47 older fixed-total/rate mismatches need confirmation whether total was
 contractually retained or per-person repricing intended. No guessed penalty,
 refund, gratuity or bar transfer:
 ZNG-25KYDX,ZNG-2SF9JY,ZNG-4XXDBE,ZNG-5DZBDR,ZNG-5HFJLW,ZNG-5L7DZ9,
 ZNG-7AYUWZ,ZNG-7EDC4C,ZNG-7KDQKJ,ZNG-7UKPBW,ZNG-8DGYMW,ZNG-8MCAAX,
 ZNG-964D2N,ZNG-ABJAZ4,ZNG-BEC48G,ZNG-CBJB59,ZNG-CY6SKZ,ZNG-DGR95P,
 ZNG-EAXXQ9,ZNG-ET7AWT,ZNG-EWHZFE,ZNG-FB5645,ZNG-FGAYJ5,ZNG-FMR8WJ,
 ZNG-GB36VW,ZNG-GQEC53,ZNG-GSU2SY,ZNG-GUQ9G8,ZNG-LB6DRY,ZNG-M4XQ2R,
 ZNG-MLZJ6E,ZNG-NS3EEP,ZNG-Q3YKVJ,ZNG-QZJDFQ,ZNG-RKHKZ4,ZNG-RN8CVZ,
 ZNG-S69YVE,ZNG-SDRCB8,ZNG-SH64LM,ZNG-SPWHVU,ZNG-TERY6Y,ZNG-TZH85V,
 ZNG-UVYBGH,ZNG-UWDLJN,ZNG-WE9S3K,ZNG-YEUE6V,ZNG-YHY2NP.
Owner: Box Office/Accounts confirm original commercial components, not developers
inventing them. These exceptions do not prevent verified corrections above.

### Prevention And Verification

Shared bookingFees resolves explicit saved fee first, then known invoice/EFT,
v2 fee-excluded pricing and fixed Buyout zero. Unidentified legacy pricing retains
historical compatibility; genuine explicit fees/provider charges never removed.
Used by Admin financial summary, reconciliation, cancellation context, ticket
display, Function Brief and Box Office report. Existing Xero callers reuse helper
but no Xero action, setting, invoice issue or integration change performed.
SQL20261208180000 applied: dc8303ccab9511d746b10654d0ba7658. It removes the
same inferred EFT fee in atomic reduction basis and detects earlier attendance-only
history inconsistent with recorded unit rate. Safe path is existing Edit Agreed
Price component correction; no Accounts-only approval. Explicit agreed components,
imported evidence, unknown-component preservation and genuine integrity guards
remain. Never assume all old fixed totals must become current unit-rate totals.

Report uses saved attending ticket/gratuity amounts instead of classifying retained
forfeitures as attending sales. Booking gross/cash/receipt and refund calculations
unchanged. Table Plan and Function Brief already read valueAllocation; corrected
canonical service_fee now also matches remaining gratuity for corrected records.
35 focused tests/TypeScript/lint pass. Original-state authenticated Lisa actual
permission configuration plus Box Office Staff/no bookings:reconcile fixture both
save/reopen exact components through API and temporary SQL with rollback; denied
staff403, protected receipts/tickets/seating unchanged. Stale original20->16 basis
identifies safe editor path. Production Julie owner-session actual save/reopen
verified, not claimed as impersonating Lisa. Previous component UI evidence reused.

Private evidence:julie-allocation-before.json,julie-cohort-audit.json,
julie-correction-plan.json,allocation-fixture-result.json,allocation-apply-results.json,
allocation-protected-before.json,allocation-production-after.json,
allocation-audit-outcome.json. No private customer evidence staged to Git.
Release6f9b476b9504ba04fba547aaf769a8c8c7c0ceae pushed to main; Vercel
dpl_BivkbppnBX5UcQ993SrzJJu9ZKMf READY and actual book.zingara.co.za alias
verified8December15:21:21SAST. Build/budget PASS unchanged limits: raw1307201/
1320000,gzip317713/320000,largest167109/170000. Release evidence
allocation-correction-release.json and build log; no local known-failing build retry.
Fresh owner-authenticated Production reopen shows corrected components and fee0,
enabled Edit Agreed Price confirmation; no post-release business save. Function
Brief actually downloaded through Production UI to Downloads/ZNG-YHKK2C_function_brief.pdf:
tickets20400,show gratuity2550,ticket forfeiture1360,gratuity forfeiture170,
obligation/received24480,due0; allocation worksheet2550. Operational notes preserved.
All11 actual saved records separately reconcile through actual Table Plan/Function
Brief/report calculators (allocation-output-check.json); not claimed as11 browser
export downloads. Julie original guestTickets/payment/manual evidence compared
directly to originals and unchanged. Existing role and reduced Box Office fixture
results retained; not a physical Lisa login. Additional Table Plan and Xero-helper
compatibility tests pass, without Xero calls or invoice issue.
Actual document POST still503 BOOKING_FINANCIAL_DOCUMENTS_DISABLED; Booking Details
shows existing Quotes & Invoices only, no held document actions. Booking closed to
release edit lock. Invoices/receipts disabled; Floor Studio,Frontend2,PayFast and
unrelated operational changes untouched. Final evidence documentation retained in
scoped local commit for next authorised release, avoiding a redundant deployment.

## Fatima Guest Amendment Integrity - 16 December 2026

Status: local verification complete; release and authorised corrections pending.

Existing path: GuestCountReconciliationModal -> bookings/reconciliation GET/POST
-> booking_guest_reduction_basis -> policy reduction/native increase atomic SQL.
Shared bookingFees and saved-component readers retain the existing display path.
No replacement editor, payment workflow, permission or cancellation policy added.

Production snapshot08:20:48SAST covers10822bookings,88policy-reduction events and
installed functions. Subsequent targeted guard/174commercial-audit reads prevent
overwriting later staff agreements. No exact6guest/R8460booking or audit match;
the supplied example is a conditional acceptance case,not an identified customer.

Confirmed origin:a347b1f,23November16:31:10SAST, introduced the reduction basis
that subtracts a flatR10 from the booking obligation. Native PayFast fees can be
collected outside that obligation,so proportional cancellation of ticket-minus10
creates fractional ticket amounts. Previous attendance-only delegates did not
perform this allocation. December8release6f9b476 corrected evidenced EFT/default
fee paths,not native external-fee provenance. Later reporting/authority audits
validated saved totals/components and guards without covering this fee boundary
or a paid reduction followed by an increase. The defect predates last week;
recent amendments exposed it,not proof a December release introduced it.

The policy reduction also retained old booking.service_fee except for early
unpaid native cases. The November19increase implementation cbfa989 uses that
column as its gratuity baseline; after November23policy reductions it can disagree
with remaining allocated gratuity. Current fix consumes the retained allocation,
including explicit zero,and synchronises saved columns without changing receipts.
Historical source-rate cents and proportional historical gratuity remain intact.

25fee-signature bookings are identified,not25unconditionally correctable errors.
ZNG-6F3BT2 has explicit prior "Preserve R10 and release" authority in this archive;
retain it unchanged. Six already have evidenced corrections. Eleven proposals
reproduce the original cutoff,disposition,components and permitted increase history
exactly; preserve original receipts and current manual seating. Seven require
staff confirmation after later commercial/lifecycle changes:ZNG-WHTV5S,E9CRQU,
977T4D,J8FJ6N,Q8LUMA,4T8W7J,GU4S7N (prefix ZNG- on each).
Fatima's GU4S7N reduction11December13:58:19SAST was6to4 fromR9720,notR8460;
her subsequent13:59:48commercial amendment is deliberately not overwritten.

Changes:20261216090000_guest_amendment_component_integrity.sql,bookingFees,
addedGuestFinancials,existing regression files and financial release runner.
Validated native provenance excludes only a fee proved absent from the obligation;
explicit agreements,retained allocations,embedded fees and fixed packages retain
precedence. No rounding workaround,no new payment/refund,no historical policy
change. Existing roles/locks/revision/preview/receipt guards and document hold remain.

110mandatory financial checks pass. Actual API plus installed SQL in temporary
fixtures verifies6to4to5,1410and1440rates,bothvenues,full/partialpayment,remaining
gratuity,deniedstaff and preserved receipts. All11proposed corrections pass the
same API/SQL with original saved components and protected evidence. Installed
CHECK constraints and evidence guard restored;unchanged capacity-helper isolation
and omitted unrelated triggers are not represented as full Production staff QA.
No actual staff login or Production financial mutation is claimed at this stage.
Private evidence:local-evidence/fatima-dec16-*;no customer exports committed.

### Verified Completion - 16 December 2026

Supersedes the pending release/correction status above. All11proposals saved and
reread with actual paid199774.58unchanged. Transaction-level comparisons preserve
payments,manual evidence,refunds,ticket identities,seating and attendance. Ticket
components increase84.15;retained obligations decrease20.38;EJW9HJ/WLMFJ7excess
receipts1.25/0.83remain unallocated,not refunded. Historical rounding in gratuity
(for exampleNFY7TW770.22) is retained,not rounded to conceal a fee calculation.

Corrected:JQ2KGG,NFY7TW,DRH3ZW,EJW9HJ,ARCLTV,CXL4N3,WLMFJ7,UMFE4P,Z7GPCF,
YXXPZ6,YQ8QXB (all ZNG-). Six prior corrections and approved6F3BT2exception retained.
Seven staff-review records and their later agreements/financial values are unchanged.
Detailed dated before/after register and owner follow-ups are generated privately
inoutputs/financial-amendment-seating-review-20261216/,not committed as customer data.

Two owner-authorised overpayment corrections initially failed/rolled back because
0a2ea4e(1December16:14:05SAST) permits the named operational bindings but omits
existing role-authorised reconciliation users in its excess-receipt exception.
The actual outer component workflow already authorises those users. Migration
20261216092000/fa9b12b aligns that inner guard,retaining active actor/auth binding,
existing bookings:reconcile permission,verified component-edit context and unchanged
genuine paid amount. No role/profile/refund authority changes. Owner-equivalent
original-state temporary API/SQL checks pass;only the two rolled-back cases retried.

Final saved-reader verification also reproduced a partial-payment Table Plan
discrepancy:NFY7TW6930.22reported as tickets rather than6160;DRH3ZW11250rather
than10000. Source7929e4e(9December21:39:33) gates the saved ticket obligation with
the fully-paid cash allocation branch. Existing regression compared the entire
partial result to its fallback,conflating sales components with cash evidence.
1418551 moves only known ticket truth outside that branch;all partial receipt
allocations and whole-booking balances remain unchanged. New Standard/Corporate/
import coverage preserves that distinction. The intermediate failing regression
was not waived or promoted;final112mandatory checks pass locally and in cloud.

Application commits7c3a73f,fa9b12b,93a7e27,1418551 pushed;final14185515915b8f7993a25a8f2d14dba1754c7f6a
READY dpl_2H1zTRXDDAYT45qU1N4bx9HeDYKk,book.zingara.co.za alias verified09:04:06SAST.
Three scoped migrations applied. Raw1309688/gzip319279/largest167328within unchanged
1320000/320000/170000limits;baseline deltas+263/+100/0bytes. Actual Production
financial reread and shared readers match all11corrected components;Admin200,
unauthenticated financial API401,held financial documents503. No signed-in
Production UI or authenticated before/after latency evidence is claimed. No
emails,refunds,external accounting adjustments or unrelated worktree changes.
