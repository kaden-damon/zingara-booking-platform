<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Zingara 2.0 · Mandatory product design acceptance

Functional correctness and visual quality have equal weight for every task.
Before implementation, identify the user's goal, permitted roles, route home,
entry and return paths, primary action, secondary tasks and existing components.
Use the approved gallery, original implementation and Z2 programme for identity.
Vercel Dashboard is the permanent, authoritative benchmark for application
structure, hierarchy, density, proportions, components and interactions. Linear, Stripe
Dashboard, Shopify Admin and Notion are secondary references. For Z2 this
supersedes the legacy control and colour guidance below. Preserve Manrope,
light and dark modes and a distinct guest journey.

- Use the approved iOS originals in `v2/public/brand`. Use HeaderZ in navigation,
  the supplied monochrome variants for contrast and Mark centred between the
  original Cape Town and Johannesburg scenes on sign-in. Preserve their aspect
  ratios, artwork and identity. Never trace, retype, recolour or approximate a Z.
  In the operational rail, align Z, Admin and a solid chimney house in that order.
  Keep Home floating with an accessible name, tooltip and keyboard focus. Use
  bright yellow for the selected glyph, with no tile, fill behind it or border.
  Keep the sign-in Z over a soft radial black scrim with seamless venue and
  form fades. Preserve sign-in readability through phone and tablet rotations.
- Use **Show** and **Shows** throughout the guest and Admin interfaces, including
  controls, accessible names, validation, filters and new correspondence. The
  dashboard heading is **Next Shows**, the guest heading **Step Into Zingara**
  and booking shortcuts **Book**. Retain explicit payment amounts and action
  labels, internal names, stable API keys and historical records.
- Use the exact approved base colours from `v2/lib/palette.ts` and the semantic
  roles in `v2/app/globals.css`. Yellow `#FFD437` is primary and selected,
  green `#00FF66` available and successful, red `#FF0000` sold out and errors,
  amber `#FF9500` limited and warnings, grey `#B0B0B0` unavailable, black
  `#000000` and white `#FFFFFF` for contrast. Use neutral surfaces, visible focus
  and text or shape alongside status colours. No pastel or champagne UI accents.
  Check both themes, calendars, tables, charts, status and interactive states.
- Seating identity is permanent and independent of stock, selection, payment
  and operational state. Golden Circle (`golden-circle`) is `#FFD437`, Middle
  Ring (`middle-ring`) `#00FF66`, Private Booths (`royal-booths`) `#FF0000` and
  Royal Balcony (`royal-balcony`) `#FF9500`. Use the shared `data-zone` mapping
  for diagrams, chairs, legends, pickers and records. Keep text labels and
  separate state cues. Carry these same IDs and colours into future 3D work.
  Never infer capacity, table state, availability or payment from zone colour.
- Show calendar links retain rounded cells and straight, square-ended
  availability strips. Separate a selected yellow cell from its strip by
  1 CSS pixel of black. Check all four availability states in both themes.
- The guest banner says “Your privacy matters” and “We use essential cookies
  for secure bookings and optional cookies to improve your experience.” Offer
  only “Accept all” and “Essential only”. Keep provider details in the full
  disclosures and retain accessible preferences and withdrawal. Optional
  tracking requires current, explicit consent for its category.

- Use the shared operational tokens and primitives, including nested, expanded
  and modal states. Desktop targets in CSS pixels are 13–14 body/navigation,
  20–24 page headings, 14–16 section headings, 12–13 labels and supporting
  text, 14–16 icons, 32–36 controls, 40–48 typical rows, 6–8 corners and
  12–20 panel padding. Keep multi-line content readable. No zoom or global
  scaling. Use restrained borders, compact menus, labelled switches and
  checkboxes, real contextual drawer tabs with keyboard focus, categorised
  settings and collapsible mobile filters where useful. Preserve touch targets.
- Give every feature a workspace and a route home in `v2/app/navigation.ts`.
  Use the shared persistent icon-led left sidebar on desktop and the same tree
  in the mobile navigation drawer. Use chevrons, sliding levels and an explicit
  return control for deeper groups. Keep the header to context, utilities and
  the Settings cog. Reserve horizontal tabs for views of one task or record.
  Derive the current entry and breadcrumb from the URL, including nested
  routes, query modes and fragments. Use the same permitted destinations for
  ⌘K / Ctrl K. Keep authorised actions reachable on touch and by keyboard.
  Reuse notification inboxes, preferences and read state. Check server grants
  independently for every action, projection and link target.
