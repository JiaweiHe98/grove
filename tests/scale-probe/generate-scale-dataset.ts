import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SCALE_DATASET_VERSION = "1.0.0";
export const SCALE_CATEGORY_COUNT = 20;
export const SCALE_FIXED_TIMESTAMP = "2026-12-28T12:00:00Z";
export const SCALE_LIBRARY_ID = "lib-scale-probe";

const PRNG_SEED = 0x67726f76;

const ARTICLE_TYPES = [
  "concept",
  "quick-note",
  "tutorial",
  "deep-dive",
  "reference",
] as const;

const LANGUAGES = ["en", "zh", "fr"] as const;

const TAG_VOCABULARY = [
  "optics",
  "probability",
  "photography",
  "acoustics",
  "thermodynamics",
  "algorithms",
  "topology",
  "linguistics",
  "cartography",
  "signal-processing",
  "colorimetry",
  "mechanics",
  "typography",
  "metallurgy",
  "astronomy",
  "hydraulics",
  "geometry",
  "crystallography",
  "meteorology",
  "botany",
  "semantics",
  "kinematics",
  "electromagnetism",
  "metrology",
] as const;

const EN_CLAUSES = [
  "Collimated light enters the front doublet at a fixed stop diameter before converging on the sensor plane.",
  "Adjusting aperture by one stop doubles or halves the transmitted flux while altering depth of field.",
  "Conditional probability updates the prior belief once an independent observation constrains the sample space.",
  "Deterministic indexing preserves canonical ordering across builds so incremental caches stay auditable.",
  "Discrete sampling along a wave front captures phase curvature without requiring continuous interpolation.",
  "Controlled calibration ramps reveal highlight headroom and shadow granularity under uniform illumination.",
] as const;

const ZH_CLAUSES = [
  "当焦距、快门速度与环境亮度固定时，将光圈从 f/4 调至 f/2.8 可使进光面积约增加一倍。",
  "条件概率在给定观测证据后重新分配样本空间的权重，同时保持归一化约束。",
  "景深不仅取决于光圈大小，还与物距、焦距以及可接受的弥散圆直径有关。",
  "在混合语言文档中，统一的块级坐标能确保跨段落定位与增量重建的结果一致。",
  "通过比较基准斜坡图像的亮度梯度，可以区分高光截断与暗部噪声放大。",
  "静态分片将导航树、别名表与按需预览拆离正文页面，避免随文章数量呈平方级膨胀。",
] as const;

const FR_CLAUSES = [
  "La probabilité conditionnelle réévalue la vraisemblance d'un événement lorsque l'observation restreint l'espace.",
  "À l'école d'optique, la résolution d'une lentille dépend de l'ouverture utile et de la longueur d'onde.",
  "La profondeur de champ varie selon le diaphragme, la focale et la distance où la mise au point est réglée.",
  "Une méthode déterministe garantit la reproductibilité des essais et l'intégrité des empreintes numériques.",
  "L'équilibre entre exposition et sensibilité préserve les nuances dans les hautes lumières comme dans les ombres.",
  "Le découpage en fragments indépendants limite le volume chargé lors d'un aperçu ponctuel.",
] as const;

const MIXED_CLAUSES = [
  "Compare Bayes theorem (条件概率) with probabilité conditionnelle when calibrating aperture (光圈) and depth of field (景深).",
  "In école optics labs, ISO sensitivity interacts with 光圈 flux and résolution where où the focal plane meets the stop.",
  "Le modèle Bayes relie 条件概率 et l'estimation spectrale pour vérifier la collimation du faisceau.",
] as const;

const RELATION_KINDS = [
  "related",
  "prerequisites",
  "further-reading",
  "applications",
  "next-steps",
  "see-also",
] as const;

export interface ScaleDatasetManifest {
  readonly datasetVersion: string;
  readonly articleCount: number;
  readonly categoryCount: number;
  readonly totalBytes: number;
  readonly manifestDigest: string;
}

export interface GeneratedScaleDataset {
  readonly rootDir: string;
  readonly manifest: ScaleDatasetManifest;
  readonly categoryIds: readonly string[];
  readonly articlePaths: readonly string[];
}

interface ManifestRecord {
  readonly relativePath: string;
  readonly byteCount: number;
  readonly sha256: string;
}

