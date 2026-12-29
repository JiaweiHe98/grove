export {
  loadKnowledgeLibrary,
  resolveRelativeContentPath,
  type LoadedAssetFile,
  type LoadedKnowledgeLibrary,
  type RawArticleSource,
} from "./loader.js";

export {
  renderMarkdownDocument,
  type ExtractedAssetRef,
  type ExtractedLinkRef,
  type MarkdownRenderContext,
  type RenderedMarkdownResult,
} from "./markdown.js";

export {
  ARTICLE_TYPES,
  CONTENT_LABELS,
  FrontmatterSchema,
  KnowledgeConfigSchema,
  RELATION_KINDS,
  parseFrontmatter,
  parseKnowledgeConfig,
  validateAliases,
  type ChangeBatchRecord,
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
