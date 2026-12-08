# Invoice & Refund Workflow Integrity

**Date:** 10 November 2026  
**Status:** Deployed; application corrections verified; provider execution and authenticated UI verification pending

## Scope

## 8 December 2026 - BUG-000047 Availability Failure

### Final Follow-up - Live PayFast Failure Confirmed

Supersedes the pending-lock/provider-check status below. After Tristan confirmed
closure, authenticated Admin opened ZNG-P9ZY6E without his lock. No forced release
or discarded unsaved work. Existing REFUND BOOKING read-only preflight on live
be5b54a returned exactly "PayFast availability check failed (HTTP 502): PayFast
returned HTTP 502." approximately16:07SAST on8December2026. No password or refund
submission. Direct unauthenticated URL navigation returned Unauthorized and is not
provider evidence. The quoted failure was captured from the authenticated action.

Escalation required to PayFast API support: signed GET
https://api.payfast.co.za/refunds/query/346982667, transaction346982667,
bookingZNG-P9ZY6E, grossR4090.00 (appliedR4080.00 plusR10.00 fee), HTTP502,
safe message above and observation window16:07-16:09SAST. Request gateway/API
investigation and confirmation of full payment-source refund availability for the
transaction. No secret headers/signature/passphrase should be supplied. Current
evidence proves upstream502, not its internal cause; original14:55SAST upstream
status remains unrecoverable. Do not claim historical identity of causes.

BUG-000047 remains logged with completed_at null; no misleading resolution email
sent. No further confirmed platform change or deployment needed. Existing red
error-style regressions reused; transient live message captured, but no retained
live colour proof in this follow-up. Final existing read-only safety verifier
reports booking/payments/refund attempts/tickets/seating all unchanged. Own booking
view closed without save. Invoices/receipts hold, credentials, FloorStudio and
Frontend2 preserved. PayFast escalation remains owner action; complete issue and
notify Tristan with Kaden CC only after actual availability is verified.

Owner-approved diagnostic project cleanup completed: zero deployments before
deletion; diagnosticprj_vSVwj8LeACjgmPmbpyLtvWXL6Rbe distinct from Production
prj_Lgc8tDgTlEfhsTG102T35lMKiucp. Explicit confirm-name deletion succeeded,
subsequent inspect returned project_not_found. No Production configuration change.
Documentation retained locally for next authorised release, no documentation-only
push/deployment.

Reporter Tristan Chetty, active SuperAdmin/all-location and existing refund binding
1c9779e7-0e7e-4c58-9fa8-a58c9b16ea0d unchanged. BookingZNG-P9ZY6E:
one PayFast complete payment346982667,4080 applied/4090gross. Existing failed
attempt9403ee65-ad4d-4e8c-a054-12e77bc4b430 at14:55:17SAST; issue submitted
14:58:31SAST,request cpt1::iad1::xt4p9-1796734515654-71632832b883.
Failure occurred in GET provider availability before submitPayFastRefund; no
provider refund ID, accepted refund or reconciliation. Booking already cancelled;
do not assume cancellation resulted from this failed refund. No test refund.

Exact historical provider status was discarded; stored message only says PayFast
refund request failed. No matching retained Vercel runtime/CDN log found in the
bounded request/time search. Do not invent original provider error or inbox delivery.
0ba6933 diff proves only readiness GET filtering/client loading changed, not POST,
provider signing/query/submission. Five local provider regressions and nine existing
isolated POST scenarios retain password, amount, permission, multiple-payment,
bank-payout, duplicate and unknown-outcome guards. Actual Tristan-profile GET
fixture checks normal eligibility causes zero provider calls; intentional preflight
success200/failure502, duplicate409, forbidden403, zero financial writes.

Confirmed platform gaps: provider parser lost data.message when data.response was
boolean; generic error omitted HTTP status. Existing workflow toast always green.
Reused existing signed availability query in existing GET only on deliberate
refund-modal open, not initial booking/readiness. Server requires same finance
authority and eligibility; query cannot create an attempt or issue a refund.
POST still repeats provider validation immediately before submission. Preserve
safe HTTP/message evidence; redact credentials. Refund failures/validation red
role=alert; success green. No credentials, financial rules or permissions changed.
Official endpoint/envelope reference:https://developers.payfast.co.za/api.
Release/live provider result pending; do not resolve entire issue prematurely.

