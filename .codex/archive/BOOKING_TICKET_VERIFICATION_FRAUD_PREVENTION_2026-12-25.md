# Booking And Ticket Verification / Fraud Prevention

STATUS: LOCAL CANDIDATE / NOT RELEASED / VALIDATION OPEN / REGRESSION BLOCKERS

## Authority And Boundaries

Owner relays Tracy's approval25December2026. New /verify, scam intake and compact
Admin case workspace authorised; activation remains explicitly held for Kaden's
approval after complete previews and minimum12hours of substantive validation.
Superseding owner instruction authorises deployment of the private authenticated
preview only after mandatory verification passes. Public activation still needs
explicit Kaden approval. No Production migrations/configuration/customer sends/
payments/complaints have been performed in this feature phase.
Existing isolated environments stay untouched; record later integration, never
silently merge. Current released0f58b89b includes prior PayFast and NYE safeguards.

Initial verified active identities (read-only25December):
- Kaden e8598359-54a0-4e1f-a635-1ec8ae02cb78, auth1f8b62f8-cac9-4cf7-927d-945d96a302ce.
- Fatima3ac09b59-fc3f-4c6d-9bb3-8dd47a077188, authff96887e-bed8-43ec-884d-0ef8634e9f12.
- Tracy a021d26b-3a16-46b5-b184-6f33e58d1884 (notification only, NOT case access).
Case managers Kaden/Fatima initially; further access explicitly configured and
audited by existing owner, no indiscriminate permission expansion. Alert proposal
TO tracy@zingara.co.za/fatima@zingara.co.za, CC kaden@kaden.co.za; disabled until
template approval. Proposed retention12months AFTER closure, subject to approval
and legal holds; no automatic indefinite default or speculative live deletion.

## Existing Infrastructure And Gaps

- src/app/api/find-booking/route.ts: reference plus saved email/mobile, rate limits;
  no email/phone possession proof. Returns broad customer/ticket data. Do not
  pretend it is OTP authentication or broaden its access during this phase.
- src/app/api/tickets/[reference]/route.ts: can persist/refresh tickets. Historical
  ZNG_6MGLG2_TICKET_RESTORATION_2026-11-23 documents stale metadata cancellation;
  use authoritative saved columns and ticket rows, never call that GET here.
- Admin tickets/validate and ticketValidations write scans/check-ins/Wallet sync;
  public verifier must not call them. Reuse pure getBookingTicketState for existing
  deposit/COMP admission treatment; read saved usage, cancellations and scans.
- Existing rateLimit fails OPEN on storage errors. Security-sensitive new routes
  must call existing atomic limiter with fail-CLOSED error handling, without
  changing unrelated platform rate-limit behaviour.
- Existing staffIssueMedia magic validation/private signed access is useful,
  but issue finalisation can email evidence and issue managers/reporters have
  broader access. Reuse patterns, not that case/notification storage directly.
- Existing branded email/customerEmail, sendZingaraEmail, staffEmailNotifications
  routing/outbox, owner bindings, active staff auth and immutable audit reused.
- FindMyBooking/guest document mechanisms do not establish a general customer
  session. A scoped OTP ownership proof is a necessary security extension,
  not a new booking/payment/ticket system. No invoices/receipts reactivated.

## Security Contract

Verification reads business records only. Authentication/abuse bookkeeping is
separate: one-use challenge/session state never confirms a booking or payment.
Uniform non-disclosing failure, no lookup via URL parameters, no names/ticket
payloads/financial info until saved-email possession proven. Bind proof to current
booking/contact, short-lived HttpOnly scoped cookie, no tokens in analytics/URLs.
Rate limits fail closed; no speculative receipt claims; no cancellation/check-in/
payment mutation. Stored provider/manual/imported evidence retains its own scope;
unresolved reversals/unknown records go to Box Office, not a fraud accusation.

Reports remain allegations. No external URL fetching, guilt scoring or automatic
external complaint. Exact normalised indicators assist human review only. Private
uploads quarantined/validated; no HTML/SVG/executable evidence, no inline active
content, no evidence attachments in email, no sensitive payloads in logs. Export
requires case authority and audited action; retention/legal hold needs approval.

## Legal Review Sources And Approval Hold

