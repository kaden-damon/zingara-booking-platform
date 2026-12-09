# Staff Emails Recipient Correction & UX Cleanup

## 9 December 2026 - Communications Integrity And Compact Workspace

STATUS: COMPLETE / DEPLOYED AND VERIFIED / NO NEW REAL EMAILS SENT

Final superseding release evidence,9December13:37SAST: application
eaa21fac02c594063646d69112ae3414fd01e5bc pushedmain; deployment
dpl_6bqPUtrT1ywQYXFrGkxyDNi3nd5k READY,actualbook.zingara.co.za alias verified
13:34:44SAST. Budgetraw1308040/1320000,gzip318044/320000,largest167432/170000;
no limits changed. Publicbook/AdminHTTP200. StandardVercelTurbopackbuildpasses;
localwebpackbuild/TypeScript/scopedlintpasses (existing unusedhelper warnings
retained).19newruntime,41existingtargeted,17issueresolution and5APIpermission
checks pass. Syntheticdesktop/mobile save/reopen and screenshots verified.

Migration20261209140000 applied13:33:27SAST,sourcehashdfaaf7ef869e9440ff1873d599ed91bb.
Existing CLI dbpush dry-run detects unrelated missingold20261112100000 migration;
neverinclude-all. Reuse established scoped atomic SQL+schema_migrations recording.
Only3KadenpreferencesOFF; before/afterassertions preserveallotherroutes,preferences,
workflowconfigurations,campaignapprovalsettings. No businessrecords orsendclaims
altered;40historicalWaitlistprocessingclaims retained. No emailworkerrun invoked.

Actual authenticated KadenProduction verification13:35-13:37SAST coveredallfive
tabs. NewOverviewlabel/collapseddevice controls; GuestEmailstwoexistingjourneysON,
originalactivationdates andcollapsededitors; StaffEmailsfourKadenreviewpreferences
OFF,organisationdailyreportsON,DailyReviewSummaryToNickyAnneCCNone,NewReviewOFF,
campaignOFF/awaitingapproval. AttendanceeditmodalactualRasmus/NosiTO,CCNone,
YESON/NOON,circulargoldcheckboxes; closedwithoutsave. Broadcastretainedselectedshow,
channel,messageanddisabledempty-sendcontrol. History960existingrecords,10rows,
page1/96,search/status andmessageexpanders. No toggle/save/send/test/queue action
performed onliveUI. LeftseparateverificationtabonStaffEmails; originaluser tab
andunsavedworknotnavigated. No liveSMTP/inboxdeliverytest underexplicit prohibition.
Mobile verificationusedactualcomponents/syntheticAPI,not authenticatedProduction.

No further functional fixes outstanding in verifiedscope. Historicalunknown SMTP
handoff (3showreminderclaims5December),40missedWaitlistnotifications andunverified
inboxreceipt remainexplicit evidence limitations,not resolved/backfilled. Kaden's
attendance/Waitlistconfiguration remainsunchanged; not authority toactivateOFF
preferences. FutureWaitlist SMTP deliveryisnotclaimedfromsimulation. Finalrecords
local-only underREADMEexception,nextauthorisedrelease; no docs-onlydeployment.
The earlier pending-release statements below are superseded by this evidence.

Contract: reuse staffEmailNotifications, dailyBookingReview, reviewManagement,
automatedWorkflows and the existing Communications tabs/APIs. Preserve templates,
sender, consent, schedules, activation dates, idempotency and approval holds.
Do not replay historical deliveries or invoke live workflow runners. Preserve
unrelated dirty task records and isolated Floor Studio/Frontend 2.0.

Confirmed gaps: daily booking reports hardcode Kaden CC outside his personal
preference; immediate review alerts have conflicting route/configuration switches;
daily Waitlist uses a date in communications.batch_id (UUID), leaving claimed
deliveries processing without a communication; workflow dry-run also enters live
staff runners. Long inline editors duplicate settings and hide effective routing.

Read-only Production evidence: Kaden daily booking subscription OFF since
5 November; 10 copies/day on 1-2 December and 11/day on 3-9 December, plus one
daily guest-review summary/day. Skipped empty reports are NOT sends. Attendance
1-9 December:406 sent,2 failed (ECONNRESET/SMTP421); none addressed Kaden.
Attendance route has Rasmus/Nosi only. Waitlist personal switches OFF; daily
route excludes Kaden, new-enquiry route includes him CC but preference suppresses.
No new-Waitlist delivery since5November. Daily Waitlist claims1-9December remain
processing, no corresponding Communications rows. No inbox receipt inferred.

Planned correction: independent management Standard/Corporate booking-report
preferences, explicit guest-review-summary preference, Kaden copies OFF; unify
effective review-alert controls; current settings checked at dispatch; fix future
Waitlist UUID use without retrying old claims; genuine no-send dry-runs; compact
rows and modal editors. Essential mocked delivery and responsive tests, TypeScript,
budgets and actual Production read-only UI/configuration verification before close.

### Implementation And Verification

- Overview: scheduled-journey count labelled accurately; device/push controls
  collapsed and kept separate from persisted email settings. Guest Emails:
  reminder/review switches retain activation and eligibility, compact collapsed
  template/schedule/preview controls. Manual templates now save on Save, surface
  persistence failures and update local storage only after success. Broadcasts:
  existing manual show-scoped delivery/permissions/consent unchanged. History:
  bounded10-row query/search/status/performance scope retained, compact rows and
  expandable complete messages; existing delivery records never rewritten.