Releasedbe5b54a10596aa15c325bafa2dbe74cd4d3b9ede; Vercel
dpl_CBsAMnuuSkbaRUPEEDZfMHnzyMTP READY and actual book.zingara.co.za alias
verified15:36:24SAST. Budget unchanged/pass raw1307722/1320000,gzip317832/320000,
largest167228/170000. Actual refreshed authenticated Admin shows cancelled booking,
4080paid/due0,3 guests and released table. Tristan active edit lock started14:52,
last activity15:36; payment controls not accessible until he closes. No takeover,
password entry or real refund. Closure requested asynchronously. Exact current
provider response and live red toast remain unverified; do not misrepresent fixtures
as successful Production provider eligibility. Historical failure known to occur
before provider submission, but exact upstream status/network cause not retained.
Issue remains open, no resolution email or CC triggered pending actual outcome.
Next: existing REFUND BOOKING button runs GET-only check. Capture actual safe
provider status/message and colour; never press PROCESS REFUND as a test. If
provider refusal remains, escalate transaction346982667/gross4090 with actual
status/time/message; do not claim a complete operational fix or close prematurely.
Self-service financial-document API still503; credentials, FloorStudio/Frontend2
and permissions unchanged. Final evidence records retained locally for next release.

Tooling incident: Vercel env-run attempted secure in-memory read but CLI unexpectedly
created separate bug47-provider-query project/deployment dpl_BgFSE4agC9wbDjzUcKFpbjsKSY8x.
Exact unintended deployment removed immediately; no diagnostic deployment remains.
Production credentials could not be pulled and were not exposed. Main Zingara
project/domain/configuration unchanged. Empty-project deletion requires explicit
human confirmation; requested asynchronously, no bypass or retry. Keep isolated
FloorStudio/Frontend2 running and invoices/receipts disabled.

## Self-Service Documents - 7 December 2026

### Live Ticket Access And Compact Presentation

7 December approval: reuse existing payment-success document controls (already in
both completion layouts), add live-ticket Invoice/Receipt access, and compact the
ticket presentation. Live links carry reference/venue only to Find My Booking;
the existing owner contact verification supplies the signed document token and
shared billing modal. Guest-ticket contact is rejected; no automatic use of the
purchaser email exposed in existing ticket data. This confirmed leak is now closed:
public responses redact purchaser contacts/matching guest contacts, communications,
internal notes and payment tokens; stored data remains intact. Name-only editing
omits hidden contacts, preserving original evidence. Push registration reuses its
existing API with a valid ticket/booking pair, resolving purchaser contact only on
the server; wrong tickets fail. Necessary indexed ticket lookup occurs only on
intentional subscription, not normal loading. No new document generation,
endpoints, financial/identity changes or schema. Existing contact-based
verification is retained, not replaced with account or OTP authentication.

42 unique targeted/security/ticket-PDF tests pass. Actual isolated component
and API guest edits save/reopen in both venues, individual QR identity follows the
edited ticket, ticket PDF opens, purchaser billing/invoice/receipt works and repeat
references remain stable. Guest email and unauthenticated document requests denied.
320/390/default desktop layouts visually checked without overflow. Existing two
effect-state lint errors/two warnings reproduced on HEAD; no new errors. TypeScript
passes. Wallet links retained; device installation unverified. Push workflow reaches
browser permission request; grant/delivery unverified. No real customer mutations,
emails, new documents, payments or subscriptions for QA.
Both-venue isolated push API accepts/persists a valid ticket (200), rejects wrong
ticket (401); hidden-contact save/reopen preserves original contacts and money.
Final security follow-up supersedes initial layout-only commit 60e51ba.

Final release `4c7abe9b9c81bf4a1af37fb30884042dc0a9b6d4`, READY deployment
`dpl_Gd2CePap4y7tqUPpDz8iDGnVq49d`, actual `book.zingara.co.za` alias verified
7 December 2026, 20:34:18 SAST; public/Admin HTTP 200. Unchanged exact budgets pass:
raw 1,313,379/1,320,000, gzip 319,938/320,000, largest 169,711/170,000.
Both live venue layouts, correct owner verification reference/location, individual
Johannesburg ticket 2/QR and actual ticket-PDF downloads visually verified. Both
live Apple Wallet downloads returned 200/application/vnd.apple.pkpass with ZIP
signature (30,018 / 29,745 bytes). Device installation still not verified.
Read-only comparison of ZNG-SRWC99 (6 tickets) and ZNG-48D6PQ (2) confirms original
counts, total/paid/outstanding, ticket IDs/codes/QR/statuses unchanged. No live
financial document issued, guest customisation or subscription solely for QA.
Final Markdown evidence retained in local commit for the next authorised release,
not pushed alone to trigger another deployment. Pending device permission/delivery
checks are evidence limits, not claims of a completed on-device push installation.

### Invoice And Receipt PDF Presentation

7 December owner approval extends only bookingFinancialDocumentPdf.ts, not the
accounting/Xero quote renderer or immutable issued snapshots. Plain summary labels,
conditional Refunds and Net amount paid, en-GB currency R6,810.00, no leading
subtotal divider, and structured payment-history columns replace the old layout.
Recorded payment fees are separately displayed, never added again to booking total
or VAT. Other applied credits remain separate from verified receipts; no missing
cash/method/card details are inferred. The history uses the current genuine receipt
number and retains each original payment reference beneath its recorded method.
Exactly divisible saved Tickets - N guests aggregates show N and the corresponding
unit amount; unknown/non-divisible itemisation and fixed packages stay aggregated.
No snapshot, number, finance, permission, billing, query or schema changes.

