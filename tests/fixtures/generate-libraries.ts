import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

export const FIXTURE_SET_VERSION = "1.0.0";
const FIXED_TS = "2026-12-28T12:00:00Z";
const FIXED_DATE = "2026-12-28";

export interface ManifestEntry {
  readonly relativePath: string;
  readonly byteCount: number;
  readonly sha256: string;
}

export interface FixtureManifest {
  readonly fixtureSetVersion: string;
  readonly fileCount: number;
  readonly libraries: readonly string[];
  readonly sharedArticleIds: readonly string[];
  readonly files: readonly ManifestEntry[];
}

function sha256Prefixed(content: string): string {
  return "sha256:" + createHash("sha256").update(content, "utf8").digest("hex");
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortJson(record[key]);
    }
    return sorted;
  }
  return value;
}

function toJson(value: unknown): string {
  return JSON.stringify(sortJson(value), null, 2) + "\n";
}

function makeSvg(title: string, label: string, accent: string): string {
  return (
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120" width="320" height="120" role="img" aria-labelledby="t">',
      `  <title id="t">${title}</title>`,
      '  <rect width="320" height="120" fill="#f7f7f5" stroke="#d9d9d5"/>',
      `  <line x1="24" y1="60" x2="296" y2="60" stroke="${accent}" stroke-width="2"/>`,
      `  <circle cx="160" cy="60" r="22" fill="none" stroke="${accent}" stroke-width="2"/>`,
      `  <text x="160" y="106" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#37352f">${label}</text>`,
      "</svg>",
    ].join("\n") + "\n"
  );
}

function buildLensGuideBody(): string {
  const fillers: string[] = [];
  for (let i = 1; i <= 30; i++) {
    fillers.push(
      `Paragraph ${String(i)} traces a ray bundle entering the synthetic doublet at height h_${String(i)} and exiting toward the focal plane with predictable transverse aberration. Compare spherical balance, aperture stop placement and edge vignetting before adjusting spacing so the optical bench stays aligned across wide and narrow fields.`,
    );
  }
  return [
    "---",
    "id: kb-lens-guide",
    "title: Multi-element lens alignment guide",
    "language: en",
    "type: tutorial",
    "summary: Long synthetic tutorial covering collimation, stops and alignment checks.",
    "tags: [Optics, Calibration]",
    "complexFigures:",
    "  - assets/lens-diagram.svg",
    "relations:",
    "  - kind: prerequisites",
    "    target: kb-aperture",
    "    reason: Aperture diameter governs edge rays in this alignment procedure.",
    "---",
    "",
    "# Multi-element lens alignment guide",
    "",
    "![Synthetic lens cross section showing front and rear elements](assets/lens-diagram.svg)",
    "",
    "*Figure 1. Complex synthetic doublet path illustrating collimated ray entry and rear focal plane.*",
    "",
    "## Collimation procedure",
    "",
    "Start with a collimated reference beam aligned along the optical rail before seating the front lens element.",
    "",
    ...fillers.slice(0, 15),
    "",
    ...fillers.slice(15),
    "",
    "After locking the rear group, recheck whether the exiting beam remains collimated on the distant target screen.",
    "",
    "## Field check",
    "",
    "Record the stop diameter, focal offset and contrast across center and corner targets.",
    "",
  ].join("\n");
}

function buildExposureQuickBody(): string {
  const words = [
    "Adjust ISO sensitivity only after aperture and shutter speed satisfy motion and depth constraints.",
    "A wider opening admitting more 光圈 flux lets the sensor retain lower noise during short exposures.",
    "Compare highlight headroom against shadow granularity using identical synthetic gray ramps.",
    "When light drops by one stop, doubling exposure time, opening one aperture step or raising ISO restores target brightness.",
  ];
  const paragraphs: string[] = [];
  for (let i = 0; i < 14; i++) {
    paragraphs.push(words.join(" "));
  }
  return [
    "---",
    "id: kb-exposure-quick",
    "title: Quick exposure and ISO balance",
    "language: en",
    "type: quick-note",
    "summary: Short synthetic note connecting ISO, shutter speed and 光圈.",
    "tags: [Photography, Optics]",
    "relations: []",
    "---",
    "",
    "# Quick exposure and ISO balance",
    "",
    "## Core tradeoff",
    "",
    ...paragraphs.map((p) => p + "\n"),
  ].join("\n");
}