- Staff routes are authoritative. Review management's duplicate immediate switch
  removed; advanced editor retains previews and daily summary configuration.
  Immediate activation recorded in route event settings when explicitly enabled,
  so disabling/re-enabling cannot backfill old reviews. Daily summary only uses
  configured recipients, filtered by their personal subscription; no forced CC.
- Management Standard/Corporate copies independently opt in through existing
  personal subscriptions with settings:manage enforced server-side. DefaultOFF;
  owner explicitlyOFF. Reuse report renderer and staff-email durable claims/logs,
  only selected category contents included; creator reports unaffected. Creator's
  personalOFF cannot suppress independently enabled management copies. No new
  polling, dependencies or global request hydration; copy settings loaded once/run.
- SMTP dispatch callback revalidates current workflow/settings and fails closed.
  Routed notifications refresh active TO/CC and personal preferences, logging
  actual staff recipients. AttendanceYES/NO independent; decline operational push
  remains. Automated journeys, queued issue resolutions, approved feedback batch
  and daily reports respect disables at dispatch. Already handed-off SMTP messages
  cannot be recalled. Dry-run exits before staff/queued workers; configuredcron
  retainsmode=send and both unchanged15-minute schedules.
- Waitlist UUID correction affects future sends only. Full historical count is
  40processingclaims since31October and0matching Communications; not just nine
  Decemberclaims. Claims retained without retry. Mocked future run demonstrates
  UUID linkage, real renderer, intercepted SMTP, completion and repeat deduplication.
-19runtime fixture tests pass;41existing source/behaviour regressions pass.
-17existing issue-resolution runtime regressions and5actualAPI permission tests
  also pass (self-only personal writes, management copy/routing403, approval409,
  unauthenticated401). SMTP fully intercepted; no Production send/retry endpoints
  invoked. FinalwebpackProductionbuild/TypeScript and scopedlint pass; existing
  unused conversion-helper lint warnings retained, not refactored.
  Desktop1440/mobile390 actual React components with syntheticAPI validate
  saves/reopens,independentcopy switches,attendanceevents,recipientmodal,orgdisable,
  History and approvalhold. Screenshots inspected,nooverflow,noerrors,0realemails.
  TypeScript/lint final and Vercelbudget verification pending. Localwebpackbuild
  passes; Turbopack localCSSworker port is sandbox-blocked even escalated.

### Saved Workflow Status (Read-Only Audit)

| Workflow | Effective State | Recipient/Control Evidence |
| --- | --- | --- |
| Pre-show reminders | ON | Booking contact;1daybefore;512sent since1Dec,1failed,3uncertain sending |
| Post-show review invitations | ON | Eligible attended booking contact;1dayafter;532sent,2failed since1Dec |
| Standard/Secret Waitlist acknowledgements | ON | Requesting customer;independent existing settings/duplicate guards |
| Secret Guest List feature/staff alerts | OFF | Feature and staff route separatelyOFF; preservehold |
| New Waitlist Enquiry | ON | Existing4BoxOfficeTO,KadenCC; his personalOFF removesCC; no recordednew event since5Nov |
| Daily Waitlist Reminder | ON | Existing4BoxOfficeTO,CCnone;08:00SAST;40priorpre-SMTP failures, futurefixonly |
| Attendance Confirmations | ON,YESON,NOON | Rasmus/NosiTO,CCnone; Kaden not configured;406sent/2provider failures since1Dec |
| Corporate Enquiries (staff) | OFF | ExistingLisaTO/KadenCC preserved |
| Invoice Request Reminders | OFF | ExistingAccountsTO/KadenCC;08:00SAST preserved |
| New Review Alerts | OFF | RouteOFF is effective; obsoleteconfigON no longer contradictsUI |
| Daily Review Summary | ON | ExistingNickyAnneTO; configuredKaden retained but personalOFF suppresses hiscopy |
| Daily Booking Review | ON | Subscribed creators;08:00SAST; independent managementcopiesOFF forKaden |
| Issue Resolutions | PersonaldefaultON | Pendingoutbox revalidates reporter/template; mandatoryownerCC unchanged |
| Booking Experience Feedback | OFF,awaiting approval | Approval and automation gates retained; no preparation/sends invoked |
| Self-service invoices/receipts | OFF | Existingapprovalhold untouched |

Kaden's attendance nonreceipt is configuration, not a proved mail failure: he is
not a route recipient. NewWaitlistCC is removed by his personalOFF; dailyWaitlist
also has noKadenroute, and allstaffwere affected by theUUIDdefect. Do not activate
his disabled preferences/add recipients without direction; controls are available
in Communications > Staff Emails. Corporate payment follow-ups retain their
existing separate operational routing; no such Communications recorded1-9Dec.
No evidence substantiates15-18dailycopies on audited recentdates; confirmed12/day
on3-9Dec. SMTPacceptance does not establish inbox receipt. Three5December
show-reminder send claims are uncertain and left untouched, no replay/backfill.

STATUS: COMPLETE - DEPLOYED AND VERIFIED IN PRODUCTION

DATE: 31 OCTOBER 2026

## Root Causes