Sixteen targeted tests, TypeScript and ESLint pass. Twelve invoice/receipt PDFs
covering both venues and deposit/full/refunded states were rendered and visually
inspected. Tests retain original snapshots byte-for-byte, verify existing VAT and
fees, separate credits, conditional refunds, exact quantities and paginated history.
Prior authenticated API/download/repeat-reference and Xero/access evidence reused.
Release `a1427d8625fde1dec5c615f6e46ffeed12380576`, READY deployment
`dpl_AbvAMrzyomfVx1HKG3npeNpDUwqU`, actual `book.zingara.co.za` alias verified
7 December 2026, 20:09:52 SAST; `/book` and `/admin` HTTP 200. Exact unchanged
budgets pass: raw 1,313,473/1,320,000, gzip 319,964/320,000, largest
169,711/170,000. PDF functionality/visual checks use the same shared renderer on
isolated synthetic snapshots, not new real document issuance in Production.
No real documents or communications for QA. Final evidence-only Markdown locally
committed for the next authorised release; no redundant deployment.

### UI And Future Numbering Polish

7 December owner approval: heading above document actions, consistent spacing,
compact pill wrapping and quiet feedback. Reuse existing panel/actions; no new
requests or workflow. Quotes & Invoices Open/Hide and all four actions remain.
Changes are confined to BookingDocumentsSection/BookingFinancialDocuments and
the forward-only local sequence migration; PDF design, billing, financial maths,
permissions and Xero document handling are unchanged.

Existing invoices and receipts use one shared local document counter, not the
accounting invoice-draft sequence. `20261207190000_customer_document_numbering_start`
locks that counter transactionally, chooses a random start in [1,000,000,8,000,000),
then retains sequential increments and existing duplicate/idempotency guards.
It sets both recorded START and future RESTART values and skips any counter
already above the threshold, preventing repeated reseeding. Never renumber an
issued snapshot or reset downward. The Production start selected was **6,869,371**.
ZREC-0000001 and its snapshot hash remain unchanged; the separate accounting
invoice-draft counter remains 1001/called. No original document or money changed.

Sources checked: SARS requires an individual serialised invoice number and issue
date: https://www.sars.gov.za/businesses-and-employers/government/tax-invoices/.
PostgreSQL documents transactional RESTART and blocking of concurrent sequence
use: https://www.postgresql.org/docs/current/sql-altersequence.html. This is an
approved documented forward change, not a claim of a new statutory numbering rule.

14 targeted tests, TypeScript and changed-component ESLint passed. Five SQL tests
used a temporary sequence with rollback, verifying high start, increments and
idempotent rerun without consuming a real number. Existing authenticated fixture
was reused for both downloads, repeat references, billing reopening, heading/action
order, equal heights, Quotes controls, small accessible statuses and 1280/390/320px
layouts. Screenshots visually inspected; no overflow, eager requests or external
database/SMTP calls. Prior financial/PDF/permission/Xero evidence retained.
No test emails or real invoices, receipts, payments or refunds were created solely
for this verification.

Final release: `e20bff41b736372707d79adc7ed2d8ed4bf2cfd5`, READY deployment
`dpl_8yxfLrbedCnPMGuHKSCSG3F1cMkL`, actual `book.zingara.co.za` alias verified
7 December 2026, 19:54:13 SAST; `/book` and `/admin` HTTP 200. Unchanged budgets
pass: raw 1,313,473/1,320,000, gzip 319,964/320,000, largest 169,711/170,000.
Live owner-authenticated Booking Details visually confirms heading above all four
pill actions and the separated Quotes & Invoices/Open row. Closed without edits.
Final read-only verification preserves all original references/snapshot hashes and
accounting sequence, with local start 6,869,371. This supersedes pending release
checkpoints. Evidence-only Markdown is locally committed for the next authorised
release, not pushed alone to trigger a redundant deployment. Unrelated work retained.

Authorised by the attached self-service invoice/receipt request. This extends the
existing invoice/PDF/customer communications workflow, not Xero synchronisation.

- Shared lazy UI: `src/app/components/BookingFinancialDocuments.tsx`. Customer
  success pages, Find My Booking and payment-link pages expose Download Invoice
  and Download Receipt. Existing Admin BookingDocumentsSection also exposes
  Email Invoice and Email Receipt. Billing modal uses purchaser name/email,
  circular gold controls, mandatory address above R5,000 and a recipient VAT
  number when VAT-registered. No billing update touches CRM or booking finances.
