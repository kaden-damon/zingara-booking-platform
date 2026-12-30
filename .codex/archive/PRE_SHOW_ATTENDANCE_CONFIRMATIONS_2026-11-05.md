# Pre-Show Attendance Confirmations

STATUS: COMPLETE - PRODUCTION VERIFIED

DATE: 5 NOVEMBER 2026

## Existing Workflow Evidence

- `pre_show_reminder` was active before this change, with activation timestamp
  26 October 2026 12:12:02 SAST and a one-day timing offset.
- Reminders are due exactly 24 hours before venue Show Starts and are dispatched
  by the existing 15-minute scheduler within its bounded delivery window.
- Eligibility remains confirmed bookings with `deposit_paid`, `fully_paid` or
  `comp_vip` evidence, a valid customer email and no operational exclusion.
- Production evidence for the preceding 30 days: 734 records, 714 sent, 14
  failed and six historical `sending` records. The application stores the
  attempted email body but not the Microsoft 365 provider failure reason, so
  the precise causes of those failures cannot be reconstructed from retained
  Communications evidence.

## Implementation

- Encrypted random tokens are stored only as a hash plus an AES-GCM envelope;
  links expire six hours after the performance start.
- The email buttons open a compact confirmation page. This extra explicit
  confirmation protects attendance integrity from automated email-link
  scanners.
- The atomic database function accepts only Confirmed or Declined, locks the
  booking row, increments a response version only when the answer changes and
  writes a booking audit event.
- Declines use that response version as the Box Office notification identity,
  allowing delivery retry without duplicate staff notifications.
- Attendance is presentation metadata only. It is not arrival/check-in state,
  cancellation, no-show evidence, table release, refund authority or ticket
  state.

## Verification

- Focused attendance tests: 4 passed.
- TypeScript and changed-file ESLint: passed.
- Next.js 16 Webpack Production build: passed.
- Linked migration dry run and application: passed.
- Rollback-only Production transaction proved Confirmed and Declined updates,
  response versioning and preservation of booking status, payment status,
  table, guest count, total and amount paid. Rollback left no QA link.
- Live page: HTTP 200; invalid-link API: HTTP 404 with the safe unavailable
  response. Browser verification confirmed the branded unavailable state.
- No reminder, customer response, Box Office alert or customer communication
  was fabricated during Production QA.

## Release

- Application commit: `510a003f0533c9bf0161ce0682e9b6a61cc2b9b6`.
- Migration: `20261105193000_pre_show_attendance_confirmations.sql`.
- Vercel deployment: `dpl_Gvd6aAxqbKwfwjdmbuSGkTTrjQd9`.
- Production Ready and aliased at 20:56:46 SAST.
- Business-data delta: zero.

## Outstanding Evidence Gap

- The 14 failed and six historical `sending` reminder records should be
  monitored separately. Their retained records do not include a provider error
  or accepted-message identifier, so no cause is asserted here and no resend
  was attempted.

## End-To-End Email Integration Follow-Up

- Root cause: scheduled delivery already added secure attendance actions using
  the shared workflow renderer, but the Admin preview did not supply attendance
  links. The same Guest Emails page also exposed older generic show-reminder
  and post-show-review templates that are not used by the scheduler.
- The Admin preview now passes isolated preview links into the same renderer as
  scheduled delivery. Saved `workflow_configurations` remain the only source
  for the live pre-show subject/body, and Admin edits continue to flow into
  outgoing reminders without removing the attendance actions.
- The obsolete scheduled entries were removed only from the generic template
  selector. No saved template, schedule, eligibility rule or historical email
  was changed.
- The one-time test path is restricted to Super Admin, fixed to
  `kaden@kaden.co.za`, uses the live branded renderer and Microsoft 365 SMTP,
  logs to Communications and is protected by a narrow unique index.
- A synthetic attendance token returns representative booking context and
  accepts the confirmation UI flow without calling the attendance database
  function or sending decline notifications.

