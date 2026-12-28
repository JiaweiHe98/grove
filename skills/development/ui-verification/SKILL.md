---
name: ui-verification
description: Verify Grove UI changes with E2E paths, cross-page comparisons, motion sampling, screenshot review and visual acceptance.
---

# Verify what readers see

Read [interface contracts](../../../docs/08-ui-ux-design.md), [navigation intent](../../../docs/09-search-and-navigation.md) and [acceptance and delivery](../../../docs/13-acceptance-criteria.md). Skip implementation on design-only work. Mark unavailable builds as untested.

## Choose scenarios

List affected pages, shared controls, modes, breakpoints and actions. Use M0 synthetic libraries initially. For existing views locate the approved baseline and environment. Never use current output as both expectation and actual. Request first approval for missing references. Exclude private libraries, personal paths, protected content and production snapshots.

Select V, F and D cases under the [roadmap](../../../docs/12-implementation-roadmap.md). Test 1440×900, 900×1024 and 390×844 in both themes. Cross-check primary paths in Chromium and WebKit. Include 320 px, both sides of breakpoints, 200% zoom, long titles and first-screen related access in focus mode. Protection simulations may return only a programmatic leak verdict. Never inspect or share protected images, traces or sample text.

## Execute and inspect

1. Walk real browser paths and verify targets, focus, return position, recovery and data after restart. For shell changes include home, article and list.
2. Start at nonzero scroll. Record anchor coordinates before input, on press, first paint, request completion and settlement. Measure peak and final displacement throughout. Assert regular opens, continue, explicit targets and history independently. Fail transient shifts even if the anchor returns.
3. Capture reference, current and difference in the same environment. Open the images and inspect first screens and component details for margins, icon space, font weight, clipping, highlights, visible recommendations and contrast. Automated results alone are insufficient. For jumps supply consecutive frames or a recording with coordinates.
4. Give reproduction steps and expectations. Retest authorized repairs with unchanged data. Otherwise report findings. Never hide failures by changing baselines, cropping defects, relaxing thresholds or waiting only for animation completion.

## Share and confirm

Show key screenshots directly in this conversation. Link locally to remaining originals and the results index. Include build, case, viewport, theme, mode, actual results, inspection findings, untested items and reasons. Missing, uninspected or unshared images preclude completion.

- For initial references and intentional layout changes explain planned changes and stable regions. Wait for user confirmation of specific candidates before replacing references or marking visual acceptance.
- For other iterations verify against approved references and share without additional approval. Repair unexpected differences and retest. Report functional success and pending visual approval separately. Follow the [M1 dependency exception](../../../plans/M1-reader.md) only for independent work. Never approve a baseline through a task status change.

## Final checks

- Freeze stationary anchors, expected reflow, sampling boundaries, stable interval and timeout per action. Limit peak movement to 1 CSS px per stationary axis. Validate the M0 harness with a transient jump. Missing key frames, timeouts or absent real software-keyboard evidence cannot pass affected cases. Check normal text at 4.5:1 minimum plus muted text, transparency, overlap and focus.
- Check latest active point, farthest point, foreground display and history separately. Keep static local reading controls without annotations or personal requests. Test scope reduction at the same destination, multilingual paragraph previews and accent order. Notes list enters history while inline overlays do not. Use unprotected synthetic data for draft recovery, withdrawal, failed saves and archived follow-ups.