The Waitlist routes existed and were active, but they were classified as
personal subscriptions while the API loaded only management-mode routes for the
organisation list. The Staff Emails tab also mounted the settings component with
personal preferences explicitly hidden. As a result, the workflows were active
but undiscoverable on the page.

The prior recipient migration intentionally left Kaden as the only CC recipient
and retained Fatima in TO. That no longer matched the approved routing.

## Correction

- New Secret Guest List, New Waitlist Enquiry and Daily Waitlist Reminder:
  - TO: Sharon Ricketts, Rasmus Bjerregaard, Michael Davis, Lisa Rodderick.
  - CC: Kaden Damon, Tracy Maltman.
  - Excluded: Fatima MB and Nicky-Anne De Beer.
- Routing is resolved by the six authoritative active staff profile IDs.
- Organisation switches and recipient editing require `settings:manage` on the
  server. Personal changes remain self-service only.
- Staff Emails now shows compact grouped rows for Waitlist, Bookings & Accounts,
  Guest Feedback and approval-gated campaigns.
- Every established routed workflow has a visible ON/OFF state. Recipient detail
  is loaded only when Edit is opened.
- All four personal subscriptions are visible with independent ON/OFF switches.
- Existing Daily Booking Review and Review Management advanced controls remain
  available and protected.

## Safeguards

- Microsoft 365 delivery, HTML templates, Communications logging, schedules and
  idempotent delivery claims are unchanged.
- Secret Guest List and standard Waitlist customer acknowledgements remain
  active and unchanged.
- The migration updates exactly three routing rows and no subscription rows.
- No historical email is replayed and no approval-gated campaign is activated.

## Verification

- Focused tests: 16/16 passed.
- TypeScript: passed.
- Targeted ESLint: passed.
- Next.js webpack Production build: passed.
- Migration dry-run: exactly one expected migration.
- Rollback-only Production route verification: passed with no persisted delta.

## Release Evidence

- Application commit: `606915ef6c17f72904569deffe193c6e6a50e8fb`.
- Migration applied: `20261031110000_staff_email_recipient_correction.sql`.
- Vercel deployment: `ANUShHYPyZo8ddrsVf8VJFgj2CHw`.
- Deployment completed: 31 October 2026 at 08:22:15 SAST.
- Authenticated Production UI verification used Kaden Damon's Super Admin
  session and confirmed:
  - all four personal notification switches are visible;
  - all six organisation workflow switches are visible;
  - Waitlist workflows have distinct names and compact rows;
  - recipient editing remains behind Edit and management permission;
  - Booking Experience Feedback remains awaiting approval and OFF;
  - unrelated Daily Booking Review and Review Management controls remain intact.
- Direct Production database verification confirmed all three Waitlist routes
  are enabled with TO Sharon Ricketts, Rasmus Bjerregaard, Michael Davis and
  Lisa Rodderick; CC Kaden Damon and Tracy Maltman.
- Fatima MB and Nicky-Anne De Beer are absent from all three route arrays, so
  neither can receive these emails through the configured route or fallback.
- Both customer acknowledgement workflows remain enabled with their original
  activation records. No historical notification or customer email was sent.
- Responsive implementation uses stacked, wrapping rows and bounded controls;
  desktop Production rendering was inspected directly and the responsive
  component states were covered by the successful Production build.
- Business-data delta: exactly three management email route rows updated. No
  subscription preferences, communication history, bookings, payments, seating
  or financial records changed.

## 8 December 2026 - Charlie Login Investigation

Read-only follow-up to the completed 4 December migration. Current Auth user
8dc7457e-8ecb-4785-b5a9-e388118f0275, email identity
681df16e-a24e-4aaa-949f-cbe38b1d0e19 and staff profile
9c73e500-4fbd-42b3-9ad7-f7e11a663dda remain linked to charlie@zingara.co.za.
Staff active, email confirmed, banned_until/deleted_at null, pending email empty,
recovery_sent_at null. Super Admin/all scope and original nine permissions intact:
analytics:read, bookings:manage, bookings:reconcile, communications:manage,
crm:read, settings:manage, tables:manage, tickets:validate, waitlist:manage.
No password fields read, guessed or tested. No account/configuration writes.

Confirmed genuine post-migration password login: 4 December 10:29:42 SAST
(auth.audit_log_entries action login, new email), after 10:17 migration. Latest
checked successful Admin review.publish: 7 December 18:22:05 SAST. On 8 December,
07:40:28 successful refresh (200, actor matches), 08:02:45 explicit logout (204,
request 01a2543f-4f87-7e1c-8de9-57e34801fe4b). No evidence that normal refresh
token revocation represents a platform failure. No account-verification blocker.

Bounded Auth Management logs query for 8 December and the session address shows
14 password-grant 400 Invalid login credentials errors, 07:47:27-08:08:02 SAST,
including eight after logout. Latest request 01a25444-27ce-7930-b5f0-b8e23726ca96;
first after logout 01a2543f-b893-7c2e-819b-918503301149 at 08:03:11 SAST.
Failed entries have no actor/email or submitted credentials. The same address
also has another staff identity, so shared address/time does NOT prove every
failure was Charlie's. Exact attempted email versus password cannot be determined.
No basis to claim she used the retired address or that her password is wrong.

