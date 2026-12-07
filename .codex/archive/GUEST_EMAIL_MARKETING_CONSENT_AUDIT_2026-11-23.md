# Guest Email And Marketing Consent Audit

DATE: 23 NOVEMBER 2026

STATUS: READ-ONLY AUDIT COMPLETE; NO MARKETING ENROLMENT OR IMPLEMENTATION AUTHORISED

## Scope And Evidence

- Read AGENTS.md, CURRENT_TASK.md, README.md, existing workflow records and
  Phase 56.1 advertising attribution archive. Current repository implementation
  is the functionality authority; historical activation notes are not assumed
  to describe current external settings.
- Inspected capture forms, persistence, CRM, import/export controls, operational
  preferences and advertising consent code. One Production query inspected only
  information_schema and customer trigger definitions inside BEGIN READ ONLY /
  ROLLBACK. No customer rows, email addresses or contact lists were queried.
- No export/transfer, external marketing account access, unsubscribe-system
  audit, enrolment, message, code change, migration, commit or deployment.
  Unrelated work and Frontend 2.0 preserved. Only local Markdown records changed.

## Existing Email Capture

| Route | Existing storage / meaning |
| --- | --- |
| Public booking / checkout | Booker email collected in booking details; customer creation/matching normalises it into customers.email and booking metadata. Checkout/payment communications use that operational contact. |
| Corporate enquiry / conversion | Corporate coordinator/contact email captured in the request and preserved/validated on booking conversion and customer association. It is not consent on behalf of every attendee. |
| Admin-created booking | Existing customer lookup/creation and booking-customer linkage reuse customer email and booking metadata. No marketing-enrolment instruction found. |
| Customer profiles / CRM | customers.email plus current customer identity/contact editing. Details expose preferences under existing staff authorisation. |
| Historical imports | Legacy customer/import paths map source email and optional marketing_preference into customers.preferences.marketingPreference. Import date is not the guest's consent date. Current general Data Portability is disabled. |
| Individual guest tickets | Optional per-ticket email/name/mobile can be stored in bookings.notes guestTickets. These are not automatically separate CRM subscribers; a party booking does not capture every attendee's email. |

Sources: src/app/book/page.tsx; src/app/api/bookings/route.ts (getCustomerPayload,
customer matching); src/app/corporate/page.tsx; src/app/api/corporate-requests/route.ts;
src/app/api/admin/corporate-requests/convert/route.ts; src/app/api/admin/customers/route.ts;
src/app/api/tickets/[reference]/route.ts; historical import migrations.

## Consent Currently Represented

- No dedicated optional newsletter/email-marketing opt-in was found in the
  current public booking/checkout, Corporate enquiry or customer creation flow.
  No separate marketing-consent registration journey was identified. This does
  not establish that nobody has consented externally or in historic source files.
- Required booking checkbox accepts Terms & Conditions, Booking Terms and the
  booking/cancellation policy. Royal Decrees explicitly describes booking-related
  electronic communications. Do not treat that checkbox as email-marketing opt-in.
- Existing marketing preference is a free-text value in
  **customers.preferences.marketingPreference**. CRM shows it or Unknown.
  normalizeMarketingConsentEvidence recognises subscribed / not-subscribed /
  unknown; missing evidence or an email address does not infer subscription.
- Production customers schema has preferences JSONB, ordinary created_at /
  updated_at and CRM revision, but no dedicated marketing consent timestamp,
  source, channel, notice version or consent-history columns. No public table
  with consent/marketing in its name was returned by the narrow schema check;
  advertising consent exists separately under advertising-attribution storage.
- No structured email-consent evidence ledger was identified in source. Generic
  customer audits can record preferences before/after, and import records can
  retain filenames/times/results. These are supporting provenance, not a
  guaranteed record of when/how the guest agreed or the wording shown.
- Dineplan preview recognises separate Email Opt In / SMS Opt In source columns
  and displays matched_email_consent / matched_sms_consent. A preview value or
  imported generic marketingPreference is not independently verified consent.
- Cookie consent has marketing/analytics flags, recordedAt and version in browser
  storage; advertising attribution also has consent flags. The approved Cookie
  Policy expressly separates these from email/SMS subscriptions and transactional
  messages. Never reuse cookie Marketing consent for newsletter enrolment.

Sources: src/lib/customerCommunicationPreferences.ts; src/lib/cookieConsent.ts;
src/lib/royalDecrees.ts; src/app/admin/CustomerManagementWorkspace.tsx;
src/app/admin/page.tsx (Dineplan matching); src/lib/advertisingAttribution.ts;
supabase/migrations/20260813184500_phase_27_6s_dineplan_import_financial_and_overflow_hardening.sql.

