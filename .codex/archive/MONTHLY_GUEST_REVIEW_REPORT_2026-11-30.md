# Monthly Guest Reviews Report

Date:30 November2026. Existing Reports extension;not a new development phase.
Status:implemented and targeted verification passed;Production release pending.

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
