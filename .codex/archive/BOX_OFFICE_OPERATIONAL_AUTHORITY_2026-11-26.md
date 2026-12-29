# Box Office Operational Authority

## 9 December 2026 - Lisa / Corporate Agreed Component Saves

STATUS: DEPLOYED / LIVE READ-ONLY VERIFIED / LISA INTENDED SAVE NOT OBSERVED

Release close-out:012e19c4151b09ab1f11c1e9b4fe095d94d9c639 pushedmain;
dpl_APF9ptjN6ahNroPEU5bb3gbhh6rP READY/livealias17:10:28SAST. Migration
20261209170000 installed hash0b86710d2fd193e87f51b0964e70c4ca; original ACL
unchanged, both affected booking rows/notes/revisions and payments unchanged.
Actual authenticated Production17:10-17:11: Tashreeqah booking and agreed-price
component editor opened, controls enabled, exact current amounts retained;
closed without typing/saving, and closed the extra verification tab. Lisa must
reload/reopen and enter her confirmed figures; no claim her intended save occurred.
Budgets exactly unchanged raw1308040/gzip318044/largest167432.22targeted tests,
TypeScript/lint/webpack/cloudTurbopack pass. Six save/reopen scenarios and8final
safeguards pass; actual manage-only UI charge reduction/reclassification also
saved/reloaded/reopened. Private harness required fresh API bootstrap and empty
temporary reversal/reallocation tables, not application changes. No real emails,
payment/permission changes or unrelated work included. Final docs local only.

The release-pending evidence notes below are superseded by this close-out.

- Owner confirmed Tashreeqah Khan: Virgin Bet ZNG-93Q2G8, Corporate-direct,
  Cape Town9December18:00,42guests. Saved total/paid77951.25, gratuity8871.50,
  Other charges10500, original ticket component58579.75. No actual money edited.
  Second correlated booking ZNG-KW456Q/The Vineyard/Lee-Ann Winterbach,
  Corporate Cape Town10December,40guests,total/paid79875,Other charges21000.
- Production eaa21fa/dpl_6bqPUtrT1ywQYXFrGkxyDNi3nd5k runtime shows exactly5
  reconciliation POST failures:16:38:53,16:39:03,16:40:20,16:41:05,16:51:02SAST.
  All P0001 FINANCIAL_RECONCILIATION_INVALID, surfaced as500/retry. First4 align
  with Lisa's Tashreeqah editor locks; fifth aligns with Vineyard. ZNG-PQ4DT9 was
  opened between these but has no matching save failure; do not call it affected.
  Runtime messages omit actor/reference/payload. Correlation plus owner identity
  confirms the primary booking, not the exact rejected amounts/SQL subcondition.
  No attempted prices recoverable; do not fabricate or apply them.
- Lisa's existing active profile fe8dff17-a040-4296-afa1-49c058d070f4 and auth
  b487ea36-bbe3-42d6-a08d-81408cbef2c5 remain SuperAdmin/all scope with approved
  named authority. No permission, account or session change warranted. Tashreeqah
  editor closed16:47:22; Vineyard still had a recent heartbeat at16:57. Do not
  force-release another editor based on an earlier owner's closed-tab statement.
- Reproduced deterministic defect using original saved financial metadata and
  actual Lisa component/API/copied installed SQL on temporary tables/ROLLBACK:
  changing only total succeeds; moving10500 Other charges to prepaidbar or
  reducing Other charges to10000 returns the exact Production P0001/500. The
  atomic JSON wrapper wrongly requires Other charges >= original addons_total.
  This is not a receipt floor or permission failure. Exact Lisa payload unavailable;
  the reproduced branch explains an affected financial-edit class, not proof of
  every amount she entered. Financial validation errors were unmapped, misleadingly
  presented as temporary errors rather than actionable4xx.
- Introduced26November b996512 (Restore direct Box Office operational authority),
  migration20261126180000. No separate commercial rule authorising that minimum
  found; it conflicts with approved direct component amendment authority. Earlier
 0a2ea4e preserved overpaid receipts; ccacff1 fixed role gates;8December Julie
  original-state fixtures had zero add-ons and did not exercise this charge floor.
  They addressed different defects, so did not prevent this one.
- Existing path only: FinancialReconciliationModal -> bookings/reconciliation ->
  reconcile_booking_financials_and_links_atomic JSON overload. New server-only
  _agreedFinancialEdit marker follows financial-action/component validation;
  caller-supplied markers rejected. Atomic SQL independently checks active named
  authority or existing bookings:reconcile, requires no add-on amendment metadata,
  and retains the old floor for unmarked/add-on calls. Auto-review rejected an
  initially broader predicate; that version was never applied. Retain current
  allocation when agreed Other charges differ from catalogue prices, original
  add-on quantities/prices as historical evidence, and strip the internal marker
  before persistence. No new permission, workflow, financial backfill or emails.
- Preserve totals/cents, receipts/immutable floors, refunds, stale revisions,
  locks, Buyout VAT proportions, originals and automatic before/after Timeline.
  Explicit refund-in-progress409; invalid financial components400; secure logs
  now include actor/reference/action/RPC/request ID without attempted amounts.
- Private evidence: local-evidence/lisa-price-dec9-source.json, fixture.cjs,
  checks-actual.json, checks-boxoffice.json and browser-result.json. Actual Lisa
  and named manage-only BoxOffice paths exercised Corporate/native Standard/
  imported/Buyout, both venues. Actual modal editing/saving/API reopening plus
  reload under manage-only permissions proves charge reduction/reclassification,
  and invalid sums disable confirmation. Payments/tickets/seating unchanged;
  original add-ons retained and excess genuine receipts shown unallocated.
  No real Lisa save or exact intended amended price claimed.
-22targeted tests, TypeScript, scoped lint and webpack build pass; authoritative
  Turbopack performance budgets/live alias verification pending. Self-service
  documents remain disabled; Communications, FloorStudio,FE2,PayFast untouched.

## Superseding Authority

26 November 2026: Fatima, Lisa, Michael, Vanessa, Sharon, Rasmus, Hannah, Nosi,
Nomza and Tao may perform all existing Box Office operational and commercial
workflows across all venues. The latest instruction supersedes warn/allow/reason:
staff change and save directly, without commercial acknowledgement, additional
confirmation, mandatory reason or further approval. Actual actor, timestamp,
before/after and financial implications must be recorded automatically through
the existing Timeline. This is not authority to invent payment evidence or remove
refund/accounting/permanent-capacity/public/security safeguards.

## Recovered Baseline And Existing Functionality

- Existing local HEAD778d7b2 retains final resolution-email evidence for the next
  authorised application release. Production baseline0f8228d78a87d1355f4ec17582441107f5fe432f,
  deployment dpl_6iy3yRA2d1wUdqm1jE5dNLYzQzCt READY, book.zingara.co.za.
- Eight matching active profiles already have Super Admin role and all-venue
  scope: Fatima MB, Lisa Rodderick, Michael Davis, Vanessa Robinson, Sharon
  Ricketts, Rasmus Bjerregaard, Hannah and Nosi Vani. Bindings are explicit in
  src/lib/bookingOperationalAuthority.ts. Authentication IDs and staff profile IDs
  differ; test that distinction rather than identifying staff by display name.
- No active Nomza/Tao accounts found in the recovered complete active-name
  inventory. Do not create accounts or bind a similarly named person by guess.
- Reuse existing booking creation/signed staff handoff, reconciliation modal/API,
  atomic financial/count functions, manual table assignment, cancellation manager,
  Corporate conversion and Buyout manager. No new role or grant is needed.
- Refund allowlist and restricted accounting workflows remain unchanged.
  Kaden/Fatima permanent table controls, temporary-table management, public
  PB6-8/23 booths and permanent capacities120/125/138/32=415 are retained.

## Rasmus: ZNG-GSBYVL

Read-only verified state: four Private Booth guests, Cape Town18December2026,
paid0, total/outstanding3843.33, service_fee0, no assignment. Staff originally
entered six guests to bypass the minimum, with the intended four-person5760
price; the later6-to-4 reduction prorated that already-reduced price again.
Its retained allocation also contains a synthetic fallback10 other component.
The blanket retained-allocation guard then blocks a total-only correction.

Authorised intended components: four tickets at1440=5760, online Standard
gratuity0, other charges0, paid0, outstanding5760. Do not silently alter the
actual booking. Staff must be able to save the explicit component correction.

## Local Implementation Boundary

- Named authority uses existing session/quick-start responses, not new queries.
  Active profile and matching authentication are revalidated server-side/SQL.
- Existing Standard staff creation helpers permit the named size exception;
  public helpers retain original limits. No automatic table splitting or physical
  maximum/collision/capacity override is introduced.
- Financial modal/API reuse accepts explicit reconciling components while paid
  evidence is read-only. Atomic overload retains locks/revisions/payment evidence,
  archives previous allocations, invalidates old links and audits actual values.
- Existing reduction preview/SQL supports authorised ticket/gratuity bar transfers
  without requiring a staff-written reason. Non-authorised cutoff behaviour stays
  unchanged. Prior forfeiture/refund reservations must remain separately evidenced.
- Existing cancellation, transfer and Corporate conversion controls omit mandatory
  commercial reasons for named staff. Buyout release reasons are generated by the
  server, not falsely presented as personal staff explanations.
- Manual table assignment overload records a bounded, exact-table occupancy
  agreement; maximum occupancy, ownership, show, zone and collision guards remain.
- Resolution email change removes only the trailing ` | Zingara` subject suffix.
  No new test email or historical reporter notification is authorised by this task.
- Migration20261126180000 remains LOCAL ONLY. Compilation/functional exercises use
  empty pg_temp clones and rollback; no actual customer rows or configuration have
  been changed. Preserve private local-evidence and Frontend2 checkpoints.

## Verification And Release Gates

- Existing targeted policy/server/components/seating/floor tests:40/40 passed.
- New authority/component/paid-gratuity/public-default tests:5/5 passed.
  Resolution notification tests15/15 passed, including exact suffix-free subject;
  SMTP is mocked and no actual message was sent.
- TypeScript passes after the current changes; git diff --check passes.
- Authenticated actual modal/API/SQL fixtures use distinct Rasmus and Fatima
  staff/authentication identities. Financial correction5760 and subsequent increase
  8640 saved/reopened for both identities without a new payment. Fully-paid late
  Corporate10->8 saved/reopened at both venues for both identities: bar3240
  (tickets2880/gratuity360), remaining gratuity1440, paid16200 unchanged, no extra
  reason/acknowledgement and authentic audit actor IDs. Unauthorised read is403.
  The Rasmus matrix additionally exercised unpaid and partial-payment reductions;
  do not label a zero-credit result a successful paid bar transfer. Final UI only
  offers bar allocation when released paid funds exist. All SQL writes occurred in
  empty temporary clones/rolled-back transactions, not actual Production bookings.
  This is not proof of complete creation/Buyout/multi-zone operational coverage.
- Local optimised build attempted through the established command but failed in
  Turbopack while binding its CSS worker port: Operation not permitted. This is
  not a passed standard build or a measured performance-budget result. Supported
  webpack fallback subsequently compiled/typechecked/generated pages successfully,
  but the unchanged existing budget checker cannot parse its different manifest.
  Budgets must not rise or be bypassed; Production budget remains unverified.
- Release remains gated on complete essential authenticated creation, amendment,
  component allocation and seating save/reopen coverage; Buyout component editing,
  multi-zone assignments and other commercial blockers need verified safe paths.
  Do not release or declare full authority merely because UI warnings were hidden.
- No current-task commit/push/deployment or Production migration has occurred.
  Actual Rasmus booking, all other bookings/payments, staff roles and Frontend2
  remain untouched. Pending earlier documentation must be included only in the
  eventual verified authorised release.

## Completion Of Outstanding Buyout And Multi-Zone Work

The urgent follow-up reuses the previous60 passing tests, without repeating them.
Only the remaining paths and their safeguards were exercised.

- Extend the existing component reconciliation overload to active Buyouts. Preserve
  receipts, payment floors, locks/revisions and original package/terms snapshots.
  Reuse the saved commercial base/VAT proportions, consistent with existing custom
  agreed-total behaviour; retain separately agreed extra-guest charges. Current
  Buyout composition and Function Brief VAT reflect the saved amendment, not an
  old package/quote. No invoice/Xero document or historical receipt is rewritten.
- Extend the original Corporate seating-zone editor and atomic function for named
  staff to change explicit zone counts. Do not guess zone-specific prices or which
  zone to reduce. Agreed total/paid stay unchanged; staff use the existing financial
  editor for any agreed price/allocation change. UI states that the price stays
  unchanged. Direct guest-count shortcut focuses this existing editor for mixed
  bookings, instead of opening the blocked single-zone reduction form.
- Synchronise Buyout current/final counts, zone allocations and existing entitlement
  ceiling. Incompatible assignments move safely to the existing queue; no customer
  is displaced and no automatic splitting occurs. Original expected count and
  package/contract evidence remain. Normal non-authorised zone editing is retained.
- Extend the existing explicit Corporate/Buyout table assignment functions to save
  exact per-zone occupancy agreements. Deferred compatibility uses the same zone,
  precise table-ID set and authorised quantity. Four guests can occupy an existing
  eight-seat booth without changing its permanent capacity or public6-8 rule.
  Wrong-show/zone, occupied tables, hard maxima and capacity guards remain intact.
- Current permission matrix: eight verified active named profiles remain bound to
  their distinct authentication identities, with existing all-venue scopes/roles.
  No account, role, refund, accounting or permanent-capacity permission changes.
  Nomza/Tao still require separate verified provisioning, not invented accounts.

### Additional Essential Evidence

- Five new tests in bookingOperationalCompletion.test.ts pass: current Buyout VAT,
  contradictory evidence rejection, all eight named profiles/both venues, unrelated
  Super Admin denied the new count exception while ordinary editing remains, and
  retained SQL money/table/snapshot protections. Existing60 tests NOT repeated.
- Actual signed-in fixture browser, actual reconciliation/booking/floor handlers and
  original SQL functions plus migration: Buyout AND Corporate at Cape Town AND
  Johannesburg save/reopen price12750->13250, counts10->8 with explicit4+4 zones,
  physical booth assignment4 and other-zone assignment4. Paid5000 stays unchanged;
  outstanding8250; eight valid entitlements, original QR IDs/receipts/contracts kept;
  automatic audit uses real distinct fixture staff/authentication bindings. No
  reason/acknowledgement/additional approval. Unauthorised handler access403.
- Private operational-completion-results.json records four cases; first completed
  Cape Town Buyout pass was reused after correcting only missing fixture config.
  Browser390px overflow check and screenshots pass. No physical-iPhone claim.
- One additional temporary-SQL batch verifies actual identity binding, unrelated
  staff denied count exceptions, zone capacity rejection, invented paid amounts
  rejected, unfunded bar credit rejected and failed calls leave no partial writes.
  Current TypeScript and changed-file ESLint/diff checks pass.
- Use the EXISTING Vercel Git-triggered supported build environment to overcome the
  local Turbopack worker port restriction. Existing npm build and exact performance
  script/thresholds remain unchanged; no webpack-manifest substitution or skipped
  budget. A failed remote budget cannot be called a completed release.

### Coverage And Retained Boundaries

Create/book-size exceptions reuse the signed staff handoff and original capacity
checks. Ordinary Standard/Corporate pricing, deposits, full payments, NYE payment
protection, amendments and public cutoffs retain prior regression evidence. Named
exceptions reuse the same count/financial controls; refunds remain the existing
authorised process. Cancellation, transfer, reinstatement, guest allocations,
temporary/manual/merged seating and payment links retain existing permission,
concurrency, payment-evidence and assignment protections. Restricted accounting,
refund execution, paid Buyout release review, permanent capacities, venue closure
and archive integrity are not commercial warnings to bypass. No new roles, APIs,
dependencies, public limits, pricing engine, live test transactions or communications.

Production migration, commit/READY deployment, unchanged budget values and read-only
live evidence must be appended before marking this task complete.

### Production Migration Readback

Migration20261126180000 installed in one bounded transaction after comparing all
original function fingerprints with the verified fixture sources. Ledger entry is
present. No bulk migration/ledger repair, table data backfill or staff-role change.
All eight real active identity bindings return true with their current all-venue
scopes. Anonymous/authenticated clients cannot execute the component overload.
No active Nomza/Tao matches. Managed subject is `{{bug_reference}} resolved`;
original body fingerprint unchanged. Rasmus remains four guests, paid0, total and
outstanding3843.33 pending his own explicit correction. Entire booking/payment/
ticket/table fingerprints, staff-profile fingerprint and venue settings match the
pre-migration checkpoint. Private originals/rollback checkpoint and readback:
local-evidence/operational-authority-before-release.json and
local-evidence/operational-authority-production-readback.json. No real customer
booking, financial, ticket, seating or communication action was performed.

## Final Production Release And Evidence

