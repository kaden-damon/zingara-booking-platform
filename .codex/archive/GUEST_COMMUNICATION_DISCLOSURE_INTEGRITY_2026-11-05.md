# Guest Communication & Disclosure Integrity

## 7 December 2026 - Verbatim Standard Payment And Gratuity Correction

Authority: current explicit Kaden instruction reproduces Nicky-Anne's exact
heading and two paragraphs, now retained verbatim in AGENTS.md and shared
`standardPaymentAndGratuity`. Ordinary Standard disclosures show both conditional
paragraphs, including before payment; neither asserts that an unpaid guest paid.
Corporate/COMP/Buyout, recorded separately agreed arrangements and historical
prepaid gratuity retain their booking-specific disclosures. Uncertain imports
without a gratuity policy are conservatively excluded from Standard wording.
No financial calculations, payment obligations or historical data are changed.

### Verified Change Chronology And Authority Boundary

- Nicky-Anne's 2 November 15:34:57 SAST email, "Ticket prices wording", explicitly
  requested a R550 deposit and balance plus dinner/drinks gratuity on the night.
  It is related approved copy, not the exact two If-paragraphs quoted today.
- `368a13f606a5fe949bc2973e5138cdd3eaaf868d`, 5 November 21:44:39 SAST,
  "refine pre-show reminder email": replaced the old editable reminder's six-plus
  gratuity note with generated Payment & Gratuity details. Used shortened deposit
  and full-payment variants mentioning dinner and drinks. Exact approved sentences
  were not used. Relevant task was pre-show presentation/attendance refinement;
  available Git/archive records do not reproduce its full original instruction.
- `6a9515bf231b8b590a9b232b53e182e34f260a06`, 22:26:39 SAST,
  "align guest booking disclosures": replaced those variants with shared copy and
  spread it across checkout, confirmation/payment messages, payment links and Find
  My Booking. Archive explicitly says current six-plus gratuity was collected
  online, so on-night/discretionary copy conflicted with the then-current charging
  implementation. This explains the recorded engineering rationale; it does not
  establish explicit approval to substitute Nicky-Anne's words.
- `70447e550c08929758de2838eff5fdfbfc4d9062`, 23:05:12 SAST,
  "transition online gratuity to venue": new public pricing changed to pay-at-venue
  and the renderer introduced "Applicable gratuity and additional drinks are
  payable at the venue." Transition archive records activation 23:10:59 SAST and
  an internal update email, not an explicit approval of that precise paraphrase.
- Kaden's 5 November 22:57 email reported journey alignment complete. Nicky-Anne's
  6 November replies approved/refined venue inclusions; they are not explicit
  approval of gratuity substitutions. Original Codex development instructions are
  not preserved verbatim in the inspected repository records: do not infer them
  or treat commit authorship as proof of commercial approval.
- Git exact-string history and current saved Production templates yielded no
  evidence that today's exact two sentences were ever implemented then removed.
  The confirmed earlier implementation was the shorter 368a13f version.
- Actual received 4 December CT/JHB test reminders and live 7 December Admin preview
  both showed the generic sentence, confirming real rendering, not just defaults.
  Nicky-Anne replied "looks fine" to the JHB Christmas preview at 11:15:39 on
  7 December, then reiterated exact gratuity wording on the CT thread at 11:20:45.
  This is evidence of inconsistent review feedback, not permission to override her
  latest explicit wording. Hannah's 28 November email independently reports guest
  confusion about the confirmation's balance-payment instructions.

### Verification Gap And Correction

Old tests matched generic phrases/section presence, pricing evidence and successful
rendering; they did not compare approved sentences verbatim or prove management
approval. Original live evidence was HTTP availability and Corporate content, with
no authenticated Admin preview at that release. That explains the coverage gap,
not any unrecorded individual's intent. New exact-copy assertions and actual branded
HTML/plain-text fixtures cover both venues and deposit/full payments, prepaid
gratuity, special arrangements, terms and unchanged reminder schedules/claims.