## Follow-Up Verification And Release

- Focused attendance checks: 6/6 passed. TypeScript, changed-server-file
  ESLint, whitespace checks and the Next.js 16 Webpack Production build passed.
- Authenticated Production preview matched the delivered email, including
  saved copy, branding, legal footer, `YES - I'LL BE THERE` and
  `NO - I CAN'T MAKE IT`.
- Exactly one email was accepted and logged with subject
  `TEST — Zingara Pre-Show Reminder` at 5 November 2026 21:25:20 SAST. Inbox
  receipt and rendering were visually confirmed in Kaden's Outlook.
- The isolated Confirmed link completed successfully. Production verification
  found one sent test Communication and zero persisted attendance links for
  the preview token; no real attendance or booking state changed.
- Two earlier attempts failed before SMTP because test claims supplied values
  to legacy `communication_batches` and `users` foreign keys. Both produced
  zero rows and zero email. The final implementation removed those invalid
  references while retaining endpoint authentication and database idempotency.
- Application commits: `642dd2f4`, `36138e4a`, `4d22837a`, `744d9e3c`.
- Migrations: `20261105214500_pre_show_email_template_integration.sql` and
  `20261105221000_pre_show_email_test_claim_fix.sql`.
- Final Production deployment: `dpl_DRTR4jiiSbNVERjrC9FAwcQbXYgv`, Ready and
  aliased at 21:23:40 SAST.
- Business-data delta: one sent QA Communications record. No booking, customer
  attendance, seating, payment, ticket or financial record changed.
- Rollback: revert the four follow-up commits and redeploy. The one-time test
  indexes may remain safely or be removed in a controlled migration; retain the
  sent QA Communication as release evidence.

## Reminder Email And UX Refinement

- The shared pre-show renderer now orders content as branding and editable
  welcome, attendance actions, booking details, venue inclusions, payment and
  gratuity guidance, age policy and the existing legal footer.
- Attendance labels are exactly `YES - ATTENDING` and `NO - NOT ATTENDING`.
  They remain linked to the existing encrypted response flow and render as
  full-width stacked pill actions for narrow email clients.
- Johannesburg reminders include a welcome drink, four-course dinner and
  2½-hour experience. Cape Town reminders include welcome drinks and canapés,
  a three-course dinner and a 2½-hour experience. Unknown venues do not receive
  invented inclusions.
- Deposit wording is selected from persisted `payment_status` or a positive
  authoritative balance. Other eligible reminders use the fully paid wording.
  Parties of six or more receive one discretionary 12.5% notice. Pricing, VAT,
  deposits, balances, gratuity calculations and the existing New Year's Eve
  full-payment rule were not changed.
- Production's saved body exactly matched the known legacy default. Guarded
  migration `20261105223000_pre_show_reminder_copy_refinement.sql` shortened
  only that unchanged body to the editable welcome, preserving future Admin
  edits and refusing to overwrite customised content.

## Refinement Verification And Release

- Six focused attendance checks, targeted ESLint, TypeScript, whitespace
  checks and two Next.js 16 Webpack Production builds passed. The direct Node
  workflow test runner remains unable to resolve the repository's `@/` aliases;
  the real Next build compiled and type-checked that renderer successfully.
- Authenticated Production preview confirmed the saved welcome and exact
  visual order, both attendance actions, Cape Town inclusions, responsive
  booking card, digital ticket, payment copy, age policy and legal footer.
  Preview and scheduled delivery continue to call the same renderer.
- No email was sent during this release. Production still contains exactly the
  one previously approved test Communication, last sent at 21:25:20 SAST.
- Commits: `368a13f6`, `1c8230e0`.
- Final deployment: `dpl_x2gRBzm6u3xbjRjWrzaQhxpHYTuw`, Ready and aliased to
  `book.zingara.co.za`.
- Business-data delta: the saved pre-show welcome body only. No booking,
  attendance, communication, seating, payment, ticket or financial record
  changed.