- SARS references, checked 7 December 2026:
  https://www.sars.gov.za/businesses-and-employers/government/tax-invoices/
  and https://www.sars.gov.za/wp-content/uploads/Docs/Government/Tax-Invoice-Checklist-Version-2-29032016.pdf.
  Supplier details and per-line VAT/non-VAT gratuity reuse existing approved
  `xero/documentPdf`, `bookingInvoice` and `documentMath`, not new pricing rules.
- POST-only `/api/booking-documents` uses existing active-staff/session/role and
  venue authorisation or a signed document-only purchaser link. Links are scoped
  to booking reference + hashed purchaser email, expire after 30 days, and can be
  renewed via the existing verified Find My Booking lookup. No credentials or
  raw customer email in the token; private no-store/no-referrer document routes.
- `bookingFinancialDocumentServer` loads financial evidence only on request.
  Successful provider/manual/import evidence is distinguished from pending rows,
  platform placeholders, COMP and credits. Provider gross/applied/fee remain
  separate. Structured EFT receipt dates/references are reused. Unknown dates and
  methods are not invented. Accepted refunds are separate; unknown outcomes block
  a misleading receipt. Documents do not initiate payments/refunds or notifications
  beyond an explicitly requested staff document email.
- Migration `20261207180000_customer_financial_documents.sql` adds immutable,
  service-only issued snapshots, persistent unique references and one invoice
  identity per booking. Atomic issuance rechecks booking/payment/refund state.
  Existing linked Xero invoices retain their number, date and lines; Corporate
  enquiry links are checked too. Repeat downloads never reissue the supply.
  Issued original amounts remain intact after amendments; current booking balances
  are displayed separately. Receipt statements retain prior issued snapshots.
- No Xero API/worker invocation. A narrow duplicate guard on the existing outbox
  prevents later competing invoices where a local invoice is already issued;
  existing Corporate documents, queues, rules and records are not rewritten.
  Existing accounting drafts/multiple invoices, insufficient historical components
  and unresolved refunds require verification rather than fabricated documents.
- Staff-requested emails reuse branded customer HTML, bookings@zingara.co.za,
  customer suppression/preferences and Communications. One request ID prevents
  retry duplicates; uncertain outcomes must be checked, never blindly resent.
  Existing audit records capture actual staff/document actions without token data.
- Verification: 39 targeted tests, TypeScript and focused ESLint passed. Eight
  isolated API/auth/customer/payment-state workflows across both venues plus five
  retry/access checks and ten Corporate/import/refund/existing-document scenarios
  passed. Nine real PostgreSQL checks used temporary cloned tables and rollback.
  Actual component save/download/reopen/email passed at 1280/390px; no eager data
  query, external database or SMTP call. PDFs rendered and visually inspected.
  Webpack compile passed; exact unchanged Turbopack budget check remains a release
  gate on Vercel. Private evidence: `local-evidence/self-service-document-*`.
- Production release/live UI/two owner-only synthetic test emails are pending.
  No actual customer document, financial transaction, refund, PayFast credential
  change or Frontend 2.0 change was performed for verification.

### Self-Service Release Verification

**Final status: released and essential verification complete.** Final commit
`9f0f4dea9baabbc64c242a9ccfb784aa1bc0fce7`, READY deployment
`dpl_6gxfYJsdgtARnU8cG6vEzHYF9N19`; actual live alias `book.zingara.co.za`
verified 7 December 2026, 18:48:51 SAST. Exact budgets remained
raw 1,313,473/1,320,000, gzip 319,963/320,000, largest 169,711/170,000.
Public/Admin shells returned 200. The final server-only response normalisation
passed eleven extended scenarios and type/lint checks; UI, rendered PDFs and the
two existing test emails are unchanged, so that evidence was reused without
another browser session or resend. The real Production RPC signature was checked
through its guaranteed invalid-kind early exit, with zero document/financial writes.
Final evidence-only records are locally committed for the next authorised release,
not pushed alone to trigger a redundant deployment.

Staff use **Booking Details > Download Invoice / Download Receipt**, alongside
**Email Invoice / Email Receipt**. For a new invoice, confirm the prepopulated
billing name/email, supply required billing details and choose Download Invoice
or Email Invoice. Existing issued billing/tax identity is retained rather than
silently rewritten. Emails go to the verified booking purchaser, not an arbitrary
new billing address. Customers use the same downloads from success/payment pages,
verified Find My Booking and secure confirmation-email links. Expired links can
be renewed through Find My Booking. No PDF work is added to payment processing.

Initial release `769719bdb8feaf42ae0170352b2089db99c499cd` is READY,
`dpl_ENecXtBsgmUx3wc8cXpiutpWcmdZ`, actual `book.zingara.co.za` checked
7 December 2026, 18:41:20 SAST. Exact budgets passed without changes:
raw 1,313,473/1,320,000; gzip 319,963/320,000; largest 169,711/170,000.
The preceding pending bullets are historical checkpoints superseded here.