### Release And Actual Verification

- Final Main/live application: `5cf5fbb253a45265d81874517db7cb2a57aa1102`.
  Vercel `dpl_3ut8FD1XP5LRGWdREpAvSy5zQ1AY`, READY; live alias
  `book.zingara.co.za` confirmed. Initial6441784/dpl_2F6WdpN5HbQstdr8EfNa1XDNguaT
  also passed but was superseded by the final applicability refinement: an agreed
  price is not itself a distinct payment arrangement. No financial rule changed.
- 34 targeted checks passed, including actual branded confirmation/reminder HTML
  and plain text, exact copy, both venues/payment states, old gratuity, imported
  uncertainty, Corporate/COMP/Buyout, contractual arrangements and policy text.
  Affected22 checks rerun/pass after refinement; unaffected evidence reused.
- Webpack Production build and TypeScript passed. Local Turbopack encountered the
  known port restriction; Vercel's normal Turbopack Production build passed the
  actual unchanged budgets: raw1,313,076/1,320,000; gzip319,781/320,000;
  largest169,669/170,000. No extra API requests/dependencies or budget increases.
  Scoped lint passes. Existing Find My Booking effect lint error and payment-link
  internal-navigation warning remain in untouched code,not introduced here.
- Authenticated Production Communications -> Guest Emails -> Preview Email shows
  exact heading and both paragraphs in the branded pre-show sample. Actual live
  booking/payment terms contain both paragraphs and prepaid/contractual exclusions.
  Corporate public terms remain quote-specific. Public booking,Find My Booking,
  Corporate and both terms pages return200. Real payment links were not exercised
  because GET can expire records; no checkout/customer save or payment was created
  merely to verify wording. Those result screens use the tested shared component;
  they are not claimed independently end-to-end verified in Production.
- Eight synthetic branded variants: confirmation and pre-show reminder,deposit
  and fully paid,at CT and JHB. Each addressed to kaden@kaden.co.za,
  nicky-annedebeer@zingara.co.za and fatima@zingara.co.za. Existing Production
  saved templates/venue settings, final released renderers, SMTP and duplicate
  claims reused; no actual booking/customer/show IDs or valid admission tickets.
  Eight Communications rows and eight delivery claims read back sent,one attempt
  per variant. No schedule/eligibility changes or historical resends.
- All eight arrived in Kaden's mailbox7December12:16:12-12:16:27 SAST. Fetched
  received bodies contain both paragraphs verbatim after transport line wrapping;
  actual From and Sender bookings@zingara.co.za, display name Zingara Bookings.
  Nicky-Anne/Fatima mailbox receipt is not independently established. Sent status
  means the existing transport accepted the send,not proof of each inbox delivery.
- Private evidence: `local-evidence/gratuity-wording-release.json`, build log,
  deliveries/delivery-verification JSON and eight synthetic HTML renders. These
  private QA artifacts are not committed. Main contains governance, root-cause
  chronology and exact-copy protection. Post-release Markdown closeout committed
  locally for next authorised release per README,no redundant deployment.
- No booking/payment/pricing/financial records,migrations,sender settings,PayFast
  credentials or Frontend2 changed. Unrelated uncommitted records preserved.

## 11 November 2026 - Seating Preview Venue Copy Correction

- Updated the shared venue disclosure source to Nicky-Anne's approved copy.
  Cape Town now includes welcome drink and canapés on arrival, while
  Johannesburg includes a welcome drink on arrival; both retain the approved
  3-course/4-course dinner and 2½-hour performance wording.
- Corrected seat-count grammar through one shared formatter used by both the
  Seating Preview and selected-seating summary: `1 Seat Available`, with
  `Seats Available` retained for zero and plural counts.
- Focused tests passed 9/9. TypeScript, focused ESLint, whitespace checks and
  the Production Next.js build passed. The unchanged Admin bundle remained
  within its established budget (1,295,676 raw bytes; 313,829 gzip bytes;
  largest chunk 167,299 bytes).
