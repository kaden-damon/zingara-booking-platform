# Gratuity Transition & Financial Integrity

## 16 December 2026 - Approved Payment Policy, Wording And Add-ons

STATUS: IMPLEMENTED / TARGETED CHECKS PASS / RELEASE VERIFICATION PENDING

Authority: user attachment81fd5ec8/Pasted text.txt, explicit approved10December
copy and prospective R550 deposit-only policy; supersedes read-only audit below
and7December copy only as expressly approved. Existing e4d1dba9 READYbaseline
recovered; no prior customer agreement is reclassified by a date assumption.

Existing paths extended: `/book`, bookings POST, shared guestDisclosures and
ticketEmail/preShow renderer, Find My Booking, managed payment-link readers,
prepare_payfast_checkout_attempt_v2 and existing financial editor/Timeline.
New explicit `deposit-only-v1` marker is server-owned and insert-only. Additive
migration20261216210000 retains old-server/unmarked inserts during cutover;
no existing booking/payment row update. Public checkout enforces exact remaining
deposit under existing locks. Verified staff-created current links retain their
existing amounts; client JSON cannot forge that context. NYE and in-flight ITN
processing retained. Optional consent records actor/time and actual saved amount,
without imposing a charge, rate or gate. Malformed updates cannot erase evidence.

Shared copy resolves actual paid/deposited/prepaid/NYE/contractual state; exact
literal "discretional" retained. Existing18saved templates and5workflow settings
read; bodies are generic and do not contain obsolete Standard gratuity clauses.
No template/configuration rewrite, send, replay, recipient or schedule change.
Corporate signed/accepted quotation workflow, thresholds and financial terms
remain unchanged. Existing contact comes from platform contact-and-company-
information:boxoffice@zingara.co.za/0218910448, not placeholder support defaults.

InternalBookingAddonsEditor suggests loaded catalogue/current lines while typing,
requires selecting equivalents, retains custom price/quantity/notes and historical
names, removes arbitrary40-item cap. Identity normalises case/spacing/hyphens
only plus existing explicit aliases; no fuzzy conflation or new catalogue query.
Does not create a global registry by scanning historical customer bookings.

Verification:121mandatory financial checks;59copy/add-on/render checks;160of161
retained checks initially passed, the source-slice resend assertion was corrected
and its complete affected suite passed.24real-SQL cases at both venues rolled
back, actual CHECK/NOTNULL/unique definitions and relevant guards retained; FKs
and unrelated notification/seating triggers not copied, no guest/seating changes.
Lisa verified binding with bookings:manage-only used for financial save/reopen;
no Super Admin bypass.8actual handler/helper synthetic checks cover recovery,
legacy paid state and forged staff-link context. Real components exercised at
390/768/1440:popup/focus,add-on reuse/custom price/notes,consent save/reopen and
changed-amount invalidation. External requests blocked. Public partial-deposit
recovery button gap fixed within this phase. No real email/payment/customer write.

Evidence:local-evidence/payment-policy-approved-{source,workflows,sql-result,
api-result,ui-result}.json and financial/render/retained/build/lint logs.
Local Turbopack worker-port EPERM prevents exact local budget measurement;
Webpack compile and exact cloud budget gate required before release completion.
First application candidate60e85c22 passed121cloudfinancialchecks but its
320033gzipbytes exceeded the unchanged320000limit by33bytes; Production stayed
on e4d1dba9. Existing inline template preview moved to an on-demand component,
not a new workflow: same subject/body/disclosures, no query, and no preview work
on unrelated Admin renders.12actual rendered preview cases pass; finalWebpack
compile passes. Final cloud/alias verification follows this scoped adjustment.
Actual Find My Booking page at390/768/1440 submits only the synthetic remaining
R2200 deposit; paid-deposit state hides checkout. A confirmed existing hidden
checkout-error message is now shown beside its payment control; no extra request.
Active Chrome currently Floor Studio: no navigation or interference. No claim
of fresh authenticated staff loading benchmark or real-customer submission.

Open owners:Fatima confirms staff full-payment-after-gratuity/on-night balance
link rules;Nicky-Anne/Kaden clarify day-before confirmation for existing bookings.
Rebecca receives exact website copy; no external Wix edit. Existing Fatima COMP
example/receiving-IT/seating follow-ups retained. Self-service document hold and
isolated worktrees unchanged. Release/installation/alias evidence appended below
only after actual verification.

---

