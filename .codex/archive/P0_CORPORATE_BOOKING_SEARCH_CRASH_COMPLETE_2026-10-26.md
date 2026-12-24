# P0 - Corporate Booking Search Crash - Complete

DATE: 26 OCTOBER 2026

STATUS: COMPLETE - LIVE AND VERIFIED

## Incident

Typing any non-empty term into Corporate Booking search caused the authenticated
Admin client to enter its error boundary. The captured Production exception was:

`TypeError: Cannot read properties of undefined (reading 'trim')`

The deployed stack resolved to exact booking-reference filtering.

## Root Cause

Legacy Corporate booking metadata from booking notes was spread into the Admin
booking model without reapplying the authoritative `booking_reference` column.
Five of 523 active Corporate/Buyout metadata snapshots omitted their embedded
reference, although each authoritative booking row had a valid reference.

## Correction

- Reapply `row.booking_reference` during legacy metadata hydration.
- Treat a null or undefined legacy reference as a non-match in exact-reference
  filtering instead of calling `.trim()` on it.
- Added focused regression coverage for the legacy shape.
- No UX, workflow, permission or business-rule change.

## Verification

- Focused booking search tests: 8/8 passed.
- Refund-readiness regression tests: 3/3 passed.
- TypeScript, changed-file ESLint, diff check and Production webpack build
  passed.
- Authenticated live searches passed for customer/company text, an exact
  reference, rapid replacement input and clearing.
- A formerly malformed legacy Corporate row was returned successfully.
- Clearing restored all 453 active Corporate bookings.
- Browser console remained at zero messages after the post-deployment search
  sequence; no error boundary or request storm occurred.

## Release

- Commit: `60210434a28276298d72146421f83fab617693c3`
- Vercel deployment: `dpl_XwrSLarwSzPdp5DHgdwn2KHd6bEX`
- Production: `https://book.zingara.co.za`
- Rollback: `bdf34d07`
- Business-data delta: none. Production data was audited read-only.

## Booking Filter Audit - 24 December 2026

STATUS: COMPLETE / VERIFIED PRODUCTION RELEASE / 24 DECEMBER 2026

- Owner identified 10 January All Shows calendar and explicitly approved removing
  that duplicate control. Original JHB query legacy ID returned 0 vs UUID 19.
  Installed SQL introduced UUID-only show comparison in d1384291 (7 October);
  current copied show hydration exposes legacy IDs. 47 shows have different IDs.
  Repair accepts either identity in the existing scoped function; no show edits.
- Removed duplicate calendar AND bookingShowFilter state completely. Existing
  booking show links populate visible Show Date/location, clearing old ranges.
  This is venue/day filtering, as the remaining visible controls describe;
  Floor links retain exact performance identity/time. No hidden show predicate.
- Shared SQL search omitted linked company legal/trading names despite booking
  hydration using them. 47 linked booking names differ from stored names. Search
  now includes both linked names and preserved historical stored names. No name
  records rewritten. Existing search cancellation/debounce/session guards retained.
- Export exact-reference archive/Hide Cancelled policy differed from list requests;
  now reuses existing list normalisation. Complete export previously took only
  first 10,000 IDs; current Standard all-status/all-archive population 10,889
  (Corporate 649). Export collects further 10,000-ID pages only when necessary,
  preserves query order and rejects duplicate/truncated/changing-page counts.
  Existing bounded reference/financial loaders and workbook formatting retained.
- Migration 20261223183000 applied alone, atomically registered; unchanged
  postgres/service_role execution grants, no anon/authenticated grant. Original
  JHB legacy/UUID now both19; CPT-only scope0. No booking/customer/payment edits.
- Automated local embedded PostgreSQL runner executes the actual attendance query,
  add-on migration and new migration against fictional fixtures; reproduces the
  old failure before patch. 66,008 checks PASS: 65,536 complete compatible subsets
  of 15 filter groups across Standard/Corporate, plus conflicting selections,
  four scopes, archived/cancelled combinations, ten sort keys/both directions,
  page stitching and search name/reference/email/company. Uses test-only PGlite
  installed under /private/tmp, never an application dependency or live service.
- Run: PGLITE_MODULE=<test-only-module-path> node
  scripts/check-booking-filter-consistency.cjs. Full fixture matrix is a release
  requirement for future booking-filter/query/export changes. Do not claim this
  exhausts unbounded free-text inputs or every possible real-data combination.