- Application commit b996512df1d0a337205039c3187cb53ac7eef5eb pushed to Main with
  prior approved pending778d7b2 documentation. No unrelated files/private evidence
  or Frontend2 changes included. Production dpl_9LpLp1kBUnLbSZUQNSnQ9Zu7dba9 READY,
  deployment zingara-booking-platform-avlrrekdk-kaden-damons-projects.vercel.app;
  book.zingara.co.za alias confirmed. Deployment metadata matches exact Main SHA.
- Existing cloud Turbopack `npm run build` succeeded. Exact unchanged Admin budget:
  raw1,313,666/1,320,000;gzip319,435/320,000;largest169,907/170,000. No local-port
  dependency, alternate manifest acceptance, budget change or skipped checker.
  Largest initial chunk has only93bytes headroom; future work must retain lazy
  boundaries rather than increasing thresholds. No optimisation phase added now.
- Live /book200,/admin200; unauthenticated reconciliation and Floor requests401.
  Actual installed Production PostgREST overload returns200 for the authorised
  Rasmus read-only basis: operationalAuthority true, blockedReason null, guests4,
  paid0,total3843.33. This verifies function registration/schema-cache visibility
  as well as the database identity decision without a consequential save.
- Earlier60 tests were reused, not rerun. Five new focused tests and all four
  outstanding authenticated fixture cases passed, plus the SQL rejection batch.
  Types, changed-file lint and diff checks pass. Production writes to real bookings
  were NOT used as QA; no claim of physical iPhone verification or live saves under
  real staff credentials. Authenticated saves/reopens used isolated representative
  identities and actual handlers/functions; live confirmation is read-only.
- Real Rasmus booking/payment/ticket/table and staff-profile fingerprints remain
  identical. Actual booking was intentionally not corrected during QA; staff can
  now review its agreed5760 total and components in Edit Payment Details, then save
  without a commercial acknowledgement or mandatory reason. Receipts are immutable.
- Immediate migration readback matched the complete venue-settings fingerprint.
  A later overall fingerprint differed; no recent matching venue-settings audit
  event was returned, so its source is not established and must not be guessed.
  Targeted final values remainGC120/MR125/PB138/RB32=415,PB23,public6-8 at Cape Town
  AND Johannesburg. Neither migration nor application changes write venue settings.
  Preserve the observed hashes/private evidence; do not overwrite settings or call
  an unrelated/unknown difference an established regression. No current seating
  limit failure was observed. Template body fingerprint unchanged; suffix removed.
- Eight matching active named profiles verified with existing roles/all-venue scopes;
  no Nomza/Tao active accounts exist. Their future provisioning remains an owner
  action, not a fabricated permission binding. Refund/accounting and permanent
  capacity restrictions remain intact. No customer communications sent during QA.
- Evidence-only close-out Markdown is retained in a local commit for the next
  authorised application release under README, avoiding a redundant auto-deployment.
  Existing original-function/rollback checkpoints and private evidence are preserved.

## 26 November: Lisa Converted-Booking Regression

Supersedes the earlier claim of complete operational coverage for historical
conversion rows. ZNG-VPU56U is Corporate-direct,25 guests,total/paid43312.50,
balance0,show27NovCapeTown. Production basis blocked because service_fee0, despite
the identity-linked request's approved financial_reconciliation recording
ticketObligation38500,gratuity4812.50,additional0,total43312.50. The fallback also
misclassified10 as a booking fee. No real booking was amended during this task.

Root cause: `booking_guest_reduction_basis(uuid)` did not consume the existing
authorised Corporate conversion evidence. The previous authority tests began with
populated gratuity fields or an explicit financial edit, so they normalised away
the original conversion gap before attempting a reduction.

Small correction, existing workflow only:
- Migration1900 recovers the existing structured source only when linked booking
  identity, guest count, approved source/version, nonnegative cent values and exact
  total match. No parsing notes, guessing12.5%, catalogue repricing or invented fee.
- Existing manual-invoice/native/retained allocation paths remain. The same
  reconciliation GET supplies recovered components to the existing payment editor;
  the existing single basis request is reused, not an additional network request.
- Genuinely missing itemisation for named staff uses the existing attendance,
  ticket and Assignment Queue amendment, retaining every financial field. No
  unsupported refund/bar/forfeiture split, invoice reconstruction, reason or extra
  acknowledgement. The service-only boolean overload rechecks authority, version,
  conflicting lock, lifecycle and basis under row lock and asserts money unchanged.
  It cannot be used to bypass a known policy allocation or Buyout/refund guard.
- Underlying receipts, original conversion evidence, audit history, public rules,
  refund/accounting authority and permanent capacity controls are unchanged.
  Automatic Timeline records come from the existing amendment functions.
- AGENTS now requires recovery before reconstruction and testing raw conversion
  state rather than first normalising it through the financial editor.

Verified so far: eight actual authenticated UI/API/temporary-SQL save/reopen cases,
including Lisa default and named bar transfer, converted unpaid/partial, imported
known/unknown, native Corporate unknown and native Standard known. Original real
financial source was copied into synthetic fixtures, with synthetic ticket codes
and customer identities only. Lisa default: remaining tickets32340/gratuity4042.50,
forfeitures6160+770,total/paid43312.50,balance0. Existing authorised bar option:
bar6930,remaining gratuity4042.50,no forfeiture,total/paid unchanged. These are
fixture outcomes, NOT a disposition chosen or applied to Lisa's real booking.

Unknown attendance fixtures preserve43312.50 total,10000 paid,33312.50 balance;
no invented valueAllocation. All cases keep receipt/QR identities,21 valid ticket
entitlements, automatic actor audit and a reopened persisted guest count.
One rollback-only SQL batch verifies eight protections: unauthorised, stale,
other-staff lock, known-policy bypass, inconsistent money, cancelled lifecycle,
contradictory source and no partial writes. Five server tests pass, including two
new recovery tests; earlier60+5 authority tests are reused, not repeated.

Both existing payment-editor cases now pass actual authenticated save/reopen:
recovered and unknown components,43412.50 total,10000 genuine paid unchanged,
33412.50 balance,stale links revoked. No manual reconstruction or invented payment.
TypeScript,changed-file lint/diff pass. Final release/budget evidence and read-only
live source verification remain pending below. Private original definitions and
source snapshot: local-evidence/lisa-original-functions.json,lisa-reduction-before.json.
No Frontend2 changes, new structures, configuration writes or customer emails.

### Lisa Regression Release Evidence

- Application commit6960b030d341dc5ee8a3906bbf2eef93dfa36e39 pushed Main,including
  pendinge2471ab records. Verceldpl_4bGJ2uVTf5jomvXHevND7bRpkqeR READY;
  zingara-booking-platform-6nwy0987p-kaden-damons-projects.vercel.app.
  Actual book.zingara.co.za inspection resolves this deployment, and full-SHA
  Production list verifies the exact application commit,not merely a pushed asset.
- Standard cloud npm run build completed with Turbopack and unchanged performance
  gate: raw1,313,688/1,320,000,gzip319,442/320,000,largest169,907/170,000 bytes.
  Increment versus prior release:22raw/7gzip bytes; largest chunk unchanged.
  Existing ticketPdfServer dynamic-font tracing warning remains unrelated; no
  budget raised,no compiler/budget bypass or dependency introduced.
- Function-only1900 installed atomically after exact originals/drift checks.
  No historical data rewrites,new schema objects beyond existing-function overload,
  configuration changes or migration-ledger repair. New overload is service-only;
  anon/authenticated execute=false. Private originals retain rollback definitions.
- Installed live database and actual PostgREST RPC both recover Lisa's ticket38500,
  gratuity4812.50,other0,blockedReason null,operationalAuthority true. Her actual
  booking remains25,total/paid43312.50,outstanding0. Protected booking,receipts,
  ticket/table,original request and audit fingerprints match the pre-release
  snapshot. /book and /admin200; unauthenticated reconciliation401.
- Actual authenticated Lisa-identity fixture8 attendance and2 payment-editor
  save/reopens passed; no live consequential save under a real staff session was
  performed or claimed. New guards/server tests,TypeScript,lint/diff all pass.
  Exact fixture source preserved original0service_fee conversion,not an edited
  approximation. Native/imported paths and missing-evidence retention verified.
- A bounded read-only search found no recent Lisa issue record referencing this
  booking. No issue completion/notification was fabricated; no customer or staff
  email sent. Short staff note: "You can now reduce guests without re-entering the
  original invoice. Reopen the booking and try again."
- AGENTS and existing task records updated. Final evidence-only close-out committed
  locally for next authorised release under README; no redundant deployment.
  No changes to Frontend2 or unrelated work/checkpoints. Private evidence retained
  in financial-recovery-*-results.json,financial-recovery-production-readback.json,
  financial-recovery-live-release.json and mobile screenshots,not Git.

### Targeted Recalculation Confirmation, 26 November

User requested verification only unless a defect was found. No further defect
identified in the known-versus-unknown routing reviewed. No application change,
database/configuration mutation,permission change or deployment performed.

Reused actual authenticated8 attendance/2 financial-editor save/reopen evidence,
plus previous known-policy bypass rejection and both-venue operational fixtures.
Targeted assertions against those saved results confirm known ticket/gratuity
components are recalculated,not frozen:25->21 yields32340 tickets/4042.50 gratuity;
outside cutoff unpaid total/outstanding36382.50,or26382.50 outstanding with10000
paid. Late default retains6160 ticket+770 gratuity forfeiture; approved bar option
holds6930 bar instead. Grand total can legitimately remain unchanged when actual
paid value is retained in those classifications or a reserved refund. This does
not mean ticket/gratuity components failed to recalculate. Contractual fixed
Buyout/package totals are intentionally distinct from unknown-itemisation fallback.

Missing-evidence attendance fixtures alone preserve all monetary fields,without
inventing a financial allocation. SQL rechecks the authoritative unknown-basis
flag under lock and rejects that path when a known basis exists. API recomputes
the basis rather than trusting a client-requested preserve flag. Real payment
records remain immutable in either path; refund authority and other guards remain.

ONE bounded read-only Production query verified Fatima,Lisa,Michael,Vanessa,Sharon,
Rasmus,Hannah,Nosi:all active,server operational authority=true,venue_scope includes
all. Each resolves actual Lisa basis tickets38500/gratuity4812.50/other0,
preserveFinancials=false,blockedReason=null. No venue-specific branch narrows this
recovery; previous actual CapeTown/Johannesburg fixture evidence reused. Nomza/Tao
still require verified active account bindings;do not claim permissions for them.
No real financial save used as QA. Private result:
local-evidence/financial-recovery-staff-followup.json. Live release unchanged:
6960b03,dpl_4bGJ2uVTf5jomvXHevND7bRpkqeR. Documentation retained for next release,
not pushed to trigger an unnecessary application deployment.

## 27 November: Verified Receipts Independent Of Price Reconciliation

ZNG-YEUE6V report:Vanessa cannot update paid total because of imported-allocation
wording. Actual read-only evidence:Corporate/native,6 RoyalBalcony,Johannesburg
10December,total10125,paid0,due10125,no payment or imported evidence rows.
Historical10->6 amendment changed agreed total but retained1563 gratuity. Notes
mention drinks;they do not authorise inventing new invoice components or payments.

Confirmed workflow gap:the financial editor preserves recorded payments and
validates priced/prepaid components;its generic allocation error applies to native
bookings too. Existing `record_manual_eft_payment_fee_aware_atomic` is already
independent of invoice decomposition. Installed rejecting-function inspection shows
the mismatch belongs to pricing/cancellation allocation,not receipt posting.
No original failed request payload was supplied;do not claim a failed EFT receipt
was found in Production. The correction supplies the safe existing operational
route rather than weakening legitimate unfunded-bar/component validation.

- Record payment beside the read-only paid amount opens the existing EFT form,
  using the same parent handler,mark-paid API,atomic receipt/evidence function and
  automatic Timeline audit. Existing standalone Record EFT also remains available.
- Same form moved unchanged into the existing lazy booking-controls module to
  retain its controls/style,enable actual isolated UI verification and protect
  the tight initial-route budget. No duplicate form/module/API/payment engine.
- Named staff enter verified amount,date and bank reference and save directly.
  No extra note/acknowledgement;server independently derives actual staff authority,
  supplies a clearly system-generated audit description and keeps SQL confirmation
  contract. Other staff's existing evidence/confirmation checks and permissions
  remain. No commercial override or price reconciliation is required to post money.
- Existing amount/date/reference,venue/role,duplicate,idempotency,receipt evidence,
  lifecycle,outstanding-balance,fee and ticket/notification rules remain. No
  aggregate paid amount is silently changed without a corresponding receipt.
- Generic allocation mismatch wording now refers to this booking,not incorrectly
  to imported data. Original financial evidence and historical prices are not
  corrected,normalised or repriced during payment recording. No migration needed.

Four authenticated actual component/API/temporary-SQL save/reopen cases pass:
Vanessa's verified profile/auth IDs,native and mismatched imported records at both
venues. Each records2500 (balance7625),then7625 (paid10125,balance0),retaining original
total10125/subtotal8562/gratuity1563 and imported source evidence. Structured receipt
rows2;retries idempotent,new duplicate-reference requests409,unprivileged403. No
reason/checkbox in named UI;backend accepts missing note/false extra acknowledgement
only because trusted authenticated identity resolves approved authority. Screenshots
390px show no horizontal overflow. Fixture-side notifications are blocked.

Eight focused EFT integrity tests pass,including immutability,reversals,provider
separation and the new payment-versus-pricing authority contract. TypeScript and
extracted-component/API/test/error-map lint pass. Existing large-page lint baseline
debt is not represented as a new green repository-wide lint run. Prior amendment/
authority tests reused. Read-only Production check:real booking/payment rows
unchanged;all8 active bound profiles retain all-location authority. Nomza/Tao still
require verified bindings. No real payment,booking,ticket or communication created.

Private evidence:YEUE6V-before/functions-before/rejecting-functions/protected-readback
JSON;YEUE6V-workflow-results.json and four mobile screenshots. Existing task records
and AGENTS updated;prior pending reconciliation/PayFast close-out records preserved.
Release/unchanged cloud budget/live evidence pending below. Frontend2 untouched.

### YEUE6V Production Release Evidence

- Applicationa13200b14e0b5ca5d5a7b2d00be1a5e2512e48c5 pushed Main,including locally
  retained220dfb8 and approved pending reconciliation/PayFast task records.
  Verceldpl_C3xa2bSRaW6mC44WbnAxT6JP74HH READY;deployment URL
  zingara-booking-platform-juicmjx5o-kaden-damons-projects.vercel.app. Independently
  inspecting actual book.zingara.co.za resolves the same deployment ID;full-SHA
  Production listing confirms the requested commit. No database migration applied.
- Standard Turbopack/npm build and UNCHANGED performance gate pass:raw1308837/
  1320000,gzip318758/320000,largest168974/170000 bytes. Lazy reuse reduced initial
  raw/gzip and largest chunk;no limit increase,compiler bypass or new dependency.
- Live public/admin pages200,unauthenticated mark-paid POST401. Actual consequential
  authenticated save/reopen evidence remains the four isolated component/API/SQL
  workflows described above;no live customer receipt was invented as a test.
- Post-release read-only real booking/payment comparison matches original snapshot:
  total10125,paid0,outstanding10125. Historical pricing/payment evidence and actual
  booking remain for Vanessa to amend. No actual emails or supplier notifications
  sent. Matching recent Vanessa issue query found no reference-linked record,so
  no issue or reporter-notification delivery was invented or retrospectively sent.
- Staff path:Edit Agreed Price ->Record payment beside Total Amount Paid,or existing
  Record EFT. Enter genuine amount received,date and bank reference;Save payment.
  No invoice reconstruction,commercial note or acknowledgement for named staff.
  Staff resolution note: "Payments can now be recorded without changing the pricing
  breakdown. Reopen the booking and choose Record payment."
- Evidence:YEUE6V-production-release.json,YEUE6V-production-build.log,
  YEUE6V-final-protected-verification.json and prior fixture results/screenshots.
  Final evidence-only close-out committed locally per README for next release;
  no redundant documentation-only deployment. Frontend2/checkpoints untouched.

## 27 November: Consolidated Operational Remediation

Status: RELEASED / READY; TARGETED CORRECTIONS VERIFIED; MATRIX LIMITATIONS RETAINED.

Existing control/API/SQL gap:FinancialReconciliationModal ->reconciliation API ->
protected component function still inherited COMP/positive-total restrictions;
zero retained-allocation fields were hidden. Metadata add-on edits could release
paid funds but were blocked,while the alternative price editor required retaining
the old addon total,creating a circular workflow. Customer reassignment required
a reason even for named staff. Reuse these existing paths,with receipt,revision,
lock,refund,venue and authorised-identity checks intact. Function-only1000 migration,
no new tables/columns/API/roles. No historical/customer changes authorised here.