## Operational Communications Are Separate

- customer_communication_suppressions provides temporary independent email/push
  pauses, with actor/reason/expiry/audit. It does not change marketing consent.
- CRM disclosure explicitly says operational pauses do not alter marketing
  preference. Necessary payment/refund/ticket messages have their own eligibility
  rules. Push permission and review-publication consent are separate purposes.
- Email operational delivery uses Microsoft SMTP. Advertising integrations
  measure consented conversions; neither is an external newsletter audience sync.

## Staff Access, Exports And Transfer Readiness

- Current CRM/customer APIs allow authorised staff to read customer details and
  the stored preference. Customer-management reads require existing CRM or
  booking permissions; operational pause management has separate permissions.
  Do not issue broad service-role credentials to an external marketing system.
- Active bookings workbook export is staff-authorised and venue-scoped, includes
  customer email, but **does not include marketing consent evidence or eligibility
  filtering**. It is not a consented-marketing export.
- A legacy CSV/XLSX customer exporter exists in source and includes Email and
  Marketing preference, but **canViewDataPortability=false** and
  **canExecuteDataPortability=false**. The related imports API denies access.
  Therefore it is not a currently available staff consent-export workflow.
- No current dedicated eligible-contact export/filter, external marketing-list
  connector, newsletter subscription webhook or consent-aware transfer job was
  found. The sole installed customers trigger preserves company links on merge;
  there is no customer-insert marketing-transfer trigger in that table.
- Existing authenticated customer APIs, stable customer IDs, audited changes and
  export infrastructure are reusable building blocks, not a ready-made lawful
  automated handoff. No destination platform or transfer contract was supplied.

Sources: src/app/api/admin/customer-management/route.ts;
src/app/api/admin/customers/route.ts; src/app/api/admin/bookings/export/route.ts;
src/lib/exports/bookingsWorkbook.ts; src/lib/supabase/bookingsExportServer.ts;
src/app/admin/page.tsx (buildCustomersPortabilityRows and disabled flags);
src/app/api/admin/data-portability/imports/route.ts.

## POPIA Basis - Explicit Consent Versus Customer Exception

- Explicit consent must be voluntary, specific and informed, with evidence of
  the person's agreement to the relevant purpose/channel. A generic subscribed
  label, booking acceptance, cookie choice or merely supplying an email does not
  establish that evidence. Do not relabel unknown contacts as consented.
- Section 69(3) has a separate existing-customer exception: contact details
  obtained in a sale context, marketing of Zingara's own similar products/services,
  and a free/simple opportunity to object both at collection and on each marketing
  communication, with no initial refusal. An existing booking alone is insufficient.
- The audited flow does not establish collection-time marketing objection
  opportunity or a structured exception-basis record. Historic customers must
  not be automatically assumed eligible under that exception or backfilled as
  explicit opt-ins. Corporate contacts do not authorise all attendees by default.
- Zingara's Information Officer/legal adviser should approve the applicable
  basis, notices and destination/operator arrangements, including cross-border
  safeguards if relevant. This is a technical gap assessment, not certification
  that any particular customer or external database is legally eligible.

Official source: Information Regulator, Direct Marketing Guidance Note, especially
sections 3.3, 7 and 9:
https://inforegulator.org.za/wp-content/uploads/2020/07/GUIDANCE-NOTE-ON-DIRECT-MARKETING-IN-TERMS-OF-THE-PROTECTION-OF-PERSONAL-INFORMATION-ACT-4-OF-2013-POPIA.pdf

## Minimum Safe Future Work - Recommendation Only

1. Identify the external database/provider and approved handoff fields. Establish
   whether any existing contacts have independently provable consent; do not
   create or export an eligible population from preference labels alone.
2. For new contacts, add an optional, unchecked email-marketing choice separate
   from booking terms/cookies. Record customer/contact identity, channel, explicit
   choice, timestamp, source and notice version with change/withdrawal evidence.
   Keep any legally approved customer-exception basis distinct from consent.
3. Reuse current identity, authorisation and audit infrastructure for a narrowly
   scoped eligible-contact export or destination API adapter. Transfer minimum
   necessary fields and evidence references, with duplicate protection and delivery
   status. Do not enable the entire disabled portability subsystem just for this.
4. Keep campaigns and unsubscribe handling external. Agree a suppression-aware
   handoff contract: never overwrite an external unsubscribe or re-subscribe a
   previously opted-out contact on every booking/sync. No external unsubscribe
   implementation was inspected or changed in this task.
5. Exclude unknown/refused/withdrawn contacts until an evidenced lawful basis is
   approved. No blanket historic backfill, speculative consent or automatic
   marketing enrolment. No campaign-sending engine is required in Zingara.

