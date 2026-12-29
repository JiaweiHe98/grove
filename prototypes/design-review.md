# Grove prototype design review

This review covers the offline [Personal Mode preview](index.html#Library) with a single fictional library. The [requirements](../docs/01-product-requirements.md) and design contracts govern the preview. No product milestone or approved visual baseline changes here.

## Notes

The [annotation contract](../docs/05-annotation-system.md) separates what a note means from where it points, its processing state and whether the user permits agent access. The original selection menu offered only three choices. The article action used a different form and headings lacked their own entry.

| Category      | Text     | Processing rule shown in the editor    |
| ------------- | -------- | -------------------------------------- |
| Personal Note | Required | Individual request                     |
| Question      | Required | Eligible for user-initiated IDE review |
| Correction    | Required | Eligible for user-initiated IDE review |
| Improvement   | Required | Eligible for user-initiated IDE review |
| Discussion    | Required | Eligible for user-initiated IDE review |
| Bookmark      | Optional | Individual request                     |

Agent Keep Out overrides every row. The checkbox simulates a separate action on existing records. Removing it requires confirmation. Cancel retains changes already applied. The preview has no agent, permission service or review queue.

| Previously unclear or missing  | Review the behavior                                                                                                                                                                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Article, heading and selection | Open the [essay](index.html#a12). Use the header note icon, a heading plus or a text selection. Each opens the shared editor. Cancel and reopen the same target before reload.                                                                             |
| Highlight versus Bookmark      | Highlight creates a selection Bookmark in Yellow by default. Green, Blue and Purple are available. Ordinary bookmarks stay out of [Highlights](index.html#Highlights). Editing a highlight into a text category requires input.                            |
| Processing versus attachment   | [Active](index.html#Notes) shows attachment separately. Reattach the detached example manually and inspect its original excerpt. Only active attached passages have inline marks. Withdraw hides marks. [Withdrawn](index.html#Withdrawn) offers Restore.  |
| Outcomes versus changes        | [My Updates](index.html#Updates) distinguishes a reply from an article change. View record opens the corresponding [archive](index.html#Archive) entry. Follow up starts a separate record.                                                                |
| Recovery                       | Try [Highlights retry](index.html#Highlights/error), [Updates retry](index.html#Updates/error) or [save retry](index.html#a12/save-error). In the last example open Add note and save twice. The first attempt simulates failure and leaves the form open. |

## Reader

| Contract                                                     | Difference and preview path                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Reader design](../docs/08-ui-ux-design.md)                  | Added secondary article tools, explicit link previews, tree controls and shortcut help. Open [Read Later](index.html#Later) after adding an article. Opening keeps the queue entry. Finish removes it independently of Favorites.                                                          |
| [Reading budgets](../docs/02-system-architecture.md)         | Corrected Chinese reading speed from 320 to 350 characters per minute. English and French use 220 words per minute. During active scrolling a partial paragraph contributes only its remaining text. Uncertain points omit the estimate. Farthest position and resume use separate values. |
| [Search and navigation](../docs/09-search-and-navigation.md) | Search now distinguishes aliases, shows directory and language, unions categories and languages within each filter and requires every selected tag. Each sample has one tag. Back restores search and list filters after opening a result. Article Find stays separate from browser Find.  |
| [Sharing and tools](../docs/08-ui-ux-design.md)              | Try article and heading references, Markdown quotation from a selection and the [code, formula and repeated footnote example](index.html#a3). File links are relative to the preview folder. Clipboard denial opens selectable text.                                                       |

## Boundaries and handoff

[Storage](../docs/10-data-and-storage.md) and [acceptance](../docs/13-acceptance-criteria.md) describe product behavior. This mockup resets on reload. Drafts, review outcomes, protection and retry screens are demonstrations. There is no durable storage, concurrent writer, export, cross-library switch, agent processing or publication. Do not enter real material.

The examples cover prose and heading anchors in one version. Version migration, retirement, anchoring in tables or math, durable resume after layout changes and production search ranking need product fixtures. The sample footnote uses the shared dialog on desktop and sheet on narrow screens. Estimated progress uses scroll fractions for resume. Browser checks do not establish physical touch keyboard behavior, full zoom coverage or an approved visual baseline.

See [the verification guide](AGENTS.md) for repeatable checks. Keep screenshots local and exclude protected simulations and draft content.
