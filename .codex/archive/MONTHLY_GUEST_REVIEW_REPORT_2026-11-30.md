# Monthly Guest Reviews Report

Date:30 November2026. Existing Reports extension;not a new development phase.
Status:Production READY;data/fixture checks passed;live staff click-through unverified.

## Change Contract

Reuse Reports workspace in src/app/admin/page.tsx,the existing authenticated
/api/admin/analytics/reviews endpoint,reviewAnalytics calculations,paginated
reviewAnalyticsServer loader,ZingaraDatePicker and createZingaraTextPdf. Confirmed
gap:existing analytics has metrics but no compact monthly report/PDF or complete
comment-theme summary. Existing preview only loads up to16 comment snippets;
monthly branch loads all matching comments on demand,not ordinary Admin usage.

Scope:submission month in SAST,all permitted locations/CPT/JHB,all publication
states,overall average,1-5 distribution,actual category-score averages and sample
counts,conservative repeated explicit comment themes,PDF. Existing analytics
requests unchanged. Existing calendar gains optional month mode;day default
unchanged. Report component lazy-loaded;no new dependency or DB structure.

## Permission And Data Boundaries

Existing analytics:read and active-staff/session/undertaking guards retained on
JSON and PDF. Venue scope enforced in server query;out-of-scope venue403. No
financial or management authority granted. Actual Charlie profile
9c73e500-4fbd-42b3-9ad7-f7e11a663dda is already active Super Admin,all venues,
with analytics:read;no account,role,permission or venue change necessary.

Include genuine submitted reviews even when unpublished/private/not moderated;
no publication-consent filter in internal aggregate report. No guest names or
contacts returned in report/PDF. Existing synthetic booking-prefix rule excludes
QA-/TEST-/DEMO- records. Dedup review ID,invitation identity and exact timestamp/
booking/scores/comment replay;do not merge separate guests sharing words or a
booking. Missing category scores stay null,not zero. Reuse existing rating-average
and distribution calculations. Theme counts require explicit phrase evidence in
at least two comments,once per review/theme;ratings/bare topic mentions alone
never imply sentiment. Summary is conservative,not exhaustive sentiment analysis.

## Verified November Snapshot

Production repeatable-read snapshot30Nov2026,12:09:08 SAST. November remains month
to date,not a final closed-month assertion.540 submissions;zero identified tests
or duplicate identities. All moderation/publication states included.

| Location | Reviews | Average |
| --- | ---: | ---: |
| All locations | 540 | 4.7092592593 |
| Cape Town | 310 | 4.6225806452 |
| Johannesburg | 230 | 4.8260869565 |

Distribution5/4/3/2/1 stars:429/76/26/7/2;79.4/14.1/4.8/1.3/0.4 percent.
Category averages:Ambiance4.9018518519,Food4.4777777778,Service4.7666666667,
Value4.6425925926;each has540 actual scores. Separate read-only SQL independently
matches each venue count,all category/overall averages,distribution and unique
review/invitation counts at exactly the same cutoff. No review records changed.

Explicit recurring positives:performances121,staff/service46,food38,atmosphere14.
Complaints:food/menu18,slow/inattentive service8,value6,seating/view2. Actual
matching food complaint phrases spot-reviewed;no invented guest comments or
external AI service. Counts describe matches,not total theme prevalence.

## Verification

-5 focused tests:all statuses,null categories,distribution,dedup,test exclusion,
  same-word separate guests,SAST boundaries,venue/as-of filters,explicit repeated
  themes,no invented sentiment,empty report and PDF bytes.
- Actual authenticated API and loader with signed isolated sessions and copied
  November data:all540/CPT310/JHB230 and category/distribution equality;Charlie
  permissions unchanged;no token401,unrelated role403,CPT-only access cannot
  request JHB403,malformed month/venue/publication filter400. Scoped all query
  only returns310. PDF content-type/header valid. No live login fabricated.
- Actual component/browser fixtures375px and1440px:month picker,venue switching,
  same-selection repeat(no reload),downloadPDF,no horizontal overflow/client errors.
  Not physical iPhone Safari verification or live Charlie browser sign-in.
- TypeScript and targeted ESLint pass. One-page PDF rendered with bundled PDFium
  and visually checked;gold/black,all stats/coverage readable,unclipped. Poppler's
  local fontconfig unavailable;no application/runtime dependency added to fix it.
