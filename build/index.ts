export {
  BUILD_MARKER_FILE,
  atomicSwapDirectory,
  buildStaticSite,
  verifyStaticOutputHygiene,
  type BuildStaticSiteOptions,
  type BuildStaticSiteResult,
  type OutputHygieneReport,
} from "./astro-build.js";

export {
  computeLibraryFingerprints,
  getChangeSequencesPath,
  getLibraryDeviceDir,
  observeLibraryChangeSequences,
  resolveExportGroveHome,
  type ChangeSequencesObservation,
} from "./change-sequences.js";

export {
  collectDeliveredFilesManifest,
  computeCandidateDigest,
  getApprovalRecordPath,
  verifyExportApproval,
  writeExportApprovalRecord,
  type ApprovalValidationReason,
  type ApprovalVerificationResult,
  type ExportCandidateSnapshot,
} from "./export-approval.js";

export {
  exportStaticPackage,
  type ExportDependencyReport,
  type ExportStaticPackageOptions,
  type ExportStaticPackageResult,
  type PriorTargetState,
} from "./export-package.js";

export {
  CURRENT_ARTICLE_FORMAT_VERSION,
  CURRENT_KNOWLEDGE_SCHEMA_VERSION,
  migrateKnowledgeLibrary,
  type MigrateKnowledgeOptions,
  type MigrateKnowledgeResult,
  type MigrateKnowledgeVerification,
} from "./migrate.js";
