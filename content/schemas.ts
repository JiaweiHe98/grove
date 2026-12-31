import { z } from "zod";
import {
  ENTITY_ID_PATTERN,
  GROVE_ERROR_CODES,
  GroveError,
  type ArticleRelation,
  type ArticleType,
  type ContentLabel,
  type LibraryConfig,
  type RelationKind,
} from "../core/index.js";

const ENTITY_ID_SCHEMA = z.string().regex(ENTITY_ID_PATTERN, {
  message: "Must be a valid Grove entity ID (/^[a-z0-9][a-z0-9_-]*$/)",
});

const ISO_TS_SCHEMA = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/,
    { message: "Must be an ISO-8601 timestamp with timezone offset" },
  );

const SHA256_SCHEMA = z
  .string()
  .regex(/^sha256:[0-9a-f]{64}$/, { message: "Must be a sha256 digest" });

const BCP47_SCHEMA = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/, {
  message: "Must be a valid BCP-47 language tag",
});

export const ARTICLE_TYPES = [
  "quick-note",
  "concept",
  "tutorial",
  "deep-dive",
  "index",
  "overview",
  "roadmap",
  "reference",
  "glossary",
  "faq",
] as const satisfies readonly ArticleType[];

export const RELATION_KINDS = [
  "prerequisites",
  "related",
  "further-reading",
  "applications",
  "next-steps",
  "see-also",
] as const satisfies readonly RelationKind[];

export const CONTENT_LABELS = [
  "Opinion",
  "Hypothesis",
  "Unverified",
  "Controversial",
  "Outdated",
  "Historical",
] as const satisfies readonly ContentLabel[];

export const ReadingParametersSchema = z
  .object({
    version: z.number().int().min(1),
    zhCharsPerMin: z.number().finite().positive(),
    enWordsPerMin: z.number().finite().positive(),
    frWordsPerMin: z.number().finite().positive(),
    codeNonBlankLinesPerMin: z.number().finite().positive(),
    displayMathSeconds: z.number().finite().min(0),
    ordinaryFigureSeconds: z.number().finite().min(0),
    complexFigureSeconds: z.number().finite().min(0),
  })
  .strict();

export const KnowledgeConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    articleFormatVersion: z.number().int().min(1),
    libraryId: ENTITY_ID_SCHEMA,
    name: z.string().trim().min(1),
    readingParameters: ReadingParametersSchema,
  })
  .strict();

export const RelationSchema = z
  .object({
    kind: z.enum(RELATION_KINDS),
    target: ENTITY_ID_SCHEMA,
    reason: z.string().trim().min(1).optional(),
  })
  .strict();

export const FrontmatterSchema = z
  .object({
    id: ENTITY_ID_SCHEMA,
    title: z.string().trim().min(1),
    language: BCP47_SCHEMA,
    type: z.enum(ARTICLE_TYPES),
    summary: z.string().trim().min(1),
    aliases: z.array(z.string()).optional(),
    tags: z.array(z.string().trim().min(1)).optional(),
    relations: z.array(RelationSchema).optional(),
    translationGroupId: ENTITY_ID_SCHEMA.optional(),
    translationPrimary: z.boolean().optional(),
    complexFigures: z.array(z.string().trim().min(1)).optional(),
    labels: z.array(z.enum(CONTENT_LABELS)).optional(),
  })
  .strict();

export const IdentitiesRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    libraryId: ENTITY_ID_SCHEMA,
    retiredArticles: z.array(
      z
        .object({
          articleId: ENTITY_ID_SCHEMA,
          formerUrl: z.string().regex(/^\/a\/[a-z0-9][a-z0-9_-]*\/$/),
          retiredAt: ISO_TS_SCHEMA,
          replacementArticleId: ENTITY_ID_SCHEMA.optional(),
          approvalBasis: z.string().optional(),
        })
        .strict(),
    ),
    sectionMappings: z.array(
      z
        .object({
          articleId: ENTITY_ID_SCHEMA,
          oldFragment: z.string().min(1),
          newFragment: z.string().min(1),
          confirmationBasis: z.string().min(1),
        })
        .strict(),
    ),
    assets: z.array(
      z
        .object({
          assetId: ENTITY_ID_SCHEMA,
          relativePath: z.string().min(1),
          digest: SHA256_SCHEMA,
          resourceVersion: SHA256_SCHEMA,
          referringArticleIds: z.array(ENTITY_ID_SCHEMA),
        })
        .strict(),
    ),
  })
  .strict();