- Local standard npm build hit known Turbopack CSS-worker port restriction even
  with escalation. Use established Vercel clean build and unchanged performance
  gate;no budget increase/compiler workaround. Cloud result pending below.

Private evidence:local-evidence/monthly-review-{production,reports,
independent-check,workflow-results}.json,UI375/1440 screenshots,browser PDFs,
final rendered PNG. Deliverable:local-evidence/output/pdf/
Zingara_Guest_Reviews_November_2026.pdf. Do not commit guest comments/private data.

## Release Boundary

Only monthly report code/tests/this record and its CURRENT_TASK stanza belong
in this release;preserve prior uncommitted AVA/PayFast/BUG41/calendar documentation.
Existing committed040ae89 is the pending approved operational close-out from the
previous release per README,not uncommitted application work. No migrations,
financial changes,review moderation,communications or Frontend2 changes.
Production commit/deployment/alias/budget evidence to be appended after READY.

## Production Release And Final Evidence

Application416e064f5ac8a82da9a97b67064a5b5074ef25d2 committed and pushed Main.
Vercel dpl_86qebCyJyCCah8YDejcJTjAmGD8H READY;exact-SHA deployment lookup,
metadata when available and independent book.zingara.co.za alias inspection agree.
URL:zingara-booking-platform-8hmrfgmvp-kaden-damons-projects.vercel.app.
Standard clean cloud build passes TypeScript and unchanged Admin performance
gate:raw1,309,162/1,320,000;gzip318,821/320,000;largest169,016/170,000 bytes.
Only279 raw/60 gzip/37 largest bytes above prior release;no budget increase.
Existing unrelated ticketPdfServer tracing warning unchanged;not fixed here.

Live /admin and/book200. Both monthly JSON/PDF return401 without staff auth,
preserving protection. Actual full November calculations,venue filters,missing
scores and dedup proven through independent read-only Production snapshot/SQL,
actual authenticated API/loader with signed isolated sessions and component/PDF
browser tests,not fabricated real staff login. Existing native Chrome Kaden Admin
session visibly authenticated before release refresh. Shared browser changed to
user's unrelated work during final attempt;stopped without further interference.
Do not claim refreshed live report click-through or real staff PDF download was
verified. Charlie account/role/venue/analytics permissions independently confirmed
from Production;no new permissions,credentials or account changes.

One-page November PDF and report stats reflect30Nov12:09 SAST snapshot:540,
4.71 overall,CPT310/JHB230. PNG rendered and visually checked. No emails sent.
No customer/review/payment/financial mutation or migration. Prior uncommitted
AVA/BUG41/PayFast/calendar notes remain unstaged/preserved;Frontend2 untouched.
Private release JSON and complete build log saved as monthly-review-production-*
under local-evidence. CLI emits build log on stderr;verification capture corrected
locally without rebuilding/redeploying or changing application code.

Final evidence-only Markdown close-out is committed locally for the next authorised
application release per README;do not push a redundant documentation-only deployment.

## 30 November Follow-Up: Consolidation And Performance

User reports missing monthly controls in Guest Reviews & Experience,long content
and slow loading. Confirmed navigation mismatch:416e064 introduced a new Guest
Reviews tab but did not replace ReviewAnalyticsPanel within ManagementAnalytics.
The unchanged older panel still loaded broad historical analytics and rendered
all performance rows/trends/feedback. Its secondary-source KPI bug predates416e064.
Replace old panel with thin adapter to the SAME MonthlyGuestReviewReport;retain
both existing entry points without simultaneous instances or duplicate calculations.
Monthly filters remain independent of management's finance/performance filters.

Primary remains one bounded paginated monthly review query after existing auth,
no show,booking,ticket,workflow,invitation or communications-history requests.
Four secondary groups use existing AdminCollapsibleSection,closed by default;
component and scoped data only load on expansion. Performances10/page server
response,all results reachable;venue/public distribution,trend,workflow,funnel,
moderation,source counts,recent/low feedback and authorised Open Review preserved.
Secondary uses actual reviewed show IDs and accepted-mail cohorts,not full history.
Attendance only requests checked-in evidence for selected-month performances.
Caches scoped to month/venue/exact as-of;PDF sends displayed as-of so new reviews
cannot silently mismatch its totals. Ordinary other Reports queries unchanged.

