# Zingara 2.0 design doctrine

29 December 2026 · Permanent acceptance standard for the entire platform

## Authority and identity

Functional correctness and visual quality have equal weight for every task.
Apply this standard alongside [AGENTS](AGENTS.md) and the [programme](.codex/archive/Z2_PROGRAMME_2026-12-26.md#product-design-acceptance).
Consult the [owner corrections](.codex/archive/Z2_INDEX_2026-12-26.md#owner-corrections) and [route decisions](.codex/archive/Z2_INDEX_2026-12-26.md#route-decision-matrix) for current examples.
Before implementation, identify the user's goal, permitted roles, route home,
entry and return paths, primary action, secondary tasks and existing components.
Use the approved gallery, original implementation and Z2 programme for identity.
Vercel Dashboard is the permanent, authoritative benchmark for application
structure and for Admin hierarchy, density, proportions, components and interactions.
The approved native iOS experience governs Guest control shapes and proportions. Linear, Stripe
Dashboard, Shopify Admin and Notion are secondary references. For Z2 this
supersedes the legacy control and colour guidance in `AGENTS.md`. Preserve Manrope,
light and dark modes and a distinct guest journey.

- Use the approved iOS originals in `v2/public/brand`. Use HeaderZ in navigation,
  the supplied monochrome variants for contrast and Mark centred between the
  original Cape Town and Johannesburg scenes on sign-in. Preserve their aspect
  ratios, artwork and identity. Never trace, retype, recolour or approximate a Z.
  In the operational rail, align Z, Admin and a solid chimney house in that order.
  Centre **Admin** exactly between the facing edges of the Z and Home glyph.
  Use **Guest** with the same type, weight, baseline and centre on the guest
  rail. Preserve that distinction on phones and in guest account settings.
  Keep Home floating with an
  accessible name, tooltip and keyboard focus. Use bright yellow for the selected glyph, with no tile, fill behind it or border.
  Keep the sign-in Z over a soft radial black scrim with seamless venue and
  form fades. Preserve sign-in readability through phone and tablet rotations.
- Use the official standalone black Z from `v2/public/brand/MarkBlack.png`
  as the permanent favicon on every route, including Admin, Guest and all
  authentication pages. Browser metadata, Apple touch icons and the
  `/favicon.ico` fallback must use the same unmodified 228×228 PNG as
  Enter the Tent. Only the install manifest may use resized copies for its
  required 192px and 512px icons. Preserve intentional wax seal artwork
  elsewhere and never use it as an application or browser icon.
- Use **Show** and **Shows** throughout the guest and Admin interfaces, including
  controls, accessible names, validation, filters and new correspondence. The
  dashboard heading is **Next Shows**, the guest heading **Step Into Zingara**
  and booking shortcuts **Book**. Retain explicit payment amounts and action
  labels, internal names, stable API keys and historical records.
- Use **Cape Town** and **Joburg** in both workspaces, filters, accessible
  names, notices and new interface copy. Protect original artwork, formal
  agreements, legal and postal addresses, saved records, free text, machine
  values, time zones and URL keys. Translate recorded system labels at display.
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
  Keep Floor Studio numbers unobstructed. Booked and held tables use distinct
  surfaces and outlines with accessible status and inspectable details. Never
  draw a line beneath the number to indicate assignment.
- Admin show calendar links retain rounded cells and straight, square-ended
  edge-to-edge availability strips with no inset or corner curl. Separate a
  selected yellow cell from its strip with a 1px white hairline. Check all
  four availability states in both themes.
- Guest booking shows one venue at a time. Present only Cape Town and Joburg.
  Respect the explicit venue, then the guest's remembered choice. Use Cape
  Town for a first visit without either. Match artwork, schedule, calendar,
  times and booking to that selection. Preserve staff multi-venue filters.
  Keep **Step Into Zingara** compact and subordinate to choosing a show.
- Keep Guest date cells transparent in both themes, including on hover and
  selection. Give scheduled shows a 1px grey border with 8px corners using
  the existing 5% ink tone (`--show-border`). Selection changes the border
  to `#FFD437`. Unscheduled days stay muted, borderless and unmarked. Keep
  today identifiable by numeral weight and `aria-current`, with independent
  visible keyboard focus. Apply these rules to Guest booking, move dates and
  matching dates in Guest pickers. A historical match implies no availability.
- Strike through only the numeral for an unavailable show. Omit the circled
  cross. Pair a struck-through sample numeral with **Unavailable** in the
  compact legend. Retain distinct accessible descriptions for unavailable and
  unscheduled dates. A selectable show takes precedence over unavailable slots
  on the same date. Centre the solid green circle for available, half-filled
  amber circle for limited or red circle with a minus for sold out beneath the
  number. Keep the existing waitlist action and exact palette.
- The guest banner says “Your privacy matters” and “We use essential cookies
  for secure bookings and optional cookies to improve your experience.” Offer
  only “Accept all” and “Essential only”. Keep provider details in the full
  disclosures and retain accessible preferences and withdrawal. Optional
  tracking requires current, explicit consent for its category.

## Admin and Guest controls

- Choose the control style from the active workspace in `v2/app/navigation.ts`.
  The header exposes `data-guest` for this purpose, including when staff open
  Guest. Keep separate token definitions in `v2/app/globals.css` under
  `header[data-guest=false]` and `header[data-guest=true]`. Share accessibility,
  focus, semantic colour and layout behaviour. Never apply compact Admin control
  dimensions or radii through a selector matching both values.
- Admin keeps the compact Vercel-inspired treatment. Default to 34px controls
  with 6px corners and 8px panels. Preserve touch sizing.
- Guest keeps the rounded iOS design throughout booking, retrieval, account,
  messages, reviews, security, support and nested views. Use fully rounded
  pill buttons, venue and segmented selectors, filters, searches and single-line
  fields. Icon-only actions and step controls are circular. Use 44px controls,
  40px desktop segments and 44px touch segments, 18px cards and dialogs,
  22–24px booking panels and softer multiline fields. Keep compact account
  layouts, readable labels and the approved 8px show date geometry.
- In the Guest sidebar and mobile drawer, mark the active link with a thin
  1px rounded `#FFD437` outline, matching yellow text and icon. Leave the
  dark surface visible. In light mode use charcoal inside the outline to keep
  yellow legible. Keep keyboard focus distinct and preserve Admin navigation.
  This rule is specific to sidebar selection. Retain solid venue segments.
- Beneath the Guest calendar, group venue and date with the availability
  symbol and its accessible description. Keep distinct show times, multiple
  options and payment conditions clear. Use a subtle divider above aligned
  Grounds Open and Show Starts times from the configured venue schedule.
  Adapt to the available width without crowding the action. Vertically centre
  the compact solid yellow **Continue** pill (34px) and keep the whole card
  as the accessible touch target. Retain the separate waitlist treatment.
- On the Date step, keep the opt-in isolated **Enter the Tent** demonstration
  under the venue art and **3D seating** in the sidebar. Both open separately.
  At Seats for a ticket purchase, the artwork pill opens the integrated tent
  in place. Pair the cube with the forward arrow. Keep the guest's chosen
  Show, party and zone when returning. Use the same venue and rate data as
  the ordinary list. The viewer can return only a zone. Preserve the approved
  tarot and exploration design. Guest booking, native iOS and Enter the Tent
  require fully rounded pills and segments and circular icon buttons.
  Compact rounded-square controls are exclusive to Admin.
- In both venue descriptions use an outlined
  cocktail glass for the welcome drink, utensils for dinner and a clock for
  duration, with matching size, stroke, colour and alignment.
- Retain the complete venue-specific experience beside the artwork down to
  phone widths. Keep the mobile booking panel's fine grey edge and rounded
  corners. Match Cape Town's canapés and three courses and Joburg's four
  courses to the approved source copy. Keep the drink and duration for both.
- On phones up to 550px wide, give the show title visual priority at 18–20px
  with a fine grey divider beneath it. Use a quieter 11px venue label and
  a 13px location pin. Set the three complete inclusions at 11.5px with
  12px icons centred on the first line, including when the text wraps.
  Preserve a comfortable gap beside the artwork and **Enter the Tent**.
  Keep the wider venue layouts unchanged.
- Give the slim progress bars gently rounded ends. A selected zone uses a
  yellow outline, quiet fill and tick. Keep its identity swatch separate
  from the availability mark and omit the decorative side stripe.
- Place **Support** beneath Personal in Guest, with **Contact Box Office**,
  **Verify a booking** and **Report a Scam** in that order. Give signed-out
  visitors the same Guest navigation, touch targets and privacy links for
  those routes. Keep account controls and staff tools behind their own checks.
  Make simulated verification and intake explicit. Reveal only the minimum
  result after proof. Keep uploads optional, provide a reference on receipt
  and distinguish an allegation from a finding. Route staff follow-up through
  the protected register. Access to a notification never grants case access.
- Review shared-control changes in both workspaces at desktop and touch widths.
  Check the Guest account and booking states as well as the Admin register.

## Structure, navigation and density

- In Admin use the shared operational tokens and primitives, including nested, expanded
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

## Acceptance evidence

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

## Choosing a workspace

Keep the interface premium, compact and purposeful. Align the header, grid,
tables and page actions to consistent insets. Give first priority to the task
in front of the user. Use progressive disclosure for additional detail.

Buyout Packages, Guest Experience, Friends & Family and Booking Windows set the
internal standard for proportions and editing. Keep Floor Studio spatial,
Arrivals task-led, Audit Trail tabular, and the approved sign-in composition
intact. Preserve the shared rail and mobile hierarchy. Use one purposeful
heading and one obvious next step. Size fields for their values. Keep labels
and actions concise. Avoid redundant headings, competing buttons, configuration
walls and unnecessary transitions. Maintain the same treatment for nested
states, small forms, empty views, colour modes and touch.

Use a category module when a detail or setting can stand alone. Identify its
responsibility with a consistent icon, live summary and relevant status. Keep
drill-in direction and status placement predictable. Group dependent fields
under one review or save action and expose validation where it occurs. Retain
safe cancellation, unsaved work where applicable, previews and historical
versions. Keep single toggles direct where they are the entire task.

Keep personal subscriptions, channel delivery and venue recipients distinct.
Use a consistent grid with concise icon-led summaries, aligned switches and
status, relevant timing, routing counts and inline prerequisites. Group
schedules, recipient management and delivery history into contextual views.
Keep personal notifications available separately from configuration.

Give guests coherent retrieval, upcoming shows, quotations and history in My
bookings. Keep consent changes and withdrawal reachable beside the policy via
a contextual editor. Use compact filtered inbox rows and a focused message
view. Keep ratings, review state, invitation choices, guest support and account
security readable at phone width. Show concise empty states and preserve
eligibility, anonymity and moderation. Avoid duplicate sidebar actions.

Page large registers on the server, using stable ordering, scoped counts and a
bounded query. Default the customer and company directories to 10 rows.
Adapt row density to available height. Keep total results, current and adjacent
pages, Previous and Next easy to reach, including on touch. Use the shared
`Pagination` component. Keep filters, selection, sort, export scope, return
paths and existing record links intact. Verify page boundaries and empty states.

For registers, lead with search and useful filters. Give applied filters clear
removal actions. Preserve scope, counts and page navigation. Align labels,
badges and numeric columns, keep currency with its amount and keep dates
readable. Reflow rows for touch or contain wide comparisons with a named,
keyboard-accessible scroll region. Use the shared straight accent, inset
vertically within side edges and independent of corner radii. Keep chevrons
inside the field with sufficient padding. Use neutral surfaces and subtle,
purposeful hover, focus, pressed, loading, error and success feedback.

## Search, calendars and selection

Search fits its icon and text with balanced padding. Keep the shortcut out
of the visible control. Support both Command K and Control K, arrow selection,
Escape, return focus and accessible hints. The notification centre, account
menu and contextual actions must follow current permissions.

Use `DateField` and `ShowField` in `v2/app/picker.tsx` for date, month,
local date-time and show choices. Reuse `CalendarGrid` for inline calendars. Keep it on screen inside drawers, dialogs and filters. Provide clear
year and month movement, direct keyboard access, distinguishable today,
selected and unavailable states, labelled controls and usable touch targets.
Retain calendar dates and SAST wall time without browser time-zone shifts.
Preserve minimum, maximum, required, optional, reset and range behaviour.

For shows, present the permitted dates first and identify selectable days.
Preserve the exact option set, including historical choices, special-event
context, All shows and existing filter exceptions. Disambiguate venue, time
and show on the chosen date. Never infer new sale restrictions. Preserve
guest availability, waitlist and transfer rules, route state and server checks.
Keep customer booking distinct, with venue artwork and contextual guidance.

## Future work

Every feature follows this doctrine, including internal tools. Record its
route home, permission scope, entry and return, component choice and dependencies
before implementation. For each affected route document what already fits,
what was corrected with evidence, or the specific outstanding decision. A
render, passing suite or route count cannot substitute for design judgement.
Resolve visible defects before handover. Record genuine limits. The owner
retains visual approval. Preserve the existing programme sequence and
independent environment boundaries.