Conclusion: email capture is already present; reliable, evidenced and consent-aware
automatic marketing handover is **not currently implemented**. No code or release
was necessary or authorised for this audit. No per-customer consent claim/count
can be made from this schema/source-only investigation.

## CRM Data And Custom Customer Export Follow-Up — 24 November 2026

Focused source-only extension of this audit, reusing today's CRM integrity
findings and existing consent evidence. No Production customer query, export,
browser testing, application change or implementation. Frontend 2.0 untouched.

### Data Available

- Profile: stable customer ID, first/surname, normalised email/mobile, primary
  company/job title and additional company associations, VIP status/tags,
  relationship/service notes, dietary requirements, archive state/reason/actor,
  CRM revision, creation/update timestamps and merge destination.
- Linked data: paginated bookings (reference, performance/venue, guests, zone,
  table, status, totals/paid/outstanding and original contact snapshot), messages,
  customer audit activity, promotions/discount use and add-on preferences.
- Derived CRM summary: booking counts, checked-in attendance count/rate,
  favourite seating zone, guest entitlement, add-ons/promotions and money totals.
  These are derived, not separately verified immutable profile financial fields.
- Existing totalSpend sums total_amount for all non-cancelled bookings. It is
  booking value, NOT necessarily money received or net spend after refunds.
  paid/outstanding are separate sums. Future/unpaid bookings can enter these
  metrics; a custom export must label and filter them explicitly.
- Marketing preference is customers.preferences.marketingPreference, not a
  verified consent ledger. Separate timestamp/source/channel/notice/withdrawal
  evidence remains missing as already established; booking/cookie consent and
  operational message pauses are not email-marketing eligibility.

### Matching And Uniqueness — Reused Evidence

Today's released CRM correction preserves matched profile identity, prioritises
exact normalised email, permits mobile fallback only for a unique compatible
identity, excludes merged-away profiles and never implicitly merges by name.
Corporate conversion already protects identities. Explicit audited CRM edits
and merge controls remain. Gift recipients are booking attendees, not duplicate
purchaser CRM profiles. Prior read-only audit: 12,854 customer rows, zero duplicate
normalised-email groups among unmerged profiles, ten shared-phone candidate
groups. These are prior findings, not refreshed counts or an automatic merge list.

### Existing Exports And Permissions

- Customers workspace has no active custom field-selection/export control.
  Existing customer list supports search and active/archived/all filtering.
- Retired Data Portability contains buildCustomersPortabilityRows and CSV/XLSX
  download helpers. Fixed columns: name/contact, status, notes, last booking,
  marketing preference, booking/guest counts; Company is hardcoded Not recorded.
  It relies on in-memory customerProfiles/bookings, not a complete authoritative
  server-wide customer aggregation. Do not simply enable it for this requirement.
- Active filtered Bookings XLSX export provides server-side authorisation,
  venue-scoped loading, batching and export audit to reuse. It is booking-shaped,
  not one row per customer, and has no verified marketing eligibility filter.
- Customer read: crm:read OR bookings:manage. Profile management uses
  bookings:manage; communication controls additionally require crm:read and
  communications:manage. Booking export accepts bookings:manage OR
  tickets:validate; that ticket-scanning access must NOT automatically grant
  broad CRM/contact/marketing export access.

### Minimum Safe Recommendation — Not Implemented

1. Extend Customers with one compact Export panel: approved selectable columns,
   existing search/archive filters, relevant venue/date/status and consent filters,
   and CSV/XLSX format. Reuse current components and serializers; do not reactivate
   retired import/portability execution or create a separate CRM workflow.
2. Reuse current authenticated customer-management service/search and export
   infrastructure for a bounded server-side export action. Enforce approved
   export permission plus staff venue/field scope, allowlisted columns/filters,
   row limits and audit; exclude private notes/dietary fields by default. Verify
   CSV/spreadsheet formula-injection protection in the reused serializer.
3. One row per canonical unmerged customer ID. Batch-load filtered bookings once
   and aggregate independently before joining company links/payments/refunds,
   avoiding per-customer API loops, current-page-only exports and join multiplication.
   Explicitly distinguish lifetime versus filtered-period values, counts versus
   attendance, booking value versus received payments/net receipts, cancelled
   bookings, refunds and imported payment evidence. Reuse authoritative existing
   payment/reporting helpers; never count both legacy evidence and its allocation.
4. Marketing mode must additionally require a valid normalised email and verified
   purpose/channel consent evidence. Deduplicate case/whitespace-normalised email
   in the output without merging CRM records; exclude conflicting/unknown/refused
   evidence pending review. Never let a subscribed label override a withdrawal.
   Distinct customers sharing one mailbox remain distinct in ordinary CRM exports;
   marketing output emits at most one eligible contact per mailbox.
