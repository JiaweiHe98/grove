export {
  checkKnowledgeLibrary,
  checkPublishedLibraryForBuild,
  type CheckIssue,
  type CheckKnowledgeLibraryOptions,
  type CheckLibraryResult,
  type CheckScope,
  type PublishedBuildCheckResult,
} from "./checker.js";

export {
  loadKnowledgeLibrary,
  parseImageDimensions,
  resolveRelativeContentPath,
  splitFrontmatter,
  type LoadedAssetFile,
  type LoadedKnowledgeLibrary,
  type RawArticleSource,
} from "./loader.js";

export {
  renderMarkdownDocument,
  type ExtractedAssetRef,
  type ExtractedLinkRef,
  type IndexGroupCount,
  type MarkdownRenderContext,
  type RenderedMarkdownResult,
} from "./markdown.js";

export {
  SPECIAL_HARD_LIMITS,
  STANDARD_READING_LIMITS,
  calculateReadingSeconds,
  computeCombinedResourceVersion,
  evaluateReadingBudget,
  isCalibratedLanguage,
  type ReadingBudgetEvaluation,
  type ReadingBudgetInput,
  type ReadingBudgetIssue,
  type ReadingUnitCounts,
  type ReferenceSectionTiming,
  type StandardLimitRule,
} from "./reading-budget.js";

export {
  highlightCodeToHast,
  renderKatexMath,
  renderMermaidDiagram,
} from "./rich-render.js";

export {
  ARTICLE_TYPES,
  CONTENT_LABELS,
  ExceptionRecordSchema,
  FrontmatterSchema,
  KnowledgeConfigSchema,
  RELATION_KINDS,
  parseExceptionRecord,
  parseFrontmatter,
  parseKnowledgeConfig,
  validateAliases,
  type ChangeBatchRecord,
  type ExceptionRecord,
  type IdentitiesRecord,
  type TranslationsRecord,
  type ValidatedFrontmatter,
} from "./schemas.js";

export {
  HISTORY_OMITTED_MESSAGE,
  INDEX_VERSION,
  PARSER_VERSION,
  buildScopedSiteModel,
  type BuildScopedSiteOptions,
} from "./site-builder.js";

export {
  sanitizeSvg,
  validateSvgSafety,
  type SanitizeSvgOptions,
} from "./svg-sanitize.js";