Existing paths reviewed: supabase/auth.ts signInAdmin (Auth password grant),
Admin login -> getSupabaseAdminSession, serverAdmin active-staff checks, existing
password-reset route. No confirmed platform/account defect to correct. User should
enter charlie@zingara.co.za and existing password at /admin, replacing any old
saved username. If still rejected, she can select Forgot Password?, enter the new
address and Send Reset Link; existing route redirects to /set-password. No reset
or email was initiated by this audit. If unresolved, require the exact visible
error, attempted email and SAST time, never her password. Actual personal sign-in
and restored access remain unverified, not marked resolved.

Evidence sources: targeted read-only Auth/staff/identity/role SQL, successful Auth
audit events and existing Admin audit events; official Management logs endpoint
with narrow time/source/user/address filters. Existing CLI credential reused only
in memory against the known Supabase project; never printed or stored. Provider
docs: https://supabase.com/docs/reference/api/v1-get-project-logs and
https://supabase.com/docs/guides/observability/advanced-log-filtering.
No code, Production data/configuration, permission, password or email changes;
no tests requiring a real login and no deployment. Documentation retained as a
local-only commit for the next authorised release. Preserve all unrelated work.

## 4 December 2026 - Charlie Existing Account Email Migration

STATUS: MIGRATED / RELEASE READY / ACTUAL PASSWORD SIGN-IN REQUIRES CHARLIE

Explicit owner authorisation migrates existing Charlie account to
charlie@zingara.co.za. Verified one existing active staff profile
9c73e500-4fbd-42b3-9ad7-f7e11a663dda/auth8dc7457e-8ecb-4785-b5a9-e388118f0275,
one existing email identity681df16e-a24e-4aaa-949f-cbe38b1d0e19,SuperAdmin role
e8598359-54a0-4e1f-a635-1ec8ae02cb78,all-venue scope,nine unchanged permissions.
No other auth/staff account has the target address. Do not create one or change
password,role,scope,preferences or linked historical associations.

Read-only exact retired-address inventory over103 platform tables found158
guest-review reply snapshots,46 daily-review delivery records,one append-only
acceptance,staff profile and one push-subscription staffEmail setting. All158
old-email replies link to Charlie's exact staff ID. Total linked replies159
(all states);moderated reviews453. One original staff invitation audit contains
the historical email. No source hardcode or installed public SQL function with
the old address. Large telemetry and protected provider/financial payloads were
not exhaustively scanned;these are immutable evidence,not active email routing.
No matching address in platform Communications,customer profiles or company
email/config records in the bounded inventory. No messages will be rewritten.

Existing path:Supabase official auth.admin.updateUserById(email,email_confirm),
staff_profiles email,existing pushSubscriptions array. Only existing account is
updated. Profile/push changes use transaction,row lock,revision and duplicate
guards,with existing audit mechanism. If profile transaction fails,restore only
the original auth email using the same official Admin API. No direct auth SQL,
password reads,resets,invitations or database/schema migration. Preserve all
other push record keys and identity binding. Existing notification routes and
subscriptions use staff IDs and resolve current profile email automatically.

Small presentation correction required for historical visible email snapshots:
extend existing replyAttribution helper and existing Reviews/Feedback staff join
to current email. No reply body,state,author FK or original actor_email changes.
Public review feed already excludes private staff emails. Acceptance Register
already loads staff;resolve email only when both recorded staff/auth IDs match.
Audit Trail adds one bounded staff-subject lookup only on current page if needed;
display current subject email and label retired field values as retained audit
evidence. Never pretend the new address was used for an original historical act.
Original sent delivery logs and append-only records remain untouched,not reused
as future routing addresses. No old address is hardcoded in application logic.

Verification:26 focused attribution,acceptance-owner permissions,notification
routing and review invariants pass;TypeScript and targeted lint pass. Isolated
signed Charlie-equivalent actual Review API fixture verifies current reply email,
permitted publication and reopen at both venues,with same staff/auth IDs and
existing SuperAdmin permissions;unauthenticated401/unrelated403 remain denied.
Original reply bodies unchanged. An initial synthetic consent fixture correctly
rejected invalid consent409;correct approved-public fixture passes. No genuine
review was published or sent during QA. This is not Charlie's actual login.

Password never accessed or modified. Updating only email through official Admin
API preserves existing password configuration,but a real existing-password login
cannot be verified without Charlie entering it herself. Do not claim otherwise.
After change verify same auth/identity IDs,confirmed new email,unique target,
unchanged complete profile except email/time,same role permissions/subscriptions,
reply/moderation/acceptance/delivery fingerprints,and identity-bound push update.
Release and Production readback pending. Preserve PayFast credentials,Frontend2
and running preview,all unrelated uncommitted records and prior checkpoints.

Completion evidence4December2026 supersedes pending status above. App commit
c8c9fbccef9a2f060b0be02830912400b46c989e pushedMain,including pending05ded36.
Productiondpl_GVwG1HLGUDoA7Z3CHTLLKm8HHoz7 READY;exactbuildcommit and live
aliasbook.zingara.co.za match. Existing budgets unchanged and passing:
1309776/1320000raw,318952/320000gzip,169067/170000largest. LiveAdmin/public200
and protected unauthenticated mutation401. No schema/database-function migration.

