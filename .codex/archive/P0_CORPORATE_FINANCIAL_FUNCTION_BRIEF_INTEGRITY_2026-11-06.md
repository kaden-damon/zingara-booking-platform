# P0 Corporate Financial & Function Brief Integrity

STATUS: COMPLETE - DEPLOYED AND VERIFIED IN PRODUCTION

DATE: 6 NOVEMBER 2026

## Root Cause

The Function Brief loader used the complete booking total as `Tickets` when a
native Corporate booking had no imported legacy payment-evidence row. It also
derived Bar Tab and gratuity only from that optional legacy table. Native
Corporate bookings therefore duplicated the total as ticket value and omitted
their structured add-on and collected-gratuity split.

Corporate history also contains two valid subtotal conventions: legacy rows
include add-ons in `subtotal_amount`, while newer rows store add-ons separately.
The corrected resolver uses the authoritative total boundary and separately
recorded gratuity/add-on components, so both conventions reconcile without a
data migration or historical repricing.

## Reference Reconciliation

Booking: `ZNG-BCP2C3` - Pulling Power Media - Cape Town - 6 November 2026 -
29 guests.

Verified lifecycle:

- Created for 27 guests at R1,360 each, with a R2,700 Bar Tab, R4,928 service
  fee and R44,348 total.
- Manual EFT R44,347.50 was recorded, followed by an audited R0.50 financial
  reconciliation.
- Guest count increased from 27 to 29 under the fixed Corporate agreement with
  a R3,060 total increment, equivalent to R1,530 per additional guest.
- Bar Tab increased from R2,700 to R2,900; its R200 increase added R25
  gratuity. The final service-fee record is R4,953.
- Lisa Rodderick's audited manual reconciliation then set the authoritative
  booking subtotal to R42,679.50 and total/paid to R47,632.50.

The R329.50 difference from 29 x R1,360 is therefore verified, not a pricing
calculation defect: +R340 for two guests at the fixed R1,530 rate, -R0.50 from
the earlier reconciliation, and -R10 when the embedded booking fee is separated
from ticket value.

Correct live Function Brief components:

- Full Payment: R47,632.50
- Tickets: R39,769.50
- Ticket Gratuity Paid: R4,590.50
- Booking Fee: R10.00
- Bar Tab: R2,900.00
- Bar Tab Gratuity Paid: R362.50
- Reconciled total: R47,632.50

The original single EFT payment row remains R44,347.50. The later R3,285
increase is supported by immutable manual financial-reconciliation audit
evidence and the authoritative paid booking header. No payment history was
rewritten.

## Corrections

- Added one authoritative Function Brief financial resolver with explicit
  support for native records, imported payment evidence, fixed Buyout packages
  and both subtotal conventions.
- Added the permanent `Bar Tab` catalogue entry for Corporate bookings and
  Full Show Buyouts only. It accepts one custom monetary amount and remains
  protected by existing financial-reconciliation permissions.
- Kept Corporate/Buyout upfront gratuity on eligible ticket and add-on value;
  ordinary Standard bookings remain venue-paid.
- Replaced the duplicated PDF summary with separately labelled payment,
  ticket, booking-fee, add-on and collected-gratuity lines in the existing
  Function Brief block.
- Removed the unsafe PDF fallback that displayed manually entered operational
  gratuity notes as though they were confirmed collected value.

## Wider Audit

- 582 active Corporate-origin bookings reviewed.
- 33 contain authoritative structured add-on value.
- Two fixed Full Show Buyouts were included in the compatibility check.
- `ZNG-490E35` confirmed the newer convention where R9,600 add-ons sit outside
  subtotal; the corrected resolver reconciles it without mutation.
- One cancelled and unpaid historical booking, `ZNG-JVFMG6`, has a pre-existing
  R250 difference between stored total and its subtotal/add-on/gratuity
  components. It has no collected amount and was deliberately left for manual
  review rather than inferred or backfilled.

## Verification

- Focused regression tests: 61/61 passed.
- TypeScript: passed.
- Whitespace validation: passed.
- Next.js 16.3.4 Production Webpack build: passed.
- Vercel Production build and performance status: successful.
- Authenticated Production UI confirmed the permanent Bar Tab in the existing
  Corporate add-on editor for `ZNG-BCP2C3`; no save was performed.
- A fresh Production Function Brief was downloaded. Text extraction and visual
  inspection of all three A4 pages confirmed exact cents, separate gratuity
  lines, unchanged operational content, and no clipping or overlap.

## Release

- Local application commit: `d8a43bf`.
- Production application commit: `9b4c9cae`.
- Vercel deployment: `BTcGsmMWoKAPenK1ZHK4wK1iS23w`.
- Deployment completed successfully at 11:33:15 SAST on 6 November 2026.
- Migration: none.
- Performance: no additional page request, polling, dependency, background
  job or per-render calculation. Function Brief resolution runs only in the
  existing on-demand Corporate operations request.