STATUS: COMPLETE - DEPLOYED AND ACTIVATED IN PRODUCTION

DATE: 5 NOVEMBER 2026

## Scope

Remove automatic online gratuity from new customer-originated bookings while
preserving every historical financial agreement, payment, refund and balance.
Make the retained historical gratuity state visible in Booking Details and the
existing Table Plan Payment Summary.

## Production Audit

The audit covered all 4,579 `customer_public` bookings, including archived and
cancelled records, and reconciled booking totals with confirmed payment rows
and explicit legacy evidence.

| Classification | Bookings | Recorded gratuity | Evidence rule |
| --- | ---: | ---: | --- |
| Conclusively collected | 741 | R1,083,232 | Fully paid, booking paid amount and confirmed receipt rows cover the authoritative total, with no refund row |
| Charged, not fully settled | 568 | R871,939 | Deposit/pending/cancelled state or paid amount below total; component allocation is not inferred |
| Cancellation/refund review | 6 | R6,955 | Cancelled despite a fully-paid ledger state; retained for manual review |
| No recorded gratuity | 3,264 | R0 | `service_fee = 0` |

Production contains no explicit refund payment row with a positive refund
amount for the gratuity-bearing public population. That absence is not treated
as proof that a cancelled record's gratuity remains collectible.

## Root Cause And Transition Design

- `calculatePublicBookingPricing` and the public checkout both added 12.5% for
  parties of six or more. The deposit calculation then used that total.
- Add-on amendments independently added 12.5% whenever party size was six or
  more, which would have reintroduced gratuity into a new venue-paid booking.
- Historical imported gratuity is sometimes held in
  `legacy_booking_payment_evidence.ticket_gratuity_amount`, not
  `bookings.service_fee`.

The correction makes gratuity inclusion an explicit pricing input. New
`customer_public` bookings set it to false and snapshot `pay-at-venue` in the
existing serialized booking metadata. Trusted internal creation retains its
existing pricing behaviour. Add-on amendments add gratuity only when that
booking already carries gratuity, preserving the original agreement.

## Reporting

One shared resolver supplies:

- `GRATUITY COLLECTED: Rxxx`
- `GRATUITY PAYABLE AT VENUE`
- `GRATUITY REVIEW`

Fully settled native bookings use authoritative total and paid evidence.
Explicit legacy gratuity evidence takes precedence. Partial, cancelled and
refunded histories are never presented as fully collected. The Table Plan uses
the existing Payment Summary cell; no column or formula is added. Booking
Details receives legacy evidence through its existing bounded paginated query.

## Customer Communications

New online checkout, confirmation, payment link, Find My Booking, Admin email
preview and pre-show rendering state that applicable gratuity and additional
drinks are payable at the venue. Existing bookings with a persisted gratuity
continue to state that the 12.5% amount is included in their booking total.
No ticket or Wallet content required a change.

## Safety And Verification

- No historical financial row is updated by the application or migration.
- No PayFast, VAT, refund, payment-allocation, ticket, seating or capacity rule
  changes.
- Focused resolver/disclosure tests: 8/8 passed.
- TypeScript and Next.js 16 Production build passed.
- Admin performance budget passed.
- Linked migration dry run includes only
  `20261105235900_gratuity_transition_activation_audit.sql`.

## Release Evidence

- Commit: `70447e55` (`feat: transition online gratuity to venue`).
- Migration applied:
  `20261105235900_gratuity_transition_activation_audit.sql`.
- Production deployment: `dpl_8LZzfKP3DpqhTaSFvpSQa3cLjzZH`, READY and
  aliased to `book.zingara.co.za`.
- Recorded activation: 5 November 2026, 23:10:59 SAST. The evidence row is
  scoped to new `customer_public` bookings and records that historical
  financials were not changed.
- The live public Booking journey loaded from the deployed Production build.
  No real booking or payment was created for verification.
- Exactly one branded `Zingara — Gratuity Payment Update` email was accepted by
  Microsoft 365 for authoritative Fatima MB with Kaden Damon copied.
  Communications records exactly one `sent` entry at 23:13:36 SAST. Provider
  acceptance and Communications logging are verified; inbox receipt was not
  directly claimed.
- Business-data delta: one release-evidence row and one internal sent
  Communications record only. No existing booking, payment, refund, VAT,
  seating, ticket or customer communication record changed.
- Rollback: revert `70447e55` and redeploy. The additive evidence table may
  remain; do not recalculate historical bookings during rollback.