Verification correction:prior fixtures sometimes normalised source components
before the action,and unit/source/budget evidence was overgeneralised to workflows
not actually exercised. Mandatory matrix below distinguishes actual authenticated
fixture saves/reopens,prior unchanged evidence,and still-unverified operations.
Do not call the consolidated acceptance complete while gaps remain.

### Operational Coverage Matrix

All named active identities retain all-venue scope;Nomza/Tao remain unprovisioned.
Fixture evidence is private local-evidence,not a Production customer mutation.

| Action / states | Legitimate restrictions retained | Completion / evidence |
| --- | --- | --- |
| Standard guest reduction,unpaid/deposit/partial/full | Cutoffs,paid-funds ceiling,refund authority,revision | Prior authenticated balance-allocation and bug39/40 workflow results;unchanged evidence reused |
| Corporate reduction,known native/imported/converted | Exact original components,paid funds,locks | Prior financial-recovery-workflow-results:8 saves/reopens,Lisa25->21 included |
| Historical unknown attendance reduction | Preserve ALL existing money,never invent credit | Same prior authenticated unknown-source fixture,43312.50 retained |
| Rasmus PB4 and agreed-price correction | Public PB6–8 unchanged,physical fit,receipts | Prior operational-rasmus/fatima workflow results,both venues |
| Meditech unpaid60->20 | No unpaid refunds/bar,release attendance capacity | Prior unpaid-corporate-workflow-results,total32400;actual authorised YHKCS7 record/export evidence reused |
| Balance allocation12->9 | Paid funds only,no forfeiture allocation,no fake receipt | Prior balance-allocation-installed-workflow-results,6352.50 tickets+preserved10 fee=6362.50 overall |
| Eligible/exceptional bar transfer incl gratuity | Named authority,paid ceiling,remaining gratuity | Prior operational-rasmus/fatima authenticated saves,both venues |
| Known priced guest increases / NYE | Existing agreement/full-payment ticket guard,locks | Prior bug38/balance Corporate increase evidence;new free-agreement path pending |
| Agreed pricing/discount/gratuity edits | Paid evidence immutable,reserves funded,exact components | Prior evidence plus4 actual COMP UI/API/tempSQL price/discount/increase saves/reopens,native/imported,both venues |
| Trade exchange | Noncash deduction,not payment,exact authorised quote | Prior authorised-quote-workflow-results,18112.50 less14196.23=3916.27 |
| Record independent partial/full verified EFT | Genuine receipt/date/ref,duplicate guard,no pricing prerequisite | Prior YEUE6V-workflow-results:4 actual Vanessa UI/API/tempSQL workflows,both venues |
| Add-on charge/removal,paid/COMP/unknown/Buyout | Dietary cutoffs,accurate components,no automatic refund |6 authenticated API/tempSQL saves/reopens plus4 Buyout cases,both venues;unknown money preserved explicitly |
| Buyout/multizone price/count/allocation | Fixed contractual package,real table fit,no invented seats | Prior operational-completion-results:4 authenticated workflows,both venues |
| Temporary table create/edit/assign/remove | Existing table access,assigned capacity/conflict guards | Prior temporary-table-workflow-results,both venues |
| Permanent table seats/capacity | Kaden/Fatima only,public120/125/138/32=415 | Existing permission/regression evidence reused;no change |
| Manual zone/table set and splitting | Explicit manual set,real fit,no automatic splitting/conflict | Prior operational-completion actual table-set assignment;other split combinations not newly exercised |
| Payment link refresh | Current balance/fee,invalid old link,no duplicate attempt | Prior balance-allocation/bug40 actual API workflows |
| Customer reassignment | Authenticated management,existing target,active lock/revision,no merge |2 authenticated Lisa API/tempSQL saves/reopens,both venues,no reason;original money/receipts unchanged |
| Booking cancellation | Original refund/accounting authority,atomic lifecycle | Named direct-save source confirmed;full new authenticated fixture not yet verified |
| Booking reinstatement/expired paid recovery | Live capacity/authorised exact recovery,ticket entitlement | Prior explicit XQU79F/X94SUT recovery evidence;not general new fixture coverage |
| Show transfer | Capacity,paid evidence,QR/lifecycle consistency | Source review only;new authenticated completion unverified |
| Standard/Corporate/COMP/Buyout creation | Existing signed staff handoff,capacity,pricing,duplicate guards | Prior release/source evidence only;full current authenticated creation matrix unverified |
| Ticket issue/reissue/confirmation/resend | Payment eligibility,security,duplicate prevention/preferences | Prior ticket/notification evidence reused;no actual customer communications in QA |
| Financial summaries/Table Plans/Function Briefs | Original formulas,one financial total,exact mappings | Prior Meditech/Vodacom export evidence;changed component scenarios pending consistency checks |
| Operational notes,attending guest and dietary quantities | Existing identity/projection/dietary ordering cutoff | Existing metadata path retained;new monetary-addon path saves same approved metadata atomically |
| Function Brief/bar brief/checklist editing | Existing booking access,venue scope,document revision | Existing direct-save PUT/SQL reviewed;prior Vodacom Function Brief verification reused,not newly exercised |
| Archive/restore and legacy deletion | Existing destructive-administration access,locks,venue scope | Archive unchanged;legacy deletion missing auth guard corrected,unauthenticated401/restricted403 verified without deletion |

Current genuine restrictions are not commercial approval substitutes:refund and
accounting authority,permanent-seat privilege,paid evidence integrity,concurrent
edits,conflicting physical seating,public limits and ticket eligibility remain.
Full cancelled/transfer/creation completion must not be claimed from source alone.

### Targeted Results Before Release

-18 newly exercised authenticated cases:4 actual financial-modal browser/API/tempSQL
  COMP native/imported price/full-discount/increase workflows;6 monetary-addon API/
  tempSQL cases;4 Buyout addon cases with/without prior allocation;2 customer
  reassignments;2 zero-ticket/charged-extra attendance increases. Both venues,actual
  verified Rasmus/Lisa/Vanessa profile/auth identity pairs,synthetic data only.
  API-only cases are not represented as full browser interaction tests.
- Paid addon removal reserves released funds in the EXISTING refund-review component,
  not a cash refund or bar-credit invention. Existing add-on gratuity calculator is
  reused unchanged. Buyout original contract snapshots/guest-cancellation exclusion
  remain. Reliable current allocation/contract components are consumed first;
  genuinely missing itemisation retains financial amounts,not invented line items.
  Current agreed pricing remains separately editable;no guessed historical invoice.
- Explicit zero-price agreement is retained on later increases,including imported
  bookings and complimentary tickets with separately charged extras. Old deposit/
  catalogue provenance must not override a current protected agreement.
-33 focused tests pass;4 actual SQL rejection/rollback guards pass (unrelated
  identity,immutable receipts,stale revision,late audit failure rolling back price/
  links/audit).2 HTTP legacy-deletion denials pass before mutation. Previous recent
  guest-reduction,EFT,temporary-table,NYE and report evidence reused,not rerun.
- Temporary management-CLI authentication HTTP500 interrupted one verification run;
  completed cases retained and only unfinished cases resumed. Not evidence of a
  customer-facing outage. QA creates no real booking,receipt,ticket or email.
- Private operational-remediation-{workflow,special,zero-ticket-extras,guard}-results
  JSON and Johannesburg progress JSON contain fixture evidence. Cape Town COMP
  passes were observed in tool output before interruption;not fabricated as a fresh
  later run. Original-function captures provide function rollback,not business data.
- Function-only1000 migration,final types/lint,unchanged cloud budget and actual
  Production alias/function/read-only protected-record verification gates follow.
  Do not claim untouched creation/show-transfer/full-cancellation branches received
  fresh authenticated end-to-end verification:the matrix retains those gaps.

### Function Migration And Release Boundary

Function-only20261127100000 applied after temporary-table rollback tests and MD5
guards against the four exact installed definitions. No schema columns/tables,
business-data statements,automatic repricing,staff grants or migration-ledger
repair. Prior known ledger discrepancy remains outside scope. Original definitions
retained privately in operational-remediation-original-functions and basis-before
JSON for selective function rollback;do not erase historical bookings to roll back.
Final TypeScript,scoped lint and diff checks pass. Seven protected real bookings
were snapshotted read-only before applying;post-install comparison and deployment
evidence follow. App commit/cloud build/unchanged budget/live alias pending.

### Production Release Evidence, 27 November

- Application9dd974259e094b1ea5796a908e7b8d1caf5e1fa6 pushed Main with the pending
  1be3160 evidence-only close-out. No unrelated source,private fixture payload or
  Frontend2 changes included. Only function migration20261127100000 installed.
- Verceldpl_6viyiD8CWAyCjYQq2vu9x43djo3r READY. Exact-SHA Production listing,
  deployment metadata and independent book.zingara.co.za alias inspection match.
  URL:zingara-booking-platform-mcoz1prnk-kaden-damons-projects.vercel.app.
- Standard clean cloud build passes unchanged budgets:raw1308883/1320000,gzip
  318761/320000,largest gzip168979/170000 bytes. No dependency,budget increase,
  compiler/parser bypass or ordinary-list loading query added. The metadata save
  uses one indexed on-demand financial-basis RPC only when addon charges change;
  legacy deletion resolves venue only when that destructive endpoint is requested.
- Live /book and /admin200;unauthenticated mark-paid POST401;legacy booking DELETE
  now401 before mutation. No authenticated customer payment,delete,booking save,
  ticket issue,refund,link initiation or email was performed in Production QA.
- Final read-only function/permission/binding verification:atomic-addon edit,
  protected zero-ticket agreement and Buyout component recovery installed;anon
  and authenticated direct protected-function EXECUTE false. All8 verified active
  bound profiles retain all-venue authority. No staff role,identity,email or account
  association changed;Nomza/Tao remain pending verified provisioning/binding.
- All7 protected real bookings plus related payments,tickets and show-table rows
  exactly match before-migration snapshots,including YEUE6V,GSBYVL,VPU56U,YHKCS7,
  6F3BT2,XSUC8A and86Q76S. No invented payments or historical financial corrections.
- Evidence:operational-remediation-production-release.json,production-build.log,
  production-readback.json,protected-before.json and original-function snapshots
  under private local-evidence/. Authenticated operational evidence remains the18
  isolated cases and prior unchanged evidence above,not invented live staff saves.
- Coverage limitation remains explicit:untouched full creation,show transfer and
  full cancellation have no fresh complete authenticated fixture run in this task;
  changed-state exports have stored-value/prior report evidence,not a new export
  download for every case. Do not describe this as exhaustive operational sign-off.
  No known newly confirmed blocker was knowingly left hidden as a passing check.
- No current reference-linked new issue ID was supplied for this consolidated
  task;no retrospective bug completion or historical reporter email was fabricated.
  Final evidence-only close-out is committed locally for the next authorised release
  per README,without a redundant documentation-only Production deployment.

## 1 December: Agreed Price Below Recorded Payments

Approved task ZNG-AHWAZ6:Lisa cannot save99450->57460 while paid99450.
Read-only evidence confirmsCorporate/corporate-direct,38guests,one99450payment,
fullypaid,due0. No booking amendment authorised here;leave actualbooking unchanged.
Rootcause shared bookingReconciliation.validateFinancialReconciliation plus
reconcile_booking_financials_atomic both reject paid>newtotal despite existing
operational component editor and immutable-paid checks. All equivalent named
staff component price edits share this restriction;not a venue-specific defect.

Reuse existing FinancialReconciliationModal,monthly-independent reconciliation
API,component-validated protected function,metadata and Timeline. Permit retained
overpayment only when authority is established server-side,paid exactly matches
saved amount,and protected operational component context is present. Preserve
actual payments,paid totals and existing financial components;due clamps0,paid
statusfullypaid. Difference is unallocated payment,not automatically refunded,
forfeited,reserved for refund or transferred tobar. Priceeditor displays excess
on preview/reopen;metadata and audit retain amount without new schema columns.
Component paid values capped by actual obligations rather than inflated by excess.
Payment links invalidated through existing path;no additional charge created.
No newworkflow,reason,warningacknowledgement or commercialapproval. Financial
component validation,receipt floors,refund/accounting limits,locks,revision,
security-definer grants and publicbooking restrictions unchanged.

Migration20261201140000 changes only2 existing protected function definitions.
Capture originals privately;apply only after rollback-temp-table full workflow
verification,using established exact-function hash guards and one ledger entry;
do not run unrelated pending migrations. No historicalrows/data adjustments.
Production inspection confirms8 active approved identities and existing booking
constraints/triggers.13 targetedtests,TypeScript/lint pass;actual signedLisa
browser/API/tempSQL saves/reopens pass for five original-state cases: native
Corporate at both venues, imported, partially paid and unpaid. Preserved receipts,
QRs, table assignments and guests; exact component totals and unallocated excess;
stale payment links revoked, automatic Timeline audit, no extra reason/control.
Five SQL guards pass (bare-function context, changed paid, unrelated staff, stale
revision, late-failure rollback). Authenticated API guards pass for missing auth,
unrelated staff, changed paid, invalid component sum and stale revision.
These are isolated Lisa-equivalent authenticated workflows, not a consequential
Production save or eight separate staff logins. Actual ZNG-AHWAZ6 stays unchanged.
Frontend2 and runninglocalport3000 untouched. Release evidence pending below.

Migration20261201140000 applied with exact original-definition hash guards and
one scoped ledger entry. Independent readback confirms actual booking/payment
rows exactly unchanged; anonymous/authenticated direct SQL execute still denied.
No other migration, booking, payment, ticket or communication changes performed.

Release0a2ea4e855f144e3f8d2408910722b9ed32989dd includes the scoped correction,
function migration,AGENTS and task records,plus previously pending90cd67d docs.
Vercel dpl_2kD5KoVmPesGhtSUrnoCF4ESxvTd READY;exact commit and
book.zingara.co.za alias match. Clean cloud build passes existing fixed budgets:
1309221/1320000raw,318789/320000gzip,168985/170000largest. /book and /admin200;
unauthenticated reconciliation401. No budget increase or new dependency.
Live function readback and immutable original booking/payment comparison pass.
Authenticated operational evidence remains five isolated component/API/SQL
saves/reopens,not a real financial amendment. Lisa can refresh/reopen the existing
agreed-price editor;57460 keeps paid99450,due0 and41990unallocated. Actualbooking
unchanged,so Lisa still needs to make her authorised amendment. No automatic
refund,bar credit,forfeiture,receipt or communication. Frontend2/server untouched.
Post-release evidence-only records committed locally under README's next-release
exception;do not trigger a second application deploy for Markdown housekeeping.

## 1 December: Correcting An Erroneous Manual Receipt

Kaden's latest authority supersedes the earlier assumption for ZNG-AHWAZ6:
Lisa confirms actual total and payment57460,not99450. Correct both inProduction,
zero due,no refund/newcredit. Current authoritative entry is one manual_eft99450,
bankrefLRCPT101,with immutable manual evidence and no provider ID/gross/refunds.
No independent bank statement was provided;do not claim provider/bank verification.
Lisa also reduced38to32and allocated15701.06to bar after the previous snapshot;
preserve those later changes and existing gratuity/components except the agreed
ticket-price adjustment,using the established editor's total-difference method.

Root cause:existing editor disables paid for all named staff;component API and
protected wrapper enforce unchanged paid. Manual entry correction is not a refund.
Reuse the same financial editor/API/atomic function. Named identities can reduce
the erroneous manual receipt;never add a receipt through this path. Match exactly
one successful non-provider manual receipt and reconcile all successful receipts
to saved aggregate. Keep original immutable evidence and full original receipt
snapshot in the existing audit,update active receipt/booking atomically and retain
receipt ID. No refund,bar credit,forfeiture or duplicate payment. Guard reserved
allocations against corrected paid. Provider/legacy floors,refunds,reallocations,
locks,revisions,components and named identity checks preserved;no permission grant.
The existing Timeline labels the correction plainly. No reasons/confirmations added.

Three authenticated Lisa-equivalent actual component/API/tempSQL saves/reopens
pass at both venues and imported. Same32guests,QRs,tables,original manual evidence
and bar allocation;57460total/paid,zero due/excess. Nine SQL guard/rollback checks
pass:increased-paid,unrelatedstaff,stale,provider,legacy,receipt sum,refund,otherlock,
late failure. API access/validation guards pass.22 focused tests,TypeScript/lint
pass;reuse earlier unaffected price-only evidence. No physicaliPhone claim.
Function-only20261201220000 migration and release/actual amendment recorded below.

Function-only20261201220000 installed with original-definition hash guard and
readback;booking/payment rows unchanged at installation. Direct anonymous and
authenticated SQL access remains denied. Released4ad66db2756d076e94cb455cd51e4cf8bfc738aa;
Vercel dpl_DpzTNNmQGm9gosxTUoPV5fHKU18N READY,exact live alias/commit
match. Existing budgets pass1309221/1320000raw,318789/320000gzip,
168985/170000largest. /book and /admin200;unauthenticated financial route401.