- Live Production verification covered all four seating zones in both venues
  on desktop. Cape Town and Johannesburg popups were also visually verified
  at an actual 390 x 844 responsive viewport with no clipping or overflow.
- Application and Production commit:
  `fa37e792b9d94b237df355ea4c9a1a12eaffc732`. Deployment:
  `6jXsxwxmYNSSJkAepATPLgyDRnBo`, READY.
- No API request, polling, state, effect, dependency or background work was
  added. Business-data delta: none.

## 6 November 2026 - Seating Preview Follow-up

- Every public Seating Preview now renders the approved venue-specific ticket
  inclusion sentence immediately beneath the seating-zone title through the
  shared popup path.
- Cape Town uses the approved 3-course sentence and Johannesburg the approved
  4-course sentence. The existing guest-disclosure module remains the single
  venue resolver; no availability, price or booking rule was duplicated.
- Focused disclosure tests passed 4/4. TypeScript, focused disclosure lint,
  whitespace checks and the Production Next.js build passed. The public
  booking page's existing full-file lint findings remain in untouched effect
  code and were not broadened by this change.
- Production was inspected for Johannesburg and Cape Town. Both sentences
  appeared directly below Golden Circle, and the shared renderer applies the
  same placement to every zone. Desktop and 390 x 844 mobile layouts remained
  readable and contained, with existing pricing, availability, descriptions
  and actions unchanged.
- Local commit: `63e2abf`. Production commit:
  `7e041ca0be429722ce9d4998e1d3aa467af7e7f9`. Deployment:
  `7uJzSR8vQQ6J5818DCpVDqMMcwKH`, READY.
- No API request, polling, dependency or background work was added. Business-
  data delta: none.

### 6 November 2026 - Seating Preview Recommendation Spacing

- Corrected the shared recommendation renderer so show times always retain a
  space before `for`, for example `18:00 for Golden Circle.`
- The defect was caused by adjacent JSX text and expression nodes relying on
  source-line whitespace that React did not preserve. A shared, tested
  formatter now assembles the complete sentence for every zone and venue.
- Regression tests passed 5/5. TypeScript, focused lint, whitespace checks and
  the Production Next.js build passed.
- Authenticated Production verification confirmed the corrected Johannesburg
  sentence on desktop and Cape Town at 390 x 844, including Golden Circle and
  Middle Ring previews.
- Local application commit: `abfe6a4`. Production commit:
  `ea43f01221d07318d5e3127633ea8690b49026f0`. Deployment:
  `9yzMsHPQ2MmqUZ9tTmsMGBoip3kY`, READY.
- No API request, state, effect, dependency or background work was added.
  Business-data delta: none.

### 6 November 2026 - Seating Preview Close Button Layout

- Corrected the shared preview header's responsive layout so the title wraps
  independently and cannot shrink or displace CLOSE.
- CLOSE now uses explicit inline-flex centring, balanced padding, a stable
  minimum height and additional modal-edge clearance.
- Focused tests passed 5/5. TypeScript, whitespace checks and the Production
  Next.js build passed.
- Live Production inspection confirmed Golden Circle and the longer Royal
  Balcony title remain clear of the centred button on desktop and at 390 x
  844, with no clipping, overflow or collision.
- Local application commit: `b2f1005`. Production commit:
  `0030c0af10a9000532081f655027eca5fbc4eca6`. Deployment:
  `6Tx2FPwovA9Wvk7PxnM3HxE93q3L`, READY.
- CSS-only change; no new request, state, effect, dependency or runtime work.
  Business-data delta: none.

---

STATUS: COMPLETE - DEPLOYED AND VERIFIED IN PRODUCTION

DATE: 5 NOVEMBER 2026

## Scope And Baseline

