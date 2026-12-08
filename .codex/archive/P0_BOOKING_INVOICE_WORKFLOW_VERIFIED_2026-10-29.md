# P0 - Booking Invoice Workflow Verified

Completed: 29 October 2026

## Root Cause

Booking Details only listed linked documents. Existing paid bookings without a
historic quotation had no invoice entry point, booking prefill defaulted to a
quote, and controlled Xero submission accepted only quote-derived invoices.

## Correction

- Added a permissioned Booking Details entry point for confirmed, fully paid
  bookings with no invoice.
- Reused the existing Xero document editor and sync worker.
- Built invoice lines from authoritative stored booking values and preserved
  venue mappings, VAT, separate gratuity and Xero numbering.
- Restricted direct booking invoices to Tristan Chetty and Rachelle Smuts.
- Required exact reconciliation between document total, booking total, verified
  payments and zero balance before Xero submission.
- Added atomic duplicate prevention for direct booking invoices.

## Verification

- PMG GROUP `ZNG-HT3FEZ`: 13 guests, Johannesburg, R18,125 paid, R0 due.
- Preview: R16,240 ticket sales, R10 booking fee, R1,875 gratuity; total R18,125.
- Xero tenant: Zingara Productions (Pty) Ltd; connected; sync active; 16 approved
  mappings; zero active outbound items.
- 67 focused Xero tests, TypeScript, changed-file ESLint, diff check and the
  optimized Next.js Production build passed.
- Authenticated Production interface and Vercel deployment verified.

Application commit: `65377e0`

Rollback: `6259d46515303b56ad021d170f2a3c5f304aa083`

Business-data delta: none. One additive uniqueness index was applied; no
invoice, quote, contact, payment, communication or booking record was created or
changed during QA.

## 8 December 2026 - New Self-Service Document Approval Hold

- Kaden ordered immediate temporary disabling of the NEW self-service invoice
  and receipt feature pending departmental approval. This does not disable the
  existing Accounts Quotes & Invoices, document drafts, credit notes or Xero.
- Shared reversible switch: bookingFinancialDocumentsEnabled=false in
  src/lib/bookingFinancialDocumentFeature.ts; explicit Kaden reactivation approval
  required. No pre-existing feature-specific switch existed. Existing component,
  email-action builder, document API/helpers and retrieval page are gated, with
  no new settings queries, environment changes, migrations or data amendments.
- Customer/Admin download and email controls hidden globally; ticket links and
  future email actions omitted. Find My Booking/payment-link APIs do not issue
  new access tokens. Existing /documents links show an unavailable notice.
  POST /api/booking-documents returns 503 BOOKING_FINANCIAL_DOCUMENTS_DISABLED
  before authentication, token parsing or data work; server context, issuance,
  rendering and sending helpers also fail closed. Existing public/authenticated
  database denials remain. Cached UI or old valid tokens cannot bypass the gate.
- Issued documents, snapshots, numbers, evidence, bookings, payments and emails
  retained. Previously downloaded files/attachments cannot be recalled; platform
  retrieval is blocked without deleting documents or rewriting historical emails.
  Existing Quotes & Invoices and Xero code/permissions/APIs remain untouched.
- Three targeted checks, six actual-handler action/kind checks and TypeScript
  pass. Production all six context/download/email x invoice/receipt calls return
  503/private,no-store; GET405; historical-link route shows unavailable, no actions.
  Token in the route check was representative, not a real guest's private link;
  actual server guard is unconditional before every token/account/data lookup.
  Refreshed owner-authenticated Admin shows no new actions and existing Quotes &
  Invoices Open loads normally. No document creation, email or financial test.
- Release d5b6c682c22e33679cf3393e90f7a791105937b3, READY
  dpl_A5rr4AA1TwmSHZjpqmQSZHomeBM3, live book.zingara.co.za verified
  14:09:31 SAST; endpoint checks14:10:05. Existing budgets pass unchanged:
  raw1313025/1320000, gzip319865/320000, largest169639/170000. RECTRON final
  records43e54a2 included. Floor Studio/local server, Frontend 2.0 and PayFast
  untouched. Final evidence-only documentation local commit, next approved release.