Authorised real-booking rollback preflight rejected while Lisa's edit lock remains
active. Read-only check confirms unchanged revision/total99450/paid99450/due0;
this is lock protection,not a failed correction or data mutation. Requested Lisa
close Booking Details;no lock forcibly released or overwritten. Actual amendment
and independent reopen pending. Reuse the prior AVA one-off session-local copy
of the protected component function with exact booking,amounts,components and
verified Kaden identity,marked automated maintenance. No permanent permission
grant or false attribution to Lisa. Do not claim the real booking corrected yet.

Completed after user confirmed Lisa closed Booking Details. Rollback preflight
passed,then the exact authorised atomic correction committed. Independent read-only
reopen matches saved booking/receipt/evidence/ticket/table/refund snapshot:57460total,
57460paid,0due,fully_paid,32guests,one receipt with its original ID. Old99450manual
entry remains in immutable evidence and original receipt audit snapshot;active
receipt now57460,so payment readers and booking aggregate agree. No new payment,
refund,forfeiture or bar credit. Existing15701.06bar,9305.26show gratuity and10other
retained;32443.68ticket component uses the established editor's agreed-total
difference method,not invented tax/gratuity. Existing tickets/QRs,table assignments,
guest count and refund rows exactly unchanged. No communications sent.

Real write uses prior session-local maintenance delegation bounded to exact
reference,expected revision,57460total/paid,components and verified Kaden identity.
Audit explicitly identifies authorised automated execution. Installed public
function definition checked unchanged;no persistent permission changes. This is
not a claim of an actual Lisa browser login;actual authenticated UI/API saves and
reopens were isolated fixtures,while real data was saved through the existing
protected financial workflow and independently read back. Private evidence:
manual-correction-applied.json,manual-correction-reopened.json and associated
workflow/guard/release files. A private preflight assertion needed JSON operator
parentheses corrected;its failed transaction rolled back completely before the
successful preflight/write. No application change or data bypass was needed.
Frontend2 worktree,checkpoints and running local server remain untouched.

## 2 December: Imported Deposit Correction Versus Additional Receipt

Approved Colleen Naidoo correction:DP-JHB-6655097FEF2C,JHB5Dec2026at17:00,
6guests,total11520,paid3300,due8220. Read-only records:original Dineplan import
prepaid card2200;Michael's07:09:34UTC manual EFT3300adds to2200,giving5500.
His preceding financial edit preserved paid2200;subsequent guest increase4->6
retained5500. This is confirmed add-versus-replace UI/workflow use,not a duplicate
provider callback. Original source/evidence immutable;no bank statement supplied.

Yesterday's manual correction had three gaps:decreases only,receipt-sum equals
saved paid (excluding imported money),and editor requires historic price components.
Current exact-state authenticated fixture exposed the disabled paid input. Extend
the same editor/API/protected component wrapper with a payment-only imported path:
unchanged total and no reconstruction of unavailable original prices. Replace
recorded aggregate;retain original import and all existing receipts. Do not add
corrected total to old import or invent a payment delta. Source/provider/receipt
floors and refunds/reallocations remain protected;no permission changes. Financial
links revoke via existing wrapper. Audit retains original import/receipts and
before/after paid;Timeline labels imported correction plainly. Existing controls
now distinguish Correct Payment Details from Record Additional Payment,including
additional amount received field. No new workflow,acknowledgement or mandatory reason.

Three actual authenticated UI/API/tempSQL saves/reopens pass for JHB/CPT5500->3300
and original import2200->3300without new receipt. Existing price,source evidence,
receipts,guests,tickets/QRs and tables preserved. Equivalent named-authority
Rasmus fixture,not a fabricated Michael login. Shared identity rules cover named
active staff;reuse yesterday's identity/permission evidence.23 focused tests and
TypeScript/lint pass. SQL guards/function migration/release/actual correction below.

Nine targeted SQL guard/rollback checks pass:receipt floor,provider,legacy floor,
missing source,refund,other staff lock,stale revision,unrelated identity,and late
failure atomic rollback. Existing additional-receipt code remains additive and
unchanged,including evidence and idempotency. Only its labels clarify additional
money;no new payment mode or duplicate component. Imported correction with no
financial components explicitly routes to the existing protected overload with
NULL components;the payment-only branch requires unchanged total and no retained
allocation requiring funding review. Never guess old price components.

Released97dc388a4165cc0b1e22ab1dec9c8a27f7fdd166;Vercel
dpl_Bg4pkKBEF4vYbw1kQsrKP6VYRQxN READY,exact book.zingara.co.za alias and
commit verified. Existing fixed budgets pass1309224/1320000raw,318790/320000gzip,
168986/170000largest. /book and /admin200;unauthenticated reconciliation401.
Function-only20261202090000 installed with exact original-definition hash guard
and readback;direct anon/authenticated SQL execute remains denied. No other
migration or permission change. Previous pending documentation commits included.

Actual Colleen correction:successful rollback preflight,then atomic save and
independent read-only reopen. DP-JHB-6655097FEF2C,total11520,paid3300,due8220,
6guests,deposit_paid. Original2200Dineplan source and3300manual receipt/evidence
unchanged;no fictitious1100receipt,no refund/bar credit/forfeiture. Entire active
receipt,legacy evidence,tickets/QRs,tables and refund snapshot unchanged. Financial
total/subtotal/gratuity unchanged;only paid/balance/status metadata and audit
updated. Additional payment links are not created or sent;old active links revoke.
Existing session-local maintenance delegation restricted to exact reference,
revision,11520/3300,NULL components and verified Kaden identity;automatic audit
describes authorised automated execution. Public function definition checked
unchanged by maintenance;no attribution to Michael as the executing operator.
This is real protected-function save/readback plus isolated authenticated UI/API
save/reopen,not a claim of a live Michael browser login. No customer communications.
Evidence private imported-correction-{before,installed,workflow-results,
guard-results,applied,reopened,production-release}.json;do not commit customer data.
Final evidence-only docs retained locally for next authorised release;Frontend2
and its server/checkpoints,all unrelated uncommitted work preserved.

## 2 December: Platform-Wide Financial Projection Audit

Authority:user requests all-booking financial audit and supported corrections;
later expressly holds Blair ZNG-44CTHV pending Sharon. No change to that booking.
PayFast332930775confirms5500allocated+10fee. Original10guests17325including
historical1925gratuity.7Oct two guests added at550deposit rather than saved1540
ticket rate (already-fixed BUG36 path),then Sharon changed total18425->6600for
deposit payment. Notes still18425/due12925;columns6600/due1100. Do not reinterpret
historical upfront gratuity using post5Nov venue-paid policy,or guess agreed price.

Read-only indexed keyset batches1500,20s statement bound,all dates,both venues:
9848bookings,JHB5590/CPT4258;origins6407public/1214staff/1775imported/448Corporate/
4unknown.769raw flags:574stale fixed-deposit percentages,134cached summaries,
44raw balances,25source-paid mismatches,9deposit-sized totals,2component sums.
These overlap and are indicators,not proven loss or authority to rewrite finances.
One component difference exactly equals9600add-ons (supported existing Corporate
representation);cancelled balance semantics must not become collectible debts.

Existing BUG40 evidence confirms23active native unpaid raw-balance candidates,
zero receipts/legacy/refunds,unchanged price. Raw due correction172733,not new
sales,cash or newly imposed prices.65cached-summary candidates match recorded
financial amendment values;refresh six existing cache fields only,no money change.
Three additional cache candidates (ZNG-PBEY3Q,ZNG-LEKZW5,ZNG-6RY46K) excluded
when full historical amendment review found earlier deposit-rate additions.
89deposit-basis addition events checked,73events/62native bookings below saved
ticket rate;14future. Later discounts,retained values,venue settlements and agreed
arrangements need validation before any retrospective price change. Hold all62.
Nine deposit-sized totals are especially clear operational-review candidates:
ZNG-LNLM2Q,ZNG-S8YENU,ZNG-VEGS6A,ZNG-5ZYAFY,ZNG-F6D26H,ZNG-U3MERZ,
ZNG-YQTFTH,ZNG-WES8UA,ZNG-44CTHV. Future urgent:Blair tonight;VEGS6A29Jan2027.

Reuse existing paymentControls,Admin financial function,payment-link selector,
TablePlan payment metadata/summary,financial RPC and audit. Shared saved-deposit
calculation fixes fixed-per-guest display;existing percentage terms retained.
No current settings lookup or guessed550default. Payment links already use saved
per-guest amount,so align displays without adding queries. Function-only balance
repair permits same total/paid only when balance/status actually differs;all
existing actor,revision,financial evidence and no-op protections retained.

38pricing/payment tests+54TablePlan/FunctionBrief/financial report tests pass;
TypeScript/lint pass. Actual extracted Admin financial function,TablePlan summary
and payment-link selector reconcile Blair's unmodified6600/5500/1100 columns;
deposit display6600not2096. Native unpaid projection cases agree across23records.
Both-venue protected SQL fixture save/reopen passes;no payment/ticket/table change.
Dry-run91superset passes including protected Buyout and Blair hashes;88final scope
after excluding3pricing-review cases. No invented money,automatic refunds,bar
credits,fees or new communications. Final release/write/readback/review evidence below.

Final catch-up inspected two public creations during scanning:9850audited,
JHB5592/CPT4258,all dates/origins.695unique confirmed projection/display cases,
not695incorrect prices:574fixed-deposit displays overlap124stored repairs.
23native unpaid balances and65audit-traced summaries committed and independently
read back. Additional successful-receipt matching (only paid/balance keys stale,
price unchanged,no price-review history/refund) supports36more summaries;these
also committed/read back. Total124repairs=23balances+101summaries,zero skipped.
Tonight's GQB4JF,SCRLDC,F3RRHL,WLU9TU are in the latter36. All receipt/import
evidence,tickets/QRs,table assignments,Buyout records and Blair hashes unchanged.
No total/paid/VAT/gratuity/financial-component changes. Raw outstanding correction
172733 (94920future) aligns stored balances with already-confirmed obligations;
not a newly imposed price,new cash,automatic customer demand or proven loss.

Remaining117unique records need source or commercial review;18future. Overlapping
reasons include62historical deposit-rate amendment bookings,unsupported summary
contradictions,25historical source-paid discrepancies (including COMP cases where
source classification must be confirmed),Corporate contractual balances and4
unknown origins. Do not infer missing cash from a numeric import value or call
them all erroneous. No unsupported historical repricing. Blair stays unchanged
pending Sharon;no presumed agreed full total or gratuity reversal. Per-book lists
and before/after snapshots remain private in platform-financial-final-findings.json,
platform-financial-reconciled{,-receipts}.json and corresponding reopened files.
The original all-booking scan and historical audit evidence are retained separately.

Application8ab3cef229fdb9206edd94b6e6aab5d17024a285 READY at
dpl_Fxd4U8Hw9QadKdD9p5WjKooZWjxg,exact live alias/commit. Budgets
1309744/1320000raw,318943/320000gzip,169058/170000largest;no increase.
Public/Admin200;unauthenticated financial401. Balance-only function installed,
readback confirms unchanged direct-client execute denial. Preserve review/evidence
distinction:source-function/SQL fixtures and independent real data readback,not
a claim of full authenticated live export/browser/physicaliPhone QA.

Recurrence inspection found current manual EFT receipt and false-entry reversal
writers update authoritative amounts but not embedded financial summaries. Extend
those two existing procedures atomically with amountPaid,balanceDue,totalPrice,
paymentStatus only;no receipt,refund,pricing,permission,idempotency or ticketing
logic changes. Function-only20261202140000,exact original-definition guards and
no business-row updates on install. Both-venue temporary SQL record/reverse tests
pass with correct summary and preserved receipt values;one focused regression
added,93unique tests in task plus reused unaffected evidence. Final release below.

Final release b319b3b110c083c6c7c35090e8a1dbb5b2d642d1 includes first application
8ab3cef and writer recurrence fix. Vercel dpl_GyFHSCNUo569AGUEijvTvUUhjJTW
READY;exact Production alias book.zingara.co.za and commit match. Budget passes
1309744/1320000raw,318943/320000gzip,169058/170000largest without changes.
Public/Admin200;unauthenticated reconciliation401. Both manual writer functions
read back with paid/balance summary sync;anon/authenticated direct execute remains
denied. Install writes no business rows. Tests use isolated receipts/reversals only.

Management closeout:9850financial records screened,695unique confirmed projection/
display cases,124stored repairs independently reopened (23balances/101summaries),
574fixed-deposit display corrections. Categories overlap;do not add them together.
Raw outstanding+172733,including94920future,with zero price/paid/receipt changes.
This is stored projection alignment,not newly collected cash or proven loss.
117unique cases require source/commercial verification;18future. Their roster is
private platform-financial-final-findings.json (corrected and pending arrays).
Remaining price/source differences have no verified monetary adjustment authority
until facts are established;do not force current rates onto historical agreements.
Blair unchanged throughout,confirmed by protected before/after hashes. Await Sharon.

No changes to actual pricing,VAT,gratuity,payments,seating,ticket identities,Buyouts,
source evidence or permissions;no customer communications. All old snapshots and
rollback evidence preserved. Full live browser/export file testing was not repeated;
actual source financial functions/report regressions,protected SQL workflow fixtures,
Production function readback and real saved-record readback are the evidence.
Existing unrelated dirty records and isolated Frontend2 worktree/server untouched.
Evidence-only closeout records committed locally for next authorised release per
README;no redundant Markdown-only Production deployment.

## 3 December 2026 - BUG-000043: Verified Nomza Identity Binding

STATUS: RELEASED / READY / BUG-000043 COMPLETED / NOTIFICATION VERIFIED

Kaden explicitly confirmed Nomveliso Ndandani is the approved staff member Nomza.
Existing active profile f9cdfe03-ccb8-4c19-9ce8-5f6d52407f60, auth identity
d189da04-076c-4491-8e29-78b136ef6b2e, already has Super Admin, all-venue scope,
bookings:manage and bookings:reconcile. Earlier "Nomza unprovisioned" statements
are superseded for this verified identity only. Tao remains unverified; no account
was created or role/credential/profile permission changed.

BUG-000043 (58d89508-f5ae-4004-a9e8-8735412681b5) captured
CONTRACTUAL_CANCELLATION_REVIEW_REQUIRED, HTTP409, version b319b3b, at
3 December10:54:02 SAST. Request cpt1::iad1::lfzqg-1796287979477-f5bbe580f2c5.
Although quick reporting labels booking errors "save booking changes", the only
Admin origin of this exact error is cancellation-preview/cancellation in the
existing bookings/manage route. openCancellationModal requests this preview
before cancellation can be saved. No cancellation saved; the last successful
change was removal of one Strictly Halaal add-on at10:52:46 SAST. The error report
does not capture her intended cancellation reason; do not invent one.

ZNG-E9CRQU: Johannesburg18December17:00,10PrivateBooth guests, total14401.67,
paid0, due14401.67, unassigned, no issued tickets. A saved12-to-10 reduction
valueAllocation triggers the retained-agreement guard even on Standard bookings.
The shared application and SQL allowlists omitted Nomza's actual profile, despite
the26November authority. Do not remove the contractual/refund guard globally.
Extend src/lib/bookingOperationalAuthority.ts and the same existing database
authority function via20261203100000_nomza_operational_identity.sql. Existing
active/auth/permission checks, all other staff bindings, refund/accounting and
permanent capacity controls remain unchanged; no new controls/workflows.

Verification/release evidence will be appended below. Private original-state
snapshots and fixture results: local-evidence/bug43-{before,context,workflow-results}.json.
Production booking/payment/ticket/table and staff-profile readbacks must remain
unchanged. No PayFast credential/configuration or Frontend2 work authorised.

31 focused tests pass (authority, cancellation policy, issue notification), plus
TypeScript and targeted lint. Four original-state signed authenticated API plus
actual atomic SQL temporary-table cases pass: Johannesburg/CapeTown, unpaid and
part-paid. Existing contractual guard reproduced before identity correction;
preview then direct save then reopen shows cancelled only in isolated fixtures.
Payment rows and retained allocations unchanged, no automatic refund; stale409,
unauthenticated401, unrelated403, wrong-auth SQL false and idempotent replay.
Cancellation Timeline records Nomveliso's real identity automatically. Fixtures
roll back; no live booking cancellation or payment communication. Full GUI save
on the real booking is deliberately not performed. Existing broader unchanged
operational-path evidence reused, not a new claim to retest every staff workflow.

### Release And Completion Evidence

Commit12fc76e26691aae27701aafcbd9418d88e3871d6 pushed to Main, including previously
local evidence-only9b2c63f under the README's next-authorised-release workflow.
Vercel dpl_4n3AizwpbnGKJJs7w6giYbtJFVTb READY;livebook.zingara.co.za resolves to
that deployment;buildlog identifies12fc76e. Existing immutable budget passes
unchanged:raw1309744/1320000,gzip318943/320000,largest169058/170000. Public/book
and/admin200;anonymous POST bookings/manage401. No additional runtime queries,
dependencies,UIcontrols or financial algorithm changes.