After READY,official Admin email-only update confirmed same auth UUID and new
confirmed email. Atomic profile/push update completed10:17:17.085957 SAST with
staff.email-change audit attributed to actual authorised ownerKadenDamon;original
and revised email/auth ID retained internally. Only one identity-bound push
staffEmail updated;all other record keys retained. No password attribute read or
written;no reset/invite/new account. Same original auth email identity UUID.

Charlie continued normal moderation during build. Broad preflight initially
detected new replies/moderation and halted BEFORE any auth/data mutation. Identity,
role,profile/settings guards remained strict;fresh cutover history snapshot then
captured160linked replies/456moderated reviews. Readback fingerprints equal
cutover for replies,moderation,append-only acceptance,historical deliveries and
subscription settings. Entire staff profile except email/updated_at identical;
auth user/app metadata and exact role permissions unchanged. Preserve ongoing
legitimate activity,not just stale initial159/453 counts. Do not roll back it.

Final read-only checks:old-email auth0/staff0/push0;new-email auth1/staff1;
current-profile effective old review email0,all160 linked replies resolve new
email. Acceptance matching both immutable IDs resolves current email1. Existing
new-review-alert management route now resolves new email;its prior disabled
setting retained. All historical raw email evidence remains original,including
sent logs/replies/acceptance/invitation audit;only operational presentation/routing
uses current identity. No original reply body,publication state or email rewritten.
The migration audit's old email is retained in storage but labelled retained
evidence in staff-facing Audit Trail;canonical subject label uses current email.

Verified fixture publishing is not real Production publishing. No existing
authenticated browser tab was available in CUA inventory,so no live Admin
click-through or Charlie password login is claimed. Charlie must herself sign in
with charlie@zingara.co.za and her existing password. Password data was never
accessed;do not request it in chat or reset it merely to test. Account migration
and access configuration are complete;that personal sign-in is the sole remaining
verification action. No transactional/customer/test email sent.

Private provenance:charlie-email-before/inventory/paths.json,
charlie-email-migration-{preflight,cutover,verified}.json,
charlie-email-workflow-results.json,charlie-email-final.json,
charlie-email-release.json and charlie-email-build.log. Original preflight retained,
no payloads/keys/customer records committed. Exact source rollback can revert
presentation only;email rollback would require a fresh authorised account change,
not overwriting staff activity. Final evidence-only docs committed locally for
next authorised release per README,without another Markdown-only deployment.

## 6 December 2026 - Read-Only Sender And Recipient Audit

STATUS: COMPLETE FINDINGS / NO APPLICATION OR PRODUCTION CHANGES

This appendix supersedes older routing descriptions only for current observed
configuration. It does not authorise sender changes,staff-routing removal or
historical email resends. Reused the dietary delivery and Christmas test evidence.

### Sender Root Cause And Live Verification

Authenticated Production Communications -> Guest Emails -> Preview Email showed:
- Post-Show Review Request: Zingara <Kayden@zingara.co.za>.
- Pre-Show Reminder: Zingara Bookings <bookings@zingara.co.za>.
Only preview controls used;no sends,saves or toggles. Existing SMTP source
src/lib/email/smtp.ts selects EMAIL_FROM_ADDRESS for sender="review",falling back
to bookings@zingara.co.za. Application sender is fixed bookings@zingara.co.za.
No global Reply-To override or automatic CC/BCC injection exists in the wrapper.

Git dff8084b43c77d9e0421569f1e8ae426f77fdab9 introduced review sender on4October.
bd443af42e0c9fbbc026465b05b449d1d7ebb13d,9October10:45:47SAST,"Use authorised
review email sender",switched review noreply@ to EMAIL_FROM_ADDRESS. Thus the
personal-looking Kayden sender is an existing review configuration dependency,
not a dietary sender or evidence of account compromise. Commit wording records
historical authorisation;no further business approval for that specific address
was located. Whether it remains intended requires the owner's decision.

### Fatima's Reminder Messages

The two messages were authorised Christmas campaign tests,not guest copies:
- Cape Town:4December16:16:43SAST,Communications af4e4dcc-e1e6-4374-8bcd-11b9aa3ea3e8.
- Johannesburg:4December16:16:51SAST,df975c59-2ba1-4b4d-8a91-413a55be55e4.
Both have TEST venue-prefixed subjects,synthetic Sample Guest/TEST-CHRISTMAS
references,null booking/customer/show associations,and only Fatima as recipient.
They form two of six explicitly requested individual sends to Kaden,Nicky-Anne
and Fatima across both venues. No CC/BCC. Her forwarded received messages confirm
Kayden From for these tests;prior dietary From bookings@ remains distinct.

The private authorised test runner and existing Admin pre-show test route specify
review sender. Actual scheduled pre-show delivery uses kind=show_reminder and
application sender. This is a test/actual sender mismatch. Normal Admin pre-show
Send Test routes to the owner,not an ongoing Fatima subscription. No current
Fatima customer-linked Communications rows were found;three genuine pre-show
staff-primary targets are Michael,Tristan,Vanessa on COMP bookings ZNG-BFSQVB,
ZNG-4ZW9XS,ZNG-T3PH7B respectively. They are booking contacts,not staff copies.

### Production Volumes And Customer Sender Inventory

All available email Communications rows grouped server-side by type,status,
venue and TEST subject;no date cutoff. Sent below excludes TEST-prefixed subjects.
Counts mean application-recorded successful sends,not confirmed inbox deliveries.