Live authenticated owner session physically confirmed all four Admin document
buttons and opened the real billing form with existing name/email, circular
checkbox, mandatory address and VAT controls. No real invoice/receipt was issued,
no customer email or financial action submitted. Closed modal and Booking Details;
readback lock zero, sample total/paid 5440 and due zero unchanged. Installed table
has zero issued documents; Xero retains 12 documents and its one existing queue
record. Unauthenticated API returned 401; tampered token 403. Document page is
private/no-store/no-referrer and returns 200. Customer completion/download and
staff email/save/reopen were exercised with safe authenticated fixtures, not by
issuing a tax invoice against a real customer solely for QA.

Two synthetic emails only to kaden@kaden.co.za were SMTP-accepted and logged once:
TEST - Zingara Invoice - Cape Town (Communications
`8b6dddca-b775-490f-9fd3-99f8d85bdb29`) and TEST - Zingara Receipt - Johannesburg
(`b2a4586b-bee7-4b7d-be32-68c1825964c0`). Staff-delivery records each show one
attempt/sent. Visible configured From is bookings@zingara.co.za / Zingara Bookings.
Synthetic PDFs use the released shared renderer and are explicitly not valid
accounting documents; no booking/customer/show links or real invoice records.
Inbox delivery is not inferred from SMTP acceptance. Do not resend this test batch.

A final server-only compatibility guard normalises composite RPC responses
(object or single-row array), with eleven extended scenarios, TypeScript and
focused ESLint passing. Existing UI/PDF/SMTP/regression evidence is reused.
The final follow-up release reference is pending; no additional migration,
permission, calculation, client bundle or email-content change was needed.

## Refund Access And Observed Staff Guide — 7 December 2026

Superseding access verification only,no application changes. Existing active
Rachelle Smuts(creditors@zingara.co.za,3ea8ff16-d914-477b-95fc-23380e71019a)
andTristanChetty(tristan@zingara.co.za,1c9779e7-0e7e-4c58-9fa8-a58c9b16ea0d)
already have the same refund allowlist,SuperAdminrole/alllocations/rolepermissions
asKadenandWagheeda. No separateRochelle identityfound;no guessednewidentitygrant.
No permissions/roles were changed;inparticular noSuperAdmin access was added.
Both activeapproved IDs pass existingserverrefundGET/POST/quick-start policy.
Currentatomicreconcilefunction isservice_roleonly,notdirectauthenticatedexecute.

### Guide For Tristan

1. Open **BOOKINGS**, then **STANDARD** for a Standard booking.
2. Enter the booking reference in **Search bookings**, then open its matching
   **Booking Details** result. Confirm the guest,performance andpayment.
3. Under **PAYMENTS & FINANCIALS**,check the **PayFast payment** line,including
   **Transaction Fee** and **Total Paid**,then choose **REFUND BOOKING**.
4. Check **Full PayFast refund** andthebooking/paymentshown. There is no editable
   amount field;partialrefunds are notavailable. Themodalcurrently excludes a
   providerrecordedR10fee fromits summary,while theserveruses originalPayFastgross.
   Do not assume the summary is the finalcashamount;verifytheoriginalpayment.
5. Enter the approved context under **REFUND REASON**.
6. Enter your own Zingara password under **FINANCE STAFF CONFIRMATION**.
7. Click **PROCESS REFUND** once only when ready to issue the real refund.
   **CANCEL** exits without submitting. Do not retry an unknown outcome.

The live walkthrough used the existing Kaden session with verifiedidentical
effective refund permissions toTristan,notTristan'scredentials orimpersonation.
Observed on ZNG-PLN3W3:modalfields/buttons asabove,reasonentryremainsunsaved,
PROCESS REFUND disabled withoutpassword. No passwordentered orrefundsubmitted.
Cancelledmodal,closedBookingDetails,releasededitlock. Independentreadback:
bookingconfirmed/paid5440/due0 unchanged,refundcounts unchanged,openlocks0.

### After Submission And Verification Limits

- On provideracceptance,theexistingPOSTcallsatomicreconciliation andreturns
  **Refund processed successfully.** SQLsetsrefundaccepted,booking/paymentrefunded,
  due0,ticketsrefunded,releasesbookedtables andappendslifecycle/booking.refund audit.
  Originalpaidamount retained as evidence,notdeletedorrewrittenaszero.
- SafeactualPOSTfixtures passed forbothstaffIDs,correctatomiccalleridentity,
  duplicates,unauthorisedstaff,badpassword,multiplepayments,bankpayout,unknown
  outcomesandrejection.8scenariospass,plus10existingtests. Auth/provider/database
  collaborators mocked;no real refund/providercall oratomicSQLexecutionclaimed.