- Reuse shared tokens, fields, icons, accessible tooltips and interaction
  patterns. Give settings a category. Group secondary tasks in context through
  menus, tabs, staged forms, disclosures or right-hand panels as appropriate.
  Keep important facts and the primary next step easy to find. Never append a
  control to an unrelated page, duplicate a workflow or create a row of competing
  buttons to accommodate a new feature.
- Check alignment, content width, field labels, chevrons, focus and return
  behaviour, pagination, active filters, status, validation, empty and failure
  states. Keep dates, quantities and monetary amounts readable and aligned.
  Contain genuine wide tables locally. Prevent page overflow, clipping, hidden
  actions and layout shifts. Honour reduced motion, colour contrast, zoom and
  assistive technology. Keep permissions, financial precision, history, integrity,
  concurrency and performance budgets intact.
- Size each workspace for its content. Choose shared compact, medium or wide
  bounds and adapt grids to usable width after the sidebar. Preserve the guest
  booking journey and existing iconography. Avoid stretching a simple editor
  across the viewport. Keep secondary record work in contextual right drawers.
- Plan for growth. Fit related settings into a responsive grid of compact,
  consistently sized modules with subtle borders, rounded corners, purposeful
  icons, concise titles and aligned status. Show the decision-making facts
  first. Reuse `settings/module.tsx` and `settings/editor.tsx` for contextual
  right-hand editing, including previews, validation and save feedback.
  Check iPad widths between breakpoints as well as desktop and iPhone widths.
  Avoid fixed squares, stretched fields, oversized cards, duplicate headings,
  excessive empty space, stacked full-width accordions and long setup pages.
- Choose the layout for the task. Use aligned, compact rows for comparison,
  history, finance and operational work. Centre badges vertically, show units
  and time zones, and keep technical evidence reachable from readable labels.
  Preserve grouped controls where they share validation or one confirmation.
  Focus the destination heading for category fragments. Preserve visible
  keyboard focus, Escape and return to the opener. No content-sized outlines
  after pointer or touch navigation. Never suppress focus styling globally.
- Verify every added or affected destination and control from its intended entry
  point through completion, cancellation and return. Check direct links, reload,
  browser Back and Forward, keyboard focus, grants and the empty or denied case.
  Use isolated fixtures for writes. A missing action, misleading active state,
  dead link, loop or unreachable workflow blocks acceptance.
- Render the changed journey and its affected neighbours in an isolated browser
  with realistic fixtures. Cover relevant roles, desktop, laptop, tablet and
  phone, both themes, populated, empty, expanded and interactive states. Verify
  keyboard, touch targets and focus. Correct visible defects and retain concise
  evidence with functional results in the existing Markdown records. Reuse
  evidence and scope checks to the change. Record unverified cases explicitly.
  A passing build or correct business logic alone cannot close a feature.

# Mandatory Zingara Development Doctrine

These rules apply to every task, session and model, subject to higher-priority
instructions. Detailed authority/source map and unresolved evidence are in
`.codex/archive/DEVELOPMENT_BASELINE_RECONCILIATION_2026-10-30.md` (24 November
superseding baseline). Read `.codex/README.md` and `.codex/CURRENT_TASK.md` first.

1. Recover relevant records, current code/configuration, Git state and release
   evidence after every session/model change. Never rely on model memory alone.
   Check later amendments to archives, not just their first STATUS heading.
2. Locate the existing control, component, API, calculation and workflow BEFORE
   coding; record the path and actual gap. Restore, reuse or extend first. Never
   duplicate functionality. New workflows/controls need demonstrated necessity
   AND explicit approval; client checks never replace server validation.
3. Never invent business rules, prices, capacities, limits, defaults, identities
   or permissions. Trace them to approval/configuration/verified behaviour. Expose
   contradictions and resolve relevant uncertainty before implementation.
4. Identify dependencies and affected workflows. Never remove, hide, disable or
   replace existing functionality without explicit authority. For regressions,
   compare the previous working implementation; preserve unrelated behaviour.