export const TranslationsRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    libraryId: ENTITY_ID_SCHEMA,
    groups: z.array(
      z
        .object({
          groupId: ENTITY_ID_SCHEMA,
          categoryPath: z.string().min(1),
          primaryArticleId: ENTITY_ID_SCHEMA,
          members: z
            .array(
              z
                .object({
                  articleId: ENTITY_ID_SCHEMA,
                  language: BCP47_SCHEMA,
                  isPrimary: z.boolean(),
                  lastReviewedSourceVersion: SHA256_SCHEMA.optional(),
                })
                .strict(),
            )
            .min(1),
        })
        .strict(),
    ),
  })
  .strict();

export const ChangeEventSchema = z
  .object({
    eventId: ENTITY_ID_SCHEMA,
    batchId: ENTITY_ID_SCHEMA,
    subjectType: z.enum([
      "article",
      "index",
      "asset",
      "config",
      "source",
      "exception",
      "sharing",
      "approval",
      "personal-snapshot",
    ]),
    subjectId: ENTITY_ID_SCHEMA,
    affectedArticleIds: z.array(ENTITY_ID_SCHEMA),
    kind: z.enum(["Added", "Updated", "Corrected", "Moved", "Archived"]),
    time: ISO_TS_SCHEMA,
    summary: z.string().trim().min(1),
    reason: z.string().optional(),
    promotesReaderUpdate: z.boolean().optional(),
    visibility: z.enum(["public", "private"]),
  })
  .strict();

export const ChangeBatchRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    libraryId: ENTITY_ID_SCHEMA,
    batchId: ENTITY_ID_SCHEMA,
    repositoryKind: z.enum(["knowledge", "personal"]),
    recordedAt: ISO_TS_SCHEMA,
    snapshotSummary: z
      .object({
        added: z.number().int().min(0),
        updated: z.number().int().min(0),
        archived: z.number().int().min(0),
      })
      .strict()
      .optional(),
    events: z.array(ChangeEventSchema),
  })
  .strict();

export const ExceptionRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    libraryId: ENTITY_ID_SCHEMA,
    articleId: ENTITY_ID_SCHEMA,
    rule: z.string().min(1),
    actualValue: z.number().finite().min(0),
    contentVersion: SHA256_SCHEMA,
    resourceVersion: SHA256_SCHEMA,
    readingParametersVersion: z.number().int().min(1),
    reason: z.string().min(1),
    userConfirmed: z.boolean(),
    confirmedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
      message: "Must be YYYY-MM-DD",
    }),
    manualDurationSeconds: z.number().finite().positive().optional(),
    manualReviewBasis: z.string().min(1).optional(),
  })
  .strict();

export interface ValidatedFrontmatter {
  readonly id: string;
  readonly title: string;
  readonly language: string;
  readonly type: ArticleType;
  readonly summary: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly relations: readonly ArticleRelation[];
  readonly translationGroupId: string | undefined;
  readonly translationPrimary: boolean | undefined;
  readonly complexFigures: readonly string[];
  readonly labels: readonly ContentLabel[];
}

export type IdentitiesRecord = z.infer<typeof IdentitiesRecordSchema>;
export type TranslationsRecord = z.infer<typeof TranslationsRecordSchema>;
export type ChangeBatchRecord = z.infer<typeof ChangeBatchRecordSchema>;
export type ExceptionRecord = z.infer<typeof ExceptionRecordSchema>;

const RELATIVE_POSIX_PATH_SCHEMA = z
  .string()
  .min(1)
  .refine(
    (val) =>
      !val.startsWith("/") &&
      !val.endsWith("/") &&
      !val.includes("\\") &&
      !val.includes("\0") &&
      val.normalize("NFC") === val &&
      val
        .split("/")
        .every((seg) => seg.length > 0 && seg !== "." && seg !== ".."),
    { message: "Must be a canonical NFC relative POSIX path" },
  );

export const ApprovalVariantBindingSchema = z.strictObject({
  articleId: ENTITY_ID_SCHEMA,
  sourceKind: z.enum(["published", "variant"]),
  variantRevision: z.string().min(1).optional(),
  contentDigest: SHA256_SCHEMA,
});

export const ApprovalDeliveredFileSchema = z.strictObject({
  relativePath: RELATIVE_POSIX_PATH_SCHEMA,
  byteCount: z.number().int().min(0),
  digest: SHA256_SCHEMA,
});

export const ApprovalRecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  libraryId: ENTITY_ID_SCHEMA,
  scopeId: ENTITY_ID_SCHEMA,
  selectionMode: z.enum(["category", "selected"]),
  roots: z.array(z.string().min(1)),
  memberArticleIds: z.array(ENTITY_ID_SCHEMA).min(1),
  sourceChangeSequence: z.number().int().min(0),
  imageChangeSequence: z.number().int().min(0),
  variantBindings: z.array(ApprovalVariantBindingSchema),
  deliveredFiles: z.array(ApprovalDeliveredFileSchema).min(1),
  reviewerConfirmed: z.boolean(),
  reviewedAt: ISO_TS_SCHEMA,
});