5. A general customer export can be added without a new CRM schema. Reliable
   verified-consent marketing export first needs approved consent evidence capture
   or an independently evidenced source; no historic consent backfill by assumption.
   Existing-customer legal basis, if approved, must stay distinct from explicit
   consent. No automatic enrolment, external sync or campaign functionality needed.

Sources inspected: src/app/admin/CustomerManagementWorkspace.tsx;
src/app/api/admin/customer-management/route.ts (summary/history/list/permissions);
src/app/admin/page.tsx (disabled portability builder/downloads);
src/app/api/admin/bookings/export/route.ts; src/lib/supabase/bookingsExportServer.ts;
src/lib/supabase/customers.ts; src/lib/customerCommunicationPreferences.ts.
Previous evidence: CUSTOMER_PROFILE_INTEGRITY_GUEST_BOOKING_2026-11-24.md.

### Doctrine Publication Without Deployment

AGENTS.md and .codex/README.md contain the mandatory inspect/reuse-first doctrine
approved in the preceding task. This focused audit is the relevant accompanying
Markdown record. Other dirty task/archive files remain local and preserved.
Main automatically triggers Production and no ignored-build command is configured.
To obey no application deployment without changing Vercel settings, publish the
documentation-only commit under tag codex/reuse-first-crm-audit-2026-11-24, NOT main
or a preview branch. Repository Actions only schedule/manual-trigger database
backup; no tag deployment workflow is configured. Main adoption remains pending
a future authorised release or approved non-deploying main-update mechanism.

## Authorised Custom Customer Export — 24 November 2026

Status: released to Production / READY; live assets and authentication verified.

- User explicitly authorised one Export panel within Customers. Reused current
  component, search/archive filters, customer-management POST, staff auth, venue
  normalisation, canonical matching RPC, booking type helper, successful-payment
  status definitions, CSV serializer and installed ExcelJS workbook infrastructure.
  No separate screen/API, dependency, new table or customer data modification.
- Export supports 25 allowlisted fields: ID/name/email/mobile, company/job title,
  creation/archive state, VIP/preferences/notes/dietary, bookings/guests, first/last
  performances, venues/types, booking value, recorded paid, successful payment
  entries, accepted refunds, net payment entries, outstanding and unitemised paid.
- All matching customers or explicit selected IDs intersect applied search/status
  and venue/performance-date/type filters. Cross-page selection is supported.
  Counts and money include matching permitted performances only, not payment-date
  windows. Unassociated customers included only for unrestricted all-venue scope
  without performance/type constraints; restricted staff need an eligible booking.
- One row per canonical unmerged customer. Independent relation pagination and
  maps prevent silent server limits and join-multiplied money. Company associations
  aggregate separately. Receipt entries are never added again to booking amount
  paid; manual/imported amounts without matching payment entries are explicit.
  Cancelled/refunded booking value is excluded; original refunded payment entries
  are retained only with accepted refund evidence, then refunds are shown separately.
  No new VAT/gratuity/refund/pricing rules or retrospective reconciliation.
- Marketing mode excludes all unverified consent and normalises/de-duplicates
  eligible email addresses without merging CRM records. Current persisted CRM has
  NO authoritative email-consent source: labels/cookies/bookings do not qualify,
  so no marketing list can currently be downloaded. Clear error is intentional;
  evidence capture/import is a separately approved future task, not invented here.
- Server requires bookings:manage, venue scope and allowlisted filters/fields;
  private notes/dietary additionally need crm:read. Marketing additionally needs
  crm:read + communications:manage. Read-only/ticket-scanning rights do not grant
  bulk export. Files are private/no-store; export audit stores counts/field/filter
  metadata, not contact rows/search text. No file is publicly stored.
- No new request/query during normal Customers usage or opening the panel. Only
  requested exports retrieve data, in batches of 500. Complete export bound:
  20,000 customers/100,000 matching bookings, with explicit narrow-filter errors
  rather than truncation. Concurrent changing customer result counts/identities
  fail with retry guidance. Empty results and missing optional values handled.
- Shared legacy CSV functions extracted, not duplicated; special characters,
  Unicode/BOM, quotes/newlines and spreadsheet formula injection covered. XLSX
  uses existing workbook library with typed numeric cells, gold header, filters
  and frozen row. Large binary dependencies remain server-side/on-demand.
- Necessary function-only migration 20261124150000 extends existing customer
  search ONLY for explicit p_page_size=500. Other existing caps/defaults remain.
  Original function backup local-evidence/customer-export-search-rollback.json.
  Rollback-only synthetic SQL verified 1,201 customers, 500/500/201 export pages
  and byte-equal normal 10-row and capped 50-row request results. No real profile
  data queried or exported for QA. Only function definition/migration metadata change.