- Rollback: revert both commits and redeploy. Restore the prior body only if
  management explicitly wants the legacy copy; no schema rollback is needed.

## Dinner Copy And Legal Footer Follow-Up

- The authoritative pre-show renderer now uses the exact venue copy
  `A decadent 3 course dinner` for Cape Town and
  `A decadent 4 course dinner` for Johannesburg. Existing arrival inclusions,
  the 2½-hour experience, payment guidance, attendance actions and schedule are
  unchanged.
- Authenticated Production preview confirmed the Cape Town wording and both
  attendance actions in the same renderer used by scheduled customer email.
  No customer or test email was sent.
- The footer contains one link each to Terms & Conditions, Booking Terms,
  Booking & Cancellation Policy and Privacy Policy. All four Production routes
  returned HTTP 200 and resolved to their current decree pages; no duplicate or
  broken footer link was found.
- The linked policies remain compatible with current booking, deposit,
  cancellation, refund and privacy behaviour. A documentation coverage gap
  remains: the four footer-linked decrees do not expressly state the active
  12.5% gratuity or New Year's Eve full-payment rules, while detailed deposit
  wording is held in the separate Payment Terms decree. No policy, financial
  calculation or business rule was changed in this follow-up.
- Verification passed six focused attendance checks, targeted ESLint,
  TypeScript, whitespace checks and the Next.js 16 Webpack Production build.
- Application commit: `14723c5a`.
- Production deployment: `dpl_ACAL6SjhMf7SG9zsQbRfPohsTaE7`, Ready and
  aliased to `book.zingara.co.za` at 21:58:52 SAST.
- Business-data delta: none. No email, booking, attendance, seating, payment,
  ticket, communication or financial record changed.
- Rollback: revert `14723c5a` and redeploy; no migration or data rollback is
  required.

## Show Starts Restoration And Production Test

- Root cause: the shared renderer loaded all three authoritative Customer
  Experience Times, but the refined `YOUR BOOKING` HTML row list stopped after
  Guest Seating. The plain-text test expected Show Starts, leaving the visual
  card regression insufficiently protected.
- `Show Starts` is restored directly below `Guest Seating`. The renderer now
  displays Grounds Open, Guest Seating and Show Starts from the saved
  venue-specific settings without hardcoded email times.
- Production's authoritative settings currently configure both Cape Town and
  Johannesburg as Grounds Open `17:00`, Guest Seating `18:30`, Show Starts
  `19:30`.
- Authenticated Production preview confirmed all three rows plus the current
  attendance actions, Cape Town inclusions, payment/gratuity copy, age policy
  and legal footer. Scheduled delivery and Admin preview continue to use the
  same renderer.
- Exactly one authorised Production email with subject
  `TEST — Zingara Pre-Show Reminder` was sent to `kaden@kaden.co.za`. Microsoft
  365 accepted it, Communications recorded one `sent` release-test record at
  22:12:32 SAST, and inbox receipt plus complete rendering were confirmed in
  Outlook. The attendance URLs use the isolated preview token and cannot write
  real booking or attendance state.
- Verification: six attendance security tests, targeted ESLint, TypeScript,
  whitespace checks and the Next.js 16 Webpack Production build passed. The
  direct workflow test remains blocked by the repository's Node `@/` alias
  limitation; the real Next build compiled and type-checked the renderer and
  authenticated Production verified its output.
- Application commit: `3bece54d`.
- Migration: `20261105224500_pre_show_reminder_test_release.sql`.
- Production deployment: `dpl_31uQnKZg8JppiP4tVqp4wGfE2i9Q`, Ready and
  aliased to `book.zingara.co.za` at 22:09:24 SAST.
- Business-data delta: one sent QA Communications record only. No booking,
  attendance, seating, payment, ticket or financial record changed.
- Rollback: revert `3bece54d` and redeploy. The narrow test-delivery index may
  remain safely; no business-data rollback is required.
