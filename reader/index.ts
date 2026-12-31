export { buildHeadBootstrapScript } from "./bootstrap.js";

export {
  bootStaticReader,
  type HostFavoriteEntry,
  type HostRecentEntry,
  type ReaderHostBridge,
  type StaticReaderHooks,
} from "./client.js";

export {
  DEFAULT_VIEW_PREFERENCES,
  MAX_RECENT_ENTRIES,
  createMemoryStorage,
  createScopedStaticStore,
  partitionPrefix,
  type KeyValueStorage,
  type ScopedFavoriteEntry,
  type ScopedRecentEntry,
  type ScopedStaticStore,
  type StaticStorePartition,
  type ViewPreferences,
} from "./storage.js";

export {
  computeDocumentProgressPercent,
  mergeActiveReadingEvent,
  readAllReadingRecords,
  relocateReadingPoint,
  saveActiveReadingPoint,
  type ArticleReadingRecord,
  type ReadingAnchorPoint,
  type RelocationOutcome,
} from "./reading-state.js";

export {
  createVisitSnapshotStore,
  type SearchOverlaySnapshot,
  type VisitSnapshot,
  type VisitSnapshotStore,
} from "./history.js";

export {
  resolveFragmentTarget,
  resolveNavigationIntent,
  type FragmentResolutionResult,
  type IntentResolutionInput,
  type NavigationIntent,
} from "./navigation.js";

export {
  bindCopyAndFootnotes,
  type CopyAndFootnoteController,
} from "./copy-and-footnotes.js";

export {
  bindSearchUi,
  findSearchHighlightRange,
  type SearchUiController,
} from "./search-ui.js";

export {
  bindLocalFindUi,
  type LocalFindUiController,
} from "./local-find-ui.js";

export {
  computeRemainingSeconds,
  formatRemainingTimeLabel,
  type BlockReadingWeight,
  type ReadingTimeAnchor,
} from "./remaining-time.js";

export {
  bindPreviewUi,
  type PreviewLoadOutcome,
  type PreviewUiController,
  type PreviewUiOptions,
} from "./preview-ui.js";

export {
  filterAndSortReadLater,
  moveReadLaterItem,
  renderReadLaterList,
  syncArticleReadLaterButton,
  toggleArticleReadLater,
  type ReadLaterCatalogEntry,
  type ReadLaterFilteredResult,
  type ReadLaterSortMode,
  type ReadLaterViewState,
} from "./read-later-ui.js";

export {
  bindImageViewerUi,
  type ImageViewerController,
} from "./image-viewer-ui.js";
