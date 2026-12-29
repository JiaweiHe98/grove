import {
  computeResourceVersion,
  type ArticleType,
  type ReadingParameters,
} from "../core/index.js";
import type { ExceptionRecord } from "./schemas.js";

export interface ReadingUnitCounts {
  readonly zhChars: number;
  readonly enWords: number;
  readonly frWords: number;
  readonly codeNonBlankLines: number;
  readonly displayMathCount: number;
  readonly ordinaryFigures: number;
  readonly complexFigures: number;
}

export interface StandardLimitRule {
  readonly targetSeconds: number;
  readonly maxSeconds: number;
}

export const STANDARD_READING_LIMITS: Readonly<
  Partial<Record<ArticleType, StandardLimitRule>>
> = {
  "quick-note": { targetSeconds: 180, maxSeconds: 300 },
  concept: { targetSeconds: 480, maxSeconds: 720 },
  tutorial: { targetSeconds: 600, maxSeconds: 900 },
  "deep-dive": { targetSeconds: 900, maxSeconds: 1200 },
};

export const SPECIAL_HARD_LIMITS = {
  index: { maxSeconds: 180, maxEntriesPerGroup: 15 },
  overview: { maxSeconds: 480 },
  roadmap: { maxSeconds: 600 },
  reference: { maxSectionSeconds: 300, maxTotalSeconds: 1800 },
  glossary: { maxEntries: 50 },
  faq: { maxEntries: 15 },
} as const;

export interface ReferenceSectionTiming {
  readonly label: string;
  readonly seconds: number;
}

export interface ReadingBudgetInput {
  readonly articleId: string;
  readonly type: ArticleType;
  readonly language: string;
  readonly readSeconds: number;
  readonly isUncalibratedLanguage: boolean;
  readonly contentVersion: string;
  readonly resourceVersion: string;
  readonly readingParametersVersion: number;
  readonly libraryId: string;
  readonly indexGroupEntryCounts?: readonly {
    readonly heading: string;
    readonly count: number;
  }[];
  readonly referenceSections?: readonly ReferenceSectionTiming[];
  readonly glossaryEntryCount?: number;
  readonly faqEntryCount?: number;
  readonly exception?: ExceptionRecord | null;
}

export interface ReadingBudgetIssue {
  readonly code: "READING_LIMIT_EXCEEDED" | "INVALID_EXCEPTION";
  readonly rule: string;
  readonly actualValue: number;
  readonly limitValue: number;
  readonly message: string;
}

export interface ReadingBudgetEvaluation {
  readonly status: "pass" | "warn" | "block";
  readonly effectiveSeconds: number;
  readonly warnings: readonly ReadingBudgetIssue[];
  readonly blockers: readonly ReadingBudgetIssue[];
  readonly staleExceptionWarning: string | null;
}

const CALIBRATED_LANGS = new Set(["zh", "en", "fr"]);

export function isCalibratedLanguage(langTag: string): boolean {
  const base = langTag.trim().toLowerCase().split("-")[0] ?? "";
  return CALIBRATED_LANGS.has(base);
}

/**
 * Computes unrounded reading time in seconds per 04 §Length checks, D17, and D37.
 */
export function calculateReadingSeconds(
  counts: ReadingUnitCounts,
  rates: Pick<
    ReadingParameters,
    | "zhCharsPerMin"
    | "enWordsPerMin"
    | "frWordsPerMin"
    | "codeNonBlankLinesPerMin"
    | "displayMathSeconds"
    | "ordinaryFigureSeconds"
    | "complexFigureSeconds"
  >,
): number {
  const total =
    (counts.zhChars / rates.zhCharsPerMin) * 60 +
    (counts.enWords / rates.enWordsPerMin) * 60 +
    (counts.frWords / rates.frWordsPerMin) * 60 +
    (counts.codeNonBlankLines / rates.codeNonBlankLinesPerMin) * 60 +
    counts.displayMathCount * rates.displayMathSeconds +
    counts.ordinaryFigures * rates.ordinaryFigureSeconds +
    counts.complexFigures * rates.complexFigureSeconds;
  return total > 0 ? total : 0;
}

/**
 * Computes the combined asset `resourceVersion` for an article so single-asset
 * articles match the asset's digest directly and multi-asset articles combine
 * all sorted dependencies deterministically.
 */
export function computeCombinedResourceVersion(
  assets: readonly {
    readonly assetId: string;
    readonly resourceVersion: string;
  }[],
): string {
  if (assets.length === 0) {
    return computeResourceVersion({ bytes: "" });
  }
  if (assets.length === 1) {
    return assets[0]!.resourceVersion;
  }
  const sorted = [...assets].sort((a, b) =>
    a.assetId < b.assetId ? -1 : a.assetId > b.assetId ? 1 : 0,
  );
  return computeResourceVersion({
    bytes: "",
    dependencies: sorted.map((a) => ({
      assetId: a.assetId,
      version: a.resourceVersion,
    })),
  });
}