# Christmas Present Drive - 4 December 2026

STATUS: RELEASED / READY / AUTHENTICATED PREVIEW AND SIX TEST EMAILS VERIFIED

- Change contract: reuse `renderPreShowDetails` in
  `src/lib/workflows/automatedWorkflows.ts`, already shared by Communications
  template preview and scheduled reminders. Append the approved compact gold/black
  Christmas section without modifying the saved editable welcome, subject,
  attendance actions, booking details, inclusions or payment disclosures.
- User-approved performance-date interval: 4 through 23 December 2026 inclusive.
  `shows.date` is the local performance date, not UTC send time. Unknown venues
  fail closed. Cape Town uses The Red Cross Children's Hospital; Johannesburg uses
  The Nelson Mandela Children's Hospital. All other dates/years and post-show
  review emails omit the section automatically. No manual removal is necessary.
- Editor preview used a fixed August sample, which would conceal the campaign.
  Reuse existing `getSouthAfricaOperationalDate` for its synthetic performance date.
  No new editor, endpoint, dependency, schedule, query or database structure.
- Verification: 17 reminder/attendance tests pass, including exact approved copy,
  both hospitals, 3/4/23/24 December boundaries, next-year exclusion, unknown venue,
  saved welcome preservation and existing attendance/scheduling protections.
  Updated stale assertions for existing Performance/Venue labels and the existing
  zero-service-fee gratuity disclosure; no disclosure behaviour changed.
  TypeScript no-emit and scoped ESLint pass. Production saved reminder is enabled,
  timing_offset_days=1; existing welcome/subject confirmed read-only and unchanged.
- Authorised post-release tests only: six complete emails, both venues individually
  to kaden@kaden.co.za, nicky-annedebeer@zingara.co.za and fatima@zingara.co.za.
  Use saved Production configuration/settings, shared actual renderer/SMTP,
  synthetic guest/booking and preview attendance links, eligible performance date,
  venue-prefixed TEST subjects, existing atomic staff delivery claims and
  Communications logging. No actual guest, ticket, booking or attendance writes.
  Stop on uncertain delivery; no blind retry. SMTP acceptance is not inbox proof.
- Scope: no PayFast/Frontend 2.0 changes, customer communications, financial writes,
  migrations or live configuration edits. Preserve all unrelated dirty records.
  Rollback is a scoped reversal of this renderer/preview-date release; no data
  rollback needed.

## Christmas Release And Delivery Evidence

- Production application commit `341838d3188de7283b6653d89a1b62aa4cc77138`,
  deployment `dpl_HckRaMByCfpn9ydy8Mb42iZpXoNe` READY. Verified live alias
  `book.zingara.co.za`, exact Git SHA in build output and unchanged budget limits:
  raw1,309,820/1,320,000;gzip318,959/320,000;largest169,074/170,000.
  Public booking/Admin return200;unauthenticated protected booking API401.
- Actual authenticated owner workflow:Communications->Guest Emails->Pre-Show
  Reminder->Preview Email. Verified current4December sample,unchanged saved
  welcome and attendance/payment content,exact approved Christmas wording and
  Red Cross hospital. Visually confirmed compact,legible gold heading/border,
  dark background and existing typography. No save or guest-send button clicked.
  Johannesburg and all date boundaries additionally verified through the same
  released renderer using saved Production workflow and venue settings.
- Six complete synthetic5December reminders sent through existing Production
  SMTP/shared renderer with venue-prefixed TEST subjects. Exact recipients and
  individual Communications IDs (all status=sent;matching atomic delivery claims,
  each attempt_count=1):
  - Cape Town/Kaden:79085acd-f060-45c7-a9fe-f5f9ad146ce0.
  - Cape Town/Nicky-Anne:6337dab3-8102-4169-8a32-4773a963539c.
  - Cape Town/Fatima:af4e4dcc-e1e6-4374-8bcd-11b9aa3ea3e8.
  - Johannesburg/Kaden:069eea4a-4527-413c-afc2-4741a0a4d739.
  - Johannesburg/Nicky-Anne:f0dcb185-005c-4865-8328-3d4228a22861.
  - Johannesburg/Fatima:df975c59-2ba1-4b4d-8a91-413a55be55e4.
