export interface ValidationError {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly errors: readonly ValidationError[] };

const ENTITY_ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const ISO_TS_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_RE = /^\d{4}$/;
const SHA256_RE = /^sha256:[0-9a-f]{64}$/;
const REL_POSIX_RE = /^(?!\/)(?!.*\\)(?!.*(?:^|\/)\.\.(?:\/|$)).+$/;
const BCP47_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const FORMER_URL_RE = /^\/a\/[a-z0-9][a-z0-9_-]*\/$/;

const NOTE_CATEGORIES = new Set([
  "Personal Note",
  "Question",
  "Correction",
  "Improvement",
  "Discussion",
  "Bookmark",
]);
const HIGHLIGHT_COLORS = new Set(["Yellow", "Green", "Blue", "Purple"]);
const PROCESSING_STATES = new Set(["Active", "Withdrawn", "Archived"]);
const ATTACHMENT_STATES = new Set(["Attached", "Detached"]);
const ANCHOR_SCOPES = new Set(["article", "section", "selection", "block"]);
const CHANGE_KINDS = new Set([
  "Added",
  "Updated",
  "Corrected",
  "Moved",
  "Archived",
]);
const CHANGE_SUBJECT_TYPES = new Set([
  "article",
  "index",
  "asset",
  "config",
  "source",
  "exception",
  "sharing",
  "approval",
  "personal-snapshot",
]);
const OP_STAGES = new Set([
  "registered",
  "preparing",
  "replied",
  "knowledge-committed",
  "result-recorded",
  "archived",
  "snapshotted",
  "parked",
]);

export const BUILT_IN_CONTENT_ROUTES = [
  "/",
  "/a/{articleId}/",
  "/c/{articleId}/",
] as const;
export const BUILT_IN_STATIC_ROUTES = [
  "/favorites/",
  "/recent/",
  "/read-later/",
  "/changelog/",
  "/overview/",
  "/404.html",
] as const;
export const BUILT_IN_PERSONAL_ONLY_ROUTES = [
  "/notes/",
  "/notes/highlights/",
  "/notes/updates/",
  "/notes/withdrawn/",
  "/notes/archive/",
] as const;
export const PERSONAL_API_PREFIX = "/api/libraries/{libraryId}";

class ErrorCollector {
  readonly errors: ValidationError[] = [];

  add(path: string, code: string, message: string) {
    this.errors.push({ path, code, message });
  }

  result(): ValidationResult {
    return this.errors.length === 0
      ? { ok: true }
      : { ok: false, errors: this.errors };
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  path: string,
  allowed: readonly string[],
  ec: ErrorCollector,
) {
  const allowSet = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allowSet.has(key)) {
      ec.add(
        path ? path + "." + key : key,
        "unexpected-property",
        "Unexpected property " + key,
      );
    }
  }
}

function reqEntityId(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  ec: ErrorCollector,
): string | undefined {
  const val = obj[key];
  const full = path ? path + "." + key : key;
  if (typeof val !== "string" || !ENTITY_ID_RE.test(val)) {
    ec.add(full, "invalid-entity-id", "Expected valid Grove entityId");
    return undefined;
  }
  return val;
}

function reqRegexString(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  re: RegExp,
  code: string,
  message: string,
  ec: ErrorCollector,
): string | undefined {
  const val = obj[key];
  const full = path ? path + "." + key : key;
  if (typeof val !== "string" || !re.test(val)) {
    ec.add(full, code, message);
    return undefined;
  }
  return val;
}

function reqNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  ec: ErrorCollector,
) {
  const val = obj[key];
  const full = path ? path + "." + key : key;
  if (typeof val !== "string" || val.trim().length === 0) {
    ec.add(full, "invalid-string", "Expected non-empty string");
  }
}

function reqIntMin(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  min: number,
  ec: ErrorCollector,
) {
  const val = obj[key];
  const full = path ? path + "." + key : key;
  if (typeof val !== "number" || !Number.isInteger(val) || val < min) {
    ec.add(full, "invalid-integer", "Expected integer >= " + String(min));
  }
}

function reqPositiveNumber(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  ec: ErrorCollector,
  allowZero = false,
) {
  const val = obj[key];
  const full = path ? path + "." + key : key;
  if (
    typeof val !== "number" ||
    !Number.isFinite(val) ||
    (allowZero ? val < 0 : val <= 0)
  ) {
    ec.add(
      full,
      "invalid-number",
      allowZero ? "Expected finite number >= 0" : "Expected finite number > 0",
    );
  }
}