- 35 targeted tests pass: loader aggregates, all pages/limits, search/date/type,
  selected IDs, role/venue/private fields, consent/dedup, empty/missing values,
  CSV/XLSX encoding/security and actual POST response/authentication/audit. Existing
  CRM and booking export regressions pass. A stale existing source assertion for
  pre-RPC pagination was updated to the current unchanged RPC contract after
  confirming it was already stale at HEAD; no underlying GET changes were made.
- Actual Customers UI synthetic Chromium checks 390/1280px: no request on panel
  open, selections across pages, all matching vs selected, CSV/Excel commands,
  consent error and no horizontal overflow/page errors. No physical Safari claim.
  TypeScript, focused lint and optimised Webpack build pass; final Vercel build
  is the release gate. Existing checkpoints and Frontend 2.0 untouched.
- Outstanding doctrine commit 251d7e1 is the release parent and will enter Main
  with this authorised application release. No branch/configuration workaround.

Staff: Customers -> apply search/status -> Export -> choose columns and performance
filters -> All matching or select customers across pages -> Download Excel/CSV.
Marketing export remains intentionally unavailable until real consent evidence
can be verified. General CRM exports must not be treated as consented audiences.

Release hardening: native ReadableStream response chunks avoid buffered function
download limits without public storage or another service. Actual POST test also
reconstructs a 6,000,018-byte UTF-8 CSV; XLSX uses the same binary response path.
Reference: https://vercel.com/kb/guide/how-to-bypass-vercel-body-size-limit-serverless-functions

### Customer Export Release Evidence

- Implementation commit 993df84; final download hardening
  4e42a15a811a52286db857262abb9a17056fceae pushed to Main. Doctrine/audit parent
  251d7e138051cd2fe151dc26331f81be32976594 is now included in Main and deployment.
- Vercel Production dpl_4Wz8HgeZZXJi9jrWP1PUjV3Bxfsb READY, exact final SHA and
  book.zingara.co.za alias verified 24 November 2026 at 13:42 SAST. Live Admin
  200; served /_next/static/immutable/chunks/0wm-22-enjs4o.js contains the Export
  panel/download/selection controls. Unauthenticated export POST returns 401.
- Search function hash 981dd54f0a581404c82555b9fd501915; migration 20261124150000
  recorded once, service-role-only execution retained. Original definition and
  synthetic SQL evidence retained privately; no Production customer rows changed.
- Final 35 focused tests pass, actual POST streaming includes a complete 6 MB
  Unicode payload, TypeScript/lint pass, local optimised build passed and final
  Vercel optimised build READY. Mobile/desktop synthetic UI evidence retained.
- No real customer list downloaded, live financial/customer changes, customer
  communications, consent backfill, marketing enrolment or external integration.
  Authenticated live download not claimed. Current marketing source limitation
  remains explicit; general exports work independently of marketing eligibility.
- Release proof: local-evidence/customer-export-production-release.json;
  database proof: local-evidence/customer-export-production-db.json.
  Unrelated local work/checkpoints and Frontend 2.0 preserved. Post-release
  CURRENT_TASK/archive evidence updated locally without a redundant docs deployment.

## Customer Export Presentation Cleanup — 24 November 2026

- Presentation-only extension of the released Customers component. Reused
  ZingaraDatePicker twice for the existing Reports-style from/to date range;
  removed native date inputs. No new calendar/component or date-filter rules.
- Reused gold accent checkbox styling and existing pill/hover/focus colours;
  added pressed/loading feedback. Download disabled condition, default style,
  opacity and click handler unchanged; new visual selectors apply only enabled.
- Select This Page replaces Select visible. Page selection, clear and selected
  count moved directly above the customer list. Select All Columns and Clear
  Columns added within the existing field picker. Financial labels shortened
  in UI only, retaining original export headers/meaning and explanatory context.
- AGENTS.md now mandates design-system reuse for every future UI change:
  buttons, branded calendars/ranges, gold checks, hover/pressed/loading/focus,
  spacing and responsive layout; no generic substitutes/duplicate components.
- Four focused presentation tests plus twelve existing export tests pass,
  including complete 1,201-row All Matching loader test. Actual UI synthetic
  Chromium 320/1280px passes branded range payloads, gold checkbox computed
  colour, all/clear columns, control placement, hover/pressed colour changes,
  cross-page selection and All Matching selectedIds=null, no extra data requests
  on open/date selection and no overflow/errors. 320px screenshot inspected.
