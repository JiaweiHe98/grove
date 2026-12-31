import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  GROVE_ERROR_CODES,
  GroveError,
  normalizeBasePath,
  type PublicationScopeMode,
} from "../core/index.js";
import {
  analyzeExportScope,
  buildOutOfScopeCatalog,
  buildScopedSiteModel,
  checkPublishedLibraryForBuild,
  findOutOfScopeMatches,
  scanAuthoredPartialInputs,
  scanRenderedPartialOutput,
  type ApprovalDeliveredFile,
  type ApprovalVariantBinding,
  type ExplicitInclusionCandidate,
  type OutOfScopeCategoryIndexDependency,
  type OutOfScopeRelationDependency,
  type OutOfScopeTranslationDependency,
  type PartialLeakFinding,
  type ScopedDependencyAsset,
  type ScopedDependencyLink,
} from "../content/index.js";
import {
  BUILD_MARKER_FILE,
  assertSafeTargetDir,
  atomicSwapDirectory,
  renderSiteModelToStaging,
  type OutputHygieneReport,
} from "./astro-build.js";
import {
  getLibraryDeviceDir,
  observeLibraryChangeSequences,
  resolveExportGroveHome,
} from "./change-sequences.js";
import {
  collectDeliveredFilesManifest,
  computeCandidateDigest,
  verifyExportApproval,
  writeExportApprovalRecord,
  type ApprovalVerificationResult,
  type ExportCandidateSnapshot,
} from "./export-approval.js";

export interface ExportStaticPackageOptions {
  readonly libraryDir: string;
  readonly outDir: string;
  readonly mode: PublicationScopeMode;
  readonly roots?: readonly string[];
  readonly memberArticleIds?: readonly string[];
  readonly basePath?: string;
  readonly groveHome?: string;
  readonly useVariants?: boolean;
  readonly variantRevisions?: Readonly<Record<string, string>>;
  /**
   * Optional explicit confirmation digest matching a previously reviewed
   * candidate (`candidate.candidateDigest`). When supplied and matching the
   * freshly built candidate, persists `records/approvals/{scopeId}.json`
   * outside the package and delivers the verified output.
   */
  readonly approveCandidateDigest?: string;
  readonly reviewedAt?: string;
}

export interface ExportDependencyReport {
  readonly inScopeLinks: readonly ScopedDependencyLink[];
  readonly outOfScopeLinks: readonly ScopedDependencyLink[];
  readonly brokenLinks: readonly ScopedDependencyLink[];
  readonly assets: readonly ScopedDependencyAsset[];
  readonly outOfScopeRelations: readonly OutOfScopeRelationDependency[];
  readonly outOfScopeTranslations: readonly OutOfScopeTranslationDependency[];
  readonly outOfScopeCategoryIndexes: readonly OutOfScopeCategoryIndexDependency[];
  readonly explicitInclusionCandidates: readonly ExplicitInclusionCandidate[];
}

export interface PriorTargetState {
  readonly existed: boolean;
  readonly preserved: boolean;
  readonly priorScopeId: string | null;
  readonly priorBuildId: string | null;
}

export interface ExportStaticPackageResult {
  readonly status: "delivered" | "pending-approval" | "blocked";
  readonly libraryId: string;
  readonly mode: PublicationScopeMode;
  readonly scopeId: string;
  readonly buildId: string | null;
  readonly basePath: string;
  readonly outDir: string;
  readonly roots: readonly string[];
  readonly memberArticleIds: readonly string[];
  readonly articleCount: number;
  readonly retiredCount: number;
  readonly categoryCount: number;
  readonly copiedAssetCount: number;
  readonly searchIndexedCount: number;
  readonly searchIndexBytes: number;
  readonly dependencyReport: ExportDependencyReport;
  readonly variantBindings: readonly ApprovalVariantBinding[];
  readonly leakFindings: readonly PartialLeakFinding[];
  readonly hygieneReport: OutputHygieneReport | null;
  readonly approvalRequired: boolean;
  readonly approvalVerification: ApprovalVerificationResult | null;
  readonly approvalPath: string | null;
  readonly candidate: ExportCandidateSnapshot | null;
  readonly candidateDir: string | null;
  readonly deliveredFiles: readonly ApprovalDeliveredFile[];
  readonly priorTarget: PriorTargetState;
}