- Existing atomic staff-email delivery mechanism reused with isolated
  `pre-show-christmas-test` notification keys;these cannot consume actual reminder
  claims. Communications type=custom_message and guest/show/booking IDs null.
  No guest rows,real tickets,attendance responses or scheduled dispatches created.
  No blind retry;all six records read back. SMTP acceptance/logged send is verified,
  not delivery to the recipients' inboxes. No mailbox access was performed.
- Private evidence:`local-evidence/christmas-drive-*` includes released build,
  configuration/date/render preflight,synthetic HTML and delivery readback. One-off
  test runner is private,not an application endpoint or committed component.
  No new queries on normal reminder use,no Admin bundle change,no migration.
- Existing unrelated dirty records preserved. Pending completed documentation
  commits25447b0,4db2149,06f2285 included in the authorised application push.
  Closeout documentation retained as a local commit for next authorised release,
  not pushed separately because Main automatically triggers a new deployment.

## NYE Pre-Show Notification - 22 December 2026

STATUS: IMPLEMENTED / VERIFIED / TWO APPROVAL EMAILS RECEIVED / NOT DEPLOYED

### Authority And Source Evidence

- Separate worktree `.worktrees/production-nye-pre-show`, branch
  `codex/production-nye-pre-show`, based on verified latest main
  `9a7941d68e8fc4b13540dd2067bb775b47afee65`. Prepared PayFast worktree and
  isolated Frontend 2.0/Floor Studio remain untouched. Explicit hold: Kaden
  must approve BOTH test emails before any push, deployment or activation.
- Original Outlook emails, not quoted assumptions: Fatima, "NYE notification",
  21 December 10:30:04 SAST, Internet Message-ID
  `<JN3P275MB3006577803895FA4E68BE0DF93592@JN3P275MB3006.ZAFP275.PROD.OUTLOOK.COM>`;
  Nicky-Anne, "Re: NYE notification", 21 December 11:41:02 SAST, Message-ID
  `<JN1P275MB1127ED0E73BFD4F4B4F96CB9CB592@JN1P275MB1127.ZAFP275.PROD.OUTLOOK.COM>`.
  Full source bodies retained privately in `local-evidence/nye-source-emails.json`.
- Exact approved shared copy:

  ```text
  NYE opening times:
  Ground open 6pm
  Guests seated 7pm
  Show starts 8pm
  Countdown to midnight
  Party ends at 2 am
  ```

- Exact Cape Town inclusions (source spelling/punctuation retained):

  ```text
  A welcome drink with fresh oysters and canapès on arrival.(canapès served between 6 and 7pm)
  Sit down 3 course served dinner and 2 1/2 hour show
  Countdown to midnight with bubbly served to see the new year in.
  DJ's till 2am
  ```

- Exact Johannesburg inclusions:

  ```text
  A welcome drink with fresh oysters on arrival.
  Sit down 4 course served dinner and 2 1/2 hour show
  Countdown to midnight with bubbly served tosee the new year in
  D.J's till 2 am
  ```

### Implementation And Unchanged Boundaries

- Existing shared `src/lib/workflows/automatedWorkflows.ts` renderer is extended
  in place. Actual `show.date === "2026-12-31"` plus recognised venue selects
  approved times/inclusions for HTML, plain text and saved template variables.
  Send date is irrelevant. No separate campaign or new settings/API/migration.
- Saved subject/welcome, attendance actions, booking details, digital-ticket
  links, age/legal text, state-aware payment/gratuity disclosures and financial
  rules preserved. Other dates/years and post-show reviews remain unchanged.
