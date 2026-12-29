# Working on the Grove preview

Read the [root guide](../AGENTS.md) first. This folder is a standalone design study. Keep product phases, real libraries, private notes, services and network dependencies out of it. Use English controls and synthetic multilingual articles. Reload resets all demo state.

## Start here

Open `index.html` directly. Try `#Library`, `#Favorites` (short list), `#a10` (short Chinese article), `#a12` (long Chinese essay), `#a12/b20` (section) and `#a1/resume`. Use Cmd/Ctrl+K for search. Read the [contract comparison](design-review.md) before changing Notes or reader tools.

| File             | Responsibility                                                                                                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html`     | Shell, inline SVG tab icon and classic script order. Keep direct file opening functional.                                                                                                                 |
| `library.js`     | Fixtures. Array indices are route IDs. Append articles to preserve links. Rows start with category index, title and tag. Check `sectionStarts`, `language`, home lists and dates when adding content.     |
| `annotations.js` | Selection ranges, saved marks and popovers. Use exact block offsets for new excerpts. Keep notes out of search and storage.                                                                               |
| `notes.js`       | Shared article, heading and selection editor, category rules, highlight colors, draft lifecycle, protection simulation and Notes views. Keep category, attachment, processing and protection independent. |
| `reading.js`     | Read Later, estimates, Find, clipboard fallback, article tools, shortcuts and previews.                                                                                                                   |
| `dropdown.js`    | Use the shared custom combobox for all dropdowns. Keep the trigger width stable, render the list above its dialog and support keyboard selection. Avoid native select controls.                           |
| `art.js`         | Seeded canvas illustrations. Reserve image dimensions before drawing.                                                                                                                                     |
| `preview.js`     | `render` resolves routes and scroll targets. `navigation`, `toolbar`, `home`, `article` and `indexPage` build views. `data-do` dispatches actions. Keep user input in text nodes.                         |
| `style.css`      | Theme variables, 224 px sidebar, 56 px header and reader grid. Related topics move inline at 1100 px. The sidebar becomes a drawer at 760 px.                                                             |
| `stability.mjs`  | Local Playwright regression check. Excluded from browser scripts.                                                                                                                                         |

## Prevent layout jumps

- Hold shared controls and content origins steady when switching long and short pages. Only `#viewport` scrolls the main content below the header. Read and write its scroll position instead of the window’s. Size content from the window so native scrollbars use the existing margin. Never force a root track or leave a header gap.
- Keep hover, selection and themes geometry-neutral. Avoid changing font weight, padding or borders on active controls. Never hide a jump with delayed rendering or transitions.
- Use `go` for navigation. Regular links start at the top. Explicit targets, resume and history own their respective positions. Keep dialogs out of history. Save selections by updating only the affected blocks. Preserve text metrics and use text nodes or escaped strings for input.
- Use `reflow` for intentional wrapping changes. Preserve the visible reading point in the same frame. Avoid a second scroll correction after paint.

## Verify from the repository root

1. Run `pnpm verify` to check prototype formatting and documentation links. The repository checks do not run the browser preview script.
2. With Playwright Chromium and WebKit installed, run `node prototypes/stability.mjs`. For installed Google Chrome use `CHROME_CHANNEL=chrome node prototypes/stability.mjs`. Test default and 16 px scrollbars. Reject even a transient shift above 1 CSS px on stationary axes.
3. Follow the [UI verification skill](../skills/development/ui-verification/SKILL.md) and [review paths](README.md). Inspect both themes, tree expansion, search results versus no hits and a mid-paragraph change of size, spacing, width or focus. Keep raw evidence local. Share actual screenshots and report gaps. Prototype images are not product baselines.