5. Treat Production as a live commercial system. Protect bookings, payments,
   customer data, seating, tickets, communications and immutable audit evidence.
   No speculative live-data fixes. A GET may have side effects: inspect it first.
6. Preserve authoritative financial evidence and booking-specific historical
   pricing. Never invent components, force balances, duplicate transactions or
   apply new rules retrospectively. Real financial/historical/data changes need
   their separate applicable authority, not merely code-release approval.
7. Reuse Zingara's gold/black components, typography, spacing and responsive
   patterns: pill buttons/search/dropdowns, branded calendars, circular gold
   customer/export checkboxes, accessible focus and hover/pressed/loading states.
   Keep wording short and plain. No generic substitutes, redundant paragraphs or
   duplicate components. Reuse existing walkthrough popups when relevant.
8. Preserve query, pagination, cache, polling and bundle budgets. Avoid unnecessary
   requests, dependencies, rendering and processing. Never raise a budget merely
   to pass inefficient code; consider impact on unrelated Admin workspaces.
9. Make the smallest safe change; no unrelated refactoring, new architecture,
   unnecessary migrations or complexity. Preserve uncommitted work/checkpoints.
10. Verify the requested operational outcome, including relevant authenticated
    visibility, server permissions, retained controls, financial calculations,
    navigation, mobile/desktop usability and performance. Use safe fixtures for
    consequential actions. Disclose missing evidence; assets/builds alone do not
    prove a workflow works for its intended staff.
11. Reuse completed investigations and tests; run essential targeted checks only.
    Avoid repeated exploratory browser sessions, temporary scripts and duplicate
    verification. Efficiency never permits weakening integrity or safeguards.
12. For authorised application releases: investigate -> implement -> verify ->
    commit -> push -> deploy -> verify actual Production -> report. Confirm the
    live alias, commit and READY deployment. Do not include unrelated changes.
    Documentation-only tasks must not trigger an unnecessary deployment; follow
    the README's local-commit/next-authorised-release exception.
13. Maintain the existing Markdown structure with dated decisions, supersession,
    source paths, release evidence, limitations and outstanding owners/actions.
    No competing knowledge system. Future tasks recover relevant context through
    the baseline map instead of repeating this entire reconciliation.
14. Completion means the requested outcome is achieved and appropriately verified.
    Better wording is not a fix for a blocked workflow. Do not mark unknown or
    historically unresolved cases resolved merely because code was deployed.
15. All staff-facing bug resolution notes MUST be extremely short and simple:
    no more than TWO short sentences in plain, everyday English confirming the
    fix and any next action. No technical explanations, root causes, test results,
    commit references or deployment details. Keep those in internal Markdown.
    After verifying a reported fix, use the same authenticated issue-completion
    workflow as Admin (verified resolution and genuine timestamps), including for
    Codex-driven resolutions. Verify the reporter's notification delivery or
    recorded preference suppression in Communications and the existing staff email
    delivery log. Permanently CC kaden@kaden.co.za on resolution emails unless he
    is already the To recipient; record the CC in both delivery and Communications
    logs. Never claim inbox receipt from SMTP acceptance alone. No historical
    reporter-notification backfill or blind retry after uncertain email delivery.
    Explicitly authorised owner-only historical copies use separate duplicate-
    protected delivery records and never change original resolution timestamps.

Frontend 2.0 / Phase 50.9 remains strictly isolated: do not modify, merge, deploy
or connect it to live services without explicit approval. Staff two-factor
authentication is deferred and is not authorised by this governance exercise.

Customer-facing email From must be bookings@zingara.co.za with the existing
approved Zingara display name. SMTP authentication identity is separate and must
never become the visible From/Sender or an unintended Reply-To. Preserve intentional
staff Reply-To and internal notification routes. Verify delivered headers where
available;never infer historical sender or inbox delivery from sent status alone.

## Approved Prospective Standard Payment Policy (16 December 2026)

The explicit 16 December approval of Nicky-Anne's 10 December amendments
supersedes the following 7 December Standard paragraphs for applicable current
communications. Reuse the exact state-aware constants in
`src/lib/guestDisclosures.ts`, including "discretional" and punctuation:

- Online: A deposit of R550 per guest is required to secure your booking. The remaining ticket balance, plus additional drinks and a discretional gratuity on dinner and drinks, is payable on the night
- Upfront request: Should you wish to settle your booking in full upfront, please contact our Box Office directly.
- Deposit paid: Your deposit of R550 per person secures your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.
- Fully paid: Your tickets are paid in full. Additional drinks and a discretional gratuity on dinner and drinks are payable on the night.
- Prepaid dinner gratuity: Your booking includes prepaid dinner gratuity, which is not payable again. Additional drinks and a discretional gratuity on drinks are payable on the night.
- New Year's Eve: additional drinks plus a discretional gratuity on dinner and drinks is payable on the night

Existing verified platform Box Office contact: boxoffice@zingara.co.za,
021 891 0448. New public Standard bookings explicitly opt into
`publicPaymentPolicy: deposit-only-v1`; public checkout/recovery collects only
the remaining R550-per-guest deposit. Both 31 December 2026 performances retain
full-payment-only. Existing unmarked bookings, agreements, payment options,
issued links and genuine in-flight provider payments remain grandfathered.
Never infer policy cutover from dates or rewrite existing customer finances.

Staff full/balance link rules remain unchanged pending Fatima's confirmation
of full-payment links after gratuity agreement and on-night balance links.
Preserve additional-guest deposit links. Nicky-Anne's "existing bookings will
need confirmation day before changed please." remains an OPEN process
clarification, not authority for retrospective amendments or email backfill.
Optional guest gratuity acceptance uses the existing authorised financial editor,
atomic SQL and Timeline; bind it to saved gratuity/total, actual actor and time.
No automatic charge, new rate, mandatory acceptance or approval step. Retain
Corporate/group thresholds, signed/accepted contractual terms and workflows.

Exact HTML/plain-text tests must distinguish unpaid, deposited, fully paid,
prepaid and unsettled historical gratuity, NYE and Corporate exclusions. Never
describe unknown historical deposits as R550 or prepaid gratuity as due again.
Add-on suggestions reuse the loaded catalogue/current booking without queries;
case/spacing/hyphen equivalents require existing selection. No arbitrary item
count cap or fuzzy merging of dietary meals, delivery or financial charges.
Preserve historical names, notes, quantities, prices and legitimate custom items.

## Earlier Standard Payment Disclosure (7 December 2026; Superseded Above)

Reuse `standardPaymentAndGratuity` in `src/lib/guestDisclosures.ts` verbatim across
Standard booking/checkout, confirmations, payment links, Find My Booking,
pre-show reminders and applicable booking/payment terms at both venues:

Payment and gratuity:

If you have paid a deposit to secure your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.

If you have paid in full upfront, additional drinks and gratuity on dinner and drinks is payable on the night.

No paraphrasing, shortening, removal or substitution without Kaden's explicit
approval. Presentation brevity never overrides this approved copy. Retain exact
copy regression tests and verify rendered HTML/plain text, not only defaults or
template presence. Historical prepaid gratuity must never be charged/described as
due again. Corporate, COMP, Buyout and separately agreed payment arrangements
retain their specific terms. This disclosure changes no calculation or payment rule.

## Approved Guest Arrival Copy (7 December 2026)

Remove the performance time only from confirmation opening sentences; retain the
detailed guest schedule and operational show/reminder times. Cape Town ONLY uses
the exact inclusion "A welcome drink and canapés on arrival." and the schedule row
"Canapés served: 17:30 to 18:30", between Grounds Open and Guest Seating.
Kaden relayed Nicky-Anne's final explicit approval: Johannesburg uses exactly
"A welcome drink on arrival." with no canapés or serving time. This supersedes
the earlier comma wording. Shared venue configuration gives both venues Grounds Open
17:00, Guest Seating 18:30 and Show Starts 19:30, independently of operational
show times. Do not invent shifted canapé times if a later schedule conflicts.
Apply approved copy through shared customer content, saved templates, previews,
emails and ticket schedules; no WhatsApp changes. Preserve exact Standard gratuity
wording, prepaid/contractual exclusions, Christmas campaign and sender policy.
Future changes, including paraphrasing, require explicit approval.

## Box Office Operational Authority (26 November 2026)

