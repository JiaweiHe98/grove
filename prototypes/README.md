# Grove design preview

Open index.html directly. This standalone Personal Mode mockup uses fictional articles and reading history. Keep all files together. No server, library or product build is involved. Reload to reset the session, including sample notes. Use invented text only.

See the [preview guide](AGENTS.md) for the file map and browser checks.

Review the [design comparison](design-review.md) for category rules, simulation limits and failure scenarios. Start with [Notes](index.html#Notes), [Highlights](index.html#Highlights) or [My Updates](index.html#Updates).

## Review paths

- Check the Grove tab icon. Open search or the selection note editor. Try a dropdown with arrows, typing, Enter and Escape. Escape should close the menu before the dialog.

- Open `#a12` or `#a0`. Select highlighted text or its margin icon to inspect a fictional note. Check the desktop popover and mobile sheet. Close with Escape, the close button or an outside click. Follow Notes back to the quoted passage. The preset examples remain after reload.
- Drag across text in a paragraph or section heading, then choose Add note or press Alt+N. Try a selection spanning paragraphs, overlapping a sample or repeating an earlier phrase. Try Personal Note, Question, Correction, Improvement, Discussion and Bookmark. Only Bookmark can be blank. Reopen a saved example from Notes. Cancel and reselect the same text to resume an unfinished draft during this page session.
- Alternate between Favorites and the long essay. The header should meet the window edge. Only overflowing content should show a scrollbar, below the header.

- Open the forest feature at the top, jump to a heading, then try reading settings. Continue either sample from its saved point. Ordinary entries start at the top.
- Search for canopy, then try an unmatched string and clear it. Escape should return to the same place. Try Chinese and French samples.
- At nonzero scroll, opening search, changing theme and starring an article should keep the reading anchor within 1 CSS px through press, each frame and 200 ms after release. Fail on a timeout (5 seconds).
- Check home, article and lists at 1440, 900 and 390 px in both themes. Check narrow widths and related links around 760 and 1100 px. No horizontal overflow is expected.

This preview illustrates style and navigation only. It is not an approved pixel baseline. Removing this folder and its documentation links retires the preview.