function reqRelativePath(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  ec: ErrorCollector,
) {
  const val = obj[key];
  const full = path ? path + "." + key : key;
  if (
    typeof val !== "string" ||
    !REL_POSIX_RE.test(val) ||
    val.normalize("NFC") !== val
  ) {
    ec.add(
      full,
      "invalid-path",
      "Expected normalized NFC relative POSIX path without traversal",
    );
  }
}

function reqEntityIdArray(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  ec: ErrorCollector,
  minItems = 0,
): string[] {
  const val = obj[key];
  const full = path ? path + "." + key : key;
  if (!Array.isArray(val) || val.length < minItems) {
    ec.add(
      full,
      "invalid-array",
      "Expected array with length >= " + String(minItems),
    );
    return [];
  }
  const out: string[] = [];
  for (let i = 0; i < val.length; i++) {
    const item = val[i];
    if (typeof item !== "string" || !ENTITY_ID_RE.test(item)) {
      ec.add(
        full + "[" + String(i) + "]",
        "invalid-entity-id",
        "Expected valid entityId",
      );
    } else {
      out.push(item);
    }
  }
  return out;
}

export function validateKnowledgeConfig(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "articleFormatVersion",
      "libraryId",
      "name",
      "readingParameters",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqIntMin(value, "articleFormatVersion", "", 1, ec);
  reqEntityId(value, "libraryId", "", ec);
  reqNonEmptyString(value, "name", "", ec);
  const rp = value.readingParameters;
  if (!isObject(rp)) {
    ec.add("readingParameters", "invalid-type", "Expected object");
  } else {
    checkAllowedKeys(
      rp,
      "readingParameters",
      [
        "version",
        "zhCharsPerMin",
        "enWordsPerMin",
        "frWordsPerMin",
        "codeNonBlankLinesPerMin",
        "displayMathSeconds",
        "ordinaryFigureSeconds",
        "complexFigureSeconds",
      ],
      ec,
    );
    reqIntMin(rp, "version", "readingParameters", 1, ec);
    reqPositiveNumber(rp, "zhCharsPerMin", "readingParameters", ec);
    reqPositiveNumber(rp, "enWordsPerMin", "readingParameters", ec);
    reqPositiveNumber(rp, "frWordsPerMin", "readingParameters", ec);
    reqPositiveNumber(rp, "codeNonBlankLinesPerMin", "readingParameters", ec);
    reqPositiveNumber(rp, "displayMathSeconds", "readingParameters", ec, true);
    reqPositiveNumber(
      rp,
      "ordinaryFigureSeconds",
      "readingParameters",
      ec,
      true,
    );
    reqPositiveNumber(
      rp,
      "complexFigureSeconds",
      "readingParameters",
      ec,
      true,
    );
  }
  return ec.result();
}