Performance baseline:read-only Production counts305 shows,9701 bookings,3591
invitations,1030 reviews. Old loader batches tickets for every booking ID in100s:
at least98 ticket requests plus show/review/invitation/communication/booking reads.
Primary new request trace proves one review select,zero secondary reads. Existing
416e064 Admin budgets1309162raw/318821gzip/169016largest,compared to pre-release
9dd9742 1308883/318761/168979:279/60/37-byte differences,not evidence of a wide
platform slowdown. No end-to-end historical Production latency benchmark claimed.
Final release budget still must pass unchanged1320000/320000/170000 limits.

### Confirmed Response/Source Correction

Production evidence:all1030 reviews have verified_guest=false yet each links to
automated_verified invitation. That verification flag is not response-source
attribution;old counters/numerator incorrectly required it. Reuse actual recorded
invitation type for automated/manual counts and matching unique booking responses;
unknown stays unknown,not guessed manual_link. Do not change verification flags,
invitations,moderation or communication evidence. Zero accepted denominator stays
unavailable,not0%;manual source0 remains genuine when no manual submissions exist.

New frozen snapshot30Nov15:30:49 SAST:543 November submissions,CPT310/JHB233,
overall4.7053406998.543 automated,521 unique responses matching1789 accepted
automated invitations during November=29.1224147568%.22 submissions link to
earlier invitation cohorts and are not fabricated into this month's denominator.
Independent SQL confirms each venue average,distribution/category scores and
521/1789. Display exact matching count beside response rate. No delivery/open/click
claim;SMTP acceptance is not inbox delivery. Month to date,not closed-month totals.

Charlie active Super Admin/all venues/analytics:read independently read again;
no credentials/permissions changed. User explicitly approves existing Kaden Admin
session for live verification and separately Charlie-equivalent signed fixtures.
16 focused tests pass;actual API/loader fixture covers all4 secondary branches,
all/CPT/JHB totals,source fix,forbidden/unauthenticated access and filters/PDF.
Actual375/1440px component tests prove initial secondary requests0,all groups
collapsed,performance pagination and reopen cache,filters/PDF,zero overflow/errors.
TypeScript/targeted lint pass. Updated PDF rendered and visually checked;no new
dependency,migration,review/customer/financial write or Frontend2 changes.
Cloud release and actual authenticated live report check pending below.

Private evidence:review-ux-{production-evidence,snapshot,independent-check,
workflow-results}.json,UI screenshots,PDF preview and updated report under
local-evidence/. Prior supplied540-review PDF/source retained,not overwritten.

### Production Release And Actual Staff Verification

Application c87ae59b082bea72017a9006006f20f5318a241d pushed to Main,including
previous scoped documentation8245d64. Vercel dpl_7eBN7QSKzLcRw2hG3PX2YJjB3yGY
READY;exact githubCommitSha and live book.zingara.co.za alias independently match.
Clean cloud build passes unchanged Admin1320000raw/320000gzip/170000largest
budgets:1309221/318790/168985. Relative416e064:+59raw,-31gzip,-31largest bytes.
Public/admin shell200;unauthenticated monthly JSON/PDF401. No migration or data,
credentials,permissions,customer communications or Frontend2 change.

30Nov15:39-15:41 SAST,actual existing Kaden authenticated Chrome session:
Reports -> Guest Reviews loads543/4.71;Cape Town310/4.62;Johannesburg233/4.82.
Branded month selector switchesOctober(JHB264/4.80) and backNovember correctly.
All locations restored543;four secondary groups initially collapsed;opening
invitation statistics returns543automated,manual0,unrecorded0,521/1789=29.1%,
1790created,378published. Recorded checked-in attendance0,not invented attendance.
Download PDF shows Preparing PDF,then re-enables and Chrome reports3.7KB Done.
Live file:/Users/kadendamon/Downloads/Zingara_Guest_Reviews_2026-11_all.pdf.
Reports -> Sales & Performance -> Guest Reviews & Experience also now visibly
containsNovember selector,all venue pills,gold PDF,543/4.71,fourcategory cards,
distribution and short summaries;actual desktop screenshot visually inspected.
No extensive historical review table mounts upfront. Other management sections
retain their pre-existing loader;no claim of eliminating unrelated loader time.