function buildFileMap(): Map<string, string> {
  const files = new Map<string, string>();
  const add = (relPath: string, content: string) => {
    const normalized = content.replaceAll("\r\n", "\n");
    files.set(posix.normalize(relPath), normalized);
  };

  // --- Shared SVGs ---
  const slitSvg = makeSvg("Single slit diagram", "Slit width a", "#35765a");
  const lensSvg = makeSvg("Doublet lens diagram", "Complex doublet", "#35765a");
  const dropSharedSvg = makeSvg(
    "Shared intake diagram",
    "Intake figure",
    "#35765a",
  );
  const waveSvg = makeSvg(
    "Acoustic wave diagram",
    "Beta wave profile",
    "#2f6f58",
  );

  // --- Library Alpha: knowledge repository ---
  const alphaPrefix = "libraries/lib-alpha";
  const alphaAperture = [
    "---",
    "id: kb-aperture",
    "title: Aperture [f-stop] guide",
    "language: en",
    "type: concept",
    "summary: Compare light transmission and diffraction across aperture stops.",
    "aliases: [f-stop, 光圈]",
    "tags: [Photography, Optics]",
    "relations:",
    "  - kind: related",
    "    target: kb-depth-en",
    "    reason: Aperture size directly governs depth of field.",
    "---",
    "",
    "# Aperture [f-stop] guide",
    "",
    "## Light path",
    "",
    "Moving from f/4 to f/2.8 [approx.] doubles opening area and admits more light.[^1]",
    "",
    "A narrower slit produces a wider central fringe, and every fringe spreads symmetrically around the axis.",
    "",
    "![Light spreads after passing through a slit](assets/slit.svg)",
    "",
    "*Figure 1. A narrower slit produces a wider central bright fringe.*",
    "",
    "> [!Opinion]",
    "> I prefer to inspect the slit diagram before deriving the angle equation.",
    "",
    "> [!NOTE]",
    "> Assume monochromatic light for the first approximation.",
    "",
    "<details>",
    "<summary>Conditions</summary>",
    "",
    "Compare equal wavelength values only. See [Exposure quick note](exposure-quick.md).",
    "",
    "</details>",
    "",
    "Inline ratio $f/2.8$ scales opening diameter relative to focal length.",
    "",
    "```ts",
    "function area(r: number): number {",
    "  return Math.PI * r * r;",
    "}",
    "```",
    "",
    "$$",
    "a \\sin\\theta = \\lambda",
    "$$",
    "",
    "## Repeated observation",
    "",
    "A narrower slit produces a wider central fringe even when the screen moves farther back.[^1]",
    "",
    "[^1]: First minimum condition in far-field single-slit diffraction.",
    "",
  ].join("\n");

  const alphaSharedField = [
    "---",
    "id: kb-shared-title-field",
    "title: Sampling notes",
    "language: en",
    "type: concept",
    "summary: Field sampling notes referencing an external partner project.",
    "tags: [Optics]",
    "relations: []",
    "---",
    "",
    "# Sampling notes",
    "",
    "## Field protocol",
    "",
    "Coordinate sensor calibration with Project Borealis before publishing comparative field measurements.",
    "",
  ].join("\n");

  const alphaSharedFieldVariant = [
    "---",
    "id: kb-shared-title-field",
    "title: Sampling notes",
    "language: en",
    "type: concept",
    "summary: Sanitized field sampling notes for isolated sharing scope.",
    "tags: [Optics]",
    "relations: []",
    "---",
    "",
    "# Sampling notes",
    "",
    "## Field protocol",
    "",
    "Complete sensor calibration before publishing comparative field measurements.",
    "",
  ].join("\n");

  const alphaLensGuide = buildLensGuideBody();
  const alphaExposure = buildExposureQuickBody();
  const alphaLooseA =
    "# Loose intake note A\n\nReferences ![shared](shared-diagram.svg) with mixed line endings.\n";
  const alphaLooseB =
    "# Loose intake note B\n\nAlso depends on ![shared](shared-diagram.svg) for terminology checks.\n";
  const alphaUnrelated =
    "# Unrelated intake note\n\nStandalone loose note sharing the drop-off folder.\n";

  add(
    `${alphaPrefix}/knowledge.config.json`,
    toJson({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "lib-alpha",
      name: "Library",
      readingParameters: {
        version: 1,
        zhCharsPerMin: 350,
        enWordsPerMin: 220,
        frWordsPerMin: 220,
        codeNonBlankLinesPerMin: 30,
        displayMathSeconds: 12,
        ordinaryFigureSeconds: 15,
        complexFigureSeconds: 30,
      },
    }),
  );

  add(
    `${alphaPrefix}/content/index.md`,
    [
      "---",
      "id: kb-home",
      "title: Library",
      "language: en",
      "type: index",
      "summary: Root home feature for synthetic Library Alpha.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Library",
      "",
      "## Start exploring",
      "",
      "- [Optics](optics/index.md)",
      "- [Probability](probability/index.md)",
      "",
    ].join("\n"),
  );

  add(
    `${alphaPrefix}/content/optics/index.md`,
    [
      "---",
      "id: kb-cat-optics",
      "title: Optics",
      "language: en",
      "type: index",
      "summary: Optics synthetic category index.",
      "tags: [Optics]",
      "relations: []",
      "---",
      "",
      "# Optics",
      "",
      "## Articles",
      "",
      "- [Aperture](aperture.md)",
      "- [Depth of field (ZH)](depth-of-field-zh.md)",
      "- [Lens alignment guide](lens-guide/index.md)",
      "- [Exposure quick note](exposure-quick.md)",
      "",
    ].join("\n"),
  );

  add(`${alphaPrefix}/content/optics/assets/slit.svg`, slitSvg);
  add(
    `${alphaPrefix}/content/optics/lens-guide/assets/lens-diagram.svg`,
    lensSvg,
  );
  add(`${alphaPrefix}/content/optics/aperture.md`, alphaAperture);
  add(
    `${alphaPrefix}/content/optics/depth-of-field-zh.md`,
    [
      "---",
      "id: kb-depth-zh",
      "title: 景深",
      "language: zh",
      "type: concept",
      "summary: 用合成示例说明光圈与景深的关系。",
      "aliases: [DOF, Profondeur de champ]",
      "tags: [Optics, Photography]",
      "translationGroupId: tg-dof",
      "translationPrimary: true",
      "relations: []",
      "---",
      "",
      "# 景深",
      "",
      "## 字符与组合测试",
      "",
      "示例序列甲😀乙用于验证 Unicode 码点边界，同时保留 e\u0301cole 与 école 两种编码形式。",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/content/optics/depth-of-field-en.md`,
    [
      "---",
      "id: kb-depth-en",
      "title: Depth of field",
      "language: en",
      "type: concept",
      "summary: Synthetic English version sharing the DOF alias.",
      "aliases: [DOF]",
      "tags: [Optics, Photography]",
      "translationGroupId: tg-dof",
      "translationPrimary: false",
      "relations: []",
      "---",
      "",
      "# Depth of field",
      "",
      "## Focus band",
      "",
      "Smaller openings widen the acceptable zone of sharpness around the subject plane.",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/content/optics/depth-of-field-fr.md`,
    [
      "---",
      "id: kb-depth-fr",
      "title: Profondeur de champ",
      "language: fr",
      "type: concept",
      "summary: Version française synthétique avec paires accentuées.",
      "tags: [Optics, Photography]",
      "translationGroupId: tg-dof",
      "translationPrimary: false",
      "relations: []",
      "---",
      "",
      "# Profondeur de champ",
      "",
      "## Paires accentuées",
      "",
      "Dans cette école (et non ecole sans accent), on vérifie où et ou apparaissent dans le texte.",
      "",
    ].join("\n"),
  );
  add(`${alphaPrefix}/content/optics/lens-guide/index.md`, alphaLensGuide);
  add(`${alphaPrefix}/content/optics/exposure-quick.md`, alphaExposure);

  add(
    `${alphaPrefix}/content/probability/index.md`,
    [
      "---",
      "id: kb-cat-probability",
      "title: Probability",
      "language: en",
      "type: index",
      "summary: Probability synthetic category index.",
      "tags: [Probability]",
      "relations: []",
      "---",
      "",
      "# Probability",
      "",
      "## Articles",
      "",
      "- [Trilingual Bayes](trilingual-bayes.md)",
      "- [Bayes (ZH)](bayes-zh.md)",
      "- [Sampling notes](shared-title.md)",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/content/probability/trilingual-bayes.md`,
    [
      "---",
      "id: kb-bayes-mixed",
      "title: Trilingual Bayes reasoning",
      "language: en",
      "type: concept",
      "summary: Mixed Chinese, English and French conditional probability note.",
      "tags: [Probability]",
      "relations: []",
      "---",
      "",
      "# Trilingual Bayes reasoning",
      "",
      "## Mixed paragraph",
      "",
      '条件概率 links Bayes updating to <span lang="fr">probabilité conditionnelle</span>; Bayes compares prior belief with observed evidence.',
      "",
      "<details>",
      "<summary>Collapsed derivation</summary>",
      "",
      "Rearrange the joint product to recover Bayes rule for independent hypotheses.",
      "",
      "</details>",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/content/probability/bayes-zh.md`,
    [
      "---",
      "id: kb-bayes-zh",
      "title: 条件概率与贝叶斯更新",
      "language: zh",
      "type: concept",
      "summary: 中文版本条件概率合成文章。",
      "tags: [Probability]",
      "translationGroupId: tg-bayes",
      "translationPrimary: true",
      "relations: []",
      "---",
      "",
      "# 条件概率与贝叶斯更新",
      "",
      "## 核心概念",
      "",
      "观察到新证据后，条件概率帮助我们更新对事件的判断。",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/content/probability/bayes-en.md`,
    [
      "---",
      "id: kb-bayes-en",
      "title: Conditional probability and Bayes",
      "language: en",
      "type: concept",
      "summary: English synthetic Bayes translation.",
      "tags: [Probability]",
      "translationGroupId: tg-bayes",
      "translationPrimary: false",
      "relations: []",
      "---",
      "",
      "# Conditional probability and Bayes",
      "",
      "## Updating rule",
      "",
      "Bayes combines prior probability with likelihood after new data arrives.",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/content/probability/bayes-fr.md`,
    [
      "---",
      "id: kb-bayes-fr",
      "title: Probabilité conditionnelle",
      "language: fr",
      "type: concept",
      "summary: Version française synthétique pour la règle de Bayes.",
      "tags: [Probability]",
      "translationGroupId: tg-bayes",
      "translationPrimary: false",
      "relations: []",
      "---",
      "",
      "# Probabilité conditionnelle",
      "",
      "## Exemple synthétique",
      "",
      "Une probabilité conditionnelle à l'école diffère d'une note ecole sans accent, où l'on compare ou et où.",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/content/probability/shared-title.md`,
    [
      "---",
      "id: kb-shared-title-prob",
      "title: Sampling notes",
      "language: en",
      "type: concept",
      "summary: Probability sampling notes sharing title with field notes.",
      "tags: [Probability, Optics]",
      "relations: []",
      "---",
      "",
      "# Sampling notes",
      "",
      "## Stratified checks",
      "",
      "Keep tag filters exact when intersecting Probability and Optics topics.",
      "",
    ].join("\n"),
  );

  // Category without index.md (member-only folder test)
  add(`${alphaPrefix}/content/field-notes/shared-title.md`, alphaSharedField);
  add(
    `${alphaPrefix}/content/field-notes/out-of-scope-partner.md`,
    [
      "---",
      "id: kb-secret-partner",
      "title: Project Borealis calibration",
      "language: en",
      "type: concept",
      "summary: Out-of-scope partner fixture used solely for F04/D01 exclusion checks.",
      "tags: [Calibration]",
      "relations: []",
      "---",
      "",
      "# Project Borealis calibration",
      "",
      "## Sentinel",
      "",
      "Unique exclusion token BorealisSentinelTerm must never appear in selected scopes.",
      "",
    ].join("\n"),
  );

  // Non-published lifecycle fixtures
  add(
    `${alphaPrefix}/drafts/missing-image-draft.md`,
    [
      "---",
      "id: kb-draft-missing-img",
      "title: Draft with missing image",
      "language: en",
      "type: quick-note",
      "summary: Unpublished draft fixture referencing a missing image.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Draft with missing image",
      "",
      "Unique draft token DraftOnlySentinelTerm stays excluded from published search.",
      "",
      "![Missing figure](assets/does-not-exist.png)",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/drafts/overlong-draft.md`,
    [
      "---",
      "id: kb-draft-overlong",
      "title: Overlong quick note draft",
      "language: en",
      "type: quick-note",
      "summary: Deliberately exceeds the 5-minute quick-note hard limit.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Overlong quick note draft",
      "",
      Array(1200).fill("word").join(" "),
      "",
    ].join("\n"),
  );
  add(`${alphaPrefix}/drop-off/batch-001/loose-note-a.md`, alphaLooseA);
  add(`${alphaPrefix}/drop-off/batch-001/loose-note-b.md`, alphaLooseB);
  add(`${alphaPrefix}/drop-off/batch-001/shared-diagram.svg`, dropSharedSvg);
  add(`${alphaPrefix}/drop-off/batch-001/unrelated-note.md`, alphaUnrelated);
  add(
    `${alphaPrefix}/archive/knowledge/kb-retired-01/retired.md`,
    [
      "---",
      "id: kb-retired-01",
      "title: Retired legacy aperture note",
      "language: en",
      "type: concept",
      "summary: Retired body excluded from published sites.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Retired legacy aperture note",
      "",
      "RetiredBodySentinel must never appear in active reading or search.",
      "",
    ].join("\n"),
  );
  add(
    `${alphaPrefix}/sharing/kb-shared-title-field/scope-field-only/rev-1/shared-title.md`,
    alphaSharedFieldVariant,
  );

  // Alpha records conforming to M0-02 frozen schemas
  add(
    `${alphaPrefix}/records/identities.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      retiredArticles: [
        {
          articleId: "kb-retired-01",
          formerUrl: "/a/kb-retired-01/",
          retiredAt: FIXED_TS,
          replacementArticleId: "kb-aperture",
          approvalBasis: "synthetic-m0-03",
        },
        {
          articleId: "kb-retired-02",
          formerUrl: "/a/kb-retired-02/",
          retiredAt: FIXED_TS,
        },
      ],
      sectionMappings: [
        {
          articleId: "kb-aperture",
          oldFragment: "old-slit",
          newFragment: "light-path",
          confirmationBasis: "synthetic-m0-03",
        },
      ],
      assets: [
        {
          assetId: "asset-slit",
          relativePath: "content/optics/assets/slit.svg",
          digest: sha256Prefixed(slitSvg),
          resourceVersion: sha256Prefixed(slitSvg),
          referringArticleIds: ["kb-aperture"],
        },
        {
          assetId: "asset-lens-diagram",
          relativePath: "content/optics/lens-guide/assets/lens-diagram.svg",
          digest: sha256Prefixed(lensSvg),
          resourceVersion: sha256Prefixed(lensSvg),
          referringArticleIds: ["kb-lens-guide"],
        },
      ],
    }),
  );
  add(
    `${alphaPrefix}/records/translations.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      groups: [
        {
          groupId: "tg-dof",
          categoryPath: "optics",
          primaryArticleId: "kb-depth-zh",
          members: [
            {
              articleId: "kb-depth-zh",
              language: "zh",
              isPrimary: true,
              lastReviewedSourceVersion: sha256Prefixed("tg-dof-v1"),
            },
            {
              articleId: "kb-depth-en",
              language: "en",
              isPrimary: false,
              lastReviewedSourceVersion: sha256Prefixed("tg-dof-v1"),
            },
            {
              articleId: "kb-depth-fr",
              language: "fr",
              isPrimary: false,
              lastReviewedSourceVersion: sha256Prefixed("tg-dof-v1"),
            },
          ],
        },
        {
          groupId: "tg-bayes",
          categoryPath: "probability",
          primaryArticleId: "kb-bayes-zh",
          members: [
            {
              articleId: "kb-bayes-zh",
              language: "zh",
              isPrimary: true,
              lastReviewedSourceVersion: sha256Prefixed("tg-bayes-v1"),
            },
            {
              articleId: "kb-bayes-en",
              language: "en",
              isPrimary: false,
              lastReviewedSourceVersion: sha256Prefixed("tg-bayes-v1"),
            },
            {
              articleId: "kb-bayes-fr",
              language: "fr",
              isPrimary: false,
              lastReviewedSourceVersion: sha256Prefixed("tg-bayes-v1"),
            },
          ],
        },
      ],
    }),
  );
  add(
    `${alphaPrefix}/records/sources/batch-001.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      batchId: "batch-001",
      archiveState: "pending-archival",
      recordedAt: FIXED_TS,
      sources: [
        {
          sourceId: "src-loose-a",
          originalRelativePath: "drop-off/batch-001/loose-note-a.md",
          currentRelativePath: "drop-off/batch-001/loose-note-a.md",
          byteCount: Buffer.byteLength(alphaLooseA, "utf8"),
          digest: sha256Prefixed(alphaLooseA),
          dependencies: ["drop-off/batch-001/shared-diagram.svg"],
          articleIds: ["kb-aperture"],
          commitStatus: "committed",
        },
        {
          sourceId: "src-loose-b",
          originalRelativePath: "drop-off/batch-001/loose-note-b.md",
          currentRelativePath: "drop-off/batch-001/loose-note-b.md",
          byteCount: Buffer.byteLength(alphaLooseB, "utf8"),
          digest: sha256Prefixed(alphaLooseB),
          dependencies: ["drop-off/batch-001/shared-diagram.svg"],
          articleIds: ["kb-exposure-quick"],
          commitStatus: "uncommitted",
        },
      ],
    }),
  );
  add(
    `${alphaPrefix}/records/changes/batch-init-001.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      batchId: "batch-init-001",
      repositoryKind: "knowledge",
      recordedAt: FIXED_TS,
      events: [
        {
          eventId: "ev-alpha-aperture",
          batchId: "batch-init-001",
          subjectType: "article",
          subjectId: "kb-aperture",
          affectedArticleIds: ["kb-aperture"],
          kind: "Added",
          time: FIXED_TS,
          summary: "Initial synthetic publication of aperture guide",
          promotesReaderUpdate: true,
          visibility: "public",
        },
        {
          eventId: "ev-alpha-bayes-mixed",
          batchId: "batch-init-001",
          subjectType: "article",
          subjectId: "kb-bayes-mixed",
          affectedArticleIds: ["kb-bayes-mixed"],
          kind: "Added",
          time: FIXED_TS,
          summary: "Initial synthetic publication of trilingual Bayes note",
          promotesReaderUpdate: true,
          visibility: "public",
        },
      ],
    }),
  );
  add(
    `${alphaPrefix}/records/exceptions/kb-lens-guide.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      articleId: "kb-lens-guide",
      rule: "tutorial-target",
      actualValue: 640,
      contentVersion: sha256Prefixed(alphaLensGuide),
      resourceVersion: sha256Prefixed(lensSvg),
      readingParametersVersion: 1,
      reason: "Synthetic long alignment tutorial kept as one cohesive page",
      userConfirmed: true,
      confirmedDate: FIXED_DATE,
    }),
  );
  add(
    `${alphaPrefix}/records/approvals/scope-field-only.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      scopeId: "scope-field-only",
      selectionMode: "selected",
      roots: ["kb-shared-title-field"],
      memberArticleIds: ["kb-shared-title-field"],
      sourceChangeSequence: 1,
      imageChangeSequence: 0,
      variantBindings: [
        {
          articleId: "kb-shared-title-field",
          sourceKind: "variant",
          variantRevision: "rev-1",
          contentDigest: sha256Prefixed(alphaSharedFieldVariant),
        },
      ],
      deliveredFiles: [
        {
          relativePath: "a/kb-shared-title-field/index.html",
          byteCount: Buffer.byteLength(alphaSharedFieldVariant, "utf8"),
          digest: sha256Prefixed(alphaSharedFieldVariant),
        },
      ],
      reviewerConfirmed: true,
      reviewedAt: FIXED_TS,
    }),
  );

  // --- Library Beta: distinct libraryId, overlapping articleIds, NO home index.md ---
  const betaPrefix = "libraries/lib-beta";
  add(
    `${betaPrefix}/knowledge.config.json`,
    toJson({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "lib-beta",
      name: "Library",
      readingParameters: {
        version: 1,
        zhCharsPerMin: 350,
        enWordsPerMin: 220,
        frWordsPerMin: 180,
        codeNonBlankLinesPerMin: 30,
        displayMathSeconds: 12,
        ordinaryFigureSeconds: 15,
        complexFigureSeconds: 30,
      },
    }),
  );
  add(`${betaPrefix}/content/acoustics/assets/wave.svg`, waveSvg);
  add(
    `${betaPrefix}/content/acoustics/aperture.md`,
    [
      "---",
      "id: kb-aperture",
      "title: Acoustic port aperture",
      "language: en",
      "type: concept",
      "summary: Distinct Library Beta article sharing articleId kb-aperture.",
      "tags: [Acoustics]",
      "relations: []",
      "---",
      "",
      "# Acoustic port aperture",
      "",
      "## Isolation marker",
      "",
      "BetaAcousticApertureTerm verifies cross-library isolation when two libraries share kb-aperture.",
      "",
      "![Acoustic wave profile](assets/wave.svg)",
      "",
    ].join("\n"),
  );
  add(
    `${betaPrefix}/content/acoustics/mixed-bayes.md`,
    [
      "---",
      "id: kb-bayes-mixed",
      "title: Acoustic estimation notes",
      "language: en",
      "type: concept",
      "summary: Distinct Library Beta trilingual article sharing kb-bayes-mixed.",
      "tags: [Acoustics, Probability]",
      "relations: []",
      "---",
      "",
      "# Acoustic estimation notes",
      "",
      "## Mixed paragraph",
      "",
      '条件概率 governs acoustic Bayes filtering and <span lang="fr">probabilité conditionnelle</span> under BetaMixedSentinelTerm.',
      "",
    ].join("\n"),
  );
  add(
    `${betaPrefix}/content/acoustics/resonance-en.md`,
    [
      "---",
      "id: kb-resonance-en",
      "title: Cavity resonance",
      "language: en",
      "type: concept",
      "summary: Primary English resonance article in Library Beta.",
      "tags: [Acoustics]",
      "translationGroupId: tg-resonance",
      "translationPrimary: true",
      "relations: []",
      "---",
      "",
      "# Cavity resonance",
      "",
      "## Modes",
      "",
      "Standing waves reinforce frequencies matching the enclosure geometry.",
      "",
    ].join("\n"),
  );
  add(
    `${betaPrefix}/content/acoustics/resonance-fr.md`,
    [
      "---",
      "id: kb-resonance-fr",
      "title: Résonance de cavité",
      "language: fr",
      "type: concept",
      "summary: Version française pour le groupe tg-resonance.",
      "tags: [Acoustics]",
      "translationGroupId: tg-resonance",
      "translationPrimary: false",
      "relations: []",
      "---",
      "",
      "# Résonance de cavité",
      "",
      "## Paires accentuées",
      "",
      "À l'école (et non ecole), on mesure où et ou se forment les nœuds acoustiques.",
      "",
    ].join("\n"),
  );
  add(
    `${betaPrefix}/records/identities.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-beta",
      retiredArticles: [],
      sectionMappings: [],
      assets: [
        {
          assetId: "asset-beta-wave",
          relativePath: "content/acoustics/assets/wave.svg",
          digest: sha256Prefixed(waveSvg),
          resourceVersion: sha256Prefixed(waveSvg),
          referringArticleIds: ["kb-aperture"],
        },
      ],
    }),
  );
  add(
    `${betaPrefix}/records/translations.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-beta",
      groups: [
        {
          groupId: "tg-resonance",
          categoryPath: "acoustics",
          primaryArticleId: "kb-resonance-en",
          members: [
            {
              articleId: "kb-resonance-en",
              language: "en",
              isPrimary: true,
              lastReviewedSourceVersion: sha256Prefixed("tg-resonance-v1"),
            },
            {
              articleId: "kb-resonance-fr",
              language: "fr",
              isPrimary: false,
              lastReviewedSourceVersion: sha256Prefixed("tg-resonance-v1"),
            },
          ],
        },
      ],
    }),
  );
  add(
    `${betaPrefix}/records/changes/batch-beta-001.json`,
    toJson({
      schemaVersion: 1,
      libraryId: "lib-beta",
      batchId: "batch-beta-001",
      repositoryKind: "knowledge",
      recordedAt: FIXED_TS,
      events: [
        {
          eventId: "ev-beta-aperture",
          batchId: "batch-beta-001",
          subjectType: "article",
          subjectId: "kb-aperture",
          affectedArticleIds: ["kb-aperture"],
          kind: "Added",
          time: FIXED_TS,
          summary: "Initial synthetic publication of acoustic port aperture",
          promotesReaderUpdate: true,
          visibility: "public",
        },
      ],
    }),
  );

  // --- Invalid published controls ---
  const badPrefix = "controls/invalid-published";
  add(
    `${badPrefix}/missing-image.md`,
    [
      "---",
      "id: kb-bad-img",
      "title: Missing image control",
      "language: en",
      "type: concept",
      "summary: Deliberately broken image reference.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Missing image control",
      "",
      "![Absent image](assets/missing-figure.svg)",
      "",
    ].join("\n"),
  );
  add(
    `${badPrefix}/broken-link.md`,
    [
      "---",
      "id: kb-bad-link",
      "title: Broken link control",
      "language: en",
      "type: concept",
      "summary: Deliberately broken relative link.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Broken link control",
      "",
      "See [Nonexistent](nonexistent-article.md).",
      "",
    ].join("\n"),
  );
  add(
    `${badPrefix}/path-escape.md`,
    [
      "---",
      "id: kb-bad-escape",
      "title: Path escape control",
      "language: en",
      "type: concept",
      "summary: Deliberately escaping relative path.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Path escape control",
      "",
      "![Escape](../../outside/secret.svg)",
      "",
    ].join("\n"),
  );
  add(
    `${badPrefix}/malformed-aliases.md`,
    [
      "---",
      "id: kb-bad-aliases",
      "title: Malformed aliases control",
      "language: en",
      "type: concept",
      "summary: Deliberate blank and duplicate normalized aliases.",
      'aliases: ["DOF", "  ", "dof"]',
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Malformed aliases control",
      "",
      "Contains invalid alias list for F02/RT-05 rejection tests.",
      "",
    ].join("\n"),
  );
  add(
    `${badPrefix}/duplicate-id-a.md`,
    [
      "---",
      "id: kb-dup-01",
      "title: Duplicate ID A",
      "language: en",
      "type: concept",
      "summary: First article sharing kb-dup-01.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Duplicate ID A",
      "",
    ].join("\n"),
  );
  add(
    `${badPrefix}/duplicate-id-b.md`,
    [
      "---",
      "id: kb-dup-01",
      "title: Duplicate ID B",
      "language: en",
      "type: concept",
      "summary: Second article sharing kb-dup-01.",
      "tags: []",
      "relations: []",
      "---",
      "",
      "# Duplicate ID B",
      "",
    ].join("\n"),
  );
  add(
    `${badPrefix}/invalid-knowledge-config.json`,
    toJson({
      schemaVersion: 1,
      articleFormatVersion: 1,
      libraryId: "INVALID_UPPER",
      name: "Library",
      basePath: "/nested-forbidden",
      readingParameters: {
        version: 1,
        zhCharsPerMin: 350,
        enWordsPerMin: 220,
        frWordsPerMin: 220,
        codeNonBlankLinesPerMin: 30,
        displayMathSeconds: 12,
        ordinaryFigureSeconds: 15,
        complexFigureSeconds: 30,
      },
    }),
  );

  // --- Synthetic Personal Store Fixtures ---
  const alphaDigest = sha256Prefixed(alphaAperture);
  const alphaSelectionAnchor = {
    scope: "selection",
    contentVersion: alphaDigest,
    textVersion: "1.0.0",
    startBlockId: "blk-2",
    endBlockId: "blk-2",
    startOffset: 2,
    endOffset: 47,
    selectedText: "narrower slit produces a wider central fringe",
    prefixContext: "A ",
    suffixContext: ", and every",
  };
  const alphaArticleAnchor = {
    scope: "article",
    contentVersion: alphaDigest,
    textVersion: "1.0.0",
  };

  add(
    "personal/lib-alpha-personal/favorites.json",
    toJson({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      revision: 2,
      items: [
        { articleId: "kb-aperture", favoritedAt: FIXED_TS, revision: 1 },
        {
          articleId: "kb-retired-01",
          favoritedAt: FIXED_TS,
          revision: 2,
          retired: true,
        },
      ],
    }),
  );
  add(
    "personal/lib-alpha-personal/active/kb-aperture/note-a-001.json",
    toJson({
      schemaVersion: 1,
      noteId: "note-a-001",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 1,
      category: "Question",
      agentKeepOut: false,
      body: "How does slit height affect the vertical diffraction envelope?",
      initialAnchor: alphaArticleAnchor,
      anchor: alphaArticleAnchor,
      processingState: "Active",
      attachmentState: "Attached",
      createdAt: FIXED_TS,
      updatedAt: FIXED_TS,
    }),
  );
  add(
    "personal/lib-alpha-personal/active/kb-aperture/note-a-002.json",
    toJson({
      schemaVersion: 1,
      noteId: "note-a-002",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 1,
      category: "Bookmark",
      agentKeepOut: false,
      body: "",
      highlightColor: "Yellow",
      initialAnchor: alphaSelectionAnchor,
      anchor: alphaSelectionAnchor,
      processingState: "Active",
      attachmentState: "Attached",
      createdAt: FIXED_TS,
      updatedAt: FIXED_TS,
    }),
  );
  add(
    "personal/lib-alpha-personal/active/kb-aperture/note-a-003.json",
    toJson({
      schemaVersion: 1,
      noteId: "note-a-003",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 1,
      category: "Personal Note",
      agentKeepOut: true,
      body: "Protected synthetic token SYNTH_PROTECTED_ALPHA_01 must never leak.",
      initialAnchor: alphaArticleAnchor,
      anchor: alphaArticleAnchor,
      processingState: "Active",
      attachmentState: "Attached",
      createdAt: FIXED_TS,
      updatedAt: FIXED_TS,
    }),
  );
  add(
    "personal/lib-alpha-personal/withdrawn/kb-aperture/note-a-004.json",
    toJson({
      schemaVersion: 1,
      noteId: "note-a-004",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 2,
      category: "Improvement",
      agentKeepOut: false,
      body: "Add an extra numeric stop comparison table.",
      initialAnchor: alphaArticleAnchor,
      anchor: alphaArticleAnchor,
      processingState: "Withdrawn",
      attachmentState: "Attached",
      createdAt: FIXED_TS,
      updatedAt: FIXED_TS,
    }),
  );
  add(
    "personal/lib-alpha-personal/archive/2026/note-a-005.json",
    toJson({
      schemaVersion: 1,
      noteId: "note-a-005",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 2,
      category: "Question",
      agentKeepOut: false,
      body: "Does f/4 to f/2.8 double opening area for fixed focal length?",
      initialAnchor: alphaArticleAnchor,
      anchor: alphaArticleAnchor,
      processingState: "Archived",
      attachmentState: "Attached",
      createdAt: FIXED_TS,
      updatedAt: FIXED_TS,
      archiveYear: "2026",
      resolution: {
        noteId: "note-a-005",
        batchId: "pbatch-001",
        processedAt: FIXED_TS,
        resultSummary: "Answer-only IDE clarification without article edit.",
      },
    }),
  );
  add(
    "personal/lib-alpha-personal/archive/2026/note-a-006.json",
    toJson({
      schemaVersion: 1,
      noteId: "note-a-006",
      libraryId: "lib-alpha",
      articleId: "kb-aperture",
      revision: 2,
      category: "Correction",
      agentKeepOut: false,
      body: "Clarify monochromatic assumption in caption.",
      initialAnchor: alphaArticleAnchor,
      anchor: alphaArticleAnchor,
      processingState: "Archived",
      attachmentState: "Attached",
      createdAt: FIXED_TS,
      updatedAt: FIXED_TS,
      archiveYear: "2026",
      resolution: {
        noteId: "note-a-006",
        batchId: "pbatch-001",
        processedAt: FIXED_TS,
        resultSummary: "Updated note callout wording.",
        knowledgeCommitRef: "synthetic-commit-0001",
      },
    }),
  );
  add(
    "personal/lib-alpha-personal/records/changes/pbatch-001.json",
    toJson({
      schemaVersion: 1,
      libraryId: "lib-alpha",
      batchId: "pbatch-001",
      repositoryKind: "personal",
      recordedAt: FIXED_TS,
      snapshotSummary: {
        added: 4,
        updated: 1,
        archived: 2,
      },
      events: [
        {
          eventId: "ev-pbatch-001",
          batchId: "pbatch-001",
          subjectType: "personal-snapshot",
          subjectId: "pbatch-001",
          affectedArticleIds: ["kb-aperture"],
          kind: "Updated",
          time: FIXED_TS,
          summary: "Aggregate synthetic snapshot counts only",
          visibility: "private",
        },
      ],
    }),
  );

  const betaApertureDigest = sha256Prefixed(
    files.get(`${betaPrefix}/content/acoustics/aperture.md`) ?? "",
  );
  add(
    "personal/lib-beta-personal/favorites.json",
    toJson({
      schemaVersion: 1,
      libraryId: "lib-beta",
      revision: 1,
      items: [{ articleId: "kb-aperture", favoritedAt: FIXED_TS, revision: 1 }],
    }),
  );
  add(
    "personal/lib-beta-personal/active/kb-aperture/note-b-001.json",
    toJson({
      schemaVersion: 1,
      noteId: "note-b-001",
      libraryId: "lib-beta",
      articleId: "kb-aperture",
      revision: 1,
      category: "Question",
      agentKeepOut: false,
      body: "Verify Beta personal note stays isolated from Alpha kb-aperture.",
      initialAnchor: {
        scope: "article",
        contentVersion: betaApertureDigest,
        textVersion: "1.0.0",
      },
      anchor: {
        scope: "article",
        contentVersion: betaApertureDigest,
        textVersion: "1.0.0",
      },
      processingState: "Active",
      attachmentState: "Attached",
      createdAt: FIXED_TS,
      updatedAt: FIXED_TS,
    }),
  );

  return files;
}

export function generateSyntheticFixtures(outputRoot: string): FixtureManifest {
  const fileMap = buildFileMap();
  const sortedPaths = [...fileMap.keys()].sort();
  const entries: ManifestEntry[] = [];

  for (const sub of ["libraries", "controls", "personal"]) {
    rmSync(join(outputRoot, sub), { recursive: true, force: true });
  }

  for (const rel of sortedPaths) {
    const content = fileMap.get(rel)!;
    const full = join(outputRoot, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
    entries.push({
      relativePath: rel,
      byteCount: Buffer.byteLength(content, "utf8"),
      sha256: sha256Prefixed(content),
    });
  }

  const manifest: FixtureManifest = {
    fixtureSetVersion: FIXTURE_SET_VERSION,
    fileCount: entries.length,
    libraries: ["lib-alpha", "lib-beta"],
    sharedArticleIds: ["kb-aperture", "kb-bayes-mixed"],
    files: entries,
  };

  const manifestPath = join(outputRoot, "manifests", "libraries-manifest.json");
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, toJson(manifest), "utf8");
  return manifest;
}

if (typeof process !== "undefined" && process.argv.includes("--write")) {
  generateSyntheticFixtures("tests/fixtures");
}