- TypeScript and focused lint pass. Export handler byte-compared unchanged;
  no server/library/migration changes, permissions/money/dedup untouched.
  No Production customer export or data change. Frontend 2.0 untouched.
- Private evidence: local-evidence/customer-export-ux-browser-results.json and
  customer-export-ux-320.png / customer-export-ux-1280.png. Prior proofs preserved.
- Commit f9aa921222d38fa93a999ceb6d4b801c6b5d72ed pushed to Main; Vercel
  dpl_E7YCLzj79951oZRZi7bPzhFQNWfr READY, exact SHA/Production alias verified
  24 November 14:11 SAST. Live /admin 200; 18lb6s7bnj140.js includes revised
  selection/column controls and branded calendar triggers. Export POST without
  staff authentication remains 401. AGENTS UI doctrine included in deployed SHA.
  No actual customer export or Production data modification for QA. Evidence:
  local-evidence/customer-export-ux-production-release.json. Final Markdown proof
  recorded locally without another redundant application deployment.

## Final Customers Export UX And Loading — 24 November 2026

- Presentation only. Existing checkbox class extended to circular gold states,
  preserving type=checkbox, labels, native keyboard toggling, visible focus and
  forced-colour fallback. Existing input styling now uses pill corners for inputs
  and dropdowns; multiline relationship notes retain rounded panel corners.
- Removed financial explanatory paragraph. UI column labels/tooltips omit (ZAR);
  file headers, currency values and all aggregation remain unchanged. Marketing
  notice and no-consent error display exactly: No customers have verified marketing
  consent. Permission/validation errors retain their actionable server messages.
- Pagination is smaller, single-line and thousands-separated, e.g.
  1 of 1,286 · 12,860 customers. On narrow screens its text has its own line above
  Previous/Next so neither text nor controls clip. No data/pagination changes.
- User's same-task loading addition reuses exporting state and existing branded
  motion-safe ring styling. Clicking either download immediately shows Exporting
  customers… in role=status. Both buttons use their existing disabled condition;
  duplicate clicks cannot submit. Existing finally clears busy on success/failure.
  Unexpected client errors display Export failed. Please try again. Existing
  consent and permission safeguards are not altered by message presentation.
- AGENTS.md permanently records circular gold checkboxes, pill search/dropdowns
  and minimal wording/single-line pagination, without changing financial meaning.
- Six focused presentation tests, TypeScript and lint pass. Actual synthetic UI
  at 320/1280px verifies circle appearance/gold fill, checkbox Space toggling,
  pill radius, requested 12,860 total formatting, removed paragraph/units, concise
  consent notice once, immediate spinner/status, both disabled download controls,
  duplicate prevention, complete state recovery and no overflow/errors. Existing
  backend/full-export evidence reused; no additional backend testing or queries.
- No server, financial, permission, deduplication, migration, dependency or API
  changes. No Production customer export/data change. Frontend 2.0 untouched.
  Private evidence: local-evidence/customer-export-final-ux-browser-results.json
  and customer-export-final-ux-320.png / customer-export-final-ux-1280.png.
- Commit 5b7771596ed3a85ab267fefc8b3289fb55890eba pushed to Main. Vercel
  dpl_FrCuYKNfgoJT3sHVRMXX38d5Qyjr READY with matching SHA and live alias,
  verified 24 November 14:22 SAST. Live Admin 200; asset 3r7_qfy4_e_-_.js contains
  Exporting customers status, concise consent message and circular gold styles.
  Export POST without staff authentication remains 401. Permanent doctrine
  included. Release proof: local-evidence/customer-export-final-ux-production-release.json.
  320px screenshot visually inspected. Actual loading/success/error/duplicate
  interactions tested with synthetic data, not a real Production export. Backend,
  data, finance, consent/permissions and Frontend 2.0 remain untouched. Final
  evidence recorded locally without a redundant documentation deployment.

## Corporate Company Contact Export Audit — 7 December 2026

Read-only authoritative Production snapshot15:31:40SAST plus supplied408-row
Customers workbook and matching owner export audit(kindcorporate,allvenues,no
dates,name/email/mobile/company). Existing loader requires a saved booking for
Corporate filtering,so enquiry-only contacts are not included;however it does NOT
exclude cancelled-only eligibility.43supplied contacts have only cancelled
qualifying bookings;228supplied Company cells blank. Company resolution uses CRM
company/associations only,not saved booking company names. Legacy company imports
with sourceAdmin and separately classifiedBuyouts/COMP can be missed. Non-marketing
dedup is by canonical customer ID,not duplicate identities across separate profiles.

