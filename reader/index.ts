export { buildHeadBootstrapScript } from "./bootstrap.js";

export { bootStaticReader, type StaticReaderHooks } from "./client.js";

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

export { bindSearchUi, type SearchUiController } from "./search-ui.js";

export {
  bindLocalFindUi,
  type LocalFindUiController,
} from "./local-find-ui.js";