export function validateSourceBatchRecord(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "libraryId",
      "batchId",
      "archiveState",
      "archiveDestination",
      "commitRef",
      "recordedAt",
      "sources",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  reqEntityId(value, "batchId", "", ec);
  if (
    !["pending-processing", "pending-archival", "archived"].includes(
      String(value.archiveState),
    )
  ) {
    ec.add("archiveState", "invalid-enum", "Invalid archiveState");
  }
  if (value.archiveDestination !== undefined) {
    reqRelativePath(value, "archiveDestination", "", ec);
  }
  reqRegexString(
    value,
    "recordedAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  if (!Array.isArray(value.sources)) {
    ec.add("sources", "invalid-type", "Expected sources array");
  } else {
    for (let i = 0; i < value.sources.length; i++) {
      const s = value.sources[i];
      const p = "sources[" + String(i) + "]";
      if (!isObject(s)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(
        s,
        p,
        [
          "sourceId",
          "originalRelativePath",
          "currentRelativePath",
          "byteCount",
          "digest",
          "dependencies",
          "articleIds",
          "commitStatus",
        ],
        ec,
      );
      reqEntityId(s, "sourceId", p, ec);
      reqRelativePath(s, "originalRelativePath", p, ec);
      reqRelativePath(s, "currentRelativePath", p, ec);
      reqIntMin(s, "byteCount", p, 0, ec);
      reqRegexString(
        s,
        "digest",
        p,
        SHA256_RE,
        "invalid-digest",
        "Expected sha256 digest",
        ec,
      );
      reqEntityIdArray(s, "articleIds", p, ec);
      if (s.dependencies !== undefined) {
        if (!Array.isArray(s.dependencies)) {
          ec.add(p + ".dependencies", "invalid-type", "Expected array");
        } else {
          for (let j = 0; j < s.dependencies.length; j++) {
            const dep = s.dependencies[j];
            if (typeof dep !== "string" || !REL_POSIX_RE.test(dep)) {
              ec.add(
                p + ".dependencies[" + String(j) + "]",
                "invalid-path",
                "Expected relative POSIX path",
              );
            }
          }
        }
      }
    }
  }
  return ec.result();
}

export function validateChangeBatchRecord(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "libraryId",
      "batchId",
      "repositoryKind",
      "recordedAt",
      "snapshotSummary",
      "events",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  reqEntityId(value, "batchId", "", ec);
  if (
    value.repositoryKind !== "knowledge" &&
    value.repositoryKind !== "personal"
  ) {
    ec.add("repositoryKind", "invalid-enum", "Expected knowledge or personal");
  }
  reqRegexString(
    value,
    "recordedAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  if (value.snapshotSummary !== undefined) {
    if (!isObject(value.snapshotSummary)) {
      ec.add("snapshotSummary", "invalid-type", "Expected object");
    } else {
      checkAllowedKeys(
        value.snapshotSummary,
        "snapshotSummary",
        ["added", "updated", "archived"],
        ec,
      );
      reqIntMin(value.snapshotSummary, "added", "snapshotSummary", 0, ec);
      reqIntMin(value.snapshotSummary, "updated", "snapshotSummary", 0, ec);
      reqIntMin(value.snapshotSummary, "archived", "snapshotSummary", 0, ec);
    }
  }
  if (!Array.isArray(value.events)) {
    ec.add("events", "invalid-type", "Expected events array");
  } else {
    for (let i = 0; i < value.events.length; i++) {
      const ev = value.events[i];
      const p = "events[" + String(i) + "]";
      if (!isObject(ev)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(
        ev,
        p,
        [
          "eventId",
          "batchId",
          "subjectType",
          "subjectId",
          "affectedArticleIds",
          "kind",
          "time",
          "summary",
          "reason",
          "promotesReaderUpdate",
          "visibility",
        ],
        ec,
      );
      reqEntityId(ev, "eventId", p, ec);
      reqEntityId(ev, "batchId", p, ec);
      if (!CHANGE_SUBJECT_TYPES.has(String(ev.subjectType))) {
        ec.add(p + ".subjectType", "invalid-enum", "Invalid subjectType");
      }
      reqEntityId(ev, "subjectId", p, ec);
      reqEntityIdArray(ev, "affectedArticleIds", p, ec);
      if (!CHANGE_KINDS.has(String(ev.kind))) {
        ec.add(p + ".kind", "invalid-enum", "Invalid change kind");
      }
      reqRegexString(
        ev,
        "time",
        p,
        ISO_TS_RE,
        "invalid-timestamp",
        "Expected ISO timestamp with timezone",
        ec,
      );
      reqNonEmptyString(ev, "summary", p, ec);
      if (ev.visibility !== "public" && ev.visibility !== "private") {
        ec.add(p + ".visibility", "invalid-enum", "Expected public or private");
      }
      if (value.repositoryKind === "personal" && ev.visibility === "public") {
        ec.add(
          p + ".visibility",
          "privacy-violation",
          "Personal change events must stay private",
        );
      }
    }
  }
  return ec.result();
}

export function validateExceptionRecord(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "libraryId",
      "articleId",
      "rule",
      "actualValue",
      "contentVersion",
      "resourceVersion",
      "readingParametersVersion",
      "reason",
      "userConfirmed",
      "confirmedDate",
      "manualDurationSeconds",
      "manualReviewBasis",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  reqEntityId(value, "articleId", "", ec);
  reqNonEmptyString(value, "rule", "", ec);
  reqPositiveNumber(value, "actualValue", "", ec, true);
  reqRegexString(
    value,
    "contentVersion",
    "",
    SHA256_RE,
    "invalid-digest",
    "Expected sha256 digest",
    ec,
  );
  reqRegexString(
    value,
    "resourceVersion",
    "",
    SHA256_RE,
    "invalid-digest",
    "Expected sha256 digest",
    ec,
  );
  reqIntMin(value, "readingParametersVersion", "", 1, ec);
  reqNonEmptyString(value, "reason", "", ec);
  if (typeof value.userConfirmed !== "boolean") {
    ec.add("userConfirmed", "invalid-type", "Expected boolean");
  }
  reqRegexString(
    value,
    "confirmedDate",
    "",
    DATE_RE,
    "invalid-date",
    "Expected YYYY-MM-DD",
    ec,
  );
  if (value.manualDurationSeconds !== undefined) {
    reqPositiveNumber(value, "manualDurationSeconds", "", ec);
    reqNonEmptyString(value, "manualReviewBasis", "", ec);
  }
  return ec.result();
}

export function validateIdentitiesRecord(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "libraryId",
      "retiredArticles",
      "sectionMappings",
      "assets",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  if (!Array.isArray(value.retiredArticles)) {
    ec.add("retiredArticles", "invalid-type", "Expected array");
  } else {
    for (let i = 0; i < value.retiredArticles.length; i++) {
      const r = value.retiredArticles[i];
      const p = "retiredArticles[" + String(i) + "]";
      if (!isObject(r)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(
        r,
        p,
        [
          "articleId",
          "formerUrl",
          "retiredAt",
          "replacementArticleId",
          "approvalBasis",
        ],
        ec,
      );
      reqEntityId(r, "articleId", p, ec);
      reqRegexString(
        r,
        "formerUrl",
        p,
        FORMER_URL_RE,
        "invalid-url",
        "Expected /a/{articleId}/",
        ec,
      );
      reqRegexString(
        r,
        "retiredAt",
        p,
        ISO_TS_RE,
        "invalid-timestamp",
        "Expected ISO timestamp with timezone",
        ec,
      );
      if (r.replacementArticleId !== undefined) {
        reqEntityId(r, "replacementArticleId", p, ec);
      }
    }
  }
  if (!Array.isArray(value.sectionMappings)) {
    ec.add("sectionMappings", "invalid-type", "Expected array");
  } else {
    for (let i = 0; i < value.sectionMappings.length; i++) {
      const m = value.sectionMappings[i];
      const p = "sectionMappings[" + String(i) + "]";
      if (!isObject(m)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(
        m,
        p,
        ["articleId", "oldFragment", "newFragment", "confirmationBasis"],
        ec,
      );
      reqEntityId(m, "articleId", p, ec);
      reqNonEmptyString(m, "oldFragment", p, ec);
      reqNonEmptyString(m, "newFragment", p, ec);
      reqNonEmptyString(m, "confirmationBasis", p, ec);
    }
  }
  if (!Array.isArray(value.assets)) {
    ec.add("assets", "invalid-type", "Expected array");
  } else {
    for (let i = 0; i < value.assets.length; i++) {
      const a = value.assets[i];
      const p = "assets[" + String(i) + "]";
      if (!isObject(a)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(
        a,
        p,
        [
          "assetId",
          "relativePath",
          "digest",
          "resourceVersion",
          "referringArticleIds",
        ],
        ec,
      );
      reqEntityId(a, "assetId", p, ec);
      reqRelativePath(a, "relativePath", p, ec);
      reqRegexString(
        a,
        "digest",
        p,
        SHA256_RE,
        "invalid-digest",
        "Expected sha256 digest",
        ec,
      );
      reqRegexString(
        a,
        "resourceVersion",
        p,
        SHA256_RE,
        "invalid-digest",
        "Expected sha256 digest",
        ec,
      );
      reqEntityIdArray(a, "referringArticleIds", p, ec);
    }
  }
  return ec.result();
}

export function validateTranslationsRecord(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(value, "", ["schemaVersion", "libraryId", "groups"], ec);
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  if (!Array.isArray(value.groups)) {
    ec.add("groups", "invalid-type", "Expected groups array");
    return ec.result();
  }
  for (let i = 0; i < value.groups.length; i++) {
    const g = value.groups[i];
    const p = "groups[" + String(i) + "]";
    if (!isObject(g)) {
      ec.add(p, "invalid-type", "Expected object");
      continue;
    }
    checkAllowedKeys(
      g,
      p,
      ["groupId", "categoryPath", "primaryArticleId", "members"],
      ec,
    );
    reqEntityId(g, "groupId", p, ec);
    reqRelativePath(g, "categoryPath", p, ec);
    const primaryId = reqEntityId(g, "primaryArticleId", p, ec);
    if (!Array.isArray(g.members) || g.members.length === 0) {
      ec.add(p + ".members", "invalid-array", "Expected non-empty members");
      continue;
    }
    let primaryCount = 0;
    const langs = new Set<string>();
    let foundPrimaryId = false;
    for (let j = 0; j < g.members.length; j++) {
      const m = g.members[j];
      const mp = p + ".members[" + String(j) + "]";
      if (!isObject(m)) {
        ec.add(mp, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(
        m,
        mp,
        [
          "articleId",
          "language",
          "isPrimary",
          "lastReviewedSourceVersion",
          "needsReview",
        ],
        ec,
      );
      const artId = reqEntityId(m, "articleId", mp, ec);
      const lang = reqRegexString(
        m,
        "language",
        mp,
        BCP47_RE,
        "invalid-language",
        "Expected BCP-47 language tag",
        ec,
      );
      if (lang) {
        const norm = lang.toLowerCase();
        if (langs.has(norm)) {
          ec.add(mp + ".language", "duplicate-language", "Duplicate language");
        }
        langs.add(norm);
      }
      if (typeof m.isPrimary !== "boolean") {
        ec.add(mp + ".isPrimary", "invalid-type", "Expected boolean");
      } else if (m.isPrimary) {
        primaryCount++;
        if (artId && artId === primaryId) foundPrimaryId = true;
      }
      reqRegexString(
        m,
        "lastReviewedSourceVersion",
        mp,
        SHA256_RE,
        "invalid-digest",
        "Expected sha256 digest",
        ec,
      );
    }
    if (primaryCount !== 1 || !foundPrimaryId) {
      ec.add(
        p + ".members",
        "invalid-primary",
        "Translation group must have exactly one primary matching primaryArticleId",
      );
    }
  }
  return ec.result();
}

export function validateApprovalRecord(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "libraryId",
      "scopeId",
      "selectionMode",
      "roots",
      "memberArticleIds",
      "sourceChangeSequence",
      "imageChangeSequence",
      "variantBindings",
      "deliveredFiles",
      "reviewerConfirmed",
      "reviewedAt",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  reqEntityId(value, "scopeId", "", ec);
  if (
    value.selectionMode !== "category" &&
    value.selectionMode !== "selected"
  ) {
    ec.add("selectionMode", "invalid-enum", "Expected category or selected");
  }
  if (!Array.isArray(value.roots)) {
    ec.add("roots", "invalid-type", "Expected roots array");
  }
  reqEntityIdArray(value, "memberArticleIds", "", ec, 1);
  reqIntMin(value, "sourceChangeSequence", "", 0, ec);
  reqIntMin(value, "imageChangeSequence", "", 0, ec);
  if (!Array.isArray(value.variantBindings)) {
    ec.add("variantBindings", "invalid-type", "Expected variantBindings array");
  } else {
    for (let i = 0; i < value.variantBindings.length; i++) {
      const vb = value.variantBindings[i];
      const p = "variantBindings[" + String(i) + "]";
      if (!isObject(vb)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(
        vb,
        p,
        ["articleId", "sourceKind", "variantRevision", "contentDigest"],
        ec,
      );
      reqEntityId(vb, "articleId", p, ec);
      if (vb.sourceKind !== "published" && vb.sourceKind !== "variant") {
        ec.add(p + ".sourceKind", "invalid-enum", "Invalid sourceKind");
      }
      reqRegexString(
        vb,
        "contentDigest",
        p,
        SHA256_RE,
        "invalid-digest",
        "Expected sha256 digest",
        ec,
      );
    }
  }
  if (
    !Array.isArray(value.deliveredFiles) ||
    value.deliveredFiles.length === 0
  ) {
    ec.add("deliveredFiles", "invalid-array", "Expected non-empty array");
  } else {
    for (let i = 0; i < value.deliveredFiles.length; i++) {
      const df = value.deliveredFiles[i];
      const p = "deliveredFiles[" + String(i) + "]";
      if (!isObject(df)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(df, p, ["relativePath", "byteCount", "digest"], ec);
      reqRelativePath(df, "relativePath", p, ec);
      reqIntMin(df, "byteCount", p, 0, ec);
      reqRegexString(
        df,
        "digest",
        p,
        SHA256_RE,
        "invalid-digest",
        "Expected sha256 digest",
        ec,
      );
    }
  }
  if (typeof value.reviewerConfirmed !== "boolean") {
    ec.add("reviewerConfirmed", "invalid-type", "Expected boolean");
  }
  reqRegexString(
    value,
    "reviewedAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  return ec.result();
}

export function validateFavorites(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    ["schemaVersion", "libraryId", "revision", "items"],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  reqIntMin(value, "revision", "", 0, ec);
  if (!Array.isArray(value.items)) {
    ec.add("items", "invalid-type", "Expected items array");
    return ec.result();
  }
  const seen = new Set<string>();
  for (let i = 0; i < value.items.length; i++) {
    const item = value.items[i];
    const p = "items[" + String(i) + "]";
    if (!isObject(item)) {
      ec.add(p, "invalid-type", "Expected object");
      continue;
    }
    checkAllowedKeys(
      item,
      p,
      ["articleId", "favoritedAt", "revision", "retired"],
      ec,
    );
    const id = reqEntityId(item, "articleId", p, ec);
    if (id) {
      if (seen.has(id)) {
        ec.add(p + ".articleId", "duplicate-article-id", "Duplicate favorite");
      }
      seen.add(id);
    }
    reqRegexString(
      item,
      "favoritedAt",
      p,
      ISO_TS_RE,
      "invalid-timestamp",
      "Expected ISO timestamp with timezone",
      ec,
    );
    reqIntMin(item, "revision", p, 1, ec);
    if (item.retired !== undefined && typeof item.retired !== "boolean") {
      ec.add(p + ".retired", "invalid-type", "Expected boolean");
    }
  }
  return ec.result();
}

function validateAnchor(
  anchor: unknown,
  path: string,
  ec: ErrorCollector,
): { scope?: string; hasSelectionEvidence: boolean } {
  if (!isObject(anchor)) {
    ec.add(path, "invalid-type", "Expected anchor object");
    return { hasSelectionEvidence: false };
  }
  checkAllowedKeys(
    anchor,
    path,
    [
      "scope",
      "contentVersion",
      "textVersion",
      "headingPath",
      "startBlockId",
      "endBlockId",
      "startOffset",
      "endOffset",
      "selectedText",
      "prefixContext",
      "suffixContext",
    ],
    ec,
  );
  const scope = String(anchor.scope);
  if (!ANCHOR_SCOPES.has(scope)) {
    ec.add(path + ".scope", "invalid-enum", "Invalid anchor scope");
  }
  reqRegexString(
    anchor,
    "contentVersion",
    path,
    SHA256_RE,
    "invalid-digest",
    "Expected sha256 digest",
    ec,
  );
  reqNonEmptyString(anchor, "textVersion", path, ec);
  if (anchor.startOffset !== undefined) {
    reqIntMin(anchor, "startOffset", path, 0, ec);
  }
  if (anchor.endOffset !== undefined) {
    reqIntMin(anchor, "endOffset", path, 0, ec);
  }
  if (
    scope === "block" &&
    (anchor.startOffset !== undefined || anchor.endOffset !== undefined)
  ) {
    ec.add(
      path,
      "forbidden-block-offset",
      "Block anchors must never fabricate character offsets",
    );
  }
  const hasSelectionEvidence =
    scope === "selection" &&
    typeof anchor.selectedText === "string" &&
    anchor.selectedText.length > 0 &&
    typeof anchor.startBlockId === "string" &&
    anchor.startBlockId.length > 0;
  return { scope, hasSelectionEvidence };
}

export function validateNoteRecord(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "noteId",
      "libraryId",
      "articleId",
      "revision",
      "category",
      "agentKeepOut",
      "body",
      "highlightColor",
      "parentNoteId",
      "initialAnchor",
      "anchor",
      "processingState",
      "attachmentState",
      "createdAt",
      "updatedAt",
      "archiveYear",
      "resolution",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "noteId", "", ec);
  reqEntityId(value, "libraryId", "", ec);
  reqEntityId(value, "articleId", "", ec);
  reqIntMin(value, "revision", "", 1, ec);
  const category = String(value.category);
  if (!NOTE_CATEGORIES.has(category)) {
    ec.add("category", "invalid-enum", "Invalid note category");
  }
  if (typeof value.agentKeepOut !== "boolean") {
    ec.add("agentKeepOut", "invalid-type", "Expected boolean");
  }
  if (typeof value.body !== "string") {
    ec.add("body", "invalid-type", "Expected string");
  } else if (category !== "Bookmark" && value.body.trim().length === 0) {
    ec.add("body", "blank-body", "Only Bookmark may omit body text");
  }
  if (value.parentNoteId !== undefined) {
    reqEntityId(value, "parentNoteId", "", ec);
  }
  const initialInfo = validateAnchor(value.initialAnchor, "initialAnchor", ec);
  validateAnchor(value.anchor, "anchor", ec);
  if (value.highlightColor !== undefined) {
    if (!HIGHLIGHT_COLORS.has(String(value.highlightColor))) {
      ec.add("highlightColor", "invalid-enum", "Invalid highlightColor");
    }
    if (category !== "Bookmark" || !initialInfo.hasSelectionEvidence) {
      ec.add(
        "highlightColor",
        "invalid-highlight-color",
        "highlightColor allowed only on selection Bookmark with nonempty evidence",
      );
    }
  }
  const state = String(value.processingState);
  if (!PROCESSING_STATES.has(state)) {
    ec.add("processingState", "invalid-enum", "Invalid processingState");
  }
  if (!ATTACHMENT_STATES.has(String(value.attachmentState))) {
    ec.add("attachmentState", "invalid-enum", "Invalid attachmentState");
  }
  reqRegexString(
    value,
    "createdAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  reqRegexString(
    value,
    "updatedAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  if (state === "Archived") {
    reqRegexString(
      value,
      "archiveYear",
      "",
      YEAR_RE,
      "invalid-archive-year",
      "Archived notes require 4-digit UTC archiveYear",
      ec,
    );
    if (!isObject(value.resolution)) {
      ec.add(
        "resolution",
        "missing-resolution",
        "Archived notes require a resolution object",
      );
    } else {
      checkAllowedKeys(
        value.resolution,
        "resolution",
        [
          "noteId",
          "batchId",
          "processedAt",
          "resultSummary",
          "knowledgeCommitRef",
        ],
        ec,
      );
      reqEntityId(value.resolution, "noteId", "resolution", ec);
      reqEntityId(value.resolution, "batchId", "resolution", ec);
      reqRegexString(
        value.resolution,
        "processedAt",
        "resolution",
        ISO_TS_RE,
        "invalid-timestamp",
        "Expected ISO timestamp with timezone",
        ec,
      );
      reqNonEmptyString(value.resolution, "resultSummary", "resolution", ec);
    }
  } else if (
    value.resolution !== undefined ||
    value.archiveYear !== undefined
  ) {
    ec.add(
      "processingState",
      "unexpected-archive-fields",
      "Non-archived notes must not carry archiveYear or resolution",
    );
  }
  return ec.result();
}

export function validateGroveHomeBindings(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(value, "", ["schemaVersion", "bindings"], ec);
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  if (!Array.isArray(value.bindings)) {
    ec.add("bindings", "invalid-type", "Expected bindings array");
  } else {
    for (let i = 0; i < value.bindings.length; i++) {
      const b = value.bindings[i];
      const p = "bindings[" + String(i) + "]";
      if (!isObject(b)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(
        b,
        p,
        [
          "bindingId",
          "libraryId",
          "knowledgeRoot",
          "personalRoot",
          "mode",
          "port",
          "updatedAt",
        ],
        ec,
      );
      reqEntityId(b, "bindingId", p, ec);
      reqEntityId(b, "libraryId", p, ec);
      reqNonEmptyString(b, "knowledgeRoot", p, ec);
      if (b.mode !== "static" && b.mode !== "personal") {
        ec.add(p + ".mode", "invalid-enum", "Expected static or personal");
      }
      reqIntMin(b, "port", p, 1024, ec);
      if (typeof b.port === "number" && b.port > 65535) {
        ec.add(p + ".port", "invalid-port", "Port must be <= 65535");
      }
      reqRegexString(
        b,
        "updatedAt",
        p,
        ISO_TS_RE,
        "invalid-timestamp",
        "Expected ISO timestamp with timezone",
        ec,
      );
    }
  }
  return ec.result();
}

export function validateGroveHomeLockFile(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "lockKey",
      "libraryId",
      "noteId",
      "pid",
      "acquiredAt",
      "leaseExpiresAt",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqNonEmptyString(value, "lockKey", "", ec);
  reqEntityId(value, "libraryId", "", ec);
  if (value.noteId !== undefined) reqEntityId(value, "noteId", "", ec);
  reqIntMin(value, "pid", "", 1, ec);
  reqRegexString(
    value,
    "acquiredAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  reqRegexString(
    value,
    "leaseExpiresAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  return ec.result();
}

export function validateChangeSequences(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "libraryId",
      "sourceChangeSequence",
      "imageChangeSequence",
      "updatedAt",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  reqIntMin(value, "sourceChangeSequence", "", 0, ec);
  reqIntMin(value, "imageChangeSequence", "", 0, ec);
  reqRegexString(
    value,
    "updatedAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  return ec.result();
}

export function validateReadingState(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "libraryId",
      "mode",
      "scopeId",
      "nextActionSequence",
      "recent",
      "lastGroupVersions",
      "articles",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "libraryId", "", ec);
  if (value.mode !== "static" && value.mode !== "personal") {
    ec.add("mode", "invalid-enum", "Expected static or personal");
  }
  reqEntityId(value, "scopeId", "", ec);
  reqIntMin(value, "nextActionSequence", "", 1, ec);
  if (!Array.isArray(value.recent)) {
    ec.add("recent", "invalid-type", "Expected recent array");
  } else {
    if (value.recent.length > 100) {
      ec.add("recent", "recent-cap-exceeded", "recent must have <= 100 items");
    }
    const seen = new Set<string>();
    for (let i = 0; i < value.recent.length; i++) {
      const r = value.recent[i];
      const p = "recent[" + String(i) + "]";
      if (!isObject(r)) {
        ec.add(p, "invalid-type", "Expected object");
        continue;
      }
      checkAllowedKeys(r, p, ["articleId", "displayedAt"], ec);
      const id = reqEntityId(r, "articleId", p, ec);
      if (id) {
        if (seen.has(id)) {
          ec.add(
            p + ".articleId",
            "duplicate-recent",
            "Duplicate recent entry",
          );
        }
        seen.add(id);
      }
      reqRegexString(
        r,
        "displayedAt",
        p,
        ISO_TS_RE,
        "invalid-timestamp",
        "Expected ISO timestamp with timezone",
        ec,
      );
    }
  }
  if (!isObject(value.articles)) {
    ec.add("articles", "invalid-type", "Expected articles object");
  }
  return ec.result();
}

export function validateNoteDraft(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "draftId",
      "libraryId",
      "articleId",
      "targetNoteId",
      "baseRevision",
      "category",
      "body",
      "draftRevision",
      "lastOperationId",
      "updatedAt",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "draftId", "", ec);
  reqEntityId(value, "libraryId", "", ec);
  reqEntityId(value, "articleId", "", ec);
  if (!NOTE_CATEGORIES.has(String(value.category))) {
    ec.add("category", "invalid-enum", "Invalid note category");
  }
  if (typeof value.body !== "string") {
    ec.add("body", "invalid-type", "Expected string");
  }
  reqIntMin(value, "draftRevision", "", 1, ec);
  reqRegexString(
    value,
    "updatedAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  return ec.result();
}

export function validateOperationJournal(value: unknown): ValidationResult {
  const ec = new ErrorCollector();
  if (!isObject(value)) {
    ec.add("", "invalid-type", "Expected object");
    return ec.result();
  }
  checkAllowedKeys(
    value,
    "",
    [
      "schemaVersion",
      "operationId",
      "libraryId",
      "targetId",
      "expectedRevision",
      "requestFingerprint",
      "stage",
      "batchId",
      "resultRef",
      "updatedAt",
    ],
    ec,
  );
  if (value.schemaVersion !== 1)
    ec.add("schemaVersion", "invalid-version", "Expected schemaVersion === 1");
  reqEntityId(value, "operationId", "", ec);
  reqEntityId(value, "libraryId", "", ec);
  reqEntityId(value, "targetId", "", ec);
  reqIntMin(value, "expectedRevision", "", 0, ec);
  reqRegexString(
    value,
    "requestFingerprint",
    "",
    SHA256_RE,
    "invalid-digest",
    "Expected sha256 digest",
    ec,
  );
  if (!OP_STAGES.has(String(value.stage))) {
    ec.add("stage", "invalid-enum", "Invalid operation stage");
  }
  reqRegexString(
    value,
    "updatedAt",
    "",
    ISO_TS_RE,
    "invalid-timestamp",
    "Expected ISO timestamp with timezone",
    ec,
  );
  return ec.result();
}

export function validateModeRouteTable(
  mode: "static" | "personal",
  routes: readonly string[],
): ValidationResult {
  const ec = new ErrorCollector();
  for (const route of routes) {
    if (
      mode === "static" &&
      (route.startsWith("/notes/") ||
        route === "/notes" ||
        route.startsWith("/api/"))
    ) {
      ec.add(
        route,
        "personal-route-in-static",
        "Static Mode must omit Personal Mode routes and APIs",
      );
    }
  }
  return ec.result();
}