- User explicitly forbids schedule changes: `getPreShowReminderDueAt`, cron,
  eligible recipients, atomic claims and enabled recheck untouched. Read-only
  Production configuration is enabled, offset 1 day. Both NYE reminders remain
  due 30 December at 19:30 SAST (17:30 UTC), using existing configured Show
  Starts 19:30; email event display is correctly 20:00. These are deliberately
  distinct. No show/configuration row rewritten. Rebecca's website work separate.

### Verification

- Mandatory financial gate extended with `nyePreShowReminder.test.ts`: 179/179
  pass. Existing affected reminder/attendance/customer-sender/communications
  integrity cohort: 232/232 pass. Isolated transports; no real customer mail.
- Ten pre-change SHA256 fixtures in `nyePreShowBaseline.json` prove both-venue
  HTML/plain/subject/sender byte identity for pre-show 23/30 December, 1 January,
  next-year NYE and NYE post-show reviews, except dynamic copyright year.
  Exact NYE HTML/plain strings, venue exclusions, display variables, unchanged
  due times, unknown venue, send-clock independence, prepaid/Corporate disclosures,
  before/on/after eligible recipients, cancelled/unpaid/archived/no-email exclusions,
  already-sent exclusion and organisation OFF tested through actual dry-run path.
- Two existing NYE experience assertions updated only for explicitly approved
  inclusions. No-extra-payment-rule assertion now targets Payment and gratuity
  rather than rejecting approved experience text containing "new year". Retain
  all financial assertions; no safeguards weakened to obtain passing checks.
- Scoped ESLint, TypeScript, diff checks and full Next 16.3.4 Turbopack build pass.
  Baseline/final Admin bytes identical: raw 1,310,457/1,320,000; gzip
  319,618/320,000; largest gzip chunk 167,420/170,000. No budget increase.
  Initial out-of-worktree node_modules symlink rejected by Turbopack; reused
  dependencies via local APFS clone only. No package/lockfile change or server
  restart. Successful final build rerun required local compiler-port permission.
- Actual saved-config renderer HTML visually reviewed at both venues 700px and
  Cape Town 390px. All approved content visible; no horizontal overflow; existing
  branding, attendance/ticket CTAs and disclosure/legal sections preserved.

### Exactly Two Approval Emails

- Sent through actual shared renderer and existing application SMTP, using saved
  Production workflow/venue configuration and actual NYE show date/venue only.
  Fictional Taylor Morgan, 4 guests, TEST-NYE-CT / TEST-NYE-JHB, harmless existing
  attendance preview tokens; no genuine booking/customer/ticket/attendance writes.
  From: Zingara Bookings <bookings@zingara.co.za>. Sole recipient for each:
  kaden@kaden.co.za; CC/BCC empty. Guarded transport enforced exact recipient,
  sender, subject and at most two sends, recording intent before SMTP.
- Separate existing QA delivery key `pre-show-nye-approval-test` with event keys
  `nye-approval-2026-12-22:cape-town` / `:johannesburg`; no genuine reminder claim
  consumed/changed. Both new custom_message Communications rows have null
  booking/customer/show IDs and no broadcast batch. Test records only.
- Cape Town subject: `TEST — Cape Town — NYE pre-show notification`.
  SMTP accepted owner only at 20:25:05 SAST; Message-ID
  `<d5a54c54-3d9b-adf8-6cf7-d707c747ebd1@zingara.co.za>`;
  Communications `e90118b7-a81a-41ff-8ac0-92e077ff8840`, claim
  `9b484eec-d4e3-4278-b9e0-e1ddab031469`.
- Johannesburg subject: `TEST — Johannesburg — NYE pre-show notification`.
  SMTP accepted owner only at 20:25:07 SAST; Message-ID
  `<00423c25-9dd3-17ca-f780-c8bf63bdab34@zingara.co.za>`;
  Communications `8a5bdba2-00e1-4736-af06-34b26a79f98c`, claim
  `ac9a137d-21d5-4f75-b68e-634c4f3c04f0`.
