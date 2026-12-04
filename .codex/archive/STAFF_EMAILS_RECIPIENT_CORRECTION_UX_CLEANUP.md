# Staff Emails Recipient Correction & UX Cleanup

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

## 4 December 2026 - Charlie Existing Account Email Migration

STATUS: VERIFIED LOCALLY / RELEASE AND ACCOUNT UPDATE PENDING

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