- Customer notification:actualrequest sendsnotifyBuyer=true,notifyMerchant=false.
  This requests PayFast notification;itdoesnot prove delivery and no separate
  Zingara customerrefundemail was verified. AppleWalletnotificationcall occurs
  afteracceptedreconciliation. Customerreceipt/banksettlementnotverified.
- Productionhaszeroacceptedrefunds,sixfailed,oneunknown/reconciliationrequired.
  There is no successfulhistoricalrefund evidence tovalidate livepostsubmission.
  Finalbutton notclicked and passwordnotentered,so successfulProductionrefund
  mustnotbeclaimed. CurrentdeployedSQL inspected,notfinanciallyexercised.
- Existing automated path isfullsinglePayFastpayment tooriginalsource only.
  BANK_PAYOUT,partial,multiplepayments andretainedcancellationallocations remain
  outside it. Unknownoutcome locksanotherattempt untilprovidertruthisresolved.
  These constraints applyequally toKaden,Wagheeda,RachelleandTristan;permissions
  cannot make unsupported methods operational. No newproviderworkflow authorised.
- Liveamountsafetygap:BookingDetailsTotalPaid5450includes10fee,modalshows5440,
  serveruses5450provider_gross_amount. Noamountchange/fixmade inthisaccess/guide
  task. Accuratepre-submitamountpresentation remains a correctionrecommendation.

No applicationcode,permission/configuration,financialrecord,migration,push or
deployment change. PayFastcredentials/Frontend2/performancebudgets untouched.
Privateidentity/evidence/fixtures remainlocal-evidence/refund-* andarenotGit.

## Original Scope

### Authorised Amount Accuracy Correction — 7 December 2026

#### Corrected Production Guide And Evidence

Final release: `2a139d847492ab8e6ebf7fbbf1c802aef0cc594a`, READY deployment
`dpl_APv6odEn5khTds9sWK1iBMNvCsKp`, actual `book.zingara.co.za` alias verified
7 December 2026, 17:55:05 SAST. `/book` and `/admin` returned HTTP 200.
Unchanged performance budgets passed with the byte counts below. The final
server-only refresh guidance did not change the observed modal or calculations.
Task complete; actual settlement/customer email delivery remain unverified
because no real refund was authorised or executed. This final evidence-only
closeout is locally committed for the next authorised release, without a new
documentation-only Production build.

Supersedes the prior R10 warning. e8765de478bd8c083e9a53073c9d057ec866fa8a,
READY dpl_14AQ9wo1vpvqMAXu6kR3hCqo91Q8,book.zingara.co.za17:50:50SAST.
Build/typecheckingpasses;unchangedbudgetsraw1313473/1320000,gzip319964/320000,
largest169711/170000.36gzipbytesheadroom;budgetsnotraised.20targetedchecksPASS.

1. Open **BOOKINGS**, then **STANDARD** for a Standard booking.
2. Enter the reference in **Search bookings** and open the matching **Booking Details**.
3. Under **PAYMENTS & FINANCIALS**,review the **PayFast payment** and **Total Paid**.
4. Click **REFUND BOOKING**. Check **Refund amount including booking fee** and
   **Full PayFast refund**. The amount is supplied by the server,not editable.
5. Enter the approved context in **REFUND REASON**.
6. Enter your own Zingara password in **FINANCE STAFF CONFIRMATION**.
7. Click **PROCESS REFUND** once only when ready to issue the real refund.
   **CANCEL** exits without submitting. If payment details changed,refresh the
   page and reopen the refund. Never blindly retry an unknown outcome.

Physically repeated Productionpathusingowner-sessionwithverifiedTristan-equivalent
refundaccess. NewmodalshowsR5,450,sameasoriginalPayFastgross5440+10bookingfee;
oldincorrectOriginal/Available5440displayremoved. Fields/finalbuttonobserved;
passwordnotentered andPROCESS REFUNDnotclicked. Cancelled/closed,releasedlock.
Readbackbookingconfirmed,total/paid5440/due0;onequalifyingproviderpaymentgross5450
andonepreexistingzeroplatformlinkrowbothfrom16November. No financialmutation.
Refundhistory6failed/1unknown/0accepted,Communicationshistory8unchanged.

Expectedpostsubmitbehaviourremainsaspreviousaudit:acceptanceatomicreconciliation/
refundedstatus/due0/ticketsinvalid/table release/auditgross;originalappliedmoney
retained. Providernotificationrequested,notinboxproof.No separateCommunications
emailintroduced. No acceptedProductionrefundexistsforliveprovidercompletionproof;
postsubmitacceptance/notifications/duplicate/staleguardsverifiedwithisolatedPOST
fixturesonly. Rachelle/Tristanpermissionsunchanged,no realrefund executed.