function readPriorTargetState(targetOut: string): PriorTargetState {
  if (!existsSync(targetOut)) {
    return {
      existed: false,
      preserved: true,
      priorScopeId: null,
      priorBuildId: null,
    };
  }
  let priorScopeId: string | null = null;
  let priorBuildId: string | null = null;
  const markerPath = join(targetOut, BUILD_MARKER_FILE);
  if (existsSync(markerPath)) {
    try {
      const parsed = JSON.parse(readFileSync(markerPath, "utf8")) as {
        scopeId?: unknown;
        buildId?: unknown;
      };
      if (typeof parsed.scopeId === "string") priorScopeId = parsed.scopeId;
      if (typeof parsed.buildId === "string") priorBuildId = parsed.buildId;
    } catch {
      // Ignore unreadable marker.
    }
  }
  return {
    existed: true,
    preserved: true,
    priorScopeId,
    priorBuildId,
  };
}

/**
 * Produces a standalone static Grove export package for `full`, `category`, or
 * `selected` scope under docs/02 Section 4 and docs/10:
 *
 * - Validates published knowledge via `checkPublishedLibraryForBuild` (never reads personal data).
 * - Enumerates local dependencies without auto-expansion.
 * - `full` exports ignore `sharing/` variants and skip sharing approval.
 * - `category` and `selected` exports load optional scope-matched sharing variants,
 *   block identifiable out-of-scope mentions/links/image-metadata, track monotonic
 *   `$GROVE_HOME/libraries/{libraryId}/change-sequences.json`, and require an exact
 *   valid external approval at `records/approvals/{scopeId}.json` before delivery.
 * - Preserves prior `outDir` untouched on any block, pending-approval, or error.
 */
