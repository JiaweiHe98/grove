import { canonicalJson, compareCodeUnits, sha256Prefixed } from "./hash.js";

export interface HeadingVersionEntry {
  readonly level: number;
  readonly text: string;
  readonly anchor?: string;
}

export interface FootnoteVersionEntry {
  readonly id: string;
  readonly text: string;
}

export interface CodeBlockVersionEntry {
  readonly language: string;
  readonly code: string;
}

export interface MathBlockVersionEntry {
  readonly display: boolean;
  readonly tex: string;
}

/**
 * Strictly excludes filesystem paths, equivalent relative link paths,
 * and catalog metadata (tags, aliases, relations, summary, labels)
 * so moves, link rewrites, and metadata edits preserve contentVersion.
 */
export interface ContentVersionInput {
  readonly title: string;
  readonly headings: readonly HeadingVersionEntry[];
  readonly body: string;
  readonly footnotes: readonly FootnoteVersionEntry[];
  readonly codeBlocks: readonly CodeBlockVersionEntry[];
  readonly mathBlocks: readonly MathBlockVersionEntry[];
  readonly resolvedLinkTargetIds: readonly string[];
  readonly resolvedAssetIds: readonly string[];
}

export interface RelationVersionEntry {
  readonly kind: string;
  readonly target: string;
  readonly reason: string;
}

export interface MetaVersionInput {
  readonly summary: string;
  readonly tags: readonly string[];
  readonly aliases: readonly string[];
  readonly relations: readonly RelationVersionEntry[];
  readonly labels: readonly string[];
}

export interface ResourceDependencyVersion {
  readonly assetId: string;
  readonly version: string;
}

export interface ResourceVersionInput {
  readonly bytes: Uint8Array | string;
  readonly dependencies?: readonly ResourceDependencyVersion[];
}

export interface ArticleVersionSnapshot {
  readonly articleId: string;
  readonly route: string;
  readonly relativePath: string;
  readonly contentVersion: string;
  readonly metaVersion: string;
  readonly resourceVersions: Readonly<Record<string, string>>;
  readonly buildId: string;
}

export type ChangeEffectKind =
  | "none"
  | "move-only"
  | "catalog-metadata-edit"
  | "body-edit"
  | "same-name-image-replacement"
  | "combined";

export interface ChangeEffects {
  readonly changeKind: ChangeEffectKind;
  readonly articleIdChanged: boolean;
  readonly routeChanged: boolean;
  readonly pathChanged: boolean;
  readonly contentVersionChanged: boolean;
  readonly metaVersionChanged: boolean;
  readonly resourceVersionChanged: boolean;
  readonly buildIdChanged: boolean;
  readonly contentUpdateDateChanged: boolean;
  readonly affectedArticlesUpdated: boolean;
  readonly translationStaled: boolean;
  readonly approvalInvalidated: boolean;
}