Finalserver409textrequirespage refresh before reopening because readinessis
loadedoninitialisation;close/reopenalonewouldnotrefreshstaleamount.Onlyguidance
changedaftertheaboveUIverification;9POSTfixturespass,remainingevidencereused.
Finalguidancedeploymentverifiedabove. Privateevidence refund-amount-accuracy-*
and refund-amount-final-release.json/refund-amount-final-build.log.

SupersedesamountwarningintheguideaboveonceProductionverified. Existingmodalwas
showingbookingamountPaid5440whilePOSTcorrectlysubmittedoriginalgross5450.
ExistingreadinessGETalreadyloadsprovider_gross_amount;nowreturnsrefundAmount
usingthesamehelperasPOST. Originalgross-or-paymentamountfallbackunchanged,no
inventedfee,newquery,schema,eligibilityorpricingrule. Modalshows**Refund amount
including booking fee** fromauthoritativeserverdata;no bookingpaidfallback.
ReviewedamountisechoedbynewUIandcomparedbeforeanyattemptinsert/providercall;
stale409requirespagerefresh/reopen. Clientamountneverdeterminesfinancialrefund.
Missingecho preservesoldclientcompatibility;newUIrequiresknownserveramount.

Consistencyreview:payment_refunds.refund_amount,grossproviderrequest,andatomic
booking.refundauditafter_values.amountalreadysharegrossvalue;booking-applied
amountremainsoriginalevidence,notsilentlychangedtoincludeproviderfee. NotifyBuyer
true/NotifyMerchantfalseunchanged;no separateZingaraCommunicationsrefundemail
isscheduledbythisroute. Do notclaimactualprovideremaildeliveryorrefundsettlement.
Currenthistoryhasnoacceptedrefundtosupplylivecompletionevidence. No backfill.

11targetedtestsand9isolatedactualPOSTscenariospass;bothfinanceIDs,1010grossv1000
applied,staleamountbeforewrites/provider,unknown/rejection/duplicates/authguards.
TypeScriptpasses. LocalTurbopackbuildhitknownworkerportrestriction;Vercelsupported
build/unchangedbudgetsandactualProductionmodalverificationcompletedabove. No financial
transaction,passwordentry,customercommunication,permission/migration/PayFast/
Frontend2change. CorrectedguideaboveusesobservedfinalProductionmodal.

Investigate Tristan's invoice and refund reports, correct confirmed shared
integration defects, preserve all financial history, and avoid real Xero or
PayFast transactions during QA.

## Xero Reconciliation

Booking `ZNG-4UGGV9` is confirmed, fully paid and financially reconciled:

- Booking value / paid: R19,688.00
- Ticket and booking-fee value: R17,500.00
- Gratuity: R2,188.00, non-VAT
- VAT: R2,282.60
- Outstanding: R0.00
- PayFast transaction: one complete payment; no refund

Local invoice `ZD-001001` contains the same R19,688.00 total and correct
approved Johannesburg account/tax mappings. Xero is connected, live sync is
enabled and required mappings are approved. The document's outbox failed once
with HTTP 400 and was blocked before Xero assigned a contact, invoice ID or
invoice number.

### Root cause

The generated Xero Contact Number used `ZINGARA-CUSTOMER-` plus a UUID, which
is 53 characters. Xero documents a 50-character maximum. The HTTP transport
discarded Xero's validation body, retaining only `Xero request failed (400).`
The document therefore remained `pending` while its outbox was `blocked`, and
the UI offered no safe retry.

### Correction

- Stable contact numbers now use a 24-character SHA-256 identity suffix and
  remain below Xero's maximum.
- Xero validation summaries and element errors are retained without tokens or
  request secrets.
- Terminal worker failures set local documents to `action_required`.
- A server-authorised, atomic retry reuses the existing outbox identity,
  replaces the invalid payload, resets its lease and records an audit event.
- Only the existing authorised invoice converters can see/use Retry Xero.
- The worker still searches Xero by the stable local reference before create,
  preserving duplicate prevention.

`Draft`, `Awaiting Xero` and `Awaiting Accounts` remain correct before Xero
success. The defect was their stale presentation after a terminal provider
failure.

## PayFast Refund Reconciliation

PayFast's query endpoint is authoritative for whether a full refund uses the
original `PAYMENT_SOURCE`, requires `BANK_PAYOUT`, or is `NOT_AVAILABLE`.
Banking details are therefore legitimate only when PayFast returns bank payout.
The application does not collect them for payment-source refunds and does not
attempt unsupported methods.

Production retained six failed attempts across two bookings:

- Four attempts stopped after a refundable eligibility result.
- Two attempts reached refund submission and retained only a generic provider
  failure.

The old sanitiser dropped nested refund-method data and the old error parser
dropped nested provider explanations. The exact historical reasons cannot be
reconstructed from retained evidence and are not inferred.