| Email type | Cape Town | Johannesburg | Unlinked | Current sender path |
| --- | ---: | ---: | ---: | --- |
| Pre-show reminder | 1496 | 1098 | 0 | bookings@ |
| Post-show review invitation | 2048 | 1981 | 0 | EMAIL_FROM_ADDRESS (Kayden live) |
| Payment confirmation | 3031 | 2849 | 0 | bookings@ |
| Reservation confirmed | 2867 | 2710 | 0 | bookings@ |
| Complimentary booking | 512 | 259 | 0 | bookings@ |
| Refund notice | 4 | 7 | 0 | bookings@ |
| Custom message | 2002 | 2177 | 81 | Normally bookings@;kind-based review/test exceptions |
| Corporate tentative booking | 0 | 0 | 61 | bookings@ |
| Manual post-show invitation | 0 | 1 | 0 | Review path;4October predates9October sender change |

230 sent guest-review reply records:160 original Charlie/43 Nicky-Anne/27 current
Charlie address snapshots. These replies use review sender and actual actor email
as Reply-To;historical old actor email evidence remains immutable,not future routing.
Platform-feedback replies/invitations have no rows. Booking-experience campaign
is awaiting approval with automation disabled. Anonymous-publication permission
requests and review invitations also select review sender when sent;no separate
sent anonymous-permission Communications type found in this snapshot.

4029 post-show sends include11 matching current staff customer emails;4018 do not
match current staff emails. This confirms review delivery is not test-only. It is
not a count of unique guests. No historical From snapshot exists for most rows;
do not assert all4029+230 were historically sent from Kayden. Current source and
live preview establish the active sender;only retained received headers establish
the exact historical From for those individual messages.

Other application paths inspected:booking confirmations/updates/cancellations,
payment links/confirmations,COMP/ticket delivery/resends,Secret Guest List and
waitlist acknowledgements,Corporate acknowledgements,accounting document email,
booking-feedback campaign,staff notifications/digests/dietary/issue resolutions.
They use application sender unless explicitly documented review-kind exception.
Review and platform-feedback replies use actual staff Reply-To. Internal Secret
Guest List notices use enquiring guest Reply-To;other inspected paths omit it,
so replies normally go to From. No application BCC argument is supported or used.

### Staff Routing And Internal Copies

Current management routes resolved from actual active profiles:
- Attendance confirmations:enabled,Rasmus/Nosi;no CC.
- Daily waitlist reminder:enabled,Sharon/Rasmus/Michael/Lisa;no CC.
- New waitlist enquiry:enabled,same four;Kaden CC.
- Corporate enquiry:disabled,Lisa with Kaden CC retained as configuration.
- Secret Guest List staff alert:disabled,four waitlist staff;no CC.
- Invoice request reminder:disabled,Tristan/creditors/finance with Kaden CC.
- Immediate new-review route:disabled,Nicky-Anne with Kaden/Charlie CC retained.
- Review management config immediate/daily enabled;immediate additionally honours
  disabled route above;daily active recipients Nicky-Anne/Kaden,not Fatima.
- Daily booking-review enabled08:00;staff-specific reports,management Kaden CC.
- Corporate payment-hold follow-up:staff creator plus owner management copy.
- Dietary:explicit Fatima route;23 historical sends,two6December synthetic tests
  to Fatima/Kaden,one Fatima-only consolidated summary;not guest-facing copies.
- Bug-resolution reporter notifications:approved Kaden CC;8 recorded sends and
  3 separate owner-only historical copies. No audit-triggered sends today.
- Staff training acknowledgement:staff plus configured management recipients.
- Legacy Dineplan scheduled mail disabled;do not infer active sends from old code.

No evidence of unnecessary automatic staff CC/BCC on normal customer-facing
reminders,confirmations or payment emails. Internal operational copies are separate
intentional notifications. Current staff/customer matching is not an immutable
historical recipient snapshot. External Microsoft365 forwarding/transport rules
and mailbox-level delivery remain outside available access;cannot rule them out.

### Recommendations And Evidence Limits

Owner approval required before changes:select an intended branded review sender
(bookings@ is existing application default),then align pre-show tests with genuine
reminder sender. Preserve existing actor Reply-To and deliberate internal routing.
Do not resend historical mail or remove all management copies indiscriminately.
Future approved observability work could retain safe sender/recipient/Reply-To/CC
and transport IDs without credentials or message bodies. Existing SMTP wrapper
discards successful response/message IDs;sent status is not proof of inbox receipt.

Private evidence:local-evidence/email-sender-recipient-before.json,
email-routing-detail.json,existing christmas-drive-deliveries.json and dietary
mail trace packet. Two read-only transactions with statement timeouts;local source
and Git inspection;two live previews. Vercel secret pull unavailable;no secret
values exported. CLI-created local link metadata removed;no Production config
write. No email,test,application edit,DB write,migration,push or deployment.
Live41f0b76 baseline,PayFast,Frontend2 and unrelated work preserved. Documentation
retained locally for next authorised release per README,no documentation-only build.

## 6 December 2026 - Comprehensive Customer Sender Correction

STATUS: RELEASED / READY / LIVE PREVIEWS AND DELIVERED HEADERS VERIFIED