The completed Pre-Show Reminder release was verified before this work began.
Its attendance actions, authoritative venue times, schedule, legal footer and
shared Admin preview/scheduled renderer were preserved.

The audit covered public booking and checkout, payment summaries, reservation
and payment confirmations, Pre-Show Reminders, Find My Booking, digital
tickets, ticket PDFs, Apple Wallet and Corporate communications.

## Touchpoint Findings And Corrections

| Touchpoint | Existing behaviour | Confirmed correction |
| --- | --- | --- |
| Public booking and checkout | Totals correctly itemised the 12.5% service fee, but explanatory copy said it would be applied to dinner and beverages without distinguishing the already charged amount from venue spend. | Added compact venue inclusions and booking-derived payment/gratuity disclosure before confirmation; removed the conflicting legacy note. |
| Balance-payment link | Showed authoritative amount due and PayFast transaction fee but no inclusions or gratuity context. | Added the shared venue-aware disclosure using persisted balance and `service_fee`. |
| Find My Booking | Correctly showed status, tickets, balance and payment action but lacked the shared inclusions/exclusions context. | Added the same compact disclosure without changing payment actions. |
| Reservation confirmation | Branded ticket email contained booking/ticket details and times, but no venue inclusions/payment disclosure; editable Reservation Confirmed body was not included in the initial branded email. | Added shared inclusions/payment sections and inserted the rendered editable body for the initial confirmation. Ticket resends remain focused and unchanged. |
| Payment confirmation | Correctly recorded the provider transaction breakdown but did not carry the shared venue/payment explanation. | Appended authoritative inclusions and balance/service-fee disclosures while preserving idempotent PayFast communication claims. |
| Pre-Show Reminder | Venue inclusions were correct. Six-plus copy incorrectly said a discretionary 12.5% charge would be billed on the night. | Reused the shared disclosure source. A 12.5% notice now appears only when persisted `service_fee` evidence exists, and identifies the actual calculation basis. |
| Corporate enquiry | Correctly starts at 20 guests. Generic gratuity copy did not explain quote treatment or additional venue spend. | States that applicable 12.5% gratuity is itemised in the quote and that additional drinks/gratuity are payable at the venue unless included in the agreed booking. |
| Digital ticket, ticket PDF and Apple Wallet | Already present authoritative event, venue, timing, seating, status and compact payment information where applicable. No conflicting disclosure was found. | Intentionally unchanged to avoid cluttering entry credentials. |

## Financial Rule Reconciliation

The application calculates the six-plus 12.5% amount on the discounted seating
and add-on subtotal and includes it in the booking total. This is not optional
in the current pricing implementation. The requested word `discretionary`
therefore conflicted with the authoritative calculation and was not repeated in
guest copy. No financial rule was changed; the communication now describes the
persisted calculation accurately.

Deposit bookings show an outstanding-balance notice. Fully paid bookings do
not. Additional drinks and gratuity on drinks remain identified as payable at
the venue. The existing NYE full-payment-only rule and Corporate agreed pricing
remain unchanged.

## Verification

- `node --test --experimental-strip-types` focused suite: 14/14 passed.
- `npx tsc --noEmit`: passed.
- Targeted changed-file ESLint: zero errors; one pre-existing internal
  navigation warning remains in the payment-link client.
- `git diff --check`: passed.
- `npx next build --webpack`: passed with Next.js 16.3.4.
- The default Turbopack build was stopped after its known local compiler stall;
  the clean Webpack build initially required network access for existing Google
  fonts and then passed.
- The existing Admin performance-budget script could not parse the Webpack
  client-reference manifest, matching the prior documented limitation.
- Live public browser verification confirmed the corrected Corporate copy.
  Production Booking and Find My Booking returned HTTP 200.
- The available Production browser session was not authenticated for Admin;
  no claim of live authenticated Admin preview inspection is made. Shared
  renderer tests and the Production build verify the preview path.

## Release