Function-only20261203100000 applied transactionally with exact prior-definition
MD5 and verified active staff/auth guards. Readback differs only by Nomza UUID;
wrong-auth false,anon/authenticated execute denied,service_role execute retained.
Original booking,payment,ticket,seating and staff-profile snapshots unchanged.
Credentials,roles,existing grants,refund/accounting permissions and history intact.
Rollback source is captured privately;reverse only the binding and migration
ledger for this change if necessary,never business records or unrelated work.

Existing authenticated Kaden Admin session completed BUG-000043 using the actual
System -> Issues controls:verified completion checked,save successful,reopened
record shows Completed/Fixed and Resolved in28minutes. A separate in-app browser
session reused the existing authentication without extracting tokens or changing
credentials;native Chrome was actively used elsewhere and was left alone.
No impersonation of Nomza's Production session or live cancellation QA occurred.
The original-state signed Nomza fixtures establish her authenticated save/reopen.

Report created3December10:54:02.746877 SAST;genuine completion11:22:03.689374 SAST,
elapsed1680.942497seconds. Recorded notes: "This issue has been fixed. Please
refresh Admin, reopen the booking and try your change again." One delivery for
this issue and one matching Communications record both status sent,11:22:11.581
SAST;message displays Resolved in28minutes and correct reporter/notes. This is
SMTP acceptance,not inbox confirmation;no mailbox checks,resends or backfill.
Evidence:private bug43-{installed,production-readback,release,notification}.json
and bug43-build.log. Final evidence-only Markdown commit remains local for next
authorised release to avoid an unnecessary second Production deployment.

Operational outcome:Nomza's previously approved all-location authority now uses
her verified identity through the same shared application and SQL workflows as
the other bound staff. Existing contractual handling for non-authorised users
and genuine refund/security guards remain. Tao's binding is not silently added
from a display-name assumption;verification remains a separate pending action.
ZNG-E9CRQU is left for staff to amend. PayFast preparation,unrelated dirty audit
records,and isolated Frontend2/server remain untouched by this release.

## 3 December 2026 - Complete Ten Bindings And BUG-000044 Role Consistency

STATUS: RELEASED / READY / TEN BINDINGS VERIFIED / BUG44 COMPLETED / EMAIL SENT

Explicit follow-up confirms existing Nomveliso(noms),Nosi(nosi),Tao(tao) accounts.
Read-only Production verifies all ten approved named profiles active,all-venue,
bookings:manage. Nomza/Nosi already bound;Tao Marshall's exact supplied email
identifies profile2e182e3f-0e4d-4843-89ff-fe2539d05c96,
auth51524ab7-0f26-4828-a276-56667f144fa1. Supersedes Tao-binding-pending notes above.
No account creation,role,credential or profile changes required.

Lisa remains profilefe8dff17-a040-4296-afa1-49c058d070f4 with current Box Office Staff
role and bookings:manage,but no role-level bookings:reconcile. Existing identity
helper recognises Lisa but the reconciliation GET/POST and Admin variable still
check only role reconciliation. Existing SQL helper also requires that role grant,
and underlying amendment primitives repeat it. This is a shared permission-path
mismatch,not a booking financial defect. BUG44(9219e1bd-91ad-47b9-b16a-146bef795010)
is Lisa's matching in-progress permission report. BUG43 remains completed;no resend.

Reuse existing GuestCountReconciliationModal,bookings/reconciliation,shared binding
and nine underlying Standard/Corporate/native/imported amendment predicates.
Honour active verified identity plus bookings:manage alongside ordinary existing
reconciliation permission. Do not add bookings:reconcile to roles or the general
session permission list:that could broaden restricted accounting/Xero access.
Function-only20261203120000 retains calculations,identity/auth,scope,financial
evidence,revision/edit-lock checks and existing ACLs. Tao added to same shared
allowlist;all other nine bindings retained. No new controls or approval steps.

ZNG-CWDU6H current original state:40PrivateBooth guests,CapeTown4December2026,
total64800,paid64800,due0,converted Corporate with no structured financial
reconciliation or legacy component rows. Tests use this saved state without
normalising pricing;do not invent a gratuity split. Actual live booking untouched.
Private evidence:box-permissions-{before,context}.json. Targeted signed original
Lisa-role component/API/atomic SQL fixtures,ten-binding checks and prior unaffected
evidence are the verification plan;report remaining limitations explicitly.

33 focused tests pass:ten-binding authority,actual API permission predicate for
all ten manage-only fixtures,retained role reconciliation access,reconciliation
regressions,refund authority and permanent/temporary Floor safeguards. TypeScript
and targeted lint pass. General role/session permissions are not expanded.
Existing BUG43 cancellation and notification evidence reused,not repeated.

Signed Lisa BoxOfficeStaff session -> actual GuestCountReconciliationModal ->
existing API -> actual captured current atomic SQL -> reopen passes at both venues.
Original converted booking is copied without financial normalisation;representative
40->39 guest change saves64800total/64800paid/0due using the existing unitemised
attendance-only path. This is not a claim that39 was Lisa's unrecorded target.
Known native deposit12->9 also saves/reopens at both venues:6600paid unchanged,
6362.50due including existing10fee,matching the preview. Actual financial and
receipt evidence preserved;automatic actor/before/after Timeline,stale409,
unauthenticated401,unrelated403 tested. Temporary-table SQL is rolled back;
no real customer writes,emails or Wallet updates from fixtures. Wallet notification
fixture intentionally has no provider configuration;unchanged delivery is not
claimed newly verified. Screenshots:private box-permissions-*-reopened.png;
results:box-permissions-{bindings-results,workflow-results}.json.

### Production Release And Final Evidence

Commitccacff1205686ebeb6f3249b05342e24d9587ffe pushed to Main,including pending
BUG43 final evidence20ec9c8. Verceldpl_BB8QJ2QUatfHXsSAJzXGTsiQuq3m READY;
exact build commit and book.zingara.co.za alias verified. Existing budgets pass:
raw1309776/1320000,gzip318952/320000,largest169067/170000. Public/book,/admin200,
protected anonymous booking action401. No budget increases,dependencies or extra
client requests. Actual original-state signed Lisa modal/API/SQL save/reopen is
the operational evidence;no impersonation of her live login or real booking save.

Function-only20261203120000 installed transactionally with MD5 guards against
captured definitions. Ten functions(helper+nine amendment predicates) read back
exactly as expected;no calculation changes. All ten real active identity/auth
bindings allowed,wrong-auth denied. Anon/authenticated SQL execution denied and
service-role execution retained. Named staff:Fatima,Lisa,Michael,Vanessa,Sharon,
Rasmus,Hannah,Nosi,Nomveliso(Nomza),Tao;all existing active/all-location accounts.
Three supplied email/name pairs uniquely verified;no duplicate/new accounts.

ZNG-CWDU6H booking,payment,ticket,seating rows unchanged. Staff identity,contact,
active state and scope unchanged. Concurrent audited action staff.role-change by
Kaden Damon at3December11:30:34.9492 SAST restored Lisa from BoxOfficeStaff to
SuperAdmin(profileupdated11:30:33.333). This task did not change that role or
undo it. Original-role fixture evidence is retained:the fix does not rely on
promoting Lisa. All other captured staff profiles unchanged. Genuine refund,
accounting and permanent-capacity controls retained;general session permission
arrays and role grants unchanged by this release.

Existing authenticated Kaden Admin System->Issues workflow completed BUG44 at
3December11:41:24.345213 SAST after release verification,with genuine original
report11:21:19.25701;elapsed1205.088203seconds. Admin and email display Resolved
in20minutes. Reporter notes: "You can update guest numbers again. Please refresh
Admin, reopen the booking and try again." One delivery to Lisa's exact staff
profile and one Communications record both sent11:41:32.467 SAST. This verifies
SMTP acceptance,not inbox receipt;no mailbox checks or manual resends. BUG43
delivery count remains exactly1. Issue completion did not mutate customer data.

Private evidence:box-permissions-{installed,production-readback,release,
notification}.json and box-permissions-build.log. Scope-only rollback source is
captured before migration;reverse permission changes/Tao binding only if needed,
never business records or Kaden's separate role change. Final evidence-only docs
commit stays local for next authorised release under README,no second deployment.
Unrelated dirty audit/PayFast preparation records,credentials and Frontend2/server
preserved. No remaining BUG44 or identity-binding blocker identified in scope.

## 4 December 2026 - Michael Imported Payment Correction Parity

STATUS: RELEASED / READY / MICHAEL-EQUIVALENT WORKFLOW VERIFIED

Reuse current ten bindings,BUG44 permission release and imported correction
evidence. Michael Davis active profile d185b639-054d-4c4f-8f6b-3c1e6fc205af has
matching auth identity,all-venue access and current SuperAdmin role. No privilege
change needed;verification deliberately uses his exact identity with the lower
BoxOfficeStaff role and bookings:manage only,not SuperAdmin reconciliation access.

Read-only Cathy snapshot DP-JHB-FD1103B3BF06:27guests,5DecemberJohannesburg17:00,
61402.50total/paid,zero due. No payment rows;original Dineplan evidence retains
50820FullEFT and6352.50ticketgratuity. Kaden's3December14:06:58.6686 SAST audit
corrects total/paid50820->61402.50. Historical notes and payment evidence are not
newly reinterpreted or changed. Michael held/released locks;one competing lock
attempt during Kaden's edit was correctly denied. No historical failed POST
payload is present in audited evidence;do not pretend it was captured.

Confirmed reproduction:existing reduction basis reports preserveFinancials=true
because original component evidence is unavailable. FinancialReconciliationModal
disables the imported total field,while operational JSONB SQL permits null
components only for a paid-only correction with unchanged total. The same
combined50820->61402.50 total/paid request rejects MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED,
despite correct authority. Kaden's owner path uses older total-only overload and
succeeds. This gap remains after role predicate fixes;not a missing staff binding.

Smallest correction:remove that one disabled prop. Function-only migration
20261204100000 changes the existing null-component guard to permit imported
agreed-total corrections only when authoritative booking_guest_reduction_basis
confirms genuinely unavailable itemisation. Changed paid aggregates still require
the existing imported evidence checks;provider/receipt floors,refund/reallocation
guards,retained policy allocations,locks,revisions and service-only SQL remain.
Return imported_payment_corrected accurately for price-only changes. No new API,
control,role,calculation,dependency or regular-page query. No invented components.
Existing Timeline records actual actor,before/after and financial effects. Named
staff already omit mandatory reasons in UI and receive a generated audit label,
not a fictitious personal statement. Owner-only reason UI is not extended to them.

Essential evidence:29 targeted tests,TypeScript,targeted lint pass. Signed isolated
Michael identity -> actual component -> real API -> temporary atomic SQL -> reopen
passes four cases:both venues,combined total/paid61402.50 zero due,and price-only
61402.50total/50820paid/10582.50due. Unknown components remain unknown;original
receipts/import evidence,gratuity,guest count,ticket identities and tables unchanged.
Unauthenticated401,unrelated403,stale revision409,competing lock409 and below-legacy
paid409 remain protected. Prior known-component native/imported/Corporate/Buyout
regressions and all-ten authority evidence reused,not represented as fresh tests.
Real Michael login not impersonated;authenticated lower-role fixtures establish
operational proof without making a consequential live customer save.

No matching saved report found for Michael or booking in the report-period issue
query. No unrelated bug closure or email is appropriate. Permanent resolution CC
remains enabled from prior verified release;no historical report notification is
resent. Release/readback evidence pending;Cathy booking must remain unchanged.
Rollback only the removed disabled prop and captured function guard;never revert
Kaden's amendment. PayFast credentials,Frontend2/server and unrelated dirty work
remain untouched. Private evidence:michael-payment-before.json,
michael-payment-workflow-results.json and michael-payment-install.mjs.

Release9f03569dec763dd6ea6288e240d66a0bf077d37d pushedMain,including pending
4da5c71 prior CC evidence-only commit. Verceldpl_6ZyVgncwri5ih3rPf99m2z6DNvfU
READY;exact GitSHA/buildcommit and livealiasbook.zingara.co.za match. Clean build
passes existing unchanged budgets:raw1309776/1320000,gzip318952/320000,
largest169067/170000bytes. LiveAdmin/publicbooking200;unauthenticated protected
bookingmutation401. No budget increase or Frontend2/server interaction.

Function-only20261204100000 installed transactionally with captured-definition
MD5 drift guard and its own ledger entry only. Exact function readback equals
the two intended replacements;service-role execution only,anon/authenticated
denied. Allten existing active/all-location identities authorised;wrongauth denied.
Full Cathy booking/payments/legacy/tickets/table rows match original snapshot:
27guests,total61402.50,paid61402.50,due0. No genuine booking or payment changed.
No matching saved bug report found;no unrelated resolution or email sent. Existing
permanentCC workflow remains intact,not represented as a new real email test.

Operational completion evidence is actual lower-role authenticated fixture saves
and reopens,not impersonation of Michael's live session or a live customer write.
Known-component/other booking-type safeguards use unchanged prior evidence;do not
claim every staff member/type was freshly retested. Michael should refresh Admin
and reopen Booking Details. Exact historical failed request is unavailable;the
reproducible restriction is removed without claiming an unseen error-log capture.
Final evidence-only docs committed locally for next authorised release per README.
Private release/build/readback:michael-payment-release.json,
michael-payment-build.log,michael-payment-production-readback.json.

## 4 December 2026 - BUG-000046 Buyout Creation And Blackout Authority

STATUS: RELEASED / READY / BUG46 COMPLETED / EMAIL WITH OWNER CC VERIFIED

Existing path:calendar Create Booking -> CorporateBuyoutCreator -> selected-show
corporate-buyouts GET/POST -> create_corporate_buyout_priced_atomic -> original
create_corporate_buyout_atomic. No duplicate controls,workflow,pricing engine or
customer creation path introduced. Lisa's exact existing active identity/all-venue
scope and SuperAdmin role are verified;role unchanged. Lower BoxOfficeStaff role
tested deliberately so correction does not rely on existing SuperAdmin privilege.

Actual incident showdb5fec23-2325-4b54-97f2-096b420e17fe:8December2026 CapeTown
18:00,blackout,zero active bookings/Buyouts,approved capacity120/125/138/32=415. Lisa
opened it12:43:58.229509 SAST,Buyout GET200 at12:44:02.997,submittedBUG46
12:44:48.239157,and restoredblackout12:45:01.368473. Bounded Vercel runtime/request
reads08:00-11:03UTC show that GET only,no save POST or runtimeerror. Staff/session
telemetry has no corresponding events. BUG46 contains generic quick-report text,
no action/request/error metadata or attachment. User separately confirms exact
8December Buyout,unresponsive save and required blackout operation. Do not infer
a rejected database transaction;the observed pre-request block is reproduced.

Root:GET eligibility.available hardcoded active;Creator.ready combines it with
Company/Contact/package/count validity. Fully populated blackout form silently
leaves Review Buyout disabled,even for LisaSuperAdmin;no POST can be emitted.
SQL independently restricts show to active,so client-only change would fail later.
Two related verified gaps:calendar/manager and API canCreate require settings:manage
instead of approved operational identity;coreSQL uses customer.company_id while
Company picker uses active customer_company_associations.62 current associations
differ from old primary field. Fix the shared path without rewriting CRM records.

Explicit4December approval:named authorised staff may create a Buyout on blackout
without temporarily opening public sales. Preserve blackout status in storage,
public booking restrictions and venue_closure/archive guards. Do not generalise
to unrelated special-status overrides or invent quote terms. Existing active-show
managers retain access;no unrelated system/settings privilege is granted.

Small correction:existing corporateBuyouts eligibility helper active OR named
blackout;existing API and Admin entry controls honour named authority plus
bookings:manage without settings privilege. Atomic SQL validates exact active
staff/auth pair and manage plus existing settings OR named authority BEFORE
idempotency lookup;only then permits authorised blackout. Contact must match the
same active association shown in picker;removed/merged contacts still invalid.
No show/customer/financial row backfill. Function-only20261204120000 patched with
captured-definition drift guard;other creation wrapper and helper unchanged.

Essential verification:36 tests(three new status/access/SQL regressions),TypeScript,
targeted lint pass. Original SuperAdmin fixture:all required fields valid,blackout
eligibilityfalse,ReviewBuyout disabled,zero POST. Actual Creator/browser390px,
signed Lisa exact identity/BoxOfficeStaff permissions,actual API,temporary core/
priced SQL functions and reopen GET pass CapeTown AND Johannesburg. Each creates
one fixture booking/Buyout,400guests,custom684400total using existing package
base/VAT/gratuity proportions,zero receipts/same outstanding,unallocated400,
no issued tickets/no automatic seat splitting;show staysblackout. Customer/Company
records unchanged. Cents comparisons avoid JavaScript binary-sum artefacts;
Postgres monetary calculations unchanged. Capacity fixture uses captured approved
415 limit;not a claim to have executed every Production insert trigger.