Approval supersedes the preceding sender-decision pending recommendation:
Kayden may authenticate SMTP through existing Send As,but must not be customer
From/Sender or unintended Reply-To. All customer-visible From mailboxes must be
bookings@zingara.co.za with existing approved display names. Preserve staff reply
routing and internal notifications. No change to credentials,Send As permissions,
transport infrastructure,templates,recipient lists or business records is required.

### Reuse And Small Correction

One transport exists across application source:src/lib/email/smtp.ts. All manual,
scheduled,automated and test send paths converge here. Review sender previously
read EMAIL_FROM_ADDRESS;now uses APPLICATION_EMAIL_SENDER.address instead.
Existing review name Zingara and application name Zingara Bookings preserved.
Admin pre-show Send Test no longer incorrectly selects review name/sender.
No explicit Sender header is generated by Nodemailer;without an alternate Sender,
From is the sender identity. Existing delivered bookings@ headers prove Microsoft
Send As works without an on-behalf-of Kayden Sender. New delivery check pending.
Intentional Reply-To remains actor email for customer review/feedback replies.
No authentication username fallback is used for From or Reply-To. Retained
EMAIL_FROM_ADDRESS references in system health/Wallet contact are not SMTP sending
paths and are not changed as unrelated UI/pass work. No application bypass sender.

### Complete Current Customer Email-Type Matrix

Status below establishes released-source routing after correction;does not claim
an actual guest send for every type. Both venues share this exact transport.
Application = Zingara Bookings <bookings@zingara.co.za>.
Review = Zingara <bookings@zingara.co.za>. Default Reply-To is From,not SMTP login.

| Email type/workflow | Existing source/caller | Final From / Reply-To |
| --- | --- | --- |
| Public/Admin reservation/booking confirmation | api/bookings,api/admin/communications | Application / default |
| PayFast payment and paid confirmation | api/payfast/itn | Application / default |
| Zero-value/COMP confirmation | api/bookings/complete-zero-value | Application / default |
| Payment/balance links and recorded payment confirmation | api/admin/bookings/payment-link,communications | Application / default |
| Booking amendments/status changes/transfers | api/admin/communications | Application / default |
| Cancellations/refund notices | api/admin/communications | Application / default |
| Seating/table/check-in/waitlist-promotion messages | api/admin/communications | Application / default |
| Live ticket email and Admin resend | api/tickets/[reference],communications | Application / default |
| Pre-show reminder,attendance buttons,Christmas content | workflows/automatedWorkflows | Application / default |
| Automated post-show review invitation | workflows/automatedWorkflows | Review / default |
| Manual review invitations | api/admin/bookings/review-invitations | Review / default |
| Guest-review response | api/admin/reviews/reply | Review / recorded acting staff |
| Anonymous-publication permission request | api/admin/reviews/anonymous-permission | Review / default |
| Booking-experience feedback campaign | platformFeedbackCampaign | Application / default;currently disabled |
| Platform-feedback response | api/admin/platform-feedback/reply | Review / recorded acting staff |
| Corporate customer acknowledgement | email/corporateEnquiryEmail | Application / default |
| Secret Guest List/waitlist acknowledgement | email/secretGuestListAcknowledgementEmail | Application / default |
| Quotes/invoices/accounting document customer sends | api/admin/xero | Application / default |
| Custom/broadcast customer email and template sends | api/admin/communications | Application,or Review for review kind / default |
| Pre-show preview and owner-only test | api/admin/workflows | Application / default |
| Campaign approval/test messages to staff | api/admin/platform-feedback/approval | Application / default |
| Workflow preview/editor templates | getZingaraEmailSender/shared renderers | Same matching Application/Review;no send |

Automated endpoints in vercel.json call existing pre-show and review runners;
neither defines another transport. No separate Supabase edge mail function or
external application mail provider found. Staff invites/password resets use
Supabase-managed authentication email,not a customer registration workflow;these
internal authentication settings remain untouched and current provider headers
are not verified. Historical SUPABASE TEMPLATE TEST messages are separately noted.

Internal notifications retain Application sender and existing destinations:
dietary,attendance responses,Corporate enquiries/payment follow-ups,quote accepted,
staff training,issue reports/resolutions (approved Kaden CC),review management,
daily booking review,waitlist,invoicing and disabled legacy Dineplan digests.
Secret Guest List internal notice intentionally replies to the enquiring guest.
No BCC capability/global CC injection added;all intentional internal CC retained.

### Actual Historical Delivery Evidence And Limits

Focused mailbox search from:Kayden@zingara.co.za exhausted105 results in accessible
owner mailbox,1July-4December2026. Microsoft message metadata confirms BOTH From
and Sender Kayden for these individual delivered messages;all To owner,not proof
of ordinary guest receipt or overall platform volume. Breakdown:28 payment received,
3 reservation confirmations,35 cancellations,3 booking updates,10 table messages,
3 COMP reservations,1 welcome,4 pre-show tests,7 generic tests,11 Supabase template
tests. No historical per-message Reply-To snapshot available from this connector.
Specific retained IDs include pre-show82e05b8f-b3aa-f36d-102d-2cdefc3d5ccf and
76bfada7-78a7-2c4a-b211-e00d83313ad8@zingara.co.za(4December);reservation
5b4f3d5c-2ef3-ee24-8e18-ec9921b4ca4e and payment
f51e7145-e6d3-f8a5-f3ef-5e6cbdb07994@zingara.co.za(3August).