Charlie role/scope unchanged and independently verified;Charlie-equivalent signed
fixture proves API,month/venue/PDF permissions. User explicitly requested existing
Kaden session instead of Charlie login;no impersonation or credential changes.
Mobile375/desktop1440 component layout/interaction verified using isolated browser,
not physical iPhone Safari. No end-to-end pre-release latency measurement exists;
request reduction and unchanged bundle budget are the performance evidence.
Scoped evidence-only closeout committed locally for next authorised release to
avoid an unnecessary Markdown-only Production deployment. Unrelated dirty records
and private local-evidence preserved.

## 30 November Follow-Up: Rating Filters

Change contract:reuse MonthlyGuestReviewReport,selectMonthlyReviewRows,existing
monthly analytics route/PDF and lazy MonthlyReviewDetails. Approved gap:category
and multi-star selection across both report entry points and matching individual
reviews for Charlie. Extend existing components,not a duplicate report or API.
Gold pill controls defaultOverall/All,categoryOverall/Ambiance/Food/Service/Value,
multi-star1-5. Empty star selection meansAll;API rejects malformed/unknown filters.
One shared selection follows test/duplicate exclusion,submissionmonth,SAST,venue,
as-of and actual selected-category score. Missing category score excluded,not0.
Average/distribution/venue/performance and selected feedback stars use selected
category;four category cards use actual scores from the same matched cohort.
Themes only count actual matching comments. PDF includes selected filters and same
as-of. Invitation/attendance denominators retain actual recorded evidence;rating
filters scope submitted responses,not invitations that have no submitted rating.

Feedback now provides every matching individual review10/page,full recorded text,
retained low-rating subset/moderation/Open Review. Existing analytics feedbackRow
reused with opt-in fulltext;other analytics previews unchanged. Page clamps and
cache resets on combined filter changes. No added normal-load query,secondary
still on-demand. Tiny shared pure rating-filter module avoids importing server
PDF/calculation code into the client. No permission,record,financial,communication,
migration,dependency or Frontend2 changes. Rollback is scoped code commit only.

Verification:18 focused tests pass,all5categories and missing/empty/multistar/venue/
SAST/dedup/theme/PDF coverage;TypeScript/targeted lint pass. Actual authenticated
route+loader fixture uses independently verified same-day Production snapshot and
Charlie existing role/scope;45 category/venue/star combinations compared with
independent raw row filters. Matching IDs,selected scores,full comments,allcount,
page2 and invalidfilter400 checked.401/noauth,403/unrelatedrole,CPT-onlyJHB403
retained. Actual375/1440px component multiselect,filters,PDF,default one-review
select/zero secondary requests,cache,pagination,nooverflow/errors pass. Sandbox
Chromium launch restriction resolved using approved unsandboxed isolated fixture;
no Production credentials or writes. November Food1+2=24,average1.7083333333,
17CPT/7JHB;PDF matches and rendered visually clean. Existing evidence preserved
under local-evidence/review-filter-*. Production release/live verification pending.

### Rating Filter Release Evidence

Released d9401819aa5c62516463b7b5ed85599b2e711795 to Main,including previous
scoped documentation closeoutdf19938. Vercel dpl_C2iqjyQc6pRSYCJ2cqn91bXwr6yC
READY;exact commit and book.zingara.co.za live alias match. Cloud build passes
unchanged1320000raw/320000gzip/170000largest Admin budget at1309221/318790/168985,
identical to preceding release. Primary request count unchanged,secondary lazy.
Public/admin200;unauthenticated report/PDF401. No Production data/config/permission
or Frontend2 change. Private review-filter-production-release.json/build.log.
Isolated Charlie-equivalent workflow passed;live authenticated click-through
temporarily pending because user is actively switching Chrome tabs. Stopped
conflicting browser actions and requested a brief stable Zingara tab,not new
credentials or permissions. Do not infer live filter interaction from READY alone.

## 1 December: Compact Filter Bar

UI-only contract:MonthlyGuestReviewReport already shared by both existing entry
points. Reuse ZingaraDatePicker month mode/buttonClassName and rounded select
styling from Customers/Reports plus existing global select chevron;no new picker
or component. One flex-wrap bar:month/location/category/multi-star pills,44px
heights,compact8px control/4px star gaps. Heading/PDF alignment retained;mobile
wraps naturally. Category/location now select controls instead of long pill rows.
Existing change handlers/query/abort/loading/cache/PDF/auth/lazy detail paths
unchanged. Shared reviewStarLabel corrects singular wording in accessible pills,
distribution,feedback and PDF including single-star filter description. Only
presentation strings,not a change to calculation or eligibility.