export async function exportStaticPackage(
  options: ExportStaticPackageOptions,
): Promise<ExportStaticPackageResult> {
  process.env["ASTRO_TELEMETRY_DISABLED"] = "1";

  const { check, library } = checkPublishedLibraryForBuild(options.libraryDir);
  if (!check.ok || library === undefined) {
    const first = check.blockers[0];
    throw new GroveError(
      first?.code ?? GROVE_ERROR_CODES.INVALID_CONFIG,
      first?.message ?? "Published library validation failed",
      first?.path !== undefined ? { field: first.path } : undefined,
    );
  }

  const normalizedBase = normalizeBasePath(options.basePath);
  const targetOut = assertSafeTargetDir(library.realRootDir, options.outDir);
  const priorTarget = readPriorTargetState(targetOut);
  const parentDir = dirname(targetOut);
  mkdirSync(parentDir, { recursive: true });

  const analysis = analyzeExportScope(library, {
    mode: options.mode,
    ...(options.roots !== undefined ? { roots: options.roots } : {}),
    ...(options.memberArticleIds !== undefined
      ? { memberArticleIds: options.memberArticleIds }
      : {}),
    ...(options.useVariants !== undefined
      ? { useVariants: options.useVariants }
      : {}),
    ...(options.variantRevisions !== undefined
      ? { variantRevisions: options.variantRevisions }
      : {}),
  });

  const dependencyReport: ExportDependencyReport = {
    inScopeLinks: analysis.inScopeLinks,
    outOfScopeLinks: analysis.outOfScopeLinks,
    brokenLinks: analysis.brokenLinks,
    assets: analysis.assets,
    outOfScopeRelations: analysis.outOfScopeRelations,
    outOfScopeTranslations: analysis.outOfScopeTranslations,
    outOfScopeCategoryIndexes: analysis.outOfScopeCategoryIndexes,
    explicitInclusionCandidates: analysis.explicitInclusionCandidates,
  };

  const isPartial = options.mode !== "full";
  const outOfScopeCatalog = isPartial
    ? buildOutOfScopeCatalog(library, analysis.effectiveArticles)
    : null;

  // Step 1 (partial only): Block on authored out-of-scope links or identifiable mentions.
  if (isPartial && outOfScopeCatalog !== null) {
    const authoredLeaks = scanAuthoredPartialInputs(
      analysis,
      outOfScopeCatalog,
    );
    if (authoredLeaks.length > 0) {
      return {
        status: "blocked",
        libraryId: analysis.libraryId,
        mode: options.mode,
        scopeId: analysis.scopeId,
        buildId: null,
        basePath: normalizedBase,
        outDir: targetOut,
        roots: analysis.roots,
        memberArticleIds: analysis.memberArticleIds,
        articleCount: 0,
        retiredCount: 0,
        categoryCount: 0,
        copiedAssetCount: 0,
        searchIndexedCount: 0,
        searchIndexBytes: 0,
        dependencyReport,
        variantBindings: analysis.variantBindings,
        leakFindings: authoredLeaks,
        hygieneReport: null,
        approvalRequired: true,
        approvalVerification: null,
        approvalPath: null,
        candidate: null,
        candidateDir: null,
        deliveredFiles: [],
        priorTarget,
      };
    }
  }

  // Step 2: Observe device-local monotonic change sequences (for partial approval continuity).
  const sequenceObservation = isPartial
    ? observeLibraryChangeSequences(library, options.groveHome)
    : null;

  // Step 3: Build scoped SiteModel (variants applied strictly in partial mode;
  // unsafe single-article history summaries mentioning excluded items omitted per D27).
  const siteModel = buildScopedSiteModel(library, {
    mode: options.mode,
    ...(options.roots !== undefined ? { roots: options.roots } : {}),
    ...(options.memberArticleIds !== undefined
      ? { memberArticleIds: options.memberArticleIds }
      : {}),
    basePath: normalizedBase,
    ...(isPartial && analysis.articleOverrides.size > 0
      ? { articleOverrides: analysis.articleOverrides }
      : {}),
    ...(isPartial && outOfScopeCatalog !== null
      ? {
          omitPartialEvent: (ev) =>
            findOutOfScopeMatches(ev.summary, outOfScopeCatalog).length > 0,
        }
      : {}),
  });

  const stagingDir = join(
    parentDir,
    `.grove-export-stage-${randomBytes(6).toString("hex")}`,
  );
  const cacheDir = join(
    parentDir,
    `.grove-export-cache-${randomBytes(6).toString("hex")}`,
  );

  try {
    // Step 4: Render into isolated staging and run verifyStaticOutputHygiene.
    const rendered = await renderSiteModelToStaging({
      siteModel,
      libraryRootDir: library.rootDir,
      libraryRealRootDir: library.realRootDir,
      normalizedBase,
      stagingDir,
      cacheDir,
    });

    const deliveredFiles = collectDeliveredFilesManifest(
      stagingDir,
      BUILD_MARKER_FILE,
    );

    // Step 5 (full mode): Skip sharing approval and deliver atomically.
    if (!isPartial) {
      atomicSwapDirectory(stagingDir, targetOut);
      return {
        status: "delivered",
        libraryId: siteModel.config.libraryId,
        mode: options.mode,
        scopeId: siteModel.scope.scopeId,
        buildId: siteModel.buildId,
        basePath: normalizedBase,
        outDir: targetOut,
        roots: analysis.roots,
        memberArticleIds: analysis.memberArticleIds,
        articleCount: siteModel.articles.length,
        retiredCount: siteModel.retiredNotices.length,
        categoryCount: siteModel.categories.length,
        copiedAssetCount: siteModel.assetsToCopy.length,
        searchIndexedCount: rendered.searchIndexedCount,
        searchIndexBytes: rendered.searchIndexBytes,
        dependencyReport,
        variantBindings: analysis.variantBindings,
        leakFindings: [],
        hygieneReport: rendered.hygiene,
        approvalRequired: false,
        approvalVerification: null,
        approvalPath: null,
        candidate: null,
        candidateDir: null,
        deliveredFiles,
        priorTarget: {
          ...priorTarget,
          preserved: false,
        },
      };
    }

    // Step 6 (partial mode): Post-render scan across HTML/JSON/SVG/raster metadata.
    const renderedLeaks = scanRenderedPartialOutput(
      stagingDir,
      outOfScopeCatalog!,
      BUILD_MARKER_FILE,
    );
    if (renderedLeaks.length > 0) {
      return {
        status: "blocked",
        libraryId: siteModel.config.libraryId,
        mode: options.mode,
        scopeId: siteModel.scope.scopeId,
        buildId: siteModel.buildId,
        basePath: normalizedBase,
        outDir: targetOut,
        roots: analysis.roots,
        memberArticleIds: analysis.memberArticleIds,
        articleCount: siteModel.articles.length,
        retiredCount: siteModel.retiredNotices.length,
        categoryCount: siteModel.categories.length,
        copiedAssetCount: siteModel.assetsToCopy.length,
        searchIndexedCount: rendered.searchIndexedCount,
        searchIndexBytes: rendered.searchIndexBytes,
        dependencyReport,
        variantBindings: analysis.variantBindings,
        leakFindings: renderedLeaks,
        hygieneReport: rendered.hygiene,
        approvalRequired: true,
        approvalVerification: null,
        approvalPath: null,
        candidate: null,
        candidateDir: null,
        deliveredFiles,
        priorTarget,
      };
    }

    const partialMode: "category" | "selected" =
      options.mode === "category" ? "category" : "selected";
    const snapshotBase = {
      libraryId: siteModel.config.libraryId,
      scopeId: siteModel.scope.scopeId,
      selectionMode: partialMode,
      roots: analysis.roots,
      memberArticleIds: analysis.memberArticleIds,
      sourceChangeSequence: sequenceObservation!.record.sourceChangeSequence,
      imageChangeSequence: sequenceObservation!.record.imageChangeSequence,
      variantBindings: analysis.variantBindings,
      deliveredFiles,
    };
    const candidate: ExportCandidateSnapshot = {
      ...snapshotBase,
      candidateDigest: computeCandidateDigest(snapshotBase),
    };

    // Step 7: Handle explicit candidate approval binding if requested.
    if (options.approveCandidateDigest !== undefined) {
      if (options.approveCandidateDigest !== candidate.candidateDigest) {
        throw new GroveError(
          GROVE_ERROR_CODES.APPROVAL_INVALID,
          `Provided approval digest '${options.approveCandidateDigest}' does not match current candidate digest '${candidate.candidateDigest}'`,
          { field: "approveCandidateDigest" },
        );
      }
      const written = writeExportApprovalRecord({
        libraryRealRoot: library.realRootDir,
        candidate,
        ...(options.reviewedAt !== undefined
          ? { reviewedAt: options.reviewedAt }
          : {}),
      });
      // Re-observe sequences immediately before delivery to prove no concurrent change.
      const recheckSeq = observeLibraryChangeSequences(
        library,
        options.groveHome,
      );
      const verified = verifyExportApproval({
        libraryRealRoot: library.realRootDir,
        candidate,
        sequenceObservation: recheckSeq,
      });
      if (!verified.valid) {
        throw new GroveError(
          GROVE_ERROR_CODES.APPROVAL_INVALID,
          `Approval recheck failed before delivery: ${verified.detail}`,
          { field: "approval" },
        );
      }
      atomicSwapDirectory(stagingDir, targetOut);
      return {
        status: "delivered",
        libraryId: siteModel.config.libraryId,
        mode: options.mode,
        scopeId: siteModel.scope.scopeId,
        buildId: siteModel.buildId,
        basePath: normalizedBase,
        outDir: targetOut,
        roots: analysis.roots,
        memberArticleIds: analysis.memberArticleIds,
        articleCount: siteModel.articles.length,
        retiredCount: siteModel.retiredNotices.length,
        categoryCount: siteModel.categories.length,
        copiedAssetCount: siteModel.assetsToCopy.length,
        searchIndexedCount: rendered.searchIndexedCount,
        searchIndexBytes: rendered.searchIndexBytes,
        dependencyReport,
        variantBindings: analysis.variantBindings,
        leakFindings: [],
        hygieneReport: rendered.hygiene,
        approvalRequired: true,
        approvalVerification: verified,
        approvalPath: written.approvalPath,
        candidate,
        candidateDir: null,
        deliveredFiles,
        priorTarget: {
          ...priorTarget,
          preserved: false,
        },
      };
    }

    // Step 8: Check existing approval record for exact reuse.
    const verification = verifyExportApproval({
      libraryRealRoot: library.realRootDir,
      candidate,
      sequenceObservation: sequenceObservation!,
    });

    if (verification.valid) {
      atomicSwapDirectory(stagingDir, targetOut);
      return {
        status: "delivered",
        libraryId: siteModel.config.libraryId,
        mode: options.mode,
        scopeId: siteModel.scope.scopeId,
        buildId: siteModel.buildId,
        basePath: normalizedBase,
        outDir: targetOut,
        roots: analysis.roots,
        memberArticleIds: analysis.memberArticleIds,
        articleCount: siteModel.articles.length,
        retiredCount: siteModel.retiredNotices.length,
        categoryCount: siteModel.categories.length,
        copiedAssetCount: siteModel.assetsToCopy.length,
        searchIndexedCount: rendered.searchIndexedCount,
        searchIndexBytes: rendered.searchIndexBytes,
        dependencyReport,
        variantBindings: analysis.variantBindings,
        leakFindings: [],
        hygieneReport: rendered.hygiene,
        approvalRequired: true,
        approvalVerification: verification,
        approvalPath: verification.approvalPath,
        candidate,
        candidateDir: null,
        deliveredFiles,
        priorTarget: {
          ...priorTarget,
          preserved: false,
        },
      };
    }

    // Step 9: Approval missing or invalidated — preserve prior outDir and stage
    // an isolated candidate snapshot under $GROVE_HOME for human review.
    const groveHome = resolveExportGroveHome(options.groveHome);
    const shortDigest = candidate.candidateDigest.slice(7, 19);
    const candidateDir = join(
      getLibraryDeviceDir(groveHome, siteModel.config.libraryId),
      "candidates",
      `${siteModel.scope.scopeId}-${shortDigest}`,
    );
    if (existsSync(candidateDir)) {
      rmSync(candidateDir, { recursive: true, force: true });
    }
    mkdirSync(dirname(candidateDir), { recursive: true });
    cpSync(stagingDir, candidateDir, { recursive: true });

    return {
      status: "pending-approval",
      libraryId: siteModel.config.libraryId,
      mode: options.mode,
      scopeId: siteModel.scope.scopeId,
      buildId: siteModel.buildId,
      basePath: normalizedBase,
      outDir: targetOut,
      roots: analysis.roots,
      memberArticleIds: analysis.memberArticleIds,
      articleCount: siteModel.articles.length,
      retiredCount: siteModel.retiredNotices.length,
      categoryCount: siteModel.categories.length,
      copiedAssetCount: siteModel.assetsToCopy.length,
      searchIndexedCount: rendered.searchIndexedCount,
      searchIndexBytes: rendered.searchIndexBytes,
      dependencyReport,
      variantBindings: analysis.variantBindings,
      leakFindings: [],
      hygieneReport: rendered.hygiene,
      approvalRequired: true,
      approvalVerification: verification,
      approvalPath: verification.approvalPath,
      candidate,
      candidateDir,
      deliveredFiles,
      priorTarget,
    };
  } finally {
    if (existsSync(stagingDir)) {
      rmSync(stagingDir, { recursive: true, force: true });
    }
    if (existsSync(cacheDir)) {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  }
}