### Correction

- Refund POST transport now matches PayFast's official SDK JSON request path
  while preserving the required alphabetised signature inputs.
- Nested provider rejection messages are retained and shown to authorised
  Finance staff.
- Sanitised evidence now retains funding type and full-refund method, never
  bank account data.
- `PAYMENT_SOURCE` refunds continue automatically; `BANK_PAYOUT` continues to
  stop for authorised manual handling.
- Password confirmation, one-payment full-refund eligibility, idempotency and
  unknown-outcome reconciliation locks are unchanged.

Partial refunds and bookings paid by multiple provider transactions remain
outside the current automated workflow and require Finance review.

## Verification

- `npx tsx --test src/lib/payfast/refunds.test.ts src/lib/xero/xeroRuntime.test.ts src/lib/xero/xeroActivation.test.ts`: 30/30 passed.
- Focused ESLint: passed.
- Next.js 16.3.4 webpack Production build and TypeScript: passed.
- Supabase migration dry run: only
  `20261110170000_invoice_sync_retry_integrity.sql`.
- Migration applied successfully; one blocked document was reconciled from
  stale `pending` to `action_required`.
- Post-release financial safety query: zero new refund attempts, zero Xero
  retries, zero target Xero invoices and zero target contact mappings.
- Public and Admin shells: HTTP 200. Unauthenticated Xero API: HTTP 401.

Direct authenticated UI verification could not be completed because Chrome
reported that the Mac was locked after physical input. This is recorded as an
explicit verification gap rather than treated as success.

## Release

- Application commit: `b9ea8255906c8823f31a3da1c1025db96eab0c13`
- Production deployment: `dpl_3oAt2E1sx9vMifDLyged2CabzxGz`
- Deployment state: Ready
- Ready at: 10 November 2026, 14:07:10 SAST
- Migration: `20261110170000_invoice_sync_retry_integrity.sql`

## Business-data Delta

- Changed: local sync status for `ZD-001001`, `pending` to
  `action_required`, so the terminal provider failure is visible.
- Unchanged: bookings, payments, refunds, invoice amounts, VAT, gratuity,
  Xero provider records, Xero contacts, customer communications and accounting
  history.

## Pending Authorised Steps

1. Restore an authenticated Admin session and visually confirm the Action
   Required status and Retry Xero control.
2. Tristan or Rachelle must review and explicitly select Retry Xero if the real
   invoice should now be created. That action was not executed during QA.
3. Confirm a future eligible `PAYMENT_SOURCE` refund through the normal
   authorised Finance workflow. No real refund was permitted as a test.

## Xero P0 Follow-up - 10 November 2026

The original HTTP 400 remains the only provider attempt. Audit evidence records
the initial queue action by Tristan at 09:41:19 SAST on 30 October 2026 and no
`xero_invoice_sync_retried` event. The old transport did not retain Xero's
response body, so the historical validation message is not recoverable; the
53-character Contact Number and Xero's 50-character limit remain the verified
cause supported by the retained request evidence.

Production connection evidence at 14:31 SAST confirmed the approved Zingara
tenant was connected, live sync was active, health had no error, ZAR was the
base currency and all required Johannesburg invoice mappings were approved.
The Vodacom `ZQ-001004` remains a sent, local-only historical quote for
R510,000.00, distinct from the later R684,400.00 booking record. It was not
repriced, regenerated or submitted.

A second application defect was corrected: Settings -> Integrations -> Sync
Attention used the legacy generic outbox retry, which only requeued the stored
payload and would have resent the invalid 53-character Contact Number. It now
identifies `ZD-001001 · ZNG-4UGGV9` and opens the invoice for the existing
authorised rebuilt-payload retry. The legacy shortcut fails closed server-side.
The document list reports `Action Required` rather than `Not connected`, while
the integration independently reports LIVE SYNC ACTIVE. Approved mappings now
show a disabled `Approved` state unless their values are changed.

- Follow-up commit: `94d91fe265931ac5a91b7aa6ee3cdbca8585ad67`
- Production deployment: `dpl_FqLvhT613c5QF9TcYqDh48ScCJuW`
- Deployment state/source: Ready; `main` at `94d91fe`
- Focused Xero tests: 51/51 passed
- Changed-file ESLint: passed
- Next.js compile and TypeScript: passed
- Authenticated Production UI: verified LIVE SYNC ACTIVE, approved mappings,
  linked attention item, Action Required status and Retry Xero control
- Public shell: HTTP 200; unauthenticated Xero API: HTTP 401
- Business-data delta: none

The real invoice remains deliberately unsubmitted. Tristan or Rachelle must
review `ZD-001001` and explicitly select Retry Xero under the existing Accounts
authority. Successful provider invoice creation, Xero invoice number and Xero
status can only be independently confirmed after that authorised action.