- Application commit: `6a9515bf` (`fix: align guest booking disclosures`).
- Production deployment: `dpl_BVQ9EbmokQkGNqWx9BMFNKNgb9AH`.
- Production URL: `https://book.zingara.co.za`.
- Deployment state: READY.
- Migration: none.
- Business-data delta: zero. No customer/test email was sent; no booking,
  payment, seating, ticket, communication, Wallet or financial record changed.
- Rollback: revert `6a9515bf` and redeploy; no database rollback is needed.

## Genuine Outstanding Item

Authenticated live Admin preview inspection remains outstanding because the
available Production browser session presented the Admin login screen. This is
an evidence limitation only; no functional or build defect was identified.

## 7 December 2026 — Approved Arrival Wording Amendments

Current authorisation: remove performance time from confirmation opening sentences
at both venues; retain detailed schedule. Latest explicit Nicky-Anne approval,
relayed by Kaden during this task, supersedes the original comma wording. Exact
Cape Town inclusion is "A welcome drink and canapés on arrival."; Johannesburg
uses "A welcome drink on arrival." with no canapés or serving times.
Exact added Cape Town schedule row is "Canapés served: 17:30 to 18:30"
between Grounds Open and Guest Seating. Kaden explicitly answered "Cape Town only"
to the venue clarification, then explicitly confirmed both final inclusion lines.
Nicky-Anne's 7 December 12:28 SAST reply concerned the Cape Town test confirmation;
its WhatsApp suggestion is outside this authorised task and is not implemented.

Read-only Production evidence: shared venue_settings guest schedules both venues
17:00/18:30/19:30. Upcoming show groups 7 December–31 January use CT18:00/JHB17:00
operational times independently; no alternate time groups. Existing Phase52 and
52.1 records confirm these are separate concepts. No operational time, show row,
reminder eligibility, due time, capacity, customer or payment record changes.
The fixed canapé window is not guessed/shifted if a future configured schedule
cannot accommodate it; such a changed schedule needs a confirmed service window.

Existing paths extended: experienceTimes.ts/shared schedule rows; YourEvening.tsx
(public booking/checkout, payment links, Find My Booking, live ticket); shared
guestDisclosures.ts inclusion; zingaraDemo.ts email defaults; ticketEmail.ts;
automatedWorkflows.ts reminder rows/template variables; Admin template preview;
ticketPdf.ts fourth Cape Town column; appleWalletPass.ts Cape Town schedule back
field. No new API, query, dependency or schema. No full schedule paragraphs added
to unrelated payment-only terms or messages. Exact gratuity and prepaid/Corporate/
COMP/Buyout exceptions, Christmas copy, sender and all financial rules unchanged.

Two active saved Production bodies contain the obsolete opening-time token:
reservation_confirmed 3ca31c16-508e-4540-9404-3f628fc7d6da and complimentary_booking
bfad4aa4-5c43-4ca4-bcb7-f197517f3bf8. Planned compare-and-set removes ONLY
" at {{time}}" after date; subjects/IDs/status/rest of body preserved. Existing
booking_confirmation opening is already time-free; pending-payment text unchanged.
Never rewrite historical Communications. Preserve before/after evidence privately.

Verification before release:47 targeted tests pass; exact copy/venue/order,
confirmation and reminder rendering, Standard deposit/full/prepaid/contractual
cases, Christmas dates, ticket rendering and existing shared callers. One existing
unrelated public Corporate source assertion expects "use Standard Booking", absent
from unchanged HEAD page; disclose/exclude, not fix out of scope. TypeScript/local
Webpack build pass. Scoped lint zero errors/one existing unused-zone warning.
Both synthetic ticket PDFs rendered and visually inspected;four CT columns and
unchanged three JHB columns readable/no clipping. Four synthetic emails rendered
against live saved settings, staged time-free confirmation body and current saved
reminder configuration, no send yet. Private evidence arrival-copy-*.

Release/live verification and four owner-only test sends remain pending at this
entry. Do not infer delivery or completion from these local checks.