export const ChangeSequencesRecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  libraryId: ENTITY_ID_SCHEMA,
  sourceChangeSequence: z.number().int().min(0),
  imageChangeSequence: z.number().int().min(0),
  updatedAt: ISO_TS_SCHEMA,
});

export type ApprovalVariantBinding = z.infer<
  typeof ApprovalVariantBindingSchema
>;
export type ApprovalDeliveredFile = z.infer<typeof ApprovalDeliveredFileSchema>;
export type ApprovalRecord = z.infer<typeof ApprovalRecordSchema>;
export type ChangeSequencesRecord = z.infer<typeof ChangeSequencesRecordSchema>;

export function parseApprovalRecord(
  raw: unknown,
  sourcePath: string,
): ApprovalRecord {
  const parsed = ApprovalRecordSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.join(".") || sourcePath;
    throw new GroveError(
      GROVE_ERROR_CODES.APPROVAL_INVALID,
      `Invalid approval record ${sourcePath} at '${path}': ${first?.message ?? "schema violation"}`,
      { field: path },
    );
  }
  return parsed.data;
}

export function parseChangeSequencesRecord(
  raw: unknown,
  sourcePath: string,
): ChangeSequencesRecord {
  const parsed = ChangeSequencesRecordSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.join(".") || sourcePath;
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      `Invalid change-sequences record ${sourcePath} at '${path}': ${first?.message ?? "schema violation"}`,
      { field: path },
    );
  }
  return parsed.data;
}

export function parseExceptionRecord(
  raw: unknown,
  sourcePath: string,
): ExceptionRecord {
  const parsed = ExceptionRecordSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.join(".") || sourcePath;
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_EXCEPTION,
      `Invalid exception record ${sourcePath} at '${path}': ${first?.message ?? "schema violation"}`,
      { field: path },
    );
  }
  return parsed.data;
}

export function parseKnowledgeConfig(raw: unknown): LibraryConfig {
  const result = KnowledgeConfigSchema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path.join(".") || "knowledge.config.json";
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_CONFIG,
      `Invalid knowledge.config.json at '${path}': ${first?.message ?? "schema violation"}`,
      { field: path },
    );
  }
  return result.data;
}

/**
 * Validates frontmatter aliases strictly: rejects blank strings and duplicates
 * after trim, NFC normalization, and lowercase folding while preserving original
 * display spelling and accents.
 */
export function validateAliases(
  aliases: readonly string[] | undefined,
  sourcePath: string,
): readonly string[] {
  if (!aliases) return [];
  const seen = new Set<string>();
  const validated: string[] = [];
  for (let i = 0; i < aliases.length; i++) {
    const raw = aliases[i];
    if (typeof raw !== "string") {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_FRONTMATTER,
        `Alias at index ${String(i)} in ${sourcePath} must be a string`,
        { field: "aliases" },
      );
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_FRONTMATTER,
        `Blank alias at index ${String(i)} in ${sourcePath} is forbidden`,
        { field: "aliases" },
      );
    }
    const key = trimmed.normalize("NFC").toLowerCase();
    if (seen.has(key)) {
      throw new GroveError(
        GROVE_ERROR_CODES.INVALID_FRONTMATTER,
        `Duplicate normalized alias '${trimmed}' in ${sourcePath}`,
        { field: "aliases" },
      );
    }
    seen.add(key);
    validated.push(trimmed);
  }
  return validated;
}

export function parseFrontmatter(
  raw: unknown,
  sourcePath: string,
): ValidatedFrontmatter {
  const result = FrontmatterSchema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path.join(".") || "frontmatter";
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_FRONTMATTER,
      `Invalid frontmatter in ${sourcePath} at '${path}': ${first?.message ?? "schema violation"}`,
      { field: path },
    );
  }
  const data = result.data;
  const aliases = validateAliases(data.aliases, sourcePath);
  const relations: ArticleRelation[] = (data.relations ?? []).map((rel) =>
    rel.reason !== undefined
      ? { kind: rel.kind, target: rel.target, reason: rel.reason }
      : { kind: rel.kind, target: rel.target },
  );
  return {
    id: data.id,
    title: data.title,
    language: data.language,
    type: data.type,
    summary: data.summary,
    aliases,
    tags: data.tags ?? [],
    relations,
    translationGroupId: data.translationGroupId,
    translationPrimary: data.translationPrimary,
    complexFigures: data.complexFigures ?? [],
    labels: data.labels ?? [],
  };
}