function validateExceptionBinding(
  exception: ExceptionRecord,
  input: ReadingBudgetInput,
): string | null {
  if (exception.libraryId !== input.libraryId) {
    return `Exception libraryId '${exception.libraryId}' does not match '${input.libraryId}'`;
  }
  if (exception.articleId !== input.articleId) {
    return `Exception articleId '${exception.articleId}' does not match '${input.articleId}'`;
  }
  if (!exception.userConfirmed) {
    return `Exception for '${input.articleId}' lacks userConfirmed: true`;
  }
  if (exception.contentVersion !== input.contentVersion) {
    return `Exception for '${input.articleId}' expired: contentVersion changed`;
  }
  if (exception.resourceVersion !== input.resourceVersion) {
    return `Exception for '${input.articleId}' expired: resourceVersion changed`;
  }
  if (exception.readingParametersVersion !== input.readingParametersVersion) {
    return `Exception for '${input.articleId}' expired: readingParametersVersion changed`;
  }
  return null;
}

/**
 * Evaluates D17/D37 standard & special-type reading budgets and exception records.
 * - Uncalibrated languages without a valid manual duration exception always block.
 * - Standard limits warn above target (including exact max) and block strictly above max.
 * - Special hard-only limits pass at exact boundary and block strictly above limit.
 * - Stale exceptions on articles already within hard limits emit warnings (never false blocks).
 */