Existing Privacy Policy covers service/security processing, but does not explicitly
describe scam complainant evidence, alleged third-party identifiers, controlled
disclosure or the proposed post-closure retention. Preserve existing text; present
a supplemental collection notice and retention/access/disclosure language for
legal/management approval. Do not claim complete POPIA compliance from code alone.
Authoritative sources reviewed25December: [POPIA Act, sections14/18/19]
(https://www.justice.gov.za/legislation/acts/2013-004.pdf) and [Information Regulator
privacy notice](https://inforegulator.org.za/privacy-notice/). Purpose/minimality,
collection notice, retention/security, operator contracts and data-subject process
need the responsible party's review. No external terms silently rewritten.

## Validation And Release

Initial window state was NOT STARTED; superseded by the candidate window below.
Must have actual
integrated implementation, representative fixtures, full suite baseline/final,
both venues/types/roles, malicious uploads, concurrency/failures, read-only proof,
maintenance/privacy/performance/device evidence. Record unresolved cases instead
of weakening tests. No elapsed-time-only approval or automatic Production release.

Rollback procedure is recorded below. Verified Production preview links remain
pending release gates and actual deployment verification.

## Implementation And Source Map

- `bookingVerificationHandler.ts` + `bookingVerificationRecords.ts`: saved-email
  possession, one-use expiring HMAC challenges, revision-independent current
  contact check, hashed scoped session, current booking/show/ticket/usage/reversal
  reads. Uniform public challenge response; matching/SMTP work runs after response
  to avoid contact-existence timing disclosure. No business mutations.
- `verificationSecurity.ts`: trusted configured origins (never untrusted Host),
  bounded streaming bodies, fail-closed existing durable limiter, private/no-store
  responses. Authenticated preview uses separate reviewer-bound challenges and
  sessions. Real public code is never returned to browser or logged.
- `bookingVerification.ts`: existing entrance policy plus conservative current
  record projection. Missing values never become zero. Separate verified,
  outstanding, used, ineligible and review states; no fraud finding from failure.
- `scamSubmissionHandler.ts`, `scamEvidence.ts`, migration20261225080000:
  idempotent allegation intake, separate live/preview records, short-lived
  upload-only capability, maximum five images/4MB each/12MP, decoder bounds,
  metadata-free PNG preview, private original bytes/hash. Images only; PDF
  documents require screenshots. No claim of antivirus scanning.
- Case APIs use active staff auth, explicit case allowlist, optimistic revision
  checks and atomic status/note/legal-hold history. Private export verifies original
  hashes, includes full paginated activity and labels source.bin untrusted. Never
  automatically opens reported URLs or sends complaints.
- `FraudReportsWorkspace`, `VerificationExperience`, `VerificationModuleControl`:
  actual existing Admin navigation, lazy module, management-only preview,
  owner-only rollout/access controls, branded email previews, proposed collection
  notice and retention. Expired auth-record cleanup is separate from case data;
  no case/evidence destruction enabled before retention approval.
- `scamReportNotification.ts`: existing route/outbox/SMTP/Communications, reference
  only; explicit template/environment/routing approval gates. Preview never sends.
  Outbox ignore-duplicate claim NEVER retries a failed/uncertain SMTP outcome.
  Defaults remain OFF. Existing notification routes preserved.

## Private Preview And Release Procedure

1. Reconcile latest main/READY alias before any release; preserve PayFast, NYE,
   filter fixes and all other later releases. Do not push this candidate to main
   while mandatory gates remain open. Branch is codex/booking-verification-fraud.
2. Complete required full-suite audit, candidate SQL/auth/browser/performance
   verification and substantive >=12-hour validation. Record actual start/end,
   observed failures and any extensions; never claim elapsed coding time counts.
3. For private preview only, keep BOOKING_VERIFICATION_ENABLED and
   FRAUD_REPORT_NOTIFICATIONS_APPROVED unset/false. Apply reviewed new-table/
   private-bucket migration while flags remain OFF, retaining backup/rollback
   evidence. No live booking/payment/ticket changes are part of this migration.
4. Enable only BOOKING_VERIFICATION_PREVIEW_ENABLED for the approved private
   release. Initial allowlist Kaden/Fatima; Tracy notification selection grants
   no access. Authorised reviewers sign in through normal Admin, then More >
   Scam Reports or /admin/verification-preview. No new shared preview password.
5. Verify actual alias/commit/READY deployment, unauthenticated/other-staff denial,
   public404/API503, genuine record isolation, fictional workflow and notifications
   OFF. Only then provide verified management URLs. None verified in Production yet.
6. Roll back by disabling preview/public/notification flags and returning to the
   prior verified application. Preserve new case/evidence/audit storage; never
   drop records or restore a backup over live bookings as a rollback shortcut.
7. Public rollout remains separately held. Owner control cannot enable public
   routes without the approved environment gate. Resolve legal/retention,
   notification-template and admission-policy questions before final sign-off.

## Verification Evidence And Limitations

Private `local-evidence/` contains logs/screenshots/fictional case export; excluded
from Git. 184 financial checks and34 module checks pass. SQL142 checks cover new
constraints, RLS/grants, replay/expiry, concurrent consumption, access binding,
optimistic revisions, idempotency, separate datasets and upload reservation limits.
PGlite fixture stubs only existing identity/bookings PKs and owner bindings; it does
not restore unrelated booking financial/seating triggers because these new paths
never write those tables. Do not describe it as a complete Supabase restore.

Local Next HTTP fixtures exercise real application handlers and new SQL functions.
Fixture auth and storage transport are simulated on localhost, with no Production
credentials/records, no SMTP and no provider settlement check. Durable rate-limit
negative cases use handler fixtures; the local HTTP transport intentionally allows
the positive acceptance cohort. Actual Supabase/Vercel auth/storage and exact cloud
performance still need post-release verification after release gates pass.

First full-suite runner could not execute top-level-await/module-mock tests;
corrected the test loader without editing those assertions. ESM run2517 checks:
2451 passed/66 failed. Untouched0f58b89b baseline2492:2426 passed/same66 failed;
no new failure names. JSON import loader limitation then fixed; NYE9/9 independently
passes. Remaining baseline assertions require reconciliation, not blanket waiver.
The previously failed Admin-label assertion is retained for the regression audit.

Local builds pass existing budgets without increases. First sandboxed build stalled
before compilation; stopped only its identified PID and retried with network access
for existing Next fonts. Network-enabled compile/build passes. Final frozen source
needs its own exact build evidence; local fixture bytes are not cloud evidence.

Read-only Production schema checks: management routing CHECK contains all seven
existing keys before adding scam-report; storage.objects has no public policies.
New bucket is private/service-only. No installed migrations changed in Production.

## Proposed Wording And Outstanding Approval

Collection notice: use `scamPrivacyNotice` verbatim plus required email/description,
optional remaining fields, and existing Privacy Policy link. It states purpose,
restricted access, reviewed disclosure and prohibits passwords/OTPs/card/bank login
details. Acknowledgement explicitly gives no booking/admission/fraud/recovery
guarantee and advises prompt bank/provider contact and police reporting.

Alert proposal: subject `New scam report: {{report_reference}}`; reference-only
message and authenticated Admin link. TO Tracy/Fatima, CC Kaden. No contact claims,
amounts, evidence or reported malicious URLs in alerts. No emails have been sent.
Branded code/alert HTML previews use the actual renderer and fictional values.

Retention proposal: 12 months after case closure, legal-hold exception; no automatic
case/evidence deletion until management/legal approval. Confirm lawful basis,
information-officer/data-subject handling, processor/storage/backup retention and
controlled external disclosure before public activation. This is not a legal
compliance certification. Existing approved Legal Centre text remains unchanged.

## Final Local Candidate Evidence - 25 December 2026, 06:38 UTC

- Frozen candidate full build PASS: financial184/184 plus module34/34; TypeScript
  included; scoped lint and diff whitespace PASS. Existing budgets unchanged:
  raw1,310,242/1,320,000; gzip319,643/320,000; largest167,424/170,000. No cloud
  release/performance claim. Native source build was also checked without fixture
  public keys earlier; raw1,310,290/gzip319,671, same largestchunk, within caps.
- Final new SQL cohort142/142 PASS, including least-privilege revocation of
  Fatima's simulated case access and restoration, while owner self-lockout is
  prevented. No automatic permanent protection of other staff access is invented.
- Final real Next HTTP/browser acceptance PASS across24 fictional records:
  CapeTown/Johannesburg each cover paid/deposit/COMP/cancelled/used/review,
  Corporate/Buyout/Dineplan/unpaid/refunded/past-performance scenarios. Public
  page404/APIs503, unauth401, unauthorisedSuperAdmin403, Fatima-equivalent access,
  owner-only activation403 without approval, one-use codes, saved actor/session
  binding and duplicate reports verified. Actual new SQL procedures are used.
- Browser checks include desktop1440, tablet834, mobile390, no horizontal overflow
  and single main/verification view. Two animation frames are allowed for resize
  reflow before capture; an earlier immediate full-page capture repeated old paint
  despite a single DOM. Final screenshots are corrected and visually inspected.
- Report/image/save/reopen/legalhold/export PASS. Failed save retains note/status/
  hold and selected case; two simultaneous authorised saves yield200+409. Source
  evidence hash verified during ZIP export. Unsupported PDF upload400, other-staff
  evidence access403, duplicate submission returns same case. Fixture summary:
  zero actual bookings, one PREVIEW case, two private evidence objects. No live
  record, email, external complaint or payment created.
- Actual branded rendering endpoint generated two local HTML previews, `sent:false`:
  `local-evidence/preview/email-0.html` (fictional code) and email-1.html (reference-only
  scam alert). No test mail was needed/sent. Screenshot/fictional ZIP files under
  local-evidence/preview are excluded from commits and contain no real customers.
- Corrected native-ESM/JSON/module-mock full runner: candidate2526tests,2461passed,
  65failed; untouched0f58b89b snapshot2500tests,2435passed,the identical65failures.
  Exact failure-name/file comparison finds ZERO new or removed failures. Those
  existing failures span45files; they are not blanket-classified as obsolete.
  Native reports: local-evidence/final-full-regressions.log and private baseline
  /private/tmp/zingara-verification-baseline/final-full-regressions.log. Preserve
  navigationUx/phase506 label failures for the requested regression audit.
- Local-test limitations remain: fixture Auth/storage transport and permissive
  positive-cohort limiter are not real Supabase vendor services; actual SQL/grants
  and fail-closed limiter paths have separate tests. No actual cloud auth, storage,
  private alias, recipient delivery or >=12-hour validation is claimed complete.
- No feature migration applied, no main push or deployment; public activation,
  real alerts and automatic case/evidence deletion remain OFF. Existing Production
  and unified isolated environments remain unchanged. A local feature checkpoint
  is not authorisation to release around the65failed regression checks.

## Candidate Validation Window And Continuation

Local source checkpoint c11ac3b, branch codex/booking-verification-fraud,25December
2026. No push or deployment. Formal candidate window starts06:41:35UTC
(08:41:35SAST); earliest12-hour boundary18:41:35UTC (20:41:35SAST). This is an
OPEN validation period, NOT a pass or release promise. Investigate the65baseline
failures, finish remaining role/security/failure/actual-provider review, and extend
or restart affected validation if source corrections require it. A clock boundary
alone never establishes readiness. Actual cloud checks remain pending authorised
private release AFTER all prerequisite gates pass.

Thread heartbeat7e750e46-67c5-4b28-9057-aa55e7f2872a is ACTIVE at30-minute
intervals to continue this same task and record substantive evidence. Verified
automation kind=heartbeat and target=current thread from its saved configuration;
not a cron workaround, not the PayFast maintenance monitor, not a notification
campaign. Pause it when complete or waiting for explicit public activation approval.

The localhost HTTP fixture and preview processes are test-only. Stop those two
owned sessions at this checkpoint; do not leave a fictional auth fixture exposed
or disturb existing unified services. Restart from the committed scripts when
needed; only generated fixture data is ephemeral. All private evidence/export files
remain available, ignored by Git. Production and existing isolated saved data are
not reset, rebuilt or modified.

## Confirmed Admission Policy Conflict

Existing getBookingTicketState treats ANY positive balance as Pending Payment,
which the entrance scanner blocks. Approved prospective Standard copy permits
deposit-paid guests to settle balance on the night. Do not silently change scanner
policy or call legitimate deposited tickets fraudulent. Verifier shows booking/
deposit verified with outstanding balance and Box Office admission guidance.
Management must resolve the entrance-policy conflict separately before any new
claim of guaranteed eligibility. Initial policy test expected eligible and failed;
corrected that unsupported assumption rather than changing existing entrance rules.