Reuse30Nov calculation/permission/source evidence,not a new Production data audit.
Isolated signed Charlie-equivalent fixture tests actual API/component and combined
filter/PDF functionality;320/375/430/1440 layouts,nooverflow/errors and initial
one review select/zero secondary requests. Snapshot fixture frozenNov deliberately;
Production default remains actual currentDec. TypeScript/targeted lint pass.
Final44px alignment and cloud/live release checks pending below. No application
API/backend,DB,permissions,dependency,customer/financial/review record or Frontend2
change. Unrelated Markdown/private evidence/checkpoints preserved.

Final pre-release checks pass:all actual filter controls44px,all same y at1440px;
320/375/430natural wrapping,one row of star pills at375px;visually inspected
desktop/full/mobile and isolated filter screenshots. Seven focused report tests
pass(including1star/2stars labels),TypeScript/lint/diff-check pass. Authenticated
fixture preserves filters,matching feedback,PDF,scope restrictions and no default
secondary requests;previous45combinations also still pass. No new query or API.

First scoped release257120d READY dpl_GVzRm1pcbyLNd9jE3ZiTZqiHgw55;live
existing Kaden session shows compact aligned bar,currentDec6reviews/4.67 and1star.
Live/global-CSS comparison identifies inherited global16px select text versus
14px month/pills. Apply local text-sm priority only to the report controls,not
global stylesheet;no behaviour or unrelated styling change. Final fixture uses
actual globals.css and asserts all44px/14px controls plus desktop alignment.

### Final Filter Bar Release And Live Verification

Final application e93f9600285a58bbb208752a782c5564be63dd8b includes257120d;
Vercel dpl_GG8eJcfoEmcDU7UNzmN3xKpKfdH7 READY,exact githubCommitSha and
book.zingara.co.za alias independently match. Unchanged1320000/320000/170000
Admin budgets pass1309221raw/318789gzip/168985largest. Admin/public200;
unauthenticated monthlyJSON/PDF401. No backend/API/permission/data/migration.

1Dec08:08-08:10 SAST actual existing Kaden Chrome session:month dropdown changes
Dec6reviews/4.67 toNov569/4.71;categoryFood loads569/4.48,1star and2stars remain
independently selected and produce24/1.71;location dropdownCPT produces17/1.65.
Download PDF showsPreparing thenDone3.2KB,controls re-enable. Actual file
/Users/kadendamon/Downloads/Zingara_Guest_Reviews_2026-11_cape-town.pdf extracts
17reviews,Food1.65 andcorrect1star distribution. Combined2,1stars wording is
plural intentionally;a broad substring assertion was corrected to match the
standalone1star row,not falsely fail the legitimate combined label.

After final typography release,refresh confirms both Reports->Guest Reviews and
Reports->Sales&Performance->Guest Reviews&Experience displaythe same compact
month/location/category/starpills bar,gold PDF aligned toheading,currentDec6/4.67,
correct1star text. Final live desktop screenshot visually confirms consistent
textsize/heights without overlap. No actualCharlie login/account changes;existing
Charlie-equivalent fixture/scopechecks reused. Mobile320/375/430 anddesktop1440
actualcomponent/globalCSS fixtures pass44px/14px,wrapping,nooverflow,filters/PDF,
lazy/cache/scope checks. No physicaliPhoneSafari claim. No remaining task blocker.
Unrelated dirtyrecords andFrontend2/checkpoints preserved. Evidence-only closeout
commit retainedlocally fornextauthorisedrelease,avoids unnecessary docs deployment.
# 7 December 2026 - Reporting Basis And Management PDF

Current explicit approval supersedes the original submission-only default.
Existing shared MonthlyGuestReviewReport remains in both report locations; no new
module or duplicated calculation. Report by defaults Performance Date,with Review
Submission Date retained. A November performance's December review belongs in
November on performance basis and December on submission basis. Selected-month
performance cohort includes all later invitations/responses up to report.asOf.