/** Deterministic mulberry32 PRNG keyed by a 32-bit unsigned seed. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function pad5(value: number): string {
  return String(value).padStart(5, "0");
}

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function pick<T>(items: readonly T[], index: number): T {
  const item = items[index % items.length];
  if (item === undefined) {
    throw new Error("Cannot pick from an empty constant list");
  }
  return item;
}

function buildSvgAsset(catSlug: string, variant: "a" | "b"): string {
  const accent = variant === "a" ? "#2f6f4e" : "#355c7d";
  const label = `${catSlug} diagram ${variant.toUpperCase()}`;
  return (
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120" width="320" height="120" role="img" aria-labelledby="t">',
      `  <title id="t">${label}</title>`,
      '  <rect width="320" height="120" fill="#f7f7f5" stroke="#d9d9d5"/>',
      `  <line x1="20" y1="60" x2="300" y2="60" stroke="${accent}" stroke-width="2"/>`,
      `  <circle cx="${variant === "a" ? 120 : 200}" cy="60" r="24" fill="none" stroke="${accent}" stroke-width="2"/>`,
      `  <text x="160" y="106" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#37352f">${label}</text>`,
      "</svg>",
    ].join("\n") + "\n"
  );
}

function buildKnowledgeConfig(): string {
  const config = {
    schemaVersion: 1,
    articleFormatVersion: 1,
    libraryId: SCALE_LIBRARY_ID,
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
  };
  return JSON.stringify(config, null, 2) + "\n";
}

function buildCategoryIndexMarkdown(
  catIndex: number,
  memberArticles: readonly { readonly id: string; readonly title: string }[],
): string {
  const catSlug = `cat-${pad2(catIndex)}`;
  const id = `${catSlug}-index`;
  const title = `Category ${pad2(catIndex)} optics and models index`;
  const lang = pick(LANGUAGES, catIndex);
  const tagA = pick(TAG_VOCABULARY, catIndex);
  const tagB = pick(TAG_VOCABULARY, catIndex + 5);
  const previewMembers = memberArticles.slice(0, 10);
  const listLines = previewMembers.map(
    (m) => `- [${m.title}](${m.id}.md) — deterministic synthetic entry.`,
  );

  return [
    "---",
    `id: ${id}`,
    `title: ${title}`,
    `language: ${lang}`,
    "type: index",
    `summary: Deterministic category index for ${catSlug} covering ${String(memberArticles.length)} synthetic articles.`,
    `tags: [${tagA}, ${tagB}]`,
    `aliases: ["CAT-${pad2(catIndex)}", "Catégorie ${pad2(catIndex)}"]`,
    `updatedAt: "${SCALE_FIXED_TIMESTAMP}"`,
    "relations: []",
    "---",
    "",
    `# ${title}`,
    "",
    pick(MIXED_CLAUSES, catIndex),
    "",
    "## Entry guide",
    "",
    ...listLines,
    "",
  ].join("\n");
}

function buildArticleMarkdown(
  globalArticleIndex: number,
  catIndex: number,
  totalRegularArticles: number,
  categoryCount: number,
): {
  readonly id: string;
  readonly title: string;
  readonly relativePath: string;
  readonly content: string;
} {
  const rng = mulberry32((PRNG_SEED ^ (globalArticleIndex * 2654435761)) >>> 0);
  const r1 = Math.floor(rng() * 10000);
  const r2 = Math.floor(rng() * 10000);
  const catSlug = `cat-${pad2(catIndex)}`;
  const id = `art-${pad5(globalArticleIndex)}`;
  const relativePath = `content/${catSlug}/${id}.md`;
  const lang = pick(LANGUAGES, globalArticleIndex);
  const type = pick(ARTICLE_TYPES, globalArticleIndex);

  const titlePrefix =
    lang === "zh"
      ? `合成光学与概率模型 ${pad5(globalArticleIndex)}`
      : lang === "fr"
        ? `Étude d'optique et probabilité ${pad5(globalArticleIndex)}`
        : `Synthetic optics and probability note ${pad5(globalArticleIndex)}`;

  const tag1 = pick(TAG_VOCABULARY, r1);
  const tag2 = pick(
    TAG_VOCABULARY,
    r1 + 1 + (r2 % (TAG_VOCABULARY.length - 1)),
  );
  const tag3 = pick(TAG_VOCABULARY, catIndex + 3);
  const uniqueTags: string[] = [];
  for (const tag of [tag1, tag2, tag3]) {
    if (!uniqueTags.includes(tag)) uniqueTags.push(tag);
  }

  const aliasList =
    globalArticleIndex % 2 === 0
      ? [
          `SYN-${pad5(globalArticleIndex)}`,
          `Modèle ${pad5(globalArticleIndex)}`,
        ]
      : [`MOD-${pad5(globalArticleIndex)}`];

  const relCount = 1 + (globalArticleIndex % 3);
  const relationLines: string[] = [];
  const relatedTargets: {
    readonly id: string;
    readonly relPath: string;
  }[] = [];
  for (let i = 0; i < relCount; i++) {
    const targetIdx =
      (globalArticleIndex + 1 + i * 7 + (r1 % 11)) % totalRegularArticles;
    const resolvedIdx =
      targetIdx === globalArticleIndex
        ? (targetIdx + 1) % totalRegularArticles
        : targetIdx;
    const targetId = `art-${pad5(resolvedIdx)}`;
    const targetCat = `cat-${pad2(resolvedIdx % categoryCount)}`;
    const relPath =
      targetCat === catSlug
        ? `${targetId}.md`
        : `../${targetCat}/${targetId}.md`;
    const kind = pick(RELATION_KINDS, globalArticleIndex + i);
    relationLines.push(`  - kind: ${kind}`);
    relationLines.push(`    target: ${targetId}`);
    relationLines.push(
      `    reason: Deterministic link ${String(i + 1)} from ${id} to ${targetId}.`,
    );
    relatedTargets.push({ id: targetId, relPath });
  }

  const svgName =
    globalArticleIndex % 2 === 0 ? "diagram-a.svg" : "diagram-b.svg";
  const complexLine =
    globalArticleIndex % 5 === 0
      ? ["complexFigures:", `  - assets/${svgName}`]
      : [];

  const enP = `${pick(EN_CLAUSES, r1)} ${pick(EN_CLAUSES, r2)} Reference token t-${pad5(globalArticleIndex)} and parameter k=${String((r1 % 47) + 1)}.`;
  const zhP = `${pick(ZH_CLAUSES, r1 + 1)} ${pick(ZH_CLAUSES, r2 + 2)} 编号 ${pad5(globalArticleIndex)}，系数 k=${String((r2 % 31) + 1)}。`;
  const frP = `${pick(FR_CLAUSES, r1 + 2)} ${pick(FR_CLAUSES, r2 + 3)} Indice ${pad5(globalArticleIndex)} et paramètre k=${String((globalArticleIndex % 29) + 1)}.`;
  const mixedP = `${pick(MIXED_CLAUSES, globalArticleIndex)} See inline relation $a_{${String((r1 % 9) + 1)}} \\sin\\theta = \\lambda$ and cross-link [${relatedTargets[0]?.id ?? "index"}](${relatedTargets[0]?.relPath ?? "index.md"}).`;

  const codeBlock = [
    "```ts",
    `export function computeGain_${pad5(globalArticleIndex)}(flux: number, stop: number): number {`,
    `  const scale = ${(1 + (globalArticleIndex % 7) * 0.25).toFixed(2)};`,
    "  if (stop <= 0) return 0;",
    "  const normalized = flux / (stop * stop);",
    "  return normalized * scale;",
    "}",
    "```",
  ].join("\n");

  const mathBlock = [
    "$$",
    `P(A_{${String(globalArticleIndex % 13)}} \\mid B) = \\frac{P(B \\mid A_{${String(globalArticleIndex % 13)}}) P(A_{${String(globalArticleIndex % 13)}})}{P(B)}`,
    "$$",
  ].join("\n");

  const summary = `Synthetic ${lang} ${type} article ${pad5(globalArticleIndex)} covering 光圈, Bayes and probabilité conditionnelle.`;

  const content = [
    "---",
    `id: ${id}`,
    `title: ${titlePrefix}`,
    `language: ${lang}`,
    `type: ${type}`,
    `summary: ${summary}`,
    `tags: [${uniqueTags.join(", ")}]`,
    `aliases: [${aliasList.map((a) => JSON.stringify(a)).join(", ")}]`,
    `updatedAt: "${SCALE_FIXED_TIMESTAMP}"`,
    ...complexLine,
    "relations:",
    ...relationLines,
    "---",
    "",
    `# ${titlePrefix}`,
    "",
    mixedP,
    "",
    "## Core observations",
    "",
    enP,
    "",
    zhP,
    "",
    frP,
    "",
    `![Synthetic diagram for ${catSlug} shared across articles](assets/${svgName})`,
    "",
    `*Figure 1. Shared ${catSlug} diagram illustrating calibrated optical flux for ${id}.*`,
    "",
    "## Formal model",
    "",
    mathBlock,
    "",
    codeBlock,
    "",
  ].join("\n");

  return { id, title: titlePrefix, relativePath, content };
}

function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Generates a deterministic Grove synthetic knowledge library of exact size
 * `articleCount` (including `categoryCount` category indexes) inside `targetDir`.
 */