Bounded732candidate booking snapshot yields592eligible actual bookings across both
venues/allrecordedhistory:393native/199imported. Exclude108cancelled candidate
booking rows and76unconverted enquiries.55additional legacy company bookings have
explicit imported booking-level company/source-workbook evidence despiteAdmin
source;not classified from party size or customer affiliation alone. Include actual
pending-payment and archived historical booking records,not enquiry-only requests.

Delivered Companies tab343distinct recorded company names/377company-contact rows;
157rows recover company evidence absent from profile associations. Preserve distinct
contacts and multi-company relationships;2proven duplicate profiles consolidated
in file only by matching name/company/phone after removing visit annotations.
No database merges. Missing company tab172contacts retains unknown company blanks;
same-name contacts without corroborating identifiers not guessed into one person.
Mainlist55missing emails/160missingmobiles;all549rows166/288. Five compound company
labels retained as recorded;company-name count is not independently verified legal
entity/alias consolidation. No invented missing contact or company information.

Fourrequestedcolumns,alphabetical company order,gold headers,filtertables,frozen
headers,textphones. Bundled Artifact Tool authoring/rendering;all saved values
independently compared using bundledopenpyxl. Style/print/formula scans pass;
no nativeExcel interactive claim. Private evidence corporate-customer-export-*
underlocal-evidence;final workbook inchat outputs/corporate-customers-2026-12-07.
Currenttask updated. No application/permission/database/financial change,no audit
write RPC,no export POST mutation,no emails,commit,push or deployment. Existing
consent safeguard remains;this is an operational contact list,not a consented
marketing audience. PayFast and Frontend2 untouched. Export-tool improvements
are findings only and require a separately authorised implementation task.

### Authorised Permanent Customer Export Correction — 7 December 2026

Kaden now authorises the four audit corrections and approved reference formatting.
Reuse existing serverloader/POST/ExcelJS builder,no UI/schema/API/dependency changes.
Actual-booked filters exclude cancelled/refunded/waitlisted-only and enquiry-only
contacts;unrestricted allCustomers preserves CRM-only and historical money reporting.
Respect existing archive/search/selected/performance/venue filters. Corporate filter
includes formalCorporate,Buyout/CorporateCOMP and recorded legacy company-import
evidence. No size-only/company-affiliation guess. Booking/convertedrequest metadata
recovers missing company/contact details;known legal/trading aliases are reused.
Corporate-with-Company output groups each actual company/customer relationship,
aggregates unique scoped booking IDs and consolidates only proven duplicate persons.
Name alone/shared email across different people/invalid contact placeholders do not
prove identity;conflicting identities remain separate. No CRM/profile/data merges.

Both CSV/XLSX share revisedrows. CSV staysplainselectedcolumns;Excel now professional
title/time/selectedfilters/counts,goldheading,alternatingtable rows/filterbuttons,
frozenheadings,hidden gridlines,textphones/readable widths/wrap. Corporate company
names sorted andMissing company worksheet used onlywhenCompanyselected. No added
unselected fields. Existing permission/venue/consent/audit/streaming/limits preserved.
Queries only onexplicit export;500rowindependentpages retained,batchedcompany/request
lookups,no percustomerqueries;dedupidentitymaps andcompanysets bound CPU work.

Snapshot parity377/172/549 PASS,zeroadded/removed values.20targetedloader/route/
workbook/financial/privacy/filter/largepage tests pass;TypeScript noEmit passes.
No Production mutation or permission change. Actual deployment/download verification
pending;do not call the release complete from these tests alone.

### Superseding Export Scope — 7 December 2026

Tracy explicitly requires all Corporate contacts,not only booked customers.
Existing export now gains Customer Scope:All Contacts(default),Booked Customers
Only,Pending,Cancelled,Unconverted Enquiries;combine non-All scopes as OR. All
includes all booking states,loaded company-linked/associated CRM profiles and
unconverted requests. Booked retains approved actual-booking eligibility including
pending receipts,excluding cancelled/refunded/waitlisted-only and enquiries. Pending
means new/pending/pending_payment actual bookings;Cancelled includes refunds.
Existing archive/search/selected/date/venue/type/column controls still intersect.
Standalone enquiries are never included under selected-CRM-ID mode. Unconverted
requires no linked booking ID/reference or booking.corporate_request_id evidence.
No request venue exists:unknown venue contacts only appear in all-venue exports
by staff with both venues. Request date uses preferred_event_date;CRM-only contacts
without performance cannot match date filters. No invented attribution.

Customer Information is operational CRM export only,not consent or a marketing
audience. Marketing still requires existing permissions AND verified consent;
company/enquiry/booking/preference cannot bypass it. Current consent ledger gap
remains,no automatic enrolment or transfer. No permission/data/schema change.