- Rollback: revert Production commit `9b4c9cae`; no database rollback is
  required.
- Business-data delta: none.

## Final Status

P0 COMPLETE - CORPORATE FINANCIALS AND FUNCTION BRIEFS RECONCILED.

## 8 December 2026 - Function Brief Print Layout Redesign

- Kaden authorised presentation-only correction using the RECTRON PDF reference.
  Existing on-demand API/context loader, original logo and shared PDF canvas
  retained; no document workflow duplication or new dependencies.
- Confirmed fixed-coordinate body boxes and slice limits cause overflow and mix
  unrelated sections. Function Brief alone now has a compact header, flowing
  sections, readable left-aligned typography, aligned itemised finances, sensible
  page breaks, labelled continuations, page counts and booking-reference footers.
  Long individual identifiers wrap too; no content-height clipping or truncation.
- Add optional financialAllocation snapshot from existing parsed booking metadata;
  same query and authoritative calculations. Display saved forfeitures, reserved
  funds and released unpaid balances as rows, not long reconciliation prose.
  Keep genuine unknown historical notes rather than invent components. Avoid
  listing a Bar Tab add-on twice when its saved aggregate already appears.
- Unique operational lines remain under Event requirements, Running Order,
  Special Requests, Dietaries and Allergies, Accessibility, Bar instructions,
  Operational Notes, gratuity instructions and add-on/staff details as applicable.
  Only exact long repeated lines are suppressed; no semantic guess, number
  correction or rewriting of operational instructions. Original financial and
  operational input objects remain unchanged by rendering.
- Separate gratuity page retains actual paid gratuity total and all handwritten
  WAITERS/RUNNERS/BAR/TIP PER STAFF MEMBER fields, with original9/6/10 staff slots.
  Bar Brief/Checklist and the shared Xero PDF renderer are unchanged. Invoices and
  receipts stay disabled through the approval-hold switch.
- 46 focused checks and TypeScript passed; generated RECTRON3 pages, short Cape
  Town/Johannesburg2 pages each and lengthy examples4 pages each. All15 pages
  visually reviewed after final rendering; page bounds/A4/count assertions pass.
  No financial, dietary, booking, seating, ticket or audit data written. Release
  and live acceptance evidence follow below; private PDF/context data not committed.

### Redesign Production Acceptance

- Application dc38ea0dfb720fbe787f94d9c22a1c3731ff70f1 pushed to Main;
  Vercel dpl_F7fh2iQRhhYUfAWnPZZCXkWYDCZ2 READY, actual book.zingara.co.za
  alias verified8 December14:20:40SAST. Budgets unchanged: raw1313025/1320000,
  gzip319865/320000, largest169639/170000. No schema/configuration change.
- Actual authenticated Admin -> ZNG-TUVARA -> Function Brief -> Download PDF
  succeeds. Fresh Production PDF copied to output/pdf/RECTRON-Function-Brief.pdf;
  all3 actual pages rendered and visually reviewed, in addition to all15 pages
  across five actual-renderer cases (both venues, short/lengthy plus RECTRON).
  All A4/text-bounds/page-count checks pass. Synthetic fixtures never persisted.
- Production PDF retains tickets61920/show gratuity7740/bar21500/bar gratuity2500,
  total/paid93660/due0 and gratuity worksheet10240. Original43 guests, floor
  assignment required, meal choices, Halaal names, vegetarian/no pork/seafood
  instructions, bar alerts10000/18000 and original contextual notes preserved.
  No payment/calculation, pricing, VAT, booking status or operational data rewrite.
- Header/logo reduced, aligned amount rows, flowing operational content and
  correctly labelled section continuations replace fixed boxes/highlighting.
  Worksheet remains a separate writing page, not squeezed into operational text.
  Original9/6/10 staff slots and four allocation fields all remain. Unknown VAT
  stays explicitly unrecorded; no inferred tax amount. Only exact repeated long
  instruction lines removed, retaining differing wording and all unique details.
- Essential compatibility: 46 tests and TypeScript passed. Existing on-demand
  API/auth/venue permissions, no-store response and renderer dependency unchanged.
  No extra query/polling/package; loader projects existing numeric allocation
  metadata for presentation only. Bar Brief, Checklist and Xero exports unchanged.
- Invoice/receipt approval hold confirmed live (503 disabled response; no new
  Admin actions). No email, financial document issuance or customer write for QA.
  Floor Studio/local server, Frontend2 and PayFast untouched. Final records local
  commit retained for next authorised release; no documentation-only deployment.