Release guard: ee31e8e/dpl_2xGivtDojTiZqWx48xcXiAxtVaTQ failed unchanged gzip
budget at320133/320000; no promotion or Production template writes/test sends.
The redundant new full schedule in plain template-body preview was removed:
that view retains saved opening/inclusions and the existing actual branded email
preview already renders the complete shared schedule. No budget adjustment,
customer-facing copy loss or unrelated optimisation. Corrected release pending.

### Final Release And Actual Delivery Evidence

- Final application b169627f4ccd562d159ecf25ba02e0e17c7f8afd, READY deployment
  dpl_A1yqW8bBjwNi3H3HVKgAoiJwak8A; book.zingara.co.za resolves to exact deployment.
  raw1313404/1320000,gzip319924/320000,largest169669/170000. No budget change.
  Public booking,Find My Booking,booking/payment terms HTTP200. Gzip headroom76
  bytes remains tight;future tasks must continue preserving the existing budget.
- Both saved confirmation bodies safely updated/read back after READY; existing
  IDs,types,subjects,activation and remaining copy retained. Before/after private
  arrival-copy-templates-*.json. No historical Communications rewritten.
- Actual authenticated Kaden Admin session:Communications -> Guest Emails ->
  Template Management displays saved opening without time. Pre-Show Reminder ->
  Preview Email uses actual Production server renderer and shows Cape Town sample:
  Grounds Open17:00,Canapés served17:30to18:30,Guest Seating18:30,Show Starts19:30;
  exact latest inclusion,gratuity paragraphs,Christmas and bookings@ sender retained.
  That built-in sample is Cape Town even when performance selector shows JHB;
  Johannesburg correctness proven separately by received synthetic email bodies,
  not inferred from the selected performance label. No unrelated preview redesign.
- Four owner-only synthetic tests accepted/logged once;notification key
  approved-arrival-copy-test-20261207. Communications IDs:
  CT confirmation055012f3-0f1a-4aa9-b4dd-f9322920471d;
  CT reminder69cefc6f-00ba-47dd-83ca-4f6fa3eba806;
  JHB confirmation115298cb-270e-4d89-86ce-bb012ab54540;
  JHB reminder10e012b2-e3fb-464e-a399-65d161c5ce57.
  All sent,no real booking/customer/show association,one delivery attempt each.
- Actual Outlook receipt and full bodies verified7December13:05:05–13:05:11SAST.
  To only kaden@kaden.co.za,noCC/BCC;both From and Sender Zingara Bookings
  <bookings@zingara.co.za>. Exact CT/JHB inclusions,CT-only serving row and order,
  time-free confirmation openings,retained detailed schedule and exact gratuity
  paragraphs verified in received messages. Reminder Christmas/hospitals retained.
  Internet message IDs (CTconfirmation,CTreminder,JHBconfirmation,JHBreminder):
  <1e77e34f-4c06-a1a4-b461-6a1afc6a8c96@zingara.co.za>,
  <b832c660-cd11-ebb1-b01b-1b90ccdfd3c8@zingara.co.za>,
  <4d63751e-7e80-8869-ced1-f9900d25980c@zingara.co.za>,
  <4a4af57b-9190-a02e-0007-e84264907260@zingara.co.za>.
- Evidence boundary:shared callers/safe fixtures cover public checkout,payment
  links,Find My Booking and digital ticket;no customer checkout/payment/link or
  valid-ticket interaction performed for QA. Both PDF layouts visually inspected;
  Wallet back-field source checked,not installed on a physical phone. No WhatsApp,
  PayFast,Frontend2,customer communications,financial or scheduling changes.
- Rollback:scoped application commits ee31e8e/b169627 and two saved-body before
  snapshots define the boundary. Do not blindly restore templates over later edits.
  Final documentation retained locally for next authorised release under README's
  no-redundant-deployment rule. Unrelated uncommitted records/evidence preserved.