Interim accuracy/formatting release82bf62aada7f3be76b59dc5c9c880d8131b616ba,
READY dpl_2tg2bwXbz4i5G2Nj2j7LHZ95Bcby,aliasbook.zingara.co.za. Owner actual
Excel/CSV downloads reconcile549rows(377/172) exactly to audit;CSV formula-safety
escaping retained. Native Excel opens without repair and visually confirms gold
filterheaders,bandedtables,widths/textphones/blankcells/hidden gridlines. Artifact
Tool import-render has blank-to13 preview defect;not in actual XLSX/native Excel.
Performance unchanged raw1313404/1320000,gzip319924/320000,largest169669/170000.

Expanded16:18:27SAST read-only bounded snapshot643profiles/723candidate bookings/
100requests;actual revised loader gives All696(478company/218missing),Booked549
(377/172),Pending158(157/1),Cancelled104(59/45),Enquiries58(56/2).76unconverted
source requests consolidate58contact entries;overlaps make counts nonadditive.
147additional entries vs booked is authorised scope expansion. Original booked
snapshot exact values still377/172,zeroadded/removed.22targetedtests/TypeScript
pass. Final expanded Production release/download checks pending.

Expanded35485d47916f260030f19db0a88c2ac4265a7ba4 READY,
dpl_FDmW4ZimUePfhVZV4tLmxGkfgARJ,book.zingara.co.za. Owner-authenticated
All Contacts Excel/CSV696(478/218) andBooked CSV549(377/172) match read-only
snapshot values exactly. Multi-select/default/loading/reset observed in live UI.
Final bounded association query narrowing removes repeated empty all-CRM batches:
global profile discovery pages active catalogue,filtered booked queries use only
matching booking-customer IDs. Same shared eligibility predicate. All company
relationships retained without copying another company's money.24tests pass and
all five scope snapshot counts unchanged;final query-only release pending.

Query narrowing2098f07039cd7525d9c92ec026fca33fe6473d86 READY,
dpl_DdQd4y84jbFFaoQSrx5Pa4L8TntZ;raw1313404,gzip319923,largest169669
within unchanged limits. Native Excel expanded696row workbook/Missing company218
opens without repair and visually passes.390pxscope wrapping passes;existing global
mobileinput44pxminimum stretches selection circles. Local Customer checkbox
min-h-0 restores20pxcircle while44pxlabels retain touch targets;no globalCSS change.
Final sizing release pending;existing scope/data verification reused.

### Completed Expanded Export Release — 7 December 2026

FINAL Main/live408ce2bf6dc3c8cd0df841997a57c778592073ad,READY
dpl_CKApM1sD6mzumkbnSqtFabq8Ru3i,book.zingara.co.za checked16:33:18SAST.
Build/typechecking passes;24targetedtests PASS. Raw1313404/1320000,gzip319922/
320000,largest169669/170000;budgets unchanged. Public/book andAdmin200.

Owner authenticated All Contacts XLSX/CSV696rows(478companycontacts/218missing)
andBookedCSV549(377/172) reconcile exact contact values to16:18bounded Production
snapshot;booked values match original audit with zeroadded/removed.76unconverted
request records consolidate58entries. Native Excel actual expanded download opens
without repair and professionally displays metadata/filter/counts,tables/shading/
textphones/blankcells/widths. CSV parity includes existing formula-safety escaping.
Final narrowed CSV completes60seconds;no claim of instant exports or load benchmark.
No extra normal-Customer requests. Query-only change reduces association roundtrips.

Final390px live UI confirmsAll default/non-Allmulti-select,20x20goldcircles,
44pxlabeltargets/naturalwrapping. Globalmobileinputminheight is unlayered;ordinary
min-h-0 did not win;final scopedTailwindmin-h-0! generates!important andactual
liveDOM dimensions verify20x20. No globalCSS change. Viewport reset.
Live metadata-onlyaudit records confirmscopes/rows/formats/marketingfalse. No CRM,
booking,financial,consent or permission mutation,no emails or external transfer.
PayFast/Frontend2/unrelatedwork untouched. Private source/download evidence notGit.

Staff:Customers >Customer statusAll >Export >Corporate >All Contacts,allpermitted
venues,blankdates,allmatching,selectedcolumns. Existing explicitarchive/search/
selected/date/venue filters stillintersect. Unknown venue contacts onlyglobal;
CRM-only without performance cannotmatchperformanceperiod.218unknowncompany rows
and unproven same-name identities remain honest blanks/separate,no invented data.
Operational contact export never establishes marketing consent;verified-consent
gate stillfailsclosed forMarketing. CustomerInformation is not a marketing workaround.
Final evidence-only records localcommit perREADME,nextauthorisedrelease,no
redundant documentation deployment.