- Independently checked 144 bounded Production cases against raw-table ID/count
  predicates, not currently loaded UI pages; SAST created dates vs show dates,
  range inclusivity, sources/imports, creator, attendance/status/payment, seating,
  promo, add-ons, archive, positive/contradictory location, all/venue/empty scope.
  scripts/verify-production-booking-filters.cjs is explicit support tooling,
  read-only and never scheduled or run by the application.
- 28 active staff audited: Super Admin, Venue Manager, Box Office Staff, Floor
  Manager; all/JHB/CPT scopes. Michael/Fatima currently active Super Admin/all.
  Actual GET handler fixtures exercise bookings:manage, tickets:validate, denied
  permissions and all four scopes with composed SAST filters. No impersonation,
  staff session fabrication, access/role/binding change or live customer action.
- 230 affected tests PASS, including real workbook generation, >10k page collection,
  SAST edges, reset/deep links, add-on taxonomy, Corporate workspace and sorting.
  New source/GET/export safeguards are in mandatory build suite (184 PASS).
  Existing tests updated ONLY for expressly approved removal/new visible deep-link
  destination; all unrelated guards retained.
- Exact local npm run build, TypeScript and unchanged budget PASS: raw1,309,729,
  gzip319,475, largest167,277. Existing release baseline1,311,052/319,636/167,420.
  Changed non-page lint passes. Full Admin lint retains exactly two pre-existing
  React effect errors at2922/2935, independently reproduced from ecb303db and
  already recorded by the October search incident; no rule disabled. Local first
  attempts failed on external dependency symlink/Turbopack root, restricted fonts,
  then an own temporary baseline TSX in compiler includes; corrected environment/
  moved artifact, not guards. Final exact build passes.
- One observational read-only query: before87.406ms, after89.916ms. These single
  samples are not a statistically controlled no-regression claim. No new list
  query, polling, runtime audit or dependency; extra export page only above10k.
- Native browser initially showed conflicting CPT24Dec + JHB filters (legitimate
  zero); calendar overlay intercepted the first reset click, second reset worked.
  User changed Chrome during read-only inspection, so stopped interacting instead
  of interfering. Full authenticated post-release browser/export checks remain
  pending; do not represent fixture permissions as logging into each staff account.
- Evidence: local-evidence/filter-matrix.log, production-filter-parity.json,
  affected.log, build-exact.log, scoped-lint.log; staff/schema/timing reads private.
  PayFast rotation/maintenance OFF, new credential bindings, NYE and isolated
  environments unchanged. Rollback: reverse scoped app commit, restore captured
  previous function definition (retain financial data/history). No secret changes.

### Verified Release - 24 December 2026

- Date correction: this filter audit/release took place on24December2026;
  initial working heading used23December from the preceding incident context.
  Migration version20261223183000 is its identifier, not an asserted execution date.
- Application0f58b89b4cc483c33a77093e4921b3e08d5aab55 pushed to main through
  existing Git-triggered release. READY dpl_VSmNWdBNKtdWXseweCxsvXPKQKSk,
  book.zingara.co.za verified exact SHA24December11:16:28UTC. Cloud184/184,
  TypeScript/build and unchanged budgets pass: raw1,310,324,gzip319,493,
  largest167,277. No credential/maintenance/notification configuration changes.
- Authenticated existing owner session in a separate temporary Chrome tab:
  original JHB10January deep link populated visible date/location, no All Shows.
  Active Standard14 results across two pages; Richard+date+venue returned1.
  Clear Filters cleared all visible predicates/search. Corporate bookings loaded,
  Vineyard company search returned3 including ZNG-KW456Q. Existing original tab
  retained and temporary verification tab closed. Existing tabs need refresh.
- Actual filtered Excel download completed via unchanged staff export action:
 14rows,26columns,Export Info result14. Reopened with ExcelJS and all references
  exactly matched independent raw Production SQL, including second-page rows.
  One normal export audit event is expected; no financial/customer/booking writes.
  >10k continuation verified with10889-ID safe fixtures, NOT a needless full
  Production customer-data download. No login impersonation or customer sends.
- Both maintenance modes read backOFF. Public Booking/Admin HTTP200; PayFast/NYE
  source untouched. Source/fixture coverage is not a claim that every staff account
  was individually logged into, every unbounded input tested, or a statistically
  controlled performance benchmark completed. Full-page baseline lint errors
  remain separately documented, not hidden or suppressed.
- Final private evidence: cloud-build-final.log, release-verification.json,
  live-workbook-verification.json and downloaded owner workbook. Documentation
  close-out committed locally only under next-authorised-release exception;
  no redundant deployment for Markdown. Isolated environments untouched.