export function generateScaleDataset(
  targetDir: string,
  articleCount: number,
  categoryCount: number = SCALE_CATEGORY_COUNT,
): GeneratedScaleDataset {
  if (!Number.isInteger(articleCount) || articleCount < categoryCount) {
    throw new Error(
      `articleCount must be an integer >= ${String(categoryCount)}, received ${String(articleCount)}`,
    );
  }
  if (!Number.isInteger(categoryCount) || categoryCount < 1) {
    throw new Error(
      `categoryCount must be a positive integer, received ${String(categoryCount)}`,
    );
  }

  const regularArticleCount = articleCount - categoryCount;
  const manifestRecords: ManifestRecord[] = [];
  const categoryIds: string[] = [];
  const articlePaths: string[] = [];
  const membersByCategory: Array<
    Array<{ readonly id: string; readonly title: string }>
  > = Array.from({ length: categoryCount }, () => []);

  mkdirSync(targetDir, { recursive: true });

  const writeTracked = (relativePath: string, content: string): void => {
    const buf = Buffer.from(content, "utf8");
    writeFileSync(join(targetDir, relativePath), buf);
    manifestRecords.push({
      relativePath,
      byteCount: buf.byteLength,
      sha256: `sha256:${createHash("sha256").update(buf).digest("hex")}`,
    });
  };

  writeTracked("knowledge.config.json", buildKnowledgeConfig());

  for (let c = 0; c < categoryCount; c++) {
    const catSlug = `cat-${pad2(c)}`;
    categoryIds.push(catSlug);
    mkdirSync(join(targetDir, "content", catSlug, "assets"), {
      recursive: true,
    });
    writeTracked(
      `content/${catSlug}/assets/diagram-a.svg`,
      buildSvgAsset(catSlug, "a"),
    );
    writeTracked(
      `content/${catSlug}/assets/diagram-b.svg`,
      buildSvgAsset(catSlug, "b"),
    );
  }

  for (let i = 0; i < regularArticleCount; i++) {
    const catIndex = i % categoryCount;
    const article = buildArticleMarkdown(
      i,
      catIndex,
      regularArticleCount,
      categoryCount,
    );
    writeTracked(article.relativePath, article.content);
    articlePaths.push(article.relativePath);
    membersByCategory[catIndex]?.push({ id: article.id, title: article.title });
  }

  for (let c = 0; c < categoryCount; c++) {
    const catSlug = `cat-${pad2(c)}`;
    const members = membersByCategory[c] ?? [];
    const relativePath = `content/${catSlug}/index.md`;
    writeTracked(relativePath, buildCategoryIndexMarkdown(c, members));
    articlePaths.push(relativePath);
  }

  manifestRecords.sort((a, b) => compareLex(a.relativePath, b.relativePath));
  articlePaths.sort(compareLex);

  const digestHash = createHash("sha256");
  let totalBytes = 0;
  for (const record of manifestRecords) {
    totalBytes += record.byteCount;
    digestHash.update(
      `${record.relativePath}\0${String(record.byteCount)}\0${record.sha256}\n`,
      "utf8",
    );
  }

  const manifest: ScaleDatasetManifest = {
    datasetVersion: SCALE_DATASET_VERSION,
    articleCount,
    categoryCount,
    totalBytes,
    manifestDigest: `sha256:${digestHash.digest("hex")}`,
  };

  return {
    rootDir: targetDir,
    manifest,
    categoryIds,
    articlePaths,
  };
}

/** Convenience helper returning the SHA-256 hex digest of a UTF-8 string. */
export function computeContentDigest(content: string): string {
  return `sha256:${sha256Hex(content)}`;
}