Same-key retry returns same booking ID;different-key duplicate409;removed contact409;
venueclosure409;unauthenticated401/unrelated403. Failed calls leave fixture state
unchanged. Allten predicate checks include inactive,no-manage,unrelated denied.
Use prior unaffected refund/public/pricing/operational evidence,not extensive QA.
Never create a live booking or change customer data merely to prove save/reopen.

Existing Kaden authenticated IAB session restored;System->Issues BUG46 selected,
 no update yet. Production release/READY alias,installed-function/read-only performance
verification and authenticated completion/one reporter email with Kaden CC pending.
Reporter notes max2plain sentences: "You can now create the Buyout while the show
stays closed to public bookings. Please refresh Admin and try again."
Keep genuine elapsed resolution time,original report metadata and all previous
notifications unchanged. No blind resend. SMTP acceptance is not inbox receipt.

Private evidence:buyout-create-before.json,context.json,workflow-results.json and
guarded install script. No real booking/customer/payment/seating/ticket writes;
PayFast credentials/config and isolated Frontend2/server untouched. Preserve all
unrelated dirty records and rollback checkpoints. Rollback source is captured core
function;reverse only this narrow creation/UI change if required,never business data.

### Release And Operational Completion

Release3638a1e48d050c8af1da4d42556c628727d89da7 pushedMain,including pending
5b6016c Charlie evidence. Productiondpl_2txB263RgXjr6mPFbMwXkpdKxetT READY;
exactGitSHA/buildcommit/livealiasbook.zingara.co.za match. Clean Vercel build
passes existing unraised budgets:raw1309812/1320000,gzip318956/320000,
largest169071/170000bytes. Increment only36raw/4gzip bytes. Public/Admin200,
unauthenticated protected bookingmutation401. No new requests on normal page load.

Function-only20261204120000 installed transactionally after captured-core MD5
drift guard;only its own ledger entry. Core identity/contact/blackout guards read
back as expected;priced wrapper and authority helper exactly unchanged. Core
execute remains denied to anon/authenticated and granted only to service role.
Allten exact current active identity bindings/all-venue scopes verify true,
wrong-auth false. Targetshow row unchanged including blackout;zero active bookings
and zero Buyouts. Readback initially compared total booking count to active count;
one existing cancelled bookingZNG-5TNHLZ,created30October byLisa,accounts for the
difference. It was not created/changed/reactivated by QA. No live financial,
customer,seating or ticket record was changed by verification or the migration.

Actual existing Kaden session restored in IAB;no sign-in credential was accessed.
System->Issues selectedBUG46. After READY/function/operational verification,
existing authenticated completion workflow recorded completed_at4December2026
13:21:01.300699 SAST,original report12:44:48.239157. Elapsed2173.061542seconds;
Admin and branded email display Resolved in36minutes. Original report metadata,
description and creation time retained. Two plain reporter sentences confirmed
fix and refresh/retry;no technical root cause or release details in email.

Exactly one staff-issue-resolution delivery to Lisa's existing staff identity and
one Communication,af533fc3-78db-43d0-8cdf-79433e4efafb,both sent13:21:10.407 SAST.
Delivery cc_staff_profile_ids includes only Kaden owner profile
e8598359-54a0-4e1f-a635-1ec8ae02cb78;Communication Cc header records
kaden@kaden.co.za. This verifies SMTP acceptance/logging,not inbox receipt.
No manual resend,unrelated issue closure or historical notification backfill.
Generic report context lacks a meaningful target section/show ID;existing resolver
omits CTA rather than inventing a destination or linking to bug. No notification
template/routing/preferences changes were made in this task. BUG43 original
reporter-delivery count remains1.

Lisa refresh/retry is the genuine remaining operational action:staff,not QA,
creates the actual Buyout. Full creation/save/reopen is verified on safe actual
component/API/temporary SQL fixtures with BoxOfficeStaff permissions,both venues;
no live customer booking was created as a test. Authenticated Production issue
completion,livealias,installed guards and original performance state verified.
Do not relabel a fixture save as an actual Production customer creation.

Final records committed locally for next authorised release per README,no second
Markdown-only deployment. Unrelated working notes and checkpoints preserved;
PayFast credentials and Frontend2/server untouched. Private evidence:
buyout-create-{production-readback,release,notification}.json,buyout-create-build.log,
and workflow-results.json. No remaining BUG46 blocker identified in verified scope.
# BUG-000046 Regression Follow-Up - 4 December 2026

The previous3638a1e completion is superseded by the user's confirmed continued
block. Exact ACSA/Debra Speakeasy835890 expected400/final360 on CapeTown8Dec18:00
reproduced disabled in live Kaden session. Showdb5fec23 remainsblackout,zeroactive
bookings/Buyouts;older cancelled ZNG-5TNHLZ is not an active conflict. No real
creation during QA. BUG46 reopened via authenticated existing Issues workflow.

Root verified for owner: API and SQL only admitted ten named BoxOffice bindings
on blackout,not Kaden's existing immutableowner binding. Existing owner helper
and exactstaff/auth SQL join reused. Lisa's Production profile is authorised and
original3638 fixture permitsher;her reported disabledsession is not independently
reproduced. Do not misreport her authority as absent or infer stale assets as fact.

Exact form->signedAPI->temporary SQL create->GETreopen passes bothvenues under
Lisa-equivalent BoxOfficeStaff and ownerpermissions. Correct360unallocated,
835890total/due,zero paid,655600base/81950gratuity/98340VAT. CRMunchanged,deferred
tickets,blackoutpublicclosure,idempotency,duplicate,contact,venueclosure and401/403
guards verified.45targetedtests,tsc,targetedlint pass;no performance limits changed.
Existing show BUYOUT label retained. Source:corporate-buyouts/route.ts;function-only
20261204150000_buyout_owner_and_verified_reopen.sql. Private fixture evidence in
local-evidence/buyout-regression-{lisa,owner}-workflow.json,never commit customerdata.

Existing verified-resolution workflow now handles explicit reopenedcompletion:
fresh checkbox,realcompletiontime,oldverifiedsnapshot retained inresolutionHistory,
distinctoutboxkey,existingSMTP/CC/preferences/dedup/logging.17notificationtests
include updatedemail once,noteedit/retrynoresend and originaldeliveryunchanged.
Rollback-only SQLtrigger verifies oldsnapshot/time,newtime and two distinctevents.
No historicalemailbackfill/reset.

Initialregression releasefcfcbc0b7ab5b993648ad5b73bb322364b44003f,
dpl_2NBzf4V9ywPog9RQ3PWnG2hwrFZb READY/livealiasverified. Budget1309820raw,
318959gzip,169074largest;limitsunchanged. Exactauthenticatedownerformenabled with
correct835890breakdown;noactualcreate under originalscope. Verifiedcompletion
15:06:21.976341SAST,141minuteselapsed,updatedLisaemail15:06:31.135withownerCC,
oldemail/snapshotunchanged. SMTPaccepted,notinboxproof.

Userthenauthorised actualcreation;issue reopenedbeforewrite.15:17savefailed500:
requestj7spc-1796390246886-67bac53c7a7a,create_corporate_buyout_priced_atomic tries
UPDATEaudit_events on customagreedprice,conflicting with immutableaudittrigger.
Transactionrolledback;twootherrecentPOSTs sameerror. Earlierfixture omittedaudit
trigger;explicitlysupersede its claimed completeProductionparity. New153000function
patch appends corporate.buyout.pricing_reconciled with originalcreationretained,
before/afterpricing,actor andrequest. No guarddisabled,no financialrulechange.

Contactcorrection:user saysDebiSheppard existingACSAcontact,notDebra. Bounded
ProductionqueryshowsonlyDebraSheppard9da57dea-aa2a-46a6-ac5d-ebf89544d547 linked
ACSA675c5a41-28fd-483f-b674-2f3547a51008;noDebiSheppard. AnotherDebi isunrelated.
Do not rename,substitute orcreate. Existingcontactreference requested;actual
creationandfinalresolutionblockedpendingverifiedidentity,notroutineapproval.

Append-only correction verification:24Buyouttests,targetedlint;actualCreator,
signedLisa-equivalent andowner API -> temporaryinstalledSQL with immutableaudit
trigger -> reopen passesbothvenues. One originalcreatedaudit plusone appended
pricingaudit,correct835890components/360guests,zeropaid/samedue,noCRMchanges,
blackoutretained,idempotencyandnegativeguards. No actualretry/contactsubstitution.

Save correction ce07cd5b7fabedec5cd7512fa84749b203f9866f pushed Main;
dpl_47jhyFFf3E4i2q49GgD2HKByXFhp READY, live alias book.zingara.co.za.
Function153000 installed under source-hash guard. Production readback confirms
appended pricing evidence/no audit mutation, zero Buyouts, unchanged blackout and
BUG46 InProgress. Actual creation has no reference and remains blocked by the
corrected contact identity, not permissions. No final resolution/email since the
latest reopen. Existing original and15:06 deliveries remain historical evidence.
Budgets1309820/1320000raw,318959/320000gzip,169074/170000largest pass unchanged;
public/Admin200,unauthenticatedmanage401. No further application change required
for the identified audit defect. Final evidence-only records retained locally
for the next authorised release; no redundant documentation-only deployment.

### Final Authorised ACSA Creation - 4 December 2026

User confirmed the original existing Debra Sheppard contact after the temporary
Debi correction. Existing company/contact links retained;no duplicate or rename.
Actual authenticated Creator -> Review -> Create succeeded once and actual saved
Corporate Booking Details reopened: ZNG-9D9B2AFD,bookingID
b1fa0132-19c1-409e-9f01-7296dfba7260,CapeTown8December18:00,Speakeasy,
expected400/final360,base655600,gratuity81950,VAT98340,total835890,paid0,
outstanding835890,Awaiting Payment,360unallocated. Production SQL readback
confirms exact snapshot and existingcompany/contact IDs. Calendar showsBUYOUT;
underlyingblackout keepspublicsalesclosed. No payment or customercommunication
initiated manually. Details closed;lock released15:28:20.502SAST,reasonclosed.
BUG46 completed through verified existingAdmin workflow only after actual saved
verification;two simple sentences identify savedreference and ask Lisa to open it.
Prior resolution/email evidence retained;final automaticemail/CC verified.
No new tests,application changes or deployment in this final authorised action.
ExactlyoneBuyout exists. Finalcompletion15:28:46.179430SAST,elapsed2hours43minutes;
finalemailSMTPaccepted15:28:55.343SAST,toLisaCCKaden,oneattempt,Communications
andstaffdeliverylogsent. No claimofinboxreceipt. Earliernoticesnotreset/resent.

### Vanessa December 11 Amendments — Resumed 7 December 2026

Latest user confirms Avio receipts45360+1620+1620=48600 and correction of erroneous
64800 aggregate. Final authorised29 guests,tickets41760,show gratuity5220,
bar1620(includes cancelled gratuity180),paid48600,due0. Novatec41->47 uses existing
R1440+R180 agreed rate:total76140,paid66420,due9720. No guessed components.

Vanessa's verified active profile1ede862e-6e46-48d5-a66f-03094bea28dd/auth
c95dcc6b-5934-419d-8932-80d0c46cdd3e has existingall-location operational authority;
no role/permission grant needed. Genuine Private Booth limit138 is currently full.
Both changes require145 operational guests. Public/permanent limit138 stays.
Kaden's7December13:31SAST message expressly awaits Fatima approval;no approval found
in targeted accessible records. Do not infer approval from client seven-seat consent.
Prepare Novatec's existing booths3,4,5,6,7,23,24 atseven(seats49);Avio existing
10,11,12,14,15 seats30 already fit29. No fictitious temporary tables or displacement.

Two genuine workflow gaps reproduced through original-state authenticated fixtures:
native corporate-direct paid aggregate with real historical staff financial audit
but no separate receipt rejected correction;historical surplus ticket invalidation
audit format was not accepted for exact QR restoration. Migration20261207150000
extends existing financial/ticket functions only. Native aggregate correction requires
matching successful real-actor audit,no payments/legacy/refunds/reversals/transfers,
and retains inner validation,locks,revision checks,provider evidence and existing
authorisation. One append-only correction audit;no fictitious receipt or refund.
Historical ticket audit supports earlier void_ticket_codes alongside modern format;
existing identity,family,scan,replacement and terminal-state guards remain.

Operational matrix:Vanessa-equivalent actual component/API/atomic SQL isolated
save/reopen passed Avio28->30,agreedprice/paid48600,then30->29 eligible bar transfer;
29original valid unique QR entitlements,paid48600,due0,tickets41760/gratuity5220/
bar1620. Table Plan/Function Brief readers reconcile exact amounts. Novatec41->47
save/reopen then existing agreed-price/breakdown save/reopen passed76140/66420/9720,
tickets67680/gratuity8460,using prospective145/seven-seat fixture,not live approval.
Corporate fixed total intentionally uses existing separate financial editor;no new
automatic repricing.36targeted tests and8authenticated guards pass:unauthenticated,
unrelatedstaff,stale revision,noaudit,provider/legacy evidence and138capacity block.
No normal-usage requests,bundle code,dependencies,UI or general capacity/refund
permission added. Aggregate correction uses a bounded existing-audit lookup only
on its exceptional receipt-free correction path.

Real amendments/seating/ticket/report final verification remain blocked on Fatima
capacity approval. No actual booking/payment/table/ticket changes yet;no communications.
Novatec's original pending_payment/fully_paid/no individual rows remains a distinct
unverified live ticket eligibility boundary. Do not claim fixture success completes
live amendments. Existing private evidence and function rollback definitions retained.

Released d5a1139dbe334eeab4abe5218525cba7a90ce679 toMain;Vercel
dpl_CzMFfdLeUh1pyXfUffnHqboRh1zj READY,livebook.zingara.co.za alias matches at
14:30SAST7December. Migration installed,original function execution ACLs unchanged;
real bookings/tickets/all show tables unchanged against fresh pre-install snapshot.
Public/Admin200. Budgets unchanged/pass1313404/1320000raw,319924/320000gzip,
169669/170000largest. No live amendment,partial payment correction,capacity increase
or communication. Prepared final arrangements await Fatima approval;fixture145
does not authorise live145. Final evidence-only documentation kept locally for
next authorised release under README,not a redundant deployment.

### Kaden Authorises And Completes Vanessa Amendments — 7 December 2026

Kaden explicitly superseded Fatima approval condition:145 operational Private Booth
capacity for Johannesburg11December only;public/permanent138. Existing ratchet
only protected already-used historical excess and rejected newly approved headroom.
Two failed guarded transactions rolled back. Function-only migration160000 permits
only this exact show/request/two booking IDs/approved six+one seats,maximum7;
all other ratchets and public limits remain. Isolated noapproval138/wrongapproval138/
exactapproval145 guards pass. Existing approval records and automatic booking audits
record Kaden's approval and Codex execution;no fictitious temporary tables.

Exact rollback then atomic actual amendment passed original revisions/locks,
unchanged payment evidence/other-booking hashes/physical capacity/QR checks.
Novatec47,total76140,paid66420,due9720,tickets67680/show gratuity8460;
existing3,4,5,6,7,23,24 at7 seats each=49. Avio29,total/paid48600,due0,
tickets41760/show gratuity5220/bar1620 including cancelled gratuity180;
existing10,11,12,14,15 unchanged=30 seats. Existing Corporate count and financial
atomic functions used with exact owner-scoped session-only delegation,not persistent
permission changes. Codex execution/owner approval explicitly audited,not attributed
to Vanessa. No fictitious receipts,refunds,automatic communication or other booking
changes. Original erroneous manual64800 audit remains;append-only correction48600.

Actual authenticated Booking Details reopened both:exactfinancials/table sets.
Live tickets render47/29 scannable entitlements;Novatec first lookup uses existing
population workflow. Original pending_payment lifecycle retained,not automatically
confirmed. Avio Function Brief29/48600/48600/0 verified;existing operations Save
updates old gratuity note to5220remaining and180included in1620bar,with history.
Capacity readbackactive145/effective145/represented145/public138/temporary0.

Actual JHB11December Table Plan downloaded:47/29 counts and singular finances;
confirmed defect dropped manual allocation lacking paymentMethod. Existing export
parser now retains numeric components and classifies method as unknown,never guessed
card/EFT.40Table Plan/financial tests pass,including exact1620bar/5220gratuity case.
No new export workflow,query,dependency or financial rewrite. Corrected live export
and release evidence pending below. PayFast and Frontend2 untouched.