- Readback at 20:25:27 SAST: both claims/Communications sent, attempt_count=1,
  no CC, original workflow configuration unchanged. Actual Outlook receipt
  verified at 20:25:16 CPT / 20:25:17 JHB; full received bodies contain exact
  venue-specific copy/times and correct To/From with empty CC/BCC. This establishes
  mailbox receipt, not that Kaden has read or approved either message. No resend.
- Private evidence: `local-evidence/nye-approval-{preflight,smtp-intents,smtp-results,
  outcomes,verification}.json`, rendered HTML/screenshots, source emails and
  build/test logs. Do not commit private runner, source emails or environment.

### Approval And Release Hold

- Outstanding owner action: explicit approval of BOTH received test emails.
  Local-only source/documentation checkpoint; NO push/deployment/activation.
  Existing Production release continues ordinary reminders until approved release.
  No maintenance activation, monitor arming, credential action, campaign, website
  change or isolated-environment modification. No genuine delivery record altered.
- After approval, recheck latest main/live release and saved configuration;
  release only this scoped renderer/tests under existing gates, verify exact READY
  deployment/alias and read-only Production rendering without additional test mail.
  Rollback is this scoped renderer/test reversal; no business-data rollback needed.

## NYE Owner Approval And Corrected Release - 22 December 2026

STATUS: APPROVED / FINAL CHECKS PASS / PRODUCTION RELEASE IN PROGRESS

- Kaden approved BOTH received test emails from checkpoint b5f5895c with the
  explicitly listed grammar/format corrections, and authorised deployment. This
  supersedes the prior approval hold; the original source and preview spellings
  above remain historical evidence, not the final approved copy.
- Final shared schedule text: `NYE OPENING TIMES`, `Grounds open at 6pm`,
  `Guests seated at 7pm`, `Show starts at 8pm`, `Countdown to midnight`,
  `Party ends at 2 am`. Final Cape Town inclusions:

  ```text
  A welcome drink with fresh oysters and canapés on arrival. (canapés served between 6 and 7pm)
  Sit-down three-course dinner and 2½-hour show
  Countdown to midnight with bubbly served to see the New Year in.
  DJs until 2am
  ```

- Final Johannesburg inclusions:

  ```text
  A welcome drink with fresh oysters on arrival.
  Sit-down four-course dinner and 2½-hour show
  Countdown to midnight with bubbly served to see the New Year in
  DJs until 2am
  ```

- `PAYMENT AND GRATUITY` uppercased only for these NYE emails; all actual payment
  and gratuity sentences unchanged, including the exact approved "discretional"
  NYE wording. Shared guestDisclosures constants untouched. No invented last-line
  punctuation, new experience inclusion or broader notification wording change.
- Mandatory financial gate 179/179 and affected pre-show/attendance/customer-email/
  communications-integrity cohort 232/232 pass. Tests protect both-venue exact
  corrected HTML/plain text/headings, absent old typos, payment/contractual rules,
  attendance and ticket links, before/on/after/other-year/unknown-venue exclusions,
  unchanged 10 baseline fingerprints, scheduling/recipients/duplicate exclusions.
  Existing NYE payment-section assertion explicitly requires the uppercase heading
  before slicing, preventing a missing-heading false positive. No weakened test.
- Scoped ESLint, TypeScript and full Next 16.3.4 Production build pass. Admin
  bytes unchanged: raw 1,310,457/1,320,000; gzip 319,618/320,000; largest gzip
  167,420/170,000. No dependencies, runtime queries, scheduling or budget change.
- At 21:00 SAST read-only final render check used actual saved Production workflow,
  venue settings and both NYE shows, with synthetic booking details. Original
  Nicky-Anne source cross-reference passes; final HTML is EXACTLY each original
  received approval email after only authorised grammar/heading substitutions.
  This also proves payment paragraphs, welcome, details, attendance/ticket URLs
  and footer unchanged. Settings/configuration equal prior readback; due time
  still 30 December 19:30 SAST. Non-GET Production calls and SMTP prohibited by
  verifier. Evidence: `local-evidence/nye-final-render-verification.json` and
  final rendered HTML, affected/lint/build logs. No new test/customer email.