export function evaluateReadingBudget(
  input: ReadingBudgetInput,
): ReadingBudgetEvaluation {
  const warnings: ReadingBudgetIssue[] = [];
  const blockers: ReadingBudgetIssue[] = [];
  let staleExceptionWarning: string | null = null;

  const exception = input.exception ?? null;
  const exceptionBindingError = exception
    ? validateExceptionBinding(exception, input)
    : null;
  const hasValidException =
    exception !== null && exceptionBindingError === null;

  let effectiveSeconds = input.readSeconds;

  if (input.isUncalibratedLanguage) {
    if (
      hasValidException &&
      exception.manualDurationSeconds !== undefined &&
      exception.manualDurationSeconds > 0 &&
      exception.manualReviewBasis !== undefined &&
      exception.manualReviewBasis.trim().length > 0
    ) {
      effectiveSeconds = exception.manualDurationSeconds;
    } else {
      blockers.push({
        code: exception ? "INVALID_EXCEPTION" : "READING_LIMIT_EXCEEDED",
        rule: "uncalibrated-language-manual-duration",
        actualValue: 0,
        limitValue: 0,
        message: exceptionBindingError
          ? `${exceptionBindingError} (manual duration required for language '${input.language}')`
          : `Uncalibrated language '${input.language}' for '${input.articleId}' requires a confirmed manualDurationSeconds exception`,
      });
      return {
        status: "block",
        effectiveSeconds: 0,
        warnings,
        blockers,
        staleExceptionWarning: null,
      };
    }
  }

  const hardViolations: ReadingBudgetIssue[] = [];

  const standard = STANDARD_READING_LIMITS[input.type];
  if (standard) {
    if (effectiveSeconds > standard.maxSeconds) {
      hardViolations.push({
        code: "READING_LIMIT_EXCEEDED",
        rule: `${input.type}-max-seconds`,
        actualValue: effectiveSeconds,
        limitValue: standard.maxSeconds,
        message: `${input.articleId} (${input.type}) reading time ${effectiveSeconds.toFixed(2)}s exceeds hard limit ${standard.maxSeconds}s`,
      });
    } else if (effectiveSeconds > standard.targetSeconds) {
      warnings.push({
        code: "READING_LIMIT_EXCEEDED",
        rule: `${input.type}-target-seconds`,
        actualValue: effectiveSeconds,
        limitValue: standard.targetSeconds,
        message: `${input.articleId} (${input.type}) reading time ${effectiveSeconds.toFixed(2)}s exceeds target ${standard.targetSeconds}s (hard limit ${standard.maxSeconds}s)`,
      });
    }
  } else if (input.type === "index") {
    const { maxSeconds, maxEntriesPerGroup } = SPECIAL_HARD_LIMITS.index;
    if (effectiveSeconds > maxSeconds) {
      hardViolations.push({
        code: "READING_LIMIT_EXCEEDED",
        rule: "index-max-seconds",
        actualValue: effectiveSeconds,
        limitValue: maxSeconds,
        message: `${input.articleId} (index) reading time ${effectiveSeconds.toFixed(2)}s exceeds hard limit ${maxSeconds}s`,
      });
    }
    for (const grp of input.indexGroupEntryCounts ?? []) {
      if (grp.count > maxEntriesPerGroup) {
        hardViolations.push({
          code: "READING_LIMIT_EXCEEDED",
          rule: "index-max-entries-per-group",
          actualValue: grp.count,
          limitValue: maxEntriesPerGroup,
          message: `${input.articleId} (index) group '${grp.heading}' has ${String(grp.count)} entries (hard limit ${String(maxEntriesPerGroup)})`,
        });
      }
    }
  } else if (input.type === "overview") {
    const maxSeconds = SPECIAL_HARD_LIMITS.overview.maxSeconds;
    if (effectiveSeconds > maxSeconds) {
      hardViolations.push({
        code: "READING_LIMIT_EXCEEDED",
        rule: "overview-max-seconds",
        actualValue: effectiveSeconds,
        limitValue: maxSeconds,
        message: `${input.articleId} (overview) reading time ${effectiveSeconds.toFixed(2)}s exceeds hard limit ${maxSeconds}s`,
      });
    }
  } else if (input.type === "roadmap") {
    const maxSeconds = SPECIAL_HARD_LIMITS.roadmap.maxSeconds;
    if (effectiveSeconds > maxSeconds) {
      hardViolations.push({
        code: "READING_LIMIT_EXCEEDED",
        rule: "roadmap-max-seconds",
        actualValue: effectiveSeconds,
        limitValue: maxSeconds,
        message: `${input.articleId} (roadmap) reading time ${effectiveSeconds.toFixed(2)}s exceeds hard limit ${maxSeconds}s`,
      });
    }
  } else if (input.type === "reference") {
    const { maxSectionSeconds, maxTotalSeconds } =
      SPECIAL_HARD_LIMITS.reference;
    for (const sec of input.referenceSections ?? []) {
      if (sec.seconds > maxSectionSeconds) {
        hardViolations.push({
          code: "READING_LIMIT_EXCEEDED",
          rule: "reference-section-max-seconds",
          actualValue: sec.seconds,
          limitValue: maxSectionSeconds,
          message: `${input.articleId} (reference) section '${sec.label}' is ${sec.seconds.toFixed(2)}s (hard limit ${maxSectionSeconds}s)`,
        });
      }
    }
    if (effectiveSeconds > maxTotalSeconds) {
      hardViolations.push({
        code: "READING_LIMIT_EXCEEDED",
        rule: "reference-total-max-seconds",
        actualValue: effectiveSeconds,
        limitValue: maxTotalSeconds,
        message: `${input.articleId} (reference) total reading time ${effectiveSeconds.toFixed(2)}s exceeds hard limit ${maxTotalSeconds}s`,
      });
    }
  } else if (input.type === "glossary") {
    const maxEntries = SPECIAL_HARD_LIMITS.glossary.maxEntries;
    const count = input.glossaryEntryCount ?? 0;
    if (count > maxEntries) {
      hardViolations.push({
        code: "READING_LIMIT_EXCEEDED",
        rule: "glossary-max-entries",
        actualValue: count,
        limitValue: maxEntries,
        message: `${input.articleId} (glossary) has ${String(count)} terms (hard limit ${String(maxEntries)})`,
      });
    }
  } else if (input.type === "faq") {
    const maxEntries = SPECIAL_HARD_LIMITS.faq.maxEntries;
    const count = input.faqEntryCount ?? 0;
    if (count > maxEntries) {
      hardViolations.push({
        code: "READING_LIMIT_EXCEEDED",
        rule: "faq-max-entries",
        actualValue: count,
        limitValue: maxEntries,
        message: `${input.articleId} (faq) has ${String(count)} questions (hard limit ${String(maxEntries)})`,
      });
    }
  }

  if (hardViolations.length > 0) {
    if (hasValidException) {
      warnings.push(...hardViolations);
    } else if (exception && exceptionBindingError) {
      blockers.push({
        code: "INVALID_EXCEPTION",
        rule: hardViolations[0]!.rule,
        actualValue: hardViolations[0]!.actualValue,
        limitValue: hardViolations[0]!.limitValue,
        message: exceptionBindingError,
      });
      blockers.push(...hardViolations);
    } else {
      blockers.push(...hardViolations);
    }
  } else if (exception && exceptionBindingError) {
    // Stale exception on an article that is already within hard limits: warn only.
    staleExceptionWarning = `Stale exception for '${input.articleId}' (within hard limits): ${exceptionBindingError}`;
    warnings.push({
      code: "INVALID_EXCEPTION",
      rule: exception.rule,
      actualValue: effectiveSeconds,
      limitValue: exception.actualValue,
      message: staleExceptionWarning,
    });
  }

  const status =
    blockers.length > 0 ? "block" : warnings.length > 0 ? "warn" : "pass";
  return {
    status,
    effectiveSeconds,
    warnings,
    blockers,
    staleExceptionWarning,
  };
}