Fatima, Lisa, Michael, Vanessa, Sharon, Rasmus, Hannah, Nosi, Nomza and Tao are
authorised for full booking operations and commercial adjustments at all venues.
Resolve existing active identities, not names alone; never create duplicate
accounts or extend this authority to unrelated staff. Verified identity bindings
and coverage are recorded in the current operational-authority task archive.
On 3 December Kaden confirmed Nomza is Nomveliso Ndandani: bind her existing
active profile `f9cdfe03-ccb8-4c19-9ce8-5f6d52407f60`, not a name match. Tao Marshall's
existing account `2e182e3f-0e4d-4843-89ff-fe2539d05c96` was also verified and approved
on 3 December. All ten bindings are recorded; Nosi's existing binding is retained.
Existing roles remain. Approved booking operations must honour these bindings
alongside booking-management access in both API and atomic SQL, without granting
role-wide accounting, refund or permanent-capacity permissions.

Latest approval supersedes warn/allow/reason requirements: named authorised staff
make the change and save directly. No commercial warning acknowledgement, extra
confirmation, mandatory reason or additional approval. Automatically audit actual
staff identity, time, original/revised values and financial consequences through
the existing Timeline. Do not invent a personal reason or hide original evidence.

This applies across ALL existing Box Office workflows, not an exhaustive example
list. Preserve existing refund authority, restricted accounting approvals,
Kaden/Fatima permanent seating/capacity controls, public booking rules and genuine
security/data-integrity guards. Commercial safeguards must offer a safe operational
path rather than an Accounts/developer-only blocker. Preserve true payment evidence,
accurate components, locks, conflicting-assignment protection and duplicate prevention;
never automatically split guests or invent additional public seats. Verify complete
authenticated saves/reopens with safe fixtures, not visibility/builds alone.

Recover approved financial components from linked structured conversion/invoice
evidence before asking for historical amounts. Named staff must not reconstruct
historical invoices merely to reduce attendance. If itemisation is genuinely
unavailable, reuse the attendance amendment with all existing financial amounts
unchanged; never guess refund, forfeiture or bar-credit components. Test converted
bookings in their original saved state, without first normalising their finances.

For booking/payment/seating/cancellation changes, maintain the operational action
matrix in the existing authority archive: booking/payment states, remaining valid
guards, actual completion and evidence. Exercise authenticated save/reopen through
the existing component, API and atomic database workflow with original-state safe
fixtures. Cover affected native/imported/converted, COMP/Buyout/multi-zone and both
venues; reuse unaffected evidence. A calculation test, visible control, successful
build or normalised fixture is not operational proof. Mark gaps unverified rather
than complete. Independent payment recording must not depend on price itemisation;
known components recalculate, genuinely unavailable components preserve money.

Record genuine receipts through the existing evidence-backed payment workflow,
independently of historical pricing reconciliation. A pricing-component mismatch
must not block receipt recording or prompt fabricated components or payments.

Authorised agreed-price reductions may leave genuine payments above the revised
price. Preserve receipts and recorded paid amounts,show zero due and clearly
identify the excess as unallocated. Never automatically refund,forfeit or move it
to the bar. Use the existing component editor,server-side identity/revision checks
and Timeline;no mandatory reason,acknowledgement or extra commercial approval.

Correcting an erroneous manual payment entry is not a refund. Named Box Office
staff may use the existing financial editor to correct it directly, with an atomic
receipt/booking update and original evidence plus before/after audit retained.
Provider and imported payment evidence, actual refund permissions and accounting
approvals remain protected. Never invent a payment, refund, credit or forfeiture.

Keep recording additional receipts distinct from correcting a recorded paid total.
Imported corrections replace the authoritative aggregate; never add the corrected
total to the old import. Retain original source evidence and receipts with an audit
of the replacement, and preserve provider/legacy payment floors and refund controls.

## Booking Authority Regression Coverage (9 December 2026)