Final actual verification:47/29valid unique tickets;all40originalAvioQRidentities
retained,no duplicates. Otherbookings/non-Novatectables/payments unchanged;locks0.
Function Brief readers reconcile saved money,including existing embeddedR10 inside
Novatecticket67680,chargedgrat8460,paid66420/due9720;Avio41760/5220/1620/48600/0.
Original pending_payment lifecycle retained,not silently confirmed. Fresh actual
Production XLSX afterrelease shows47/29pax,onefinancialrow perbooking,Avio1620bar/
5220grat,Novatec66420paid/9720due;formulas retained. No fictitious paymentmethod.
Release3abf394ed00654c5bfb3e18c88258fe63bbee259,Main,Vercel
dpl_BFhtNgC27x8byuDoAv21dZ5Tm98F READY,livealiasbook.zingara.co.za,15:12SAST.
Existingbudgets1313404/1320000raw,319924/320000gzip,169669/170000largest unchanged
andpass. Fortyfinancial/exporttests and3capacityguards pass;earlierevidence reused.
Both requested amendments complete,no furtherapprovalneeded. Private final/live-
export/release evidence retained. Finaldocs localcommit fornextauthorisedrelease;
no redundant deployment. PayFast/Frontend2/customercommunications untouched.

## 8 December 2026 - RECTRON Explicit Drinks Gratuity

- Authority: Kaden's ZNG-TUVARA instruction and Vanessa's supporting quote
  VRJHB263 (23 October). 43 guests; tickets R61,920, show gratuity R7,740,
  prepaid drinks R21,500, agreed drinks gratuity R2,500; total/paid R93,660,
  due R0. Retain the quoted amount rather than recomputing the printed 12.5%.
- Existing aggregate paid already correct, supported by the prior financial
  reconciliation audit. Quote establishes pricing, not additional cash receipt.
  No payment/refund rows to add or alter. Existing seating/ticket rows absent;
  do not initialise tickets or invent assignments as part of financial QA.
- Confirmed implementation gap: financial components omit explicit bar gratuity,
  although shared Table Plan/Function Brief readers already support it. Existing
  reconciliation permission exposed only the old total-only form. Extend the
  existing modal/API/atomic function, not the permissions roster or refund rules.
- Drinks gratuity is an optional validated subset of otherAmount, not another
  amount added to the total. UI separates it from remaining other charges.
  Existing function preserves it in valueAllocation; reports reuse that value.
  Existing reconciliation permission receives the same component editor; named
  Box Office authority remains unchanged. No guest-count authority broadened.
- Migration 20261208160000 replaces only the existing atomic function's entry
  permission check and validates explicit drinks gratuity. Existing actor,
  booking revision, lock, receipt floors, refund and transaction guards retained.
  Function-only change with its own ledger entry; no unrelated ledger repair.
- Essential checks: 58 focused tests plus TypeScript passed. Original-state
  isolated Vanessa-equivalent browser/component/API/atomic SQL amendment saves
  and reopens; existing reconciliation permission API also verified. Unauthorized
  actor and invalid gratuity rejected; no payment/ticket/seating changes.
- Completion/release and actual saved report evidence follow below. Private
  rectron-* evidence is not committed. Floor Studio/Frontend 2.0/PayFast untouched.

### RECTRON Completion And Release Evidence

- Saved 8 December 13:49 SAST in one transaction through the existing financial
  component/add-on and corporate operations RPCs, revision and lock guarded.
  Exact current allocation: tickets 61920, show gratuity 7740, bar 21500,
  bar gratuity 2500 (within otherAmount 2500, not added twice), total/paid
  93660, due 0, guests 43. Original custom add-on 22500 retained in before audit;
  removed from current projection to avoid duplicate drinks. No new receipts.
- Operations revision 24->25 updates only erroneous 2687.50 references in
  bar_requests/function_notes/gratuity_allocation to agreed 2500. Same bar limit
  21500, alert thresholds 10000/18000 and all dietary/other instructions retained.
  Old pending_payment lifecycle and existing fully_paid payment state retained;
  no unsolicited lifecycle, seating or ticket issuance. No table or ticket rows
  existed before; still none, with table_id null and entitlements unchanged.
- Source-paired before/after assertions preserve every payment/refund/legacy/manual
  evidence/table/ticket row. Shared Function Brief and Table Plan readers match.
  Actual authenticated Production Booking Details, editor and Timeline checked.
  Live Function Brief PDF downloaded: exact tickets 61920, show gratuity 7740,
  bar gratuity notes 2500, total/paid 93660, due 0, gratuity total 10240. Actual
  Table Plan JHB 2026-12-08 XLSX row29: one UNASSIGNED RECTRON row, 43 guests,
  ticket obligation 61920, show gratuity 7740, bar 21500, bar gratuity 2500, due0.
- Final live reopen found the old Full price breakdown projecting bar funds as
  ticket value and inferring a fee. Existing lazy reconciliation module now
  renders validated saved components, retaining original fallback presentation
  for non-allocation bookings. Actual Production shows all four authorised
  components and exact total/paid/due; direct editor exposes Drinks gratuity2500,
  Other charges0, no extra reason. No second Production amendment for QA.
- Original-state Vanessa-equivalent browser/component/API/SQL flow passed after
  removing the old add-on using Edit Add-ons, then Edit Agreed Price -> Agreed
  financial breakdown. Enter Tickets61920, Show gratuity7740, Prepaid bar21500,
  Drinks gratuity2500, Other charges0, total93660 and retain paid93660; save/reopen.
  Current saved booking already has this allocation, so no removal is needed now.
  All ten named staff retain existing access; accounts/permissions unchanged.
- 58 targeted tests, TypeScript, actual isolated original-state save/reopen and
  rendered allocation/fallback checks pass. Final release faf01bec136e53fb1282ed0137d13253832c8688,
  Vercel dpl_6KXBXLvErA8Jytyw8UHLgwJCQNMx READY, actual book.zingara.co.za
  alias verified 13:58:33 SAST. Raw1313025/1320000, gzip319866/320000,
  largest169639/170000 pass without budget changes. Prior dc0e084 also built
  successfully; its release-verifier metadata-parser failure was not a build
  failure. Migration definition hash 3fc95ba49f44fa79c1149e2f4cdc8c58 recorded.
- Remaining pre-existing operational flags disclosed: no physical table claims
  or persisted tickets; booking lifecycle still Awaiting Payment despite paid
  status. No authority inferred to assign tables, initialise tickets or confirm
  lifecycle. Financial amendment and report verification complete. Final records
  local commit only for next authorised release; unrelated dirty work preserved.

## 9 December 2026 - Discovery ZNG-X6LKCK Eight Guests

### Superseding Implementation Authority

COMPLETE:finala116053319657d637c86433aaae624e6fc0df9e6 pushedmain,READY
dpl_DuhoR8WQiGSmprGsY6uwwbXBM7Qs,actualbook.zingara.co.za alias verified
9December12:30:49SAST. Budgets unchanged/pass1307722/1320000,317832/320000,
167228/170000. No additional database mutation for the reporting correction.
Actual saved8/Booth1/11520tickets/1440gratuity/12960paid/due0,fee0 verified.
One new3240manual EFT25November/Inv1816;9720historical aggregate/audit preserved.
Automatic guest/financial/payment Timeline12:22:38SAST,capacity12:22:06SAST.
Eight valid tickets,original six identities retained. Public138/operational142.

Final deployed Table Plan exporter on fresh captured Production rows outputs row4
Booth1,baseline6/PAX8,paid12960/due0. Unchanged Function Brief Production context
loader/renderer over same live-row capture outputs exact financials,8guests/Booth1,
1vegetarian/open bar and gratuity worksheet;all3pages viewed. Local verification
outputs, not authenticated API download evidence. Existing17TablePlan tests,
13operational-report tests,3scope tests and TypeScript/lint pass; prior8capacity
recovery guards reused. No repeat financial write, invoice/receipt reactivation,
customer email,PayFast/FloorStudio/Frontend2 change. Own booking view closed safely.

Integrity qualification: all other bookings/tables/operations unchanged WITHIN the
actual amendment transaction. A separate MiddleRing merged-table release at12:14:38
occurred between initial12:11 snapshot and12:22 amendment; do not falsely attribute
it to this task or revert it. OwnBooth1 and original ticket identities compare
directly unchanged. Final docs local-only for next authorised release.

Actual amendment committed12:22SAST via unchanged audited corporate guest-count,
component financial reconciliation and manual EFT RPCs.8 in existingBooth1;
tickets11520,gratuity1440,total/paid12960,due0. Existing9720 aggregate preserved;
one3240receipt25November/Inv1816,duplicate retry idempotent. Normal EFT lifecycle
becomesconfirmed;8valid tickets retain original six IDs/codes/QRs. Other bookings,
all tables and operations unchanged. Migration20261209130000 applied with hash
ed8455c6a9b113756b21789710831506.6b7f86a READY/live alias verified12:22:28SAST,
dpl_3aKFdafsaSadd23o84VVcCjXi6HA; unchanged budgets pass1307722/317832/167228.
Authenticated Admin reopened correct8/Booth1/12960paid,due0,11520tickets,1440gratuity,
fee0. Actual report context/source captures reconcile, Function Brief3pages viewed;
concurrent browser-focus changes interrupted download clicks, so copies generated
with unchanged Production loader/renderers over captured live rows, not claimed
as authenticated API downloads.

Final Table Plan check exposed a related reporting clamp: single physical booth
baseline6 truncated actual authorised8 to6. Surgical shared report fix reuses
getTableBookingMaximum for compatible single claims only; public/baseline capacity,
multi-table distribution, merged/temp units and invalid9-person claims unchanged.
17existingTablePlan tests plus13operational tests and3exception tests pass;
TypeScript/lint pass. Generated real-data workbook row4 now baseline6/PAX8 and
paid12960/due0. Follow-up app release pending; no repeated financial amendment.

Kaden now explicitly authorises a narrowly scoped capacity-function migration and
release:140->142 operational for10December Johannesburg only;public138. Migration
20261209130000 recognises only this booking/show/two-seat approval, with existing
adjustment and owner-authenticated audit evidence. Owner binding,tables:manage,
venue,date,booth compatibility,revision-state,edit-lock and duplicate checks retained.
No generic override surface, changed grants, public seats or fabricated table.
11 source/retained-capacity regressions pass; targeted migration and exact real-state
amendment transaction rolled back successfully. Verified8guests onBooth1,11520ticket,
1440gratuity,total/paid12960,due0,8valid tickets,one3240receipt and idempotent retry.
Unknown actor denied. Original ticket identities, operations, all tables and other
bookings unchanged; all unrelated show/zone capacity calculations identical.
Release, actual amendment and final Production outputs remain pending at checkpoint.
The original no-deployment blocker below is superseded, retained as history.

Authorised commercial target:8 guests together in existing Johannesburg Booth1,
10December17:00, tickets11520/gratuity1440,total/paid12960,due0,fee0. POPs
visually/text verified:3November9720 FLOOID INV-1612 and25November3240 Inv1816.
Existing9720 aggregate is proven by5November Timeline;24November3240 temporary
price/paid edit was reversed before the second POP. No payment/manual EFT/legacy
receipt rows and neither reference in manual EFT evidence. Only3240 is missing
from paid aggregate; never add9720 again. Vanessa confirms receipts in task and
current operational notes. Preserve1vegetarian/open bar and all customer history.

Booth fit is explicitly compatible:true for8 via the actual read-only SQL
compatibility function. Existing six valid tickets and claimed physical Booth1
remain intact. The separate zone guard is binding:140 active guests/effective140,
public138,existing operational temporaryTable25(2); proposed demand142. Corporate
guest-count RPC checks capacity before update; unchanged capacity trigger also
checks it. Existing legacy adjustment ratchet does not create forward headroom;
the11December scoped Novatec/Avio exception must not be reused for10December.

No safe existing data-only exception path identified. No fake temporary table,
trigger bypass, repurposedTable25 or displacement performed. Requires narrowly
scoped capacity-function implementation/release authority to honour the already
approved two-person booth exception while public138 stays unchanged. This is NOT
a request for extra commercial approval or a mandatory reason. Because requested
task excludes deployment, all booking/payment/seat/ticket values remain unchanged;
do not falsely mark amendment completed or claim post-amendment exports verified.

Existing reconciliation/component/mark-paid atomic workflows inspected, Kaden's
authenticated Admin session reachable, no business save. Before snapshot12:11SAST
in local-evidence/discovery-eight-before.json; functions/duplicate checks retained
in discovery-eight-functions.json. Six guests,total/paid9720,due0 remain. Resume
by authorising only the scoped capacity exception implementation, then complete
guest count/pricing/additional3240 receipt with revision/lock checks and automatic
Timeline; verify8valid tickets and Table Plan/Function Brief. No application code,
SQL functions, financial records, public capacity or isolated worktrees changed.

## 9 December 2026 - Cross-Layer Failure And Authority Remediation

STATUS: RELEASED / ONE VERIFIED PROJECTION REPAIRED / HISTORICAL UNKNOWNS RETAINED

Release close-out:0dc73d40f328664fd1988ce074b322f5a5181351, Production
dpl_9ijPR4oYpFECeZN4GEDLNoY4JeAt READY and livebook.zingara.co.za alias verified
9December18:01:16SAST. Migration20261209180000 applied;7function hashes changed,
ACLs retained and global booking/payment/ticket hashes unchanged by the migration.
Budgets1308065raw/318049gzip/167432largest versus1308040/318044/167432 baseline;
only25raw/5gzip bytes added, original limits unchanged.56pure/source tests,
TypeScript,scopedlint,webpackbuild and cloudTurbopack pass. No new latency benchmark
or blanket proof of every historical type/state combination claimed.

ZNG-29FRP9 repaired through existing audited atomic component workflow with exact
source-audit and revision guards; first preflight-key mismatch rolled back before
any mutation. Other710,retained4885,due2685; genuine receipts2200,tickets3075,
refund reserve1100,guests2,all actual ticket/payment/table rows and dietary add-ons
preserved. Function Brief and Table Plan financial resolvers verified on saved
Production data. Table Plan ticket-allocated paid390 excludes710other and1100
reserved refund; it is not the genuine2200receipt total. Latest authenticated live
reopen showed Tickets3075/Other710/Refund reserved1100/Total4885/Paid2200/Due2685.
Closed without editing; self-service invoice/receipt actions absent. Jane Grobler
DP-J7SPNC remains unmodified pending source evidence. Lisa's two bookings retain
their original values; she must reload and retry her intended figures.

Additional six HTTP409requests09December10:08-13:09SAST are included individually
in the register without guessing their actor, booking or cause. New SQL sequence
also exercises current reduction call chain,COMP retention and actual deferred
assignment constraints, not obsolete copies of helper routines. No emails, issue
status transitions,refunds,capacity changes or unrelated development performed.

### Evidence And Counts

- Baseline: Production012e19c, local records d4c6ee8. Preserve Communications and
  all existing dirty task records; no issue-completion transition or email sends.
- Captured all6409 retained non-success audit events,2959 error/warning platform
  events,47 issue reports and7928 Vercel warning/error records. Audit history
  starts6August; runtime window7November18:00UTC-9December15:25:49UTC. Vercel
  rejects queries beyond32days; historical request queries also timed out. The
  runtime query returned no excluded intervals or further page. This is not proof
  of complete historical coverage: client-only failures and unlogged payloads are
  unrecoverable. No claim to identify every historical human attempt is possible.
-5857 booking/booking-lock audit records include4885 failed edit entries, of which
 4537 are the obsolete password-gate/autosave telemetry. Remaining348 entries:
 96 transaction failures,177 failed save responses and75 rate-limit rejections.
  Actors: Kaden's old email identity,Aswin and Rethabile; old QA references and
  repeats retained separately. They are not348 newly diagnosed commercial bugs.
-183 booking-related runtime records reduce to79 distinct mutation request IDs:
 18 financial-validation errors,22 ticket-policy errors,7 append-only Buyout
  errors,6 wrong-zone mapping errors,8 missing-capacity errors,2 invalid temporary
  prices,1 protected Xero-reference rejection,1 authentication network failure,
 14 payment-link delivery failures. Delivery errors are not failed price saves.
  Recent request telemetry confirms5 HTTP500 and6 HTTP409 reconciliation responses.
- Individual retained audit/runtime evidence, dates in SAST, attribution confidence,
  current customer/reference context and later activity are in private
  local-evidence/authority-audit-dec9-incident-register.json and the owner export
  output/booking-authority-incident-register-2026-12-09.csv. Later activity is NOT
  evidence that the same attempted change succeeded. Overlapping editor sessions
  are candidates, not proof of who submitted a request.

### Confirmed Causes And Corrections

-012e19c removed the historical add-on-floor restriction for explicit agreed-price
  edits. Its source was b996512/20261126180000. Earlier permission and overpayment
  fixes changed different predicates; zero-add-on fixtures never exercised this one.
  Lisa's old requests expose FINANCIAL_RECONCILIATION_INVALID, not their payload or
  precise SQL branch. The saved-state reproduction proves the floor defect but
  does not recover Lisa's exact intended amounts.