- Remote main verified 9a7941d6; pre-release live alias READY
  dpl_4tbq8eEUvPkzNQoRDT7UgZQhYyv4. Release only approved NYE renderer/tests
  and task records through existing Git-triggered Production workflow. No
  immediate workflow run, campaign, config write, website, PayFast or isolated
  environment modification. Final release/verification evidence follows.

## 30 December 2026 | Transferred bookings and NYE

- Existing NYE implementation released 22 Dec as ecb303db (READY
  dpl_CKa6UqcVWPP3u7YBzHq2kGQKGfKM); included in main 19debe6e.
  Codex thread 019e222d-b566-72b1-be1e-95d40a0b791b, "Update booking availability",
  user instructions (SAST, line wrapping normalised):
  - 22 Dec 20:14:43, ZINGARA — NYE PRE-SHOW NOTIFICATION,
    01a29ef6-7d12-74a0-b5b9-dfeeb96d1fa0: "Do not create a separate notification campaign, change the existing sending schedule or modify other communications."
  - 22 Dec 20:56:15, continuation from b5f5895c,
    01a29f1c-8445-7cb2-919e-fd79e291a087: "No additional test emails or immediate customer emails. The existing scheduled notification process must remain."
  - No later instruction found authorising immediate customer dispatch. The
    21 Dec content instructions and two internal previews are not a guest send.
- ZNG-DZGX97 (8 fully paid guests) had a 5 Dec 19:46:03.589 SAST reminder,
  expired link and confirmed response for 6 Dec. Transfers via NYE and 9 Jan
  returned it to Johannesburg NYE. Booking-only workflow exclusion, one-time
  duplicate lookup and database claim prevented a new invitation (183/184).
  Booking-only link storage also allowed stale performance context.
- Scope reminder exclusion, lookup, concurrent claim, link reuse and response
  to booking + show. Retain sent/sending/suppressed protection; failed claims
  remain retryable. Preserve non-reminder behaviour and review safeguards.
  Recheck current booking/show/customer/payment before handoff. Attendance
  page uses the same NYE 20:00 start as the email; dispatch still follows
  existing 19:30 SAST clock on 30 Dec (15-minute cron, 20-minute window).
- Migration 20261230103000: bind historical links to original reminder
  evidence, not the destination. Preflight 4,170 links: 4,128 sent, 41
  sending, one expired without matching claim, no unbound live links.
  No token rewrite, booking reset or communication deletion. New responses
  compare per-link version under lock; preserve earlier history. A prior
  booking-level attendance answer is not evidence of a new reply.
- Isolated SQL regression scripts/verify-transfer-reminders-sql.cjs passed:
  old restriction reproduced, new show allowed, repeated claims blocked,
  cross-show replay refused, fresh Yes counted once, changed reply audited,
  service-only access. 96 targeted workflow, email, preferences, attendance
  and review checks passed. Scoped lint, build gates and existing budgets:
  1,310,521 raw / 319,953 gzip / 167,481 largest gzip bytes. Both NYE
  HTML renders identical to approved references with synthetic details.
- 12:15:50 SAST Production read: confirmed CT 90/371 guests, JHB 94/410,
  184 distinct email addresses, 51 cancelled and 4 pending excluded.
  Network-disabled candidate dry run using these groups and saved config:
  19:29 zero; 19:30 all 184; 19:45 with a simulated NYE send for the
  transferred booking 183. No dispatch, claim or token generated in Production.
- Release order: transaction with short lock timeout, application, live
  schema and eligibility readback. If release fails, repair forward; do not
  restore a booking-only constraint over multi-show history. Confirm actual
  outcomes from Communications after the scheduled run, not from eligibility.
  Provider submission does not prove inbox delivery.
