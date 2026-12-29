# Phase 3D 01 · Zingara interactive seating experience

28 December 2026 · **Local prototype ready for owner review.** [Open the viewer](http://127.0.0.1:4280/) or [look towards the stage from the Royal Balcony](http://127.0.0.1:4280/#royal-balcony/guest). Owner acceptance and integration remain open.

## Authority and isolation

The owner's standalone 3D request supersedes the 27 December pause only for this prototype. The Z2 functional and design gates, paused checkpoints, gallery and existing owner preview remain separate. See the [worktree handoff](../CURRENT_TASK.md) and [Floor Studio lineage](Z2_FLOOR_2026-12-26.md).

- Branch `feature/zingara-3d-experience` in `/Users/kadendamon/Documents/zingara-booking-platform/.worktrees/zingara-3d-experience`. Based on the clean local Z2 checkpoint `e3d1c813a8aab1916a20a19e2a4a5dcdefaa0f4c` with application `c2547eec`. Primary main was dirty at `8dd00861`. The local origin/main snapshot `19debe6e` contained the same guest SVG but lacked the Z2 working context. No switch, stash, cleanup or edits in existing worktrees.
- Only the independent [experience-3d](../../experience-3d/) package and this worktree's Markdown records changed. No staff navigation entry, authentication, role grants, app runtime, provider, availability, price, allocation, customer, finance, release or database work. Zero business-data delta. No commit, push, merge, hosted preview, deployment, Z2 or iOS integration.
- The default server binds IPv4 loopback only. See the temporary Wi-Fi session below. [server.mjs](../../experience-3d/server.mjs) serves compiled static files by basename, with `connect-src 'none'`, GET and HEAD only. No credentials, proxy, local storage, API client, analytics, external assets or operational fixture. No access to port 4270. Rollback is stopping only this viewer's Node process after identifying its listener. Preserve the uncommitted branch and worktree.

## References and geometry decisions

Reviewed the guest map at `src/app/book/page.tsx` around line 4987, copy in `src/lib/zingaraDemo.ts`, the [original SVG](../../public/brand/final_venue_floorplan.svg) and Z2 `v2/app/floor/{Studio,FloorMap}.tsx`, `v2/lib/floor-{geometry,model}.ts`. The SVG establishes the west runway, central stage, three audience rings and two balcony wings flanking the east entrance. It lacks a complete table drawing. The Z2 matrix labels the operational editor bands provisional.

Used the 8 December FP1 and FP3 records in `~/.codex/worktrees/fp1-floor-plan/zingara-booking-platform/.codex/archive/` and the 16–17 December Unified archive, especially item 15 and the later mapped-reference reconciliation. [Exporter](../../experience-3d/scripts/reference.mjs) checks SHA-256 of the guest SVG and three local Floor Studio inputs before running the pure geometry functions. It strips all operational metadata. [Floor fixture](../../experience-3d/src/floor.json) is sufficient to build and run independently.

| Zone | Tables | Drawn chairs | Guest camera source, zero-based drawn index | Level |
| --- | ---: | ---: | --- | ---: |
| Golden Circle | 23 | 116 | 602 [1] | 0 |
| Middle Ring | 24 | 125 | 205 [4] | 14 |
| Private Booths | 23 | 138 | 6 [1] | 27 |
| Royal Balcony | 4 | 32 | 800 [0] | 80 |

- 74 source tables and 411 chair centres from `default-layout.js` and `model.js:socket`. Each table retains type, footprint, yaw, position and zone. Studio X/Y become Three X/Z, up is positive Y, table yaw is the negative source rotation. Chairs use the absolute rotated sockets. No inferred empty chairs, redistribution or renumbering. Preserve 602/606 as drawn and 400 in the reference Middle Ring. The 415 commercial base, unresolved alternate mappings, performance edits and disabled stock are outside this display.
- `architecture.js:architectureGeometry` supplies the exact floor, perimeter, stage and runway paths, balcony geometry and radii around (700,640). Stage radius 76, runway half-width 46, floor radius 590 and 14° band ends supersede the guest illustration's simplified curves where they differ. Preserve unequal booth partition angles. A supporting plinth follows the footprint where a table crosses a painted aisle edge. No table was moved to suit the rendering.
- Heights are **illustrative Studio units**, with no surveyed metric scale. Stage top 13.6, tables 13, seat cushions 8, seated eyes 26 above each level, booth screens 26 and balcony handrail 14 above the deck. Canopy eave 212 and crown 424. Tent, support posts, curtains, lighting, furniture profiles and finishes are stylised. The section colours use the supplied yellow, green, red and amber, with darkened materials under lights. Colour has no sales meaning.
- Inspected 12 local frames from the 31.8 s `WhatsApp Video 2026-12-26 at 19.45.02.mp4` using AVFoundation. The aerial entry, section emphasis, close approach, interior reveal around 21–24 s and pullback around 27 s guided the flow. The owner requested zone-only interaction, so seat picking and ticket offers from the clip are excluded.

## Implementation

Three.js 0.180.0 handles the standalone WebGL 2 renderer. React Three Fiber and Drei would bring a React host and reconciler to this one static scene. Direct Three keeps the renderer importable from a future client component and the JSON transferable to a native renderer. A future WKWebView could host a packaged build. Neither host is wired in this phase.

- [model.js](../../experience-3d/src/model.js) owns display copy, colours, levels and representative anchors. [mesh.js](../../experience-3d/src/mesh.js), [seating.js](../../experience-3d/src/seating.js), [venue.js](../../experience-3d/src/venue.js) and [lights.js](../../experience-3d/src/lights.js) build the scene from SVG paths and reusable primitives. Instance batches separate zone, geometry and finish. The tent fades in below the cutaway. The shadow map is baked once, the pixel buffer is capped at 2.6 million pixels, and the renderer sleeps when stationary.
- [viewer.js](../../experience-3d/src/viewer.js) exposes `createViewer`, `move`, `change`, `highlight` and `dispose`. Hit testing uses the principal surfaces and stage blockers. The callback only returns a zone slug. [camera.js](../../experience-3d/src/camera.js) fits the free area of the viewport and interpolates the look target, shortest yaw and camera offset. The 1.30 s zone/reset and 1.05 s table/eye transitions accept interruption and respect reduced motion.
- [main.js](../../experience-3d/src/main.js) keeps local history as `/#<zone>`, `/#<zone>/table` or `/#<zone>/guest`. Select via mesh or list. Drag, wheel, pinch, rotate buttons, arrows and +/− change the camera. All zones, Escape or Reset view/Home return to overview. Native full screen has an inline expansion fallback. The [2D SVG](../../experience-3d/src/plan.js) retains zone choice, context and return if WebGL is unavailable or lost.
- Reuse the original gold logo and stage crest, local EB Garamond and Z2 Manrope. The dark venue design remains fixed across OS themes. The full-viewport guest experience uses large tap targets and no operational shell. The private preview adds no assets to either booking application's bundle.

## Run and verify

Use Node 24 in `experience-3d/`. The listener is already running. For a clean restart after stopping only this preview, use `npm ci --ignore-scripts` if dependencies are absent, then `npm start`. Run `npm run build` to refresh the served bundle while the listener is running. Use `npm test` and `npm run verify` with the existing local Chrome and Playwright WebKit installations.

To check exact parity when the historical worktree is present, run the following from `experience-3d/`.

```sh
node scripts/reference.mjs ~/.codex/worktrees/unified-isolated-platform/zingara-booking-platform/public/floor-studio --check
```

## Verification evidence

The reference export matched byte for byte. Eight Node tests passed including shape, zone, chair and camera assertions, plus a 61-sample check that the stage stays in frame on the climb from the balcony. Build succeeded. The shipped JS totals about 161 KiB when gzip-compressed for measurement, including the dynamically loaded 3D module. The local server serves uncompressed files.

[Desktop](../../local-evidence/phase-3d-01/desktop.png) · [Selected zone](../../local-evidence/phase-3d-01/desktop-zone.png) · [Table](../../local-evidence/phase-3d-01/desktop-table.png) · [Golden Circle](../../local-evidence/phase-3d-01/desktop-golden-circle-guest.png) · [Private Booths](../../local-evidence/phase-3d-01/desktop-royal-booths-guest.png) · [Balcony](../../local-evidence/phase-3d-01/desktop-royal-balcony-guest.png) · [Return in motion](../../local-evidence/phase-3d-01/flight-reset.png)

[Tablet](../../local-evidence/phase-3d-01/tablet.png) · [Tablet landscape](../../local-evidence/phase-3d-01/tablet-landscape.png) · [Phone](../../local-evidence/phase-3d-01/phone.png) · [WebKit guest view](../../local-evidence/phase-3d-01/webkit-royal-balcony-guest.png) · [Small landscape](../../local-evidence/phase-3d-01/small-landscape.png) · [SVG fallback](../../local-evidence/phase-3d-01/fallback.png) · [Measurements](../../local-evidence/phase-3d-01/results.json)

Screenshots and timings are local ignored evidence. [Browser checks](../../experience-3d/tests/browser.mjs) instrument WebGL draw calls during the overhead-to-Middle Ring move using the browser document timeline. Results below are local scheduling samples, with no claim of physical device or GPU presentation speed.

| Browser and viewport | Frames | Median interval | p95 interval | Last frame draw calls |
| --- | ---: | ---: | ---: | ---: |
| Chrome 159 desktop 1440×900 | 78 | 16.7 ms | 16.8 ms | 42 |
| Chrome 159 tablet 820×1180 | 79 | 16.7 ms | 16.7 ms | 41 |
| Chrome 159 phone 390×844 | 79 | 16.7 ms | 16.7 ms | 37 |
| WebKit 26.4 phone 393×852 | 79 | 17.0 ms | 18.0 ms | 37 |

- Zero additional WebGL draws in the 250 ms stationary observation after settling on each profile. Final four-profile run passed with no observed page errors, console warnings, outbound requests or WebGL errors. Isolation check returned 200 for GET/HEAD of the viewer, 404 for source and API paths, and 405 for POST.
- All four zone buttons, table/guest states, overview return, help, reduced motion, rotate and zoom controls were exercised on all profiles. Desktop tests also exercised picking all four zones on the 3D surfaces, a non-selectable stage, drag versus click, wheel, arrow keys, focus transfer and restoration, previous/next, history, reload, Home and Escape. Chrome touch emulation used real browser touch events for drag and two-finger pinch. Landscape checks covered tablet and phone. Additional control visibility checks included 1366×768, 1024×768, 1024×1366, 768×1024, 375×667, 320×568 and 568×320.
- Native full-screen entry and exit passed in a separate desktop WebKit journey. Headless installed Chrome reported the API available but denied entry. In-page expansion and restoration passed, including on mobile WebKit. Tested no-WebGL startup and simulated WebGL context loss in Chrome, with the four-zone fallback remaining interactive.
- Rendered review corrected the stage crest texture size, specular and shadow contrast, balcony rail obstruction, small landscape controls, rapid selection after reset and mid-flight stage framing. The final normal-motion balcony sequence ran overhead → zone → table → guest → reset in both Chrome and WebKit. [Local visual sequence](../../local-evidence/phase-3d-01/flight-guest.png).

## Outstanding review

Owner to assess the style, camera framing and illustrative heights. Confirm actual riser, rail, stage and seated eye measurements and venue-specific layouts before treating the views as physical sightlines. Physical iPad, iPhone, hardware performance and native host acceptance remain unverified. The initial loopback-only access boundary was extended for the Wi-Fi review below. Further changes to booking UI, iOS, operational inventory or hosting need separate authority.

## 28 December 2026 · Owner Wi-Fi review session

The owner requested same-Wi-Fi iPhone and iPad testing. Left the original loopback process, port, build, worktree and default server configuration unchanged. The ignored local helper `local-evidence/phase-3d-01/wifi-preview.mjs` binds only the current private en0 IPv4 address on 4280 and accepts the current /24 subnet and exact host. It relays only GET and HEAD of the existing compiled viewer to the loopback process. No wildcard bind, tunnel, firewall change, public hosting or production operation. To end LAN access, identify the Wi-Fi listener with `lsof -nP -iTCP:4280 -sTCP:LISTEN` and stop only that helper, leaving localhost intact. Recheck the address if Wi-Fi changes.

Verified from the Mac via the LAN address. Root and all nine compiled assets returned HTTP 200 and matched localhost byte for byte. HEAD passed, POST returned 405 and server source returned 404. WebKit loaded the 3D canvas, selected Royal Balcony, opened Guest view and reset at 393×852 and 820×1180 via the LAN address. Physical device access across the Wi-Fi network remains for owner confirmation.