function normalizeNewlines(text: string): string {
  return text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

function sortedUnique(items: readonly string[]): string[] {
  return [...new Set(items)].sort();
}

export function computeContentVersion(input: ContentVersionInput): string {
  const canonical = {
    title: normalizeNewlines(input.title),
    headings: input.headings.map((h) => ({
      level: h.level,
      text: normalizeNewlines(h.text),
      anchor: h.anchor,
    })),
    body: normalizeNewlines(input.body),
    footnotes: input.footnotes.map((fn) => ({
      id: fn.id,
      text: normalizeNewlines(fn.text),
    })),
    codeBlocks: input.codeBlocks.map((cb) => ({
      language: cb.language,
      code: normalizeNewlines(cb.code),
    })),
    mathBlocks: input.mathBlocks.map((mb) => ({
      display: mb.display,
      tex: normalizeNewlines(mb.tex),
    })),
    resolvedLinkTargetIds: [...input.resolvedLinkTargetIds],
    resolvedAssetIds: [...input.resolvedAssetIds],
  };
  return sha256Prefixed(canonicalJson(canonical));
}

export function computeMetaVersion(input: MetaVersionInput): string {
  const relations = [...input.relations]
    .map((rel) => ({
      kind: rel.kind,
      target: rel.target,
      reason: normalizeNewlines(rel.reason),
    }))
    .sort((a, b) => {
      if (a.kind !== b.kind) return compareCodeUnits(a.kind, b.kind);
      if (a.target !== b.target) return compareCodeUnits(a.target, b.target);
      return compareCodeUnits(a.reason, b.reason);
    });

  const aliases = [...input.aliases]
    .map((a) => a.trim())
    .sort((a, b) => {
      const an = a.normalize("NFC").toLowerCase();
      const bn = b.normalize("NFC").toLowerCase();
      if (an !== bn) return compareCodeUnits(an, bn);
      return compareCodeUnits(a, b);
    });

  const canonical = {
    summary: normalizeNewlines(input.summary),
    tags: sortedUnique(input.tags),
    aliases,
    relations,
    labels: sortedUnique(input.labels),
  };
  return sha256Prefixed(canonicalJson(canonical));
}

export function computeAssetDigest(bytes: Uint8Array | string): string {
  return sha256Prefixed(bytes);
}

export function computeResourceVersion(input: ResourceVersionInput): string {
  const digest = computeAssetDigest(input.bytes);
  const dependencies = [...(input.dependencies ?? [])].sort((a, b) => {
    if (a.assetId !== b.assetId) return compareCodeUnits(a.assetId, b.assetId);
    return compareCodeUnits(a.version, b.version);
  });
  return sha256Prefixed(canonicalJson({ digest, dependencies }));
}

function resourceMapsEqual(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const aKeys = Object.keys(a).sort();
  const bKeys = Object.keys(b).sort();
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    const key = aKeys[i]!;
    if (key !== bKeys[i]) return false;
    if (a[key] !== b[key]) return false;
  }
  return true;
}

export function evaluateChangeEffects(
  before: ArticleVersionSnapshot,
  after: ArticleVersionSnapshot,
): ChangeEffects {
  const articleIdChanged = before.articleId !== after.articleId;
  const routeChanged = before.route !== after.route;
  const pathChanged = before.relativePath !== after.relativePath;
  const contentVersionChanged = before.contentVersion !== after.contentVersion;
  const metaVersionChanged = before.metaVersion !== after.metaVersion;
  const resourceVersionChanged = !resourceMapsEqual(
    before.resourceVersions,
    after.resourceVersions,
  );
  const buildIdChanged = before.buildId !== after.buildId;

  const contentUpdateDateChanged =
    contentVersionChanged || resourceVersionChanged;
  const translationStaled = contentVersionChanged || resourceVersionChanged;
  const affectedArticlesUpdated =
    contentVersionChanged ||
    resourceVersionChanged ||
    metaVersionChanged ||
    pathChanged;
  const approvalInvalidated =
    articleIdChanged ||
    routeChanged ||
    pathChanged ||
    contentVersionChanged ||
    metaVersionChanged ||
    resourceVersionChanged ||
    buildIdChanged;

  const activeChanges = [
    pathChanged,
    metaVersionChanged,
    contentVersionChanged,
    resourceVersionChanged,
  ].filter(Boolean).length;

  let changeKind: ChangeEffectKind = "none";
  if (activeChanges > 1) {
    changeKind = "combined";
  } else if (pathChanged) {
    changeKind = "move-only";
  } else if (metaVersionChanged) {
    changeKind = "catalog-metadata-edit";
  } else if (contentVersionChanged) {
    changeKind = "body-edit";
  } else if (resourceVersionChanged) {
    changeKind = "same-name-image-replacement";
  }

  return {
    changeKind,
    articleIdChanged,
    routeChanged,
    pathChanged,
    contentVersionChanged,
    metaVersionChanged,
    resourceVersionChanged,
    buildIdChanged,
    contentUpdateDateChanged,
    affectedArticlesUpdated,
    translationStaled,
    approvalInvalidated,
  };
}