- Residual API gates for manual receipts, custom add-on pricing, payment links,
  imported reconciliation and restricted-show operations now reuse verified named
  authority plus booking-management access. SQL manual-EFT and unpaid-native
  reduction gates receive the same parity. No role, refund, accounting or permanent
  capacity permissions granted. Unused historical false-payment reversal remains
  service-only; the approved component editor remains the operational correction path.
- Valid deep gratuity reductions failed because the inner SQL retained the old
  gratuity when deriving subtotal. Reproduced on installed SQL; validated component
  subtotal now passes through the existing transaction-local booking context.
  Negative totals/components, receipt floors and revision checks remain protected.
- Canonical cents remove binary subtraction tails after validation; inputs with
  genuine extra decimals remain rejected. Reopening preserves explicit drinks
  gratuity from the saved agreement and legacy evidence.
- Follow-on guest increases after an agreed reduction now derive due from actual
  revised total minus preserved receipts, rather than adding charges to zero due.
  Verified known agreements can be reduced with excess receipts still unallocated.
  Zero-ticket agreed increases retain their existing receipt-backed arrangement.
- Add-on follow-on edits use the existing explicit bar representation where known,
  preserve drinks gratuity, and do not convert pre-existing excess receipts into
  refund reserves. Atomic SQL validates the exact add-on delta instead of applying
  the obsolete catalogue floor to an already negotiated charge.
- Known assignment, revision, financial and missing-capacity rejections are mapped
  to actionable4xx responses; invalid temporary prices are400 and protected linked
  Corporate enquiry replacement is409. Actual constraints are not weakened.
- Failure-only append-only diagnostics now retain actor, booking, attempted action,
  correlation ID and safe code for financial, receipt, add-on and principal seating/
  transfer RPC failures. No extra hot GET, client background or authentication
  queries; atomic add-on mutations revalidate their financial basis. No amounts or
  credentials in the new diagnostic payload. Existing broader legacy audit remains.

### Stored Values

- Inspected all105 current explicit agreement/allocation bookings and618 financial
  audit events; reused prior124 corrections and117 historically ambiguous flags.
  Only two allocation-sum discrepancies in this current explicit-allocation set.
- ZNG-29FRP9,Leigh Adonis,Nomza:1December12:35:05UTC add-on audit
 7c029417-5a44-45b7-becc-c4c2d63ec728 proves700 dietary add-ons added after the
  guest reduction, but retained allocation was not refreshed. Booking4885,paid2200,
  due2685 are already correct. Supported projection repair: other10->710,
  retained4185->4885,due1985->2685; preserve tickets3075,refund-review1100 and
  all receipt/dietary/seating/ticket evidence. Do not issue a refund or supplier email.
- DP-J7SPNC,Jane Grobler,Vanessa: legacy allocation103950 versus booking105310,
  paid103950,due1360 after20November update. No definitive component evidence for
  that1360 change retained. Do not guess a ticket/gratuity split or overwrite the
  historical agreement; financial-source follow-up required. The old117 ambiguity
  flags are not117 conclusively incorrect records and are not bulk-rewritten.

### Staff Follow-Up - No Automatic Notifications

| Staff | Confirmed incident or clearly labelled uncertainty | Current action |
| --- | --- | --- |
| Lisa Rodderick |9Dec16:38:53-16:41:05SAST,ZNG-93Q2G8,Tashreeqah Khan/Virgin Bet,4 financial failures;16:51:02,ZNG-KW456Q,Lee-Ann Winterbach/The Vineyard,1 failure. Owner confirmation plus request/editor evidence; old payload absent. | Reload and retry intended figures; no financial replay. Saved rows still unchanged at capture. Earlier BUG42/44 permissions fixes retained. |
| Fatima MB | BUG38,ZNG-86Q76S,Desiree,25Nov14:07:52SAST exact ticket-policy request; current5 guests,9700paid/due0. BUG41 pricing query28Nov has no booking reference. | Prior ticket fix retained; no repeat change needed for the verified5-guest outcome. Identify BUG41 reference if still unresolved. |
| Nosi/Sharon/Michael |24Nov ticket-policy failures correlate to their sessions on ZNG-86Q76S, but no exact submitted actor recorded for those requests. | Suspected attribution only; do not tell them they definitely submitted each failure. |
| Michael Davis | BUG37,24Nov11:51SAST,missing Corporate components; BUG28 paid/cancelled booking28Sep without reference. Nov13/16 financial failures have concurrent Michael/Lisa/Tristan sessions. | Confirm affected reference/intended change if outstanding. Existing evidence-recovery and attendance-preserving paths retained; do not reinstate or redistribute money speculatively. |
| Vanessa Robinson | BUG29,29Sep14:20SAST,Shaze Hopkins80-guest cancellation18Nov; old report lacks reference. DP-J7SPNC,Jane Grobler,legacy1360 discrepancy. | Confirm cancellation outcome and source of1360. No blind historical cancellation or financial correction. |
| Nomveliso Ndandani | BUG43,ZNG-E9CRQU,Malika Eyssen,3Dec10:54SAST; now cancelled. ZNG-29FRP9,Leigh Adonis,stale1Dec add-on allocation projection. | No cancellation retry for Malika. Supported Leigh projection repair tracked above; no new payment/refund. |
| Rasmus Bjerregaard | BUG27,ZNG-TS2P8F,Vidura Frank,25Sep16:45SAST transfer failed; now cancelled6Oct. BUG39 deposit reductions previously verified. | Do not replay the historical transfer. Confirm only if an unresolved commercial request remains. |
| Sharon Ricketts | BUG26,25Sep14:45SAST,Buyout table assignment,booking reference absent. | Existing multi-zone Buyout allocation fix/evidence retained; identify booking if still outstanding. |
| Kaden / Lisa | BUG32,ZNG-9Z6XMR,Elloise Coetzee,11Nov09:25SAST exact Kaden request;10Nov Lisa-correlated attempts. | Prior wrong-zone mapping fix retained; current21 guests/36382.50paid, no automatic reseating. |
| Tristan Chetty | BUG47,ZNG-P9ZY6E,8Dec14:58SAST refund-availability GET502,not a submitted refund. | Existing provider escalation remains separate; no actual refund, credentials or issue-status changes in this phase. |
| Unattributed |13Nov4,16Nov8,26Nov1 financial-validation requests; overlapping editors.7 Buyout append-only failures already fixed;8 missing-capacity/2 invalid-price requests lack table/staff payload. | Review register candidates, not fabricated attribution. Capacity needs approved configuration; Xero-linked enquiries must be retained. No historical email retries. |

### Methodology And Verification

- Inspected182 installed routines,75 constraints and35 triggers. Prior CREATE
  TABLE AS fixtures omitted constraints; an invalid default payment-policy value
  ('standard') and mismatched42-guest seating had masked the gap. New fixtures use
  source null payment policy and actual unassigned seating, with current CHECK/
  unique constraints; sequence fixture enforces actual deferred assignment guards
  before rollback and the evidence-protection trigger. Unchanged capacity,creation,
  cancellation,refund,temporary-table and report coverage is explicitly reused.
- New actual component/API/SQL save/reopen cases: total reduction,bar reclassification,
  charge reduction,Standard Johannesburg,imported and Buyout. Stale409,denied403,
  marker injection400,invalid sum400,raw catalogue-floor guard,invalid add-on delta,
  provider receipt and pending-refund guards pass; failure diagnostics captured.
  Sequence tests cover deep gratuity edit,receipt preservation,guest increase,
  add-on edit and named manage-only manual EFT with unchanged fee treatment.
- Pure regressions cover all ten active/inactive/unrelated permission bindings,
  exact cents,explicit bar gratuity and preserved excess receipts. Existing role,
  dietary cutoff,seating/capacity,allocation and financial-summary tests reused.
- Limitations: no live human amendment replay; missing historical payloads remain
  unknown. Not every type/action/state combination has a newly exercised physical
  browser save. No claim that current source review alone proves all historical
  cases fixed. Function drift fails migration preflight; no broad migration replay.

## 26 December 2026 · Zingara 2.0 isolated verification only

The owner authorised admission for confirmed Standard bookings with the required deposit credited and a valid unused ticket. Staff must see an amber **Balance Due** badge and the outstanding amount for collection on the night. NYE and other full-payment agreements still require settlement. Retain cancellation, refund, ticket validity and duplicate checks. No admission alters a receipt, fee, booking obligation or payment status. See [the current authority](Z2_PROGRAMME_2026-12-26.md#owner-decision--26-december-2026--zingara-20-admission).

| Operation | Local evidence | Authority still outstanding |
| --- | --- | --- |
| Edit a booking and reopen | Two tabs, conflict, retained draft, accepted retry and one timeline event. Booking-specific imported notes leave the source unchanged. | Real active staff identity and venue mappings, full commercial amendments and imported exceptions. |
| Assign, move, release and transfer | Matching Studio claims, saved positions, both calendars, guest, register and ticket identity checked. Occupancy, fee and receipt invariants retained. | Verified geometry, multi-claim and permanent capacity authority. |
| Check in and collect separately | Matched ticket, manual completion, duplicate denial and one entry per ticket. Independent local EFT after entry, replay protection and guest, register and export readback. | Legacy/contract evidence, real settlement, named permission, refund, reconciliation and accounting controls. |

The local owner exercised these actions on fictional records. No commercial reason, extra commercial approval or mandatory commercial confirmation was added to ordinary staff edits. The server still requires fresh authentication for sensitive financial actions. There is no change to named grants, operational authority, 1.0 or any live record. [Full evidence and residuals](Z2_EVIDENCE_2026-12-26.md#integrated-redevelopment-checkpoint).

## Zingara 2.0 isolation · 26 December continued

A fresh WASM PostgreSQL reconstruction using the exact local release source now executes the two nine-argument variants by their named parameter sets. The independent authority harness uses the ten release profile keys bound only to synthetic identities, as well as inactive, missing, mismatched and permission-restricted controls. An unapproved reviewer or job title is never a substitute for a verified individual. Direct SQL test success does not confer hosted authority or mean the operational controls are all connected.

The 2.0 local application gained scope checks on booking, receipt, admission, venue, seating and customer communication surfaces, a guest move and cancellation path, issued-ticket withdrawal, EFT downward correction, account-bound balance requests and review history. Staff cancellation does not require a reason. A guest cancellation does. Payment receipt, component correction, cancellation and refund approval remain distinct. Keep positive balance admission only with proven required deposit and valid unused tickets. In particular the release SQL can leave a valid ticket row after the payment is removed. Re-evaluate payment independently at admission. Never treat hosted grants, real accounting authority or provider reconciliation as proven by this fixture.

### Continuing 2.0 local operations · 26 December

The new Corporate quotation action is distinct from recording or allocating money. A manager may request an invoice for an accepted, current offer after confirmation or the performance, subject to standing authority, account binding and cancellation constraints. It records a request only. There is no Xero call, assigned invoice number or delivery. The booking editor retains direct saves and the original actor and revision evidence. Recovering a concurrent editor is not an additional commercial approval. All 1.0 authority and payment controls remain unchanged.

## 26 December 2026 · Isolated proof of conflicting financial saves

Reused the operational financial reconciliation RPC and direct permission checks on a disposable native PostgreSQL 17.12 cluster. See [schema evidence](Z2_SCHEMA_2026-12-26.md#private-native-release-rehearsal--26-december-2026). Both real backend lock waits, stale denial, rollback recovery and preservation of the original receipt and ticket passed. Approved profile IDs are release policy selectors only. No local identity is promoted to one of those profiles. The same distinction applies to refunds, booking invoices, accepted quote conversion, credit notes and bulk invoices.

### Extended Z2 financial evidence · 26 December

The release comparison, [SQL evidence](Z2_SCHEMA_2026-12-26.md) and [operational record](Z2_OPERATIONS_2026-12-26.md) remain separate from genuine staff authority. In disposable SQL fixtures 10 named operational saves and one reconciliation-only save were exercised. Tested the unchanged refund and accounting failures as well as transaction-only candidates. No historical correction, automatic replay or authority change was made. Binding requires both identifiers, active assignment and location. The local owner and role fixtures are unsuitable for proving named refund, protected invoice conversion, bulk, credit, named dietary delivery or live Box Office identity.

Ordinary reconciliation roles must supply actual evidence and confirmation to post an EFT under mark-paid. This check does not apply the ordinary staff workflow to verified named operational saves. Named direct-save policy stays in force. UI and service history record actual actor, before and after, time and effects. Production staff save/reopen from the real identity service remains unverified.

### Isolated Z2 · 26 December · continuation after 90f84e17

The private [staff sale and Corporate changes](Z2_OPERATIONS_2026-12-26.md) retain the role, venue, payment evidence and approval boundaries. No unbound account receives a named financial privilege. The isolated [PostgreSQL comparison and correction](Z2_SCHEMA_2026-12-26.md#f1115--private-correction-72e076d8) exercise fictional actors. Preserve original exceptions and the narrower SQL authorisation. The observed third profile in the application allowlist requires authoritative reconciliation. No actual refund, posting, public financial document activation, gateway or account change follows from the test.

## Zingara 2.0 · 198e4cfc and fa67d900

The [staff variants and fixed-total increases](Z2_OPERATIONS_2026-12-26.md#o0306-o0812-f0110-c01-c06-r01--198e4cfc) use scoped local accounts. No named live profile is mapped to a preview account. Ordinary simulated accounts follow the source reason path. A named staff bypass must be tied to the verified active mapping before operational use. [Disposable PostgreSQL evidence](Z2_SCHEMA_2026-12-26.md#fixed-total-corporate-increases--fa67d900) includes concurrent capacity, rollback, ticket and receipt checks. Preserve the earlier named-account, approval and historical exceptions.

## Isolated Direct and Floor amendments · 306a6ab7

See [Operations](Z2_OPERATIONS_2026-12-26.md#corporate-settlement-cancellation-and-reconciliation--306a6ab7) and [Floor](Z2_FLOOR_2026-12-26.md#zone-pricing-and-cancellation--306a6ab7). Ordinary staff require the applicable current grants. A generated commercial adjustment reason is system wording. Preserve separate bank evidence and genuine cancellation, refund and access controls. No hosted staff binding or new authority was inferred.

## Isolated checkout and two-guest protection · 4e88f8d0

The `20261026153000` trigger counts active pairs across the performance, including pending payments. At the limit a new Direct pair requires the applicable role and separate two-guest override. Cover unpaid, outstanding invoice, paid invoice and Pay Now. Record one attributed override on successful creation. Reject stale reviews, unrelated approval text and re-use. Preserve an unchanged existing pair on the same show. The ordinary Direct agreement edit and reinstatement cannot add another pair at the limit. Existing fixed-total and Standard amendment paths keep their own checks.

The additional Friends & Family and temporary pricing paths preserve role and venue controls. The isolated staff fixtures have no proved named-profile exception. Do not infer named commercial authority, refund authority, accounting access or permission to change permanent capacity from a display name. See [Operations](Z2_OPERATIONS_2026-12-26.md#corporate-and-staff-checkout--4e88f8d0) and [Floor](Z2_FLOOR_2026-12-26.md#staff-capacity-and-multi-table-moves--4e88f8d0).

## Isolated parity verification

29 December 2026 · Zingara 2.0 `c8727599` only · [Verification](Z2_EVIDENCE_2026-12-26.md#isolated-parity-verification) · [Current limits](Z2_INDEX_2026-12-26.md#isolated-parity-verification)

| Existing workflow | Private save and reopen evidence | Required limits |
| --- | --- | --- |
| Standard changes and paid add-ons | Each of ten allowlisted profiles was exercised with fictional bindings. Repeated reductions, increase, original notes, pricing, removal to review and held funds verified in transactions. | Ordinary reason route remains. Reject stale identity, forged override, missing evidence, partial admission and lease conflict. |
| Standard, COMP, Direct and Floor | Bound commercial save path, restricted show and pricing, multi-zone return, Direct increase, reduction, component and cancellation evidence. Current venue, stock, tickets and agreement checked at save. | A named commercial exception cannot override a separate two-guest role requirement, grant permanent capacity or invent paid components. |
| EFT, correction and checkout links | Fictional bound staff saved R25.01 then corrected to R0.01. Verified amount on reload, redaction, idempotent replay and denial after revocation. Original-option link issued and revoked under separate scope. | No disclosure of private bank evidence, document authority, automatic refund or inferred historical terms. Existing accounting approval and actual payment safeguards remain. |
| Reconciliation, imports and credits | The private SQL run confirmed ten named saves and a reconciliation-only case. Tested import floors and evidence replacement separately. | No role-to-profile inference, grant expansion or operational sign-off for real staff. Preserve identity, refund and credit discrepancies in the [schema record](Z2_SCHEMA_2026-12-26.md#isolated-parity-verification). |

Operational direct saves use system audit wording and preserve the actor, change and time. The generated explanation is never a staff statement. No real named account was linked or used. Hosted sign-in and save/reopen for the intended staff remain unverified.
