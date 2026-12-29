# 04 · Markdown authoring and validation contract

The title should identify the question, the first screen should introduce the topic and links should provide missing background. Articles must still make sense in ordinary Markdown readers.

## Minimal example

Illustrative format only. Referenced files must exist in a real library.

```yaml
---
id: kb-aperture
title: Aperture and light transmission
language: en
type: concept
summary: Compare the light admitted by the same lens at different apertures.
tags: [Photography, Optics]
relations:
  - kind: related
    target: kb-depth
    reason: The same aperture setting also affects depth of field.
---
```

Example body. With focal length, exposure time and scene brightness fixed, moving from f/4 to f/2.8 roughly doubles the opening area. To understand why the background also blurs, read Depth of Field. Use a relative link in the actual article.

| Field | Rule |
|---|---|
| id, title, language, type, summary | Required. id is the articleId, unique across the library including retired records and independent of title and language. Use the main body language tag and a one or two sentence searchable summary |
| aliases | Optional list of alternative names, abbreviations or translations for this article version. Omission means none. Reject non-string, blank or duplicate entries after trimming, NFC and case normalization. Preserve accent distinctions and display spelling. Different articles may share an alias. Review each name for partial publication. Keep aliases out of body text and reading time |
| type | quick-note, concept, tutorial, deep-dive, index, overview, roadmap, reference, glossary, faq |
| tags, relations | May be empty. Keep technical terms in English. See [06](06-knowledge-organization.md) for kinds. Body links remain relative |
| translationGroupId, translationPrimary | Each separate translation has its own permanent ID, a group ID and a primary boolean. Published group members share a category and have unique normalized language tags with exactly one true primary. Mixed articles need no group. Filtered sets may omit the primary |
| complexFigures | Optional. Identify each complex figure unambiguously by local relative image path or unique Mermaid caption (matching the diagram's adjacent standalone italic caption paragraph). Reject missing or ambiguous Mermaid captions referenced here. Unmarked figures are ordinary |
| labels | Multiple values allowed from Opinion, Hypothesis, Unverified, Controversial, Outdated and Historical. For passages use an English marker in a Markdown blockquote ending at the quote boundary |

Use short, readable, portable filenames. Directory-based media-heavy articles use `<topic>/index.md` with a non-`index` `type`, cannot contain nested child `.md` files and cannot share a logical location with `<topic>.md`. The title is the only top-level heading. Start the body at level two. Navigation text should make sense on its own. No universal article template is required.

## Editorial judgment

- Aim for 5–10 minutes subject to type. Build intuition with examples before definitions, conditions, technical detail and limitations. Show intermediate steps in complex derivations. Separate facts, deductions and personal views.
- Keep immature articles in Drafts. Mature articles may contain labeled conjectures. Opinions retain their label even after repeated verification. Record versions and dates for time-sensitive material. Link brief footnotes to References. Private original paths stay in source mappings.
- State goals and prerequisites for large subjects. Split by independently answerable question. Give the shortest path, module purposes and links in the overview. Link back from subpages and avoid repeating definitions.
- Use flowcharts for relationships, SVG for space and scale, photographs or illustrations for physical objects. Place diagrams near relevant steps. Explain conclusions in captions and structure in alt text. Verify AI labels, directions, proportions and facts. Never rely on color alone. Avoid hotlinked images, scripts and required executable JSX.

## Length checks

See [01](01-product-requirements.md) for targets and [02](02-system-architecture.md) section 8 for special types and parameters. Separate code, Mermaid diagrams, display math, inline math, figures and readable text before counting. Count Mermaid fenced blocks as figures (15 seconds ordinary, 30 seconds complex) and never as code lines. Count only non-blank lines in non-Mermaid fenced code blocks. Exclude inline math markup from prose word splitting without adding separate display-math time. Readable text includes table cells, `<details>` disclosure bodies, captions (once) and footnote bodies. Use independent rates of 350 Chinese characters, 220 English words and 220 French words per minute. Count mixed runs separately. Count Han characters individually. For English and French prefer controlled inline language markup such as `<span lang="fr">école</span>` with only lang allowed. Otherwise inherit an English or French primary language. In Chinese articles count unmarked English or French terms at the English rate and mark French passages explicitly. Never apply these rates to uncalibrated languages. Count consecutive letters including internal apostrophes as one word. Ignore standalone punctuation. Exclude navigation metadata, link destinations and duplicate alt text. For uncalibrated languages record manual duration, basis, version and review before checking limits. Never assume zero.

For example, 700 Chinese characters, 220 English words, 30 lines of code and two ordinary figures total 270 seconds. Compare unrounded seconds and round only for display. Allow the exact maximum, warn above target and block publication above the hard limit. Special-type limits under [02](02-system-architecture.md) section 8 act as hard limits without a separate warning target; Glossary and FAQ are bounded by entry count rather than minutes. Check Reference sections and total separately. Propose splits and link migration first. If splitting is impractical, record user confirmation, reason, rules and content version. Recheck on version changes. Draft preflight may fail. Exclude drafts from published output.

- Count the Reference introduction as a section. Each level-two heading starts another including descendants. Count direct Index entries per peer group heading. Ungrouped entries form one group. Nesting cannot conceal excess entries. Count distinct Glossary terms and FAQ questions. Revalidate exceptions after asset, timing or content changes.
- See [10](10-data-and-storage.md) for published paths, IDs and coordinates. Sharing variants retain source IDs in separate review areas for the chosen scope and never become duplicate published articles. Knowledge drafts allow only explicit preflight or isolated preview. Exclude them from published inventories, reading and search.

## Valid fragment and counterexamples

Assume the image and target exist. Derive canonical anchors from readable headings and disambiguate duplicates per page. Repair references under [06](06-knowledge-organization.md) after changes. Never infer an old target from the new order.

```markdown
## Light path

![Light spreads after passing through a slit](assets/slit.svg)

*Figure 1. A narrower slit produces a wider central bright fringe.*

> [!Opinion]
> I prefer to study the diagram before the equation.

> [!NOTE]
> Assume monochromatic light.

<details>
<summary>Conditions</summary>

Compare equal wavelengths only. See [Wavelength](wavelength.md#definition).[^1]

</details>

$$
a \sin\theta = \lambda
$$

[^1]: The first minimum in far-field single-slit diffraction.
```

An adjacent standalone italic paragraph after a figure serves as its caption. Local labels end with their blockquote. Ordinary callouts cannot replace opinion labels. Permit only controlled disclosures, language markup and safe content. Report locations for missing images, undefined footnotes, ambiguous duplicate anchors, unclosed math, event attributes and executable embeds. Return unexplained substantive figures for revision. Preserve conclusions even when standard readers cannot render extensions.