Git4e7e78f used environment From originally;10ea2f6(7August10:43SAST) fixed
Application From to bookings@. bd443af(9October10:45SAST) reintroduced environment
From for Review only. Exact historical environment-change and deployment times
are unavailable:Git dates establish code changes,not exact live cutovers.
Production-recorded affected review-path sends:4029 invitations(CT2048/JHB1981,
9October-5December) and230 guest replies(19October-4December). Their original
delivered headers were not retained,so actual Kayden customer delivery count is
UNKNOWN. One4October manual invite predates review environment change;do not
count it as Kayden. No platform-feedback replies/invitations currently recorded.
The full preceding Communications type/venue table remains the volume baseline.

Actual dietary received .EML ef1a0a58-88fc-f627-be34-bf53307218da@zingara.co.za
(6December06:55:48SAST) verifies From/Return-Path bookings@,Sender/Reply-To absent,
SPF/DKIM pass. Thus SMTP authentication and customer From are already separable;
auth credentials must not be changed to fix visible sender. Current generic
booking/header history otherwise cannot be proven from Communications sent rows.
No access to tenant-wide sent-mail/message-trace archive;do not claim complete
historical customer header verification or inbox delivery based on acceptance.

### Essential Checks

37 distinct targeted tests pass:5 SMTP,15 customer boundary,9 pre-show,8 ticket.
SMTP tests use genuine Nodemailer MIME generation without a network send:all12
operational kinds x both venues x prebranded/plain paths(48 combinations),review
staff Reply-To,internal CC/guest Reply-To,no Kayden From/Sender and suppression.
Host/auth/TLS config unchanged and fixture SMTP user deliberately Kayden;visible
From remains bookings@. TypeScript/scoped ESLint pass. Initial reminder run needed
existing Node experimental-transform-types support;correct-mode run passes,not
an application failure. No performance budget change,dependency,new API or query.
Production exact-commit build,budget,previews and owner-only delivery closeout below
will establish live verification before final completion.

### Release And Actual Delivered Headers

Completion evidence supersedes pending statements above. Application commit
88a0e15237da0375bfa80cecc09468bb318ee0ef pushed through existing Main Git release,
including three pending dietary/sender documentation commits. Exact-commit Vercel
dpl_GsPbgtoCRCkczGA5h8J1s6QPC8oW READY;book.zingara.co.za alias resolves to it.
Build commit evidence and budgets verified unchanged:1309820/1320000raw,
318959/320000gzip,169074/170000largestgzip. Public/Admin200,unauthenticated
protected booking mutation401. No migration or Production configuration change.

Authenticated live Communications -> Guest Emails -> Preview Email shows Review
Zingara <bookings@zingara.co.za> and Pre-Show Zingara Bookings <bookings@zingara.co.za>.
No template save,guest send,workflow toggle or real booking navigation/action used.

Two synthetic emails only to kaden@kaden.co.za rendered using released exact source,
saved Production templates/settings and existing Production SMTP infrastructure.
They were invoked by private QA runner,not the deployed Admin Send Test endpoint:
that endpoint's existing one-time duplicate guard correctly prevents resending
its old test,so no guard reset/bypass or historical-row rewrite was performed.
Application/pre-show Cape Town and review/invitation Johannesburg exercise both
sender identities with synthetic guests and safe preview links. Existing atomic
staff-delivery claims and Communications logs verify sent once,attempt1,no CC/BCC,
null booking/customer/show IDs. No real customer email or business data changes.

Actual received Outlook metadata confirms From AND effective Sender bookings@
for both. Native Outlook exported original received .EML;Python standard email
parser confirms:
- Reminder Message-ID328f0390-df4f-d26e-0eb9-f29684fc0e46@zingara.co.za,
  sent6December07:42:03SAST,received07:42:12.
- Review Message-IDbfa660b1-50d5-55de-15c0-3b7a226ed752@zingara.co.za,
  sent07:42:05SAST,received07:42:18.
- Each From and Return-Path bookings@;raw Sender and Reply-To absent;no Kayden
  visible identity/on-behalf-of sender. Default replies resolve to bookings@.
  SPFpass,DKIMpass,compauthpass,DMARCbestguesspass(consistent with earlier DNS
  evidence,not a claim of newly published DMARC enforcement). To owner only.
Intentional actor Reply-To preservation verified by real MIME fixtures,not a
new customer reply send. Each customer type in the matrix shares the now-correct
transport;we do not claim live delivery of every separate type or real guest QA.

Private evidence:customer-email-sender-{release.json,build.log,deliveries.json,
delivery-verification.json,test.mjs},zingara-sender-review-88a0e15.eml and
zingara-sender-reminder-88a0e15.eml. Sender source test intentionally supplies
Kayden SMTP username and legacy From value while requiring visible bookings@.
No credential value was logged,changed or committed. PayFast/Frontend2 and all
unrelated dirty financial task records preserved. Detailed22-row email matrix,
105 historical owner-mail findings and4259 unverified review-path sender exposures
remain above;tenant-wide historic delivered sender count cannot be reconstructed
from existing application logs. No historical resend or audit-evidence rewrite.

Closeout records committed locally for the next authorised release per README;
do not push a redundant documentation-only Production deployment.