Authority verification must inspect the installed SQL definitions, grants, CHECK
constraints, deferred seating guards and relevant triggers, not migrations alone.
Temporary CREATE TABLE AS fixtures do not copy these guards: restore them explicitly
and list any omissions. Test the ten verified bindings with booking-management-only
permissions as well as current roles; Super Admin access can mask a role-only gate.
Use original saved components, add-ons and payment policy without normalising them.
Financial reporting must cover both current operationalFinancialAgreement and
valueAllocation branches. Explicit drinks gratuity (including zero) must never
be inferred again, deducted from separately saved show gratuity or added to ticket
revenue. Validate current components against the total; retain later cancellation
allocations and legacy combined-gratuity semantics when separate evidence is absent.
Verify follow-on sequences after an agreed edit: guest changes, add-ons, genuine
receipt recording, reopening and operational summaries. Preserve excess receipts
as unallocated; never silently reserve that excess as a refund or bar credit.
Failure diagnostics must identify actor, booking, action, correlation ID and safe
error code through existing append-only audit infrastructure. Do not record entire
financial payloads or credentials. A later save or editor lock is not proof that
the same failed amendment succeeded; disclose missing payloads and retention gaps.

## Mandatory Financial Release Consistency (9 December 2026)

Guest-count changes must preserve the evidenced agreed ticket unit price. A
separately collected provider transaction fee is not an embedded booking charge:
reconcile native provenance against the saved ticket obligation before deducting
it. Verify reductions followed by increases, including explicit zero remaining
gratuity, against both retained allocations and stored booking columns. Do not
overwrite subsequent authorised commercial amendments to repair an older error.
For seating changes, exercise adopted and hybrid allocation against the same
approved minima, existing merged units, existing temporary units and no-fit cases;
keep the70%cutoff, never split or create capacity automatically, and preserve
manual arrangements. Table Plans retain physical rows and identify merged units.
Known ticket obligations do not become unknown when only part of a booking is
paid. Keep saved sales components, whole-booking balances and receipt allocations
distinct; never mark unsettled gratuity as paid to make a report reconcile.

Every financial release must pass `npm run verify:financial` locally and in the
Production build. Extend this existing suite for each changed financial path:
compare saved components with actual screen/API/report/export readers, including
follow-on amendments, separate/zero drinks gratuity, legacy contracts, discounts,
cancellations, excess receipts and manual corrections. Totals alone are not proof.
Use validated current operational agreements and later cancellation allocations
with established precedence; never substitute inferred components for explicit zero.
Preserve genuine receipts and issued accounting snapshots. New draft preparation
must share saved components without silently rewriting external or issued records.
Record cohort coverage, before/after values, responsible evidence owner (not blame),
unknown distribution/ledger evidence and runtime verification limitations. Do not
declare loss, VAT liability or staff receipt of money from a reporting delta alone.
No runtime audit queries or background checks are added by this release condition.
Keep existing bundle limits; measure local and cloud output and record headroom.
Local/cloud environment-dependent output can differ: a marginal local pass does
not establish a cloud pass. Verify the exact READY deployment and live alias.

Attendance-only `preserveFinancials` safeguards must never hide the authorised
manual financial component editor. Preserve reviewed Corporate conversion ticket,
gratuity and additional components in the saved booking, not only in source notes.
Free-text operational notes are not automatic financial instructions; apply only
evidence-backed, authorised corrections through the existing audited workflow.

## Self-Service Financial Document Approval Hold (8 December 2026)

The new self-service invoice/receipt feature is temporarily disabled pending
departmental approval. Keep bookingFinancialDocumentsEnabled false in
src/lib/bookingFinancialDocumentFeature.ts until explicit reactivation authority
from Kaden. The hold covers customer/Admin actions, generation, email, direct
API access and historical retrieval links. Preserve issued documents, numbering,
financial records, existing Quotes & Invoices and all Xero functionality.

## Booking Verification And Scam Reports (25 December 2026)

Public activation is NOT approved. Both public verification and scam intake must
remain server-disabled by default. Kaden's superseding checkpoint c11ac3b
instruction waives the 12-hour minimum ONLY for the private management preview.
All other release gates remain mandatory; public activation has no waiver.
Readiness requires actual evidence, never elapsed time or test counts. Recover the current phase
archive before changing flags, permissions, routing, retention or preview data.

Initial case access is explicitly bound to Kaden and Fatima, not every Super
Admin. Further active staff require owner-configured, audited access. Preserve
owner recovery access. Proposed alerts are TO Tracy/Fatima, CC Kaden, disabled
until template approval. Notification authority does not grant case access.
Proposed retention is 12 months after closure, subject to management/legal
approval, with legal holds. Do not enable speculative evidence deletion.