Response rate reuses calculateReviewAnalytics:unique automated response bookings
matched to unique recorded sent-invitation bookings in that cohort. Nonresponders
remain in denominator; duplicate sends do not inflate it. Category/star filters
scope matching responses,not the invitation denominator. Manual/unknown sources
never become invented automated responses. Submission basis retains the old
submission-month/sent-month matching. Sent/SMTP acceptance is not inbox delivery.

Shared server loaders scope review rows by joined show.date or submitted_at,SAST
month boundaries and asOf;cohort sends by those performances or sent_at. Same
selection applies to totals,ratings,category averages,themes,feedback,paginated
performance/venue details and PDF. API validates basis and retains analytics:read
plus venue restrictions. No credentials/permissions/review records changed.

PDF reuses existing createPdfBytesFromPageContent and text escaping/wrapping;
Helvetica/Helvetica-Bold,white A4,gold accents,one page. Report month,basis,location,
asOf,filters,summary,response fraction/rate,horizontal star bars,category sample
counts,venue comparisons,separate positives/complaints and compact methodology.
No dependencies or modifications to other document outputs beyond exporting the
existing escaping/wrapping helpers unchanged. Generated PDFs from both live-data
bases and an empty report were rendered with Poppler and visually inspected.

22 targeted tests pass,including exact cross-month case,submission SAST boundary,
asOf future exclusion,nonresponders,duplicate sends,manual source exclusion,rating
filters,venue guards and 2,005/2,010-row pagination. Existing analytic evidence
reused. TypeScript passes. Necessary cohort retrieval runs alongside existing
primary review query;other secondary histories remain lazy. No normal unrelated
Admin/Reports query changes. Budgets must remain unchanged at release.

Read-only Production snapshot at the timestamp in private review-basis-production
JSON:November performances531 reviews,overall4.6967984934,531/1827=29.06403941%;
November submissions569 reviews,overall4.7082601054,547/1959=27.92240939%. Independent
bounded read-only SQL exactly matches totals,averages,matched responses,denominators
and both venues. Performance:CPT303/1029,JHB228/798. Submission:CPT324 reviews,
312/1104 responses;JHB245 reviews,235/855 responses. Different totals reflect date
cohorts,not missing reviews. Both primary/detail invitation and feedback counts
match. Direct scoped loader latency1.69s cold/1.33s warm across the local network;
not presented as a controlled pre/post Production latency comparison.

### Production Release And Authenticated Verification

- Commit de4e5f0c5e9392fa2f475dabf7cf357428cf5dd5 pushed to Main;Vercel
  dpl_6eYVC7ydgrtZ94PU33L8kT1fHDDC READY;book.zingara.co.za alias verified.
  Normal Turbopack Production build and fixed budgets pass:raw1313076/1320000,
  gzip319782/320000,largest169669/170000. No budget increase. Both JSON/PDF bases
  return401 unauthenticated. Role/venue guards unchanged;fixture venue denial passes.
- Actual existing Kaden session in Reports->Guest Reviews:default Performance Date;
  November531 reviews,4.70 average,29.1%,531/1827. Selecting Review Submission Date
  gives569,4.71,27.9%,547/1959. Both actual PDF buttons downloaded successful one-page
  PDFs with those figures,basis,location and displayed asOf. Both downloaded files
  rendered with Poppler and visually inspected:clean readable layout,no overlap or
  clipped text. Production asOf7December12:43 SAST;earlier independent snapshot uses
  its genuine timestamp. Identical cohort figures at both observations.
- Second location:Reports->Sales & Performance->Guest Reviews & Experience has the
  same new default and control. Live combined December performance/Cape Town/Food/
  1+2stars selection gives4 reviews,Food1.25,4/227 response(1.8%);matching feedback
  expands to precisely four reviews with Food scores1,1,1,2 and correct show dates.
  Source types/moderation remain intact. No review was opened for editing or changed.
- One bounded read-only Production count confirms33 reviews for November shows
  submitted in December,zero submitted before November. Performance selection
  includes those33;submission reporting remains separate. No historical data moved.
- Exported actual downloads in output/pdf/Zingara_Guest_Reviews_November_2026_
  Performance_Date.pdf and ...Submission_Date.pdf. Private proof in review-basis-
  {production,independent,release}.json;not committed. No customer communications,
  financial/booking/review changes,migrations,PayFast or Frontend2 activity. Unrelated
  working records preserved. Post-release closeout committed locally for the next
  authorised release per README,not pushed merely to trigger another deployment.