Private preview grants are separate from genuine scam-report/evidence authority.
Kaden configures each explicitly in Platform Operations without role changes.
The same owner-only Access Management checkboxes are available in Scam Reports
Settings. Preview Access and Manage Scam Reports are independent; reviewer access
must never imply genuine-report or activation authority. Management gallery/PDF
resources remain outside public/ and require normal staff authentication plus
current preview authority on every request, including direct GET/HEAD access.
Keep the approved gallery assets unchanged, scripts disabled and no bearer tokens
in resource URLs. Management feedback is append-only, identity/time-bound and
idempotent; reviewers see their own submissions and Kaden reviews all. Feedback
must never activate settings or send communications.
Preview-only access must never permit genuine report reads, writes, images,
exports or customer verification. Enforce the dataset boundary in server APIs
and installed SQL, not only navigation. Scam Reports reuses Reviews controls and
amber styling. New/Reviewed uses actual review evidence; retain legacy statuses,
history and original closure times without fabricated retrospective review dates.

Ownership proof precedes any booking, ticket or financial disclosure. Verification
must read authoritative saved records without refreshing tickets, checking in,
issuing tickets, initiating payment or changing financial records. Existing ticket
GET and scanning routes have side effects: do not use them as read-only readers.
Never treat a submitted receipt or screenshot as proof of money received. Unknown
or unmatched information is not a finding of fraud. Preserve current admission
rules; the documented deposit/admission conflict needs separate resolution.
Compact status badges must be server-derived: payment evidence must reconcile
exactly to recorded receipts, a specific ticket needs its saved code checked, and
COMP is not a payment. Booking authenticity is distinct from admission. A booking
with some recorded entry does not establish that every individual ticket was used.

Fictional preview bookings and simulated reports stay separate from genuine
records. Preview access is authenticated and explicitly authorised; preview must
never send real mail, make payments or submit external complaints. Evidence is
private, bounded and validated, with authenticated audited access/export, no
automatic visits to reported URLs, and no sensitive evidence in notifications.
Run verify:financial, verify:verification, actual SQL/access/concurrency fixtures,
affected authenticated browser checks and the full existing regression audit.
Do not weaken failed assertions or claim unverified checks passed. Keep the
isolated Frontend 2.0/Floor Studio environments untouched; later integration is
a separate recorded requirement, not automatic merge/deployment authority.

## PayFast Transition And Retained-Notification Recovery (21 December 2026)

All outbound PayFast operations use the shared server configuration. The optional
PAYFAST_CURRENT_PASSPHRASE is authoritative when present; an empty value must fail
closed, never silently use the old secret. Without that binding, the existing
PAYFAST_PASSPHRASE remains current. During an explicitly bounded transition only,
the unchanged sealed legacy secret may validate matching pre-cutover checkouts.
Require PAYFAST_ROTATION_CUTOFF_AT and PAYFAST_PREVIOUS_PASSPHRASE_EXPIRES_AT;
there is no implicit or indefinite previous-key window. The owner approved
60 minutes from verified maintenance activation for this changeover only.

Never export/copy a write-only secret, expose it in client code/logs/docs, retain
an old Merchant Key unnecessarily, or bypass signature, merchant, source, amount,
provider-server validation, provider-ID deduplication or ticket uniqueness.
Ambiguous legacy attempts remain uncredited, even if amounts are equal.

Retain supported original notification bodies only in the service-role-protected
receipt evidence, excluding credential-bearing/ambiguous/oversized payloads.
Recovery uses the original body hash, stored identity/IP, existing reconciliation
permission, active authenticated identity and booking venue scope. Re-enter the
same ITN confirmation/ticket workflow; never accept replacement financial amounts
or blindly replay historical receipts. Signature/provider verification failures
remain uncredited and recoverable; do not acknowledge them as completed.

The mandatory financial gate includes both-passphrase, expiry/cutoff, tampering,
permission/venue, wrong amount/source/merchant/provider, duplicate-body/provider,
and post-financial-commit ticket recovery regressions. Preserve these checks.
Before retirement reconcile pre-cutover attempts and retained genuine receipts
against authoritative provider evidence; pending preparations are not payments.
After verified new-credential operation and recovery, delete the legacy
PAYFAST_PASSPHRASE plus transition timestamps, keep the new CURRENT binding, deploy
and verify previous-key validation is inactive. Expiry disables validation, not
maintenance; never reopen or rotate automatically on timer expiry.
