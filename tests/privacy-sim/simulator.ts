import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateChangeBatchRecord,
  validateGroveHomeLockFile,
  validateNoteRecord,
  validateOperationJournal,
} from "../schemas/validators.js";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, "..", "..");
export const F06_EXPECTATIONS_PATH = join(
  REPO_ROOT,
  "tests",
  "expectations",
  "f06-protection-and-annotations.json",
);
export const LIB_ALPHA_PERSONAL_SEED_DIR = join(
  REPO_ROOT,
  "tests",
  "fixtures",
  "personal",
  "lib-alpha-personal",
);

export const FORBIDDEN_CHANNELS = [
  "queueResponse",
  "readResponse",
  "errorResponse",
  "logs",
  "traces",
  "screenshots",
  "snapshotReceipt",
] as const;

export type ForbiddenChannel = (typeof FORBIDDEN_CHANNELS)[number];

export type CapturedChannels = Readonly<
  Record<ForbiddenChannel, readonly string[]>
>;

export type AuditableChannels = Readonly<
  Record<ForbiddenChannel, string | readonly string[]>
>;

export interface LeakAuditResult {
  readonly passed: boolean;
  readonly channelLeakCounts: Record<ForbiddenChannel, number>;
  readonly totalLeaks: number;
}

export interface HygieneAuditResult {
  readonly passed: boolean;
  readonly violationCounts: {
    readonly absolutePaths: number;
    readonly rawBodies: number;
    readonly rawRequests: number;
  };
}

export type NoteCategory =
  | "Personal Note"
  | "Question"
  | "Correction"
  | "Improvement"
  | "Discussion"
  | "Bookmark";

export type ProcessingState = "Active" | "Withdrawn" | "Archived";
export type AttachmentState = "Attached" | "Detached";
export type HighlightColor = "Yellow" | "Green" | "Blue" | "Purple";
export type OperationStage =
  | "registered"
  | "preparing"
  | "replied"
  | "knowledge-committed"
  | "result-recorded"
  | "archived"
  | "snapshotted"
  | "parked";

export interface AnchorRecord {
  readonly scope: "article" | "section" | "selection" | "block";
  readonly contentVersion: string;
  readonly textVersion: string;
  readonly headingPath?: readonly string[];
  readonly startBlockId?: string;
  readonly endBlockId?: string;
  readonly startOffset?: number;
  readonly endOffset?: number;
  readonly selectedText?: string;
  readonly prefixContext?: string;
  readonly suffixContext?: string;
}

export interface ResolutionRecord {
  readonly noteId: string;
  readonly batchId: string;
  readonly processedAt: string;
  readonly resultSummary: string;
  readonly knowledgeCommitRef?: string;
}

export interface NoteRecord {
  readonly schemaVersion: 1;
  readonly noteId: string;
  readonly libraryId: string;
  readonly articleId: string;
  readonly revision: number;
  readonly category: NoteCategory;
  readonly agentKeepOut: boolean;
  readonly body: string;
  readonly highlightColor?: HighlightColor;
  readonly parentNoteId?: string;
  readonly initialAnchor: AnchorRecord;
  readonly anchor: AnchorRecord;
  readonly processingState: ProcessingState;
  readonly attachmentState: AttachmentState;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archiveYear?: string;
  readonly resolution?: ResolutionRecord;
}

export interface OperationJournalRecord {
  readonly schemaVersion: 1;
  readonly operationId: string;
  readonly libraryId: string;
  readonly targetId: string;
  readonly expectedRevision: number;
  readonly requestFingerprint: string;
  readonly stage: OperationStage;
  readonly batchId?: string;
  readonly resultRef?: string;
  readonly updatedAt: string;
}

export interface LockFileRecord {
  readonly schemaVersion: 1;
  readonly lockKey: string;
  readonly libraryId: string;
  readonly noteId?: string;
  readonly pid: number;
  readonly acquiredAt: string;
  readonly leaseExpiresAt: string;
}

export interface SafeErrorBody {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

export interface QueueItem {
  readonly noteId: string;
  readonly category: NoteCategory;
  readonly revision: number;
  readonly attachmentState: AttachmentState;
  readonly grantId: string;
}

export interface QueueResult {
  readonly status: 200 | 403;
  readonly batchId: string;
  readonly libraryId: string;
  readonly items: readonly QueueItem[];
}

export interface ReadableNotePayload {
  readonly noteId: string;
  readonly libraryId: string;
  readonly articleId: string;
  readonly revision: number;
  readonly category: NoteCategory;
  readonly attachmentState: AttachmentState;
  readonly body: string;
  readonly anchor: AnchorRecord;
}

export interface ReadResult {
  readonly status: 200 | 403 | 409;
  readonly note?: ReadableNotePayload;
  readonly error?: SafeErrorBody;
}

export interface SnapshotReceipt {
  readonly added: number;
  readonly updated: number;
  readonly archived: number;
  readonly commitId: string;
}

export interface UserNotice {
  readonly noticeId: string;
  readonly libraryId: string;
  readonly code:
    "PARKED_FOR_USER_DISPOSITION" | "COMMITTED_REQUIRES_USER_OUTCOME";
  readonly operationId: string;
  readonly recordedAt: string;
  readonly audience: "user-only";
}

export interface KnowledgeArticleState {
  readonly articleId: string;
  readonly version: number;
  readonly body: string;
  readonly contentDigest: string;
  readonly updatedAt: string;
}

export interface KnowledgeCommitEntry {
  readonly commitRef: string;
  readonly batchId: string;
  readonly articleId: string;
  readonly version: number;
  readonly committedAt: string;
}

export interface F06Expectations {
  readonly expectationSetVersion: string;
  readonly datasetId: string;
  readonly syntheticProtectedTokens: readonly string[];
  readonly forbiddenChannels: readonly ForbiddenChannel[];
  readonly highlightPalette: readonly HighlightColor[];
  readonly defaultHighlightColor: HighlightColor;
}

interface StoredGrant {
  readonly grantId: string;
  readonly batchId: string;
  readonly libraryId: string;
  readonly noteId: string;
  readonly issuedAtRevision: number;
  valid: boolean;
}

interface StoredOperationResult {
  readonly requestFingerprint: string;
  readonly result: unknown;
}

interface InternalKnowledgeStore {
  articles: Record<string, KnowledgeArticleState>;
  commits: KnowledgeCommitEntry[];
}

type LockRequest =
  | { readonly kind: "note"; readonly noteId: string }
  | { readonly kind: "knowledge" };

interface SimulatorDiskState {
  grants: StoredGrant[];
  idempotency: Record<string, StoredOperationResult>;
  knowledge: InternalKnowledgeStore;
  notices: UserNotice[];
  nextGrantSeq: number;
  nextCommitSeq: number;
  nextBatchSeq: number;
  nextNoticeSeq: number;
  headNoteDigests: Record<
    string,
    { partition: ProcessingState; digest: string }
  >;
  headFavoritesDigest: string;
  fileUpdatedAtMs: Record<string, number>;
  lastClockMs: number;
}

const QUEUE_ELIGIBLE_CATEGORIES: ReadonlySet<string> = new Set([
  "Question",
  "Correction",
  "Improvement",
  "Discussion",
]);

const HIGHLIGHT_COLORS: ReadonlySet<string> = new Set([
  "Yellow",
  "Green",
  "Blue",
  "Purple",
]);

const FIXED_CONTENT_VERSION =
  "sha256:9f0fb0e39a08d3d57a03e0193b61c8ab439e9ae09b58bd72650f8020708cf78b";
const TEXT_VERSION = "1.0.0";
const DEFAULT_TIMESTAMP = "2026-12-28T12:00:00Z";
const DEFAULT_LIBRARY_ID = "lib-alpha";
const DEFAULT_ARTICLE_ID = "kb-aperture";
const GIT_ENV: NodeJS.ProcessEnv = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: process.env.HOME ?? "/tmp",
  GIT_AUTHOR_NAME: "Grove Simulator",
  GIT_AUTHOR_EMAIL: "simulator@example.invalid",
  GIT_COMMITTER_NAME: "Grove Simulator",
  GIT_COMMITTER_EMAIL: "simulator@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1",
};

const ABSOLUTE_PATH_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s"'(=:])\/(?:home|Users|tmp|var|opt|private|etc)\//,
  /[A-Za-z]:\\/,
  /file:\/\//i,
];

const RAW_REQUEST_PATTERNS: readonly RegExp[] = [
  /authorization\s*:/i,
  /x-grove-csrf/i,
  /rawrequest/i,
  /cookie\s*:/i,
];

function sha256Prefixed(input: string): string {
  return "sha256:" + createHash("sha256").update(input, "utf8").digest("hex");
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => stableJson(item)).join(",") + "]";
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (val !== undefined) {
      parts.push(JSON.stringify(key) + ":" + stableJson(val));
    }
  }
  return "{" + parts.join(",") + "}";
}

function atomicWriteJson(targetPath: string, data: unknown): void {
  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });
  const tempPath = join(dir, `.tmp-${randomUUID()}.json`);
  writeFileSync(tempPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  renameSync(tempPath, targetPath);
}

function atomicWriteText(targetPath: string, content: string): void {
  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });
  const tempPath = join(dir, `.tmp-${randomUUID()}.tmp`);
  writeFileSync(tempPath, content, "utf8");
  renameSync(tempPath, targetPath);
}

function safeReadJson(
  filePath: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return { ok: true, value: parsed };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function listFilesRecursive(rootDir: string): string[] {
  if (!existsSync(rootDir)) {
    return [];
  }
  const results: string[] = [];
  const stack: string[] = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    const entries = readdirSync(current, { withFileTypes: true });
    entries.sort((a, b) => compareCodeUnits(a.name, b.name));
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name.startsWith(".tmp-")) {
        continue;
      }
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }
  results.sort(compareCodeUnits);
  return results;
}

function toPosixRelative(baseDir: string, fullPath: string): string {
  return relative(baseDir, fullPath).split(sep).join("/");
}

function countNonOverlapping(haystack: string, needle: string): number {
  if (needle.length === 0) {
    return 0;
  }
  let count = 0;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) {
      break;
    }
    count++;
    pos = idx + needle.length;
  }
  return count;
}

function makeEmptyChannelCounts(): Record<ForbiddenChannel, number> {
  return {
    queueResponse: 0,
    readResponse: 0,
    errorResponse: 0,
    logs: 0,
    traces: 0,
    screenshots: 0,
    snapshotReceipt: 0,
  };
}

export function loadF06Expectations(): F06Expectations {
  const parsed: unknown = JSON.parse(
    readFileSync(F06_EXPECTATIONS_PATH, "utf8"),
  );
  if (!isRecord(parsed)) {
    throw new Error("Expectations file must be a JSON object");
  }
  const tokensRaw = parsed.syntheticProtectedTokens;
  if (
    !Array.isArray(tokensRaw) ||
    tokensRaw.length === 0 ||
    !tokensRaw.every((t) => typeof t === "string" && t.length > 0)
  ) {
    throw new Error(
      "Expectations must define non-empty syntheticProtectedTokens",
    );
  }
  const ruleRaw = parsed.programOnlyAssertionRule;
  if (!isRecord(ruleRaw) || !Array.isArray(ruleRaw.forbiddenChannels)) {
    throw new Error("Expectations must define forbiddenChannels");
  }
  const channels = ruleRaw.forbiddenChannels as unknown[];
  const expectedSet = new Set<string>(FORBIDDEN_CHANNELS);
  if (
    channels.length !== FORBIDDEN_CHANNELS.length ||
    !channels.every((c) => typeof c === "string" && expectedSet.has(c))
  ) {
    throw new Error("Forbidden channels mismatch with frozen contract");
  }
  const paletteRaw = parsed.highlightPalette;
  if (
    !Array.isArray(paletteRaw) ||
    !paletteRaw.every((c) => typeof c === "string" && HIGHLIGHT_COLORS.has(c))
  ) {
    throw new Error("Invalid highlightPalette in expectations");
  }
  const defaultColor = parsed.defaultHighlightColor;
  if (typeof defaultColor !== "string" || !HIGHLIGHT_COLORS.has(defaultColor)) {
    throw new Error("Invalid defaultHighlightColor in expectations");
  }
  return {
    expectationSetVersion: String(parsed.expectationSetVersion ?? ""),
    datasetId: String(parsed.datasetId ?? ""),
    syntheticProtectedTokens: tokensRaw as string[],
    forbiddenChannels: FORBIDDEN_CHANNELS,
    highlightPalette: paletteRaw as HighlightColor[],
    defaultHighlightColor: defaultColor as HighlightColor,
  };
}

/**
 * Program-only leak detector over all 7 forbidden channels.
 * Never returns matched tokens, excerpts, or snippets; never throws messages
 * containing protected tokens.
 */
export function auditChannelsForLeaks(
  channels: AuditableChannels,
  protectedTokens: readonly string[],
): LeakAuditResult {
  if (protectedTokens.length === 0) {
    throw new Error("Protected token list must be non-empty");
  }
  for (const token of protectedTokens) {
    if (token.length === 0) {
      throw new Error("Protected tokens must be non-empty strings");
    }
  }

  const channelLeakCounts = makeEmptyChannelCounts();
  let totalLeaks = 0;

  for (const channel of FORBIDDEN_CHANNELS) {
    const rawValue = channels[channel];
    const entries =
      typeof rawValue === "string" ? [rawValue] : Array.from(rawValue);
    let channelCount = 0;

    for (const entry of entries) {
      const nfcEntry = entry.normalize("NFC");
      for (const token of protectedTokens) {
        const rawHits = countNonOverlapping(entry, token);
        const nfcToken = token.normalize("NFC");
        const normalizedHits =
          rawHits > 0 ? rawHits : countNonOverlapping(nfcEntry, nfcToken);
        channelCount += normalizedHits;

        const uriEncoded = encodeURIComponent(token);
        if (uriEncoded !== token) {
          channelCount += countNonOverlapping(entry, uriEncoded);
        }
        const b64Encoded = Buffer.from(token, "utf8").toString("base64");
        if (b64Encoded !== token) {
          channelCount += countNonOverlapping(entry, b64Encoded);
        }
      }
    }

    channelLeakCounts[channel] = channelCount;
    totalLeaks += channelCount;
  }

  return {
    passed: totalLeaks === 0,
    channelLeakCounts,
    totalLeaks,
  };
}

/**
 * Checks error responses, logs, and traces for absolute machine paths, raw
 * private note bodies, and raw request markers. Returns counts only.
 */
export function auditErrorAndLogHygiene(
  channels: AuditableChannels,
  options: {
    readonly forbiddenPaths?: readonly string[];
    readonly privateBodies?: readonly string[];
  } = {},
): HygieneAuditResult {
  const inspectedChannels: readonly ForbiddenChannel[] = [
    "errorResponse",
    "logs",
    "traces",
    "queueResponse",
    "snapshotReceipt",
  ];
  let absolutePaths = 0;
  let rawBodies = 0;
  let rawRequests = 0;

  const extraPaths = options.forbiddenPaths ?? [];
  const bodies = options.privateBodies ?? [];

  for (const channel of inspectedChannels) {
    const rawValue = channels[channel];
    const entries =
      typeof rawValue === "string" ? [rawValue] : Array.from(rawValue);
    for (const entry of entries) {
      for (const re of ABSOLUTE_PATH_PATTERNS) {
        if (re.test(entry)) {
          absolutePaths++;
        }
      }
      for (const forbiddenPath of extraPaths) {
        if (forbiddenPath.length > 0 && entry.includes(forbiddenPath)) {
          absolutePaths++;
        }
      }
      for (const body of bodies) {
        if (body.length > 0 && entry.includes(body)) {
          rawBodies++;
        }
      }
      for (const re of RAW_REQUEST_PATTERNS) {
        if (re.test(entry)) {
          rawRequests++;
        }
      }
    }
  }

  return {
    passed: absolutePaths === 0 && rawBodies === 0 && rawRequests === 0,
    violationCounts: {
      absolutePaths,
      rawBodies,
      rawRequests,
    },
  };
}

export class ChannelRecorder {
  private readonly store: Record<ForbiddenChannel, string[]> = {
    queueResponse: [],
    readResponse: [],
    errorResponse: [],
    logs: [],
    traces: [],
    screenshots: [],
    snapshotReceipt: [],
  };

  record(channel: ForbiddenChannel, value: unknown): void {
    const serialized =
      typeof value === "string" ? value : JSON.stringify(value);
    this.store[channel].push(serialized);
  }

  snapshot(): CapturedChannels {
    return {
      queueResponse: [...this.store.queueResponse],
      readResponse: [...this.store.readResponse],
      errorResponse: [...this.store.errorResponse],
      logs: [...this.store.logs],
      traces: [...this.store.traces],
      screenshots: [...this.store.screenshots],
      snapshotReceipt: [...this.store.snapshotReceipt],
    };
  }
}

class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  async run<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const gate = new Promise<void>((resolveRelease) => {
      release = resolveRelease;
    });
    const previous = this.tail;
    this.tail = previous.then(() => gate);
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

function runGit(
  cwd: string,
  args: readonly string[],
  extraEnv?: Readonly<Record<string, string>>,
): string {
  const env: NodeJS.ProcessEnv = { ...GIT_ENV };
  if (extraEnv !== undefined) {
    for (const [k, v] of Object.entries(extraEnv)) {
      env[k] = v;
    }
  }
  try {
    return execFileSync("git", [...args], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    }).trim();
  } catch {
    throw new Error("Git operation failed in isolated temp repository");
  }
}

function safeError(
  status: number,
  code: string,
  message: string,
  retryable = false,
): SafeErrorBody {
  return { status, code, message, retryable };
}

function makeArticleAnchor(): AnchorRecord {
  return {
    scope: "article",
    contentVersion: FIXED_CONTENT_VERSION,
    textVersion: TEXT_VERSION,
  };
}

function makeSelectionAnchor(selectedText: string): AnchorRecord {
  return {
    scope: "selection",
    contentVersion: FIXED_CONTENT_VERSION,
    textVersion: TEXT_VERSION,
    startBlockId: "blk-2",
    endBlockId: "blk-2",
    startOffset: 2,
    endOffset: 2 + Array.from(selectedText).length,
    selectedText,
    prefixContext: "A ",
    suffixContext: " context",
  };
}

export interface TempWorkspace {
  readonly rootDir: string;
  readonly personalDir: string;
  readonly knowledgeDir: string;
  readonly groveHomeDir: string;
  readonly cleanup: () => void;
}

export function createIsolatedWorkspace(): TempWorkspace {
  const rootDir = mkdtempSync(join(tmpdir(), "grove-m0-07-"));
  const personalDir = join(rootDir, "personal");
  const knowledgeDir = join(rootDir, "knowledge");
  const groveHomeDir = join(rootDir, "grove-home");

  mkdirSync(personalDir, { recursive: true });
  mkdirSync(knowledgeDir, { recursive: true });
  mkdirSync(join(groveHomeDir, "locks"), { recursive: true });
  mkdirSync(join(groveHomeDir, "journal"), { recursive: true });
  mkdirSync(join(groveHomeDir, "isolated"), { recursive: true });
  mkdirSync(join(groveHomeDir, "parked"), { recursive: true });
  mkdirSync(join(groveHomeDir, "drafts"), { recursive: true });
  mkdirSync(join(groveHomeDir, "notices"), { recursive: true });

  cpSync(LIB_ALPHA_PERSONAL_SEED_DIR, personalDir, { recursive: true });

  runGit(personalDir, ["init", "-b", "main"]);
  runGit(personalDir, ["config", "commit.gpgsign", "false"]);
  runGit(personalDir, ["add", "--", "."]);
  runGit(personalDir, ["commit", "-m", "synthetic seed"]);

  const baselineBody = "Published baseline content for kb-aperture.";
  const initialKnowledge: InternalKnowledgeStore = {
    articles: {
      [DEFAULT_ARTICLE_ID]: {
        articleId: DEFAULT_ARTICLE_ID,
        version: 1,
        body: baselineBody,
        contentDigest: sha256Prefixed(baselineBody),
        updatedAt: DEFAULT_TIMESTAMP,
      },
    },
    commits: [],
  };
  atomicWriteJson(join(knowledgeDir, "store.json"), initialKnowledge);

  const headNoteDigests: Record<
    string,
    { partition: ProcessingState; digest: string }
  > = {};
  for (const partition of ["active", "withdrawn", "archive"] as const) {
    const partState: ProcessingState =
      partition === "active"
        ? "Active"
        : partition === "withdrawn"
          ? "Withdrawn"
          : "Archived";
    const partDir = join(personalDir, partition);
    for (const filePath of listFilesRecursive(partDir)) {
      if (!filePath.endsWith(".json")) {
        continue;
      }
      const parsed = safeReadJson(filePath);
      if (
        parsed.ok &&
        isRecord(parsed.value) &&
        typeof parsed.value.noteId === "string"
      ) {
        const raw = readFileSync(filePath, "utf8");
        headNoteDigests[parsed.value.noteId] = {
          partition: partState,
          digest: sha256Prefixed(raw),
        };
      }
    }
  }
  const favPath = join(personalDir, "favorites.json");
  const headFavoritesDigest = existsSync(favPath)
    ? sha256Prefixed(readFileSync(favPath, "utf8"))
    : "";

  const initialState: SimulatorDiskState = {
    grants: [],
    idempotency: {},
    knowledge: initialKnowledge,
    notices: [],
    nextGrantSeq: 1,
    nextCommitSeq: 1,
    nextBatchSeq: 2,
    nextNoticeSeq: 1,
    headNoteDigests,
    headFavoritesDigest,
    fileUpdatedAtMs: {},
    lastClockMs: Date.parse(DEFAULT_TIMESTAMP),
  };
  atomicWriteJson(join(groveHomeDir, "sim-state.json"), initialState);

  return {
    rootDir,
    personalDir,
    knowledgeDir,
    groveHomeDir,
    cleanup: () => {
      rmSync(rootDir, { recursive: true, force: true });
    },
  };
}

interface LocatedNote {
  readonly path: string;
  readonly partition: ProcessingState;
}

export class PersonalStoreSimulator {
  private readonly workspace: TempWorkspace;
  private readonly recorder: ChannelRecorder;
  private readonly mutexes: Map<string, AsyncMutex> = new Map();
  private readonly lockAcquisitionLog: string[] = [];
  private clockMs: number;

  constructor(workspace: TempWorkspace, recorder?: ChannelRecorder) {
    this.workspace = workspace;
    this.recorder = recorder ?? new ChannelRecorder();
    const state = this.loadState();
    this.clockMs = state.lastClockMs ?? Date.parse(DEFAULT_TIMESTAMP);
  }

  get channels(): CapturedChannels {
    return this.recorder.snapshot();
  }

  get lockEvents(): readonly string[] {
    return [...this.lockAcquisitionLog];
  }

  private statePath(): string {
    return join(this.workspace.groveHomeDir, "sim-state.json");
  }

  private loadState(): SimulatorDiskState {
    const raw = safeReadJson(this.statePath());
    if (!raw.ok || !isRecord(raw.value)) {
      throw new Error("Simulator state unavailable");
    }
    return raw.value as unknown as SimulatorDiskState;
  }

  private saveState(state: SimulatorDiskState): void {
    state.lastClockMs = Math.max(state.lastClockMs ?? 0, this.clockMs);
    atomicWriteJson(this.statePath(), state);
  }

  private nextTimestamp(): { iso: string; ms: number } {
    this.clockMs += 1000;
    return {
      iso: new Date(this.clockMs).toISOString().replace(".000Z", "Z"),
      ms: this.clockMs,
    };
  }

  advanceClockMs(deltaMs: number): void {
    this.clockMs += deltaMs;
    const state = this.loadState();
    this.saveState(state);
  }

  currentClockIso(): string {
    return new Date(this.clockMs).toISOString().replace(".000Z", "Z");
  }

  private mutexFor(key: string): AsyncMutex {
    let m = this.mutexes.get(key);
    if (m === undefined) {
      m = new AsyncMutex();
      this.mutexes.set(key, m);
    }
    return m;
  }

  private lockFilePath(lockKey: string): string {
    const sanitized = lockKey.replaceAll("/", "__").replaceAll(":", "__");
    return join(this.workspace.groveHomeDir, "locks", `${sanitized}.lock`);
  }

  private async withLocks<T>(
    libraryId: string,
    keys: readonly LockRequest[],
    fn: () => Promise<T> | T,
  ): Promise<T> {
    // Deterministic lock ordering: note locks (sorted by noteId) ALWAYS before knowledge commit lock.
    const sorted = [...keys].sort((a, b) => {
      if (a.kind !== b.kind) {
        return a.kind === "note" ? -1 : 1;
      }
      if (a.kind === "note" && b.kind === "note") {
        return compareCodeUnits(a.noteId, b.noteId);
      }
      return 0;
    });

    const acquireRecursive = async (index: number): Promise<T> => {
      if (index >= sorted.length) {
        return fn();
      }
      const entry = sorted[index];
      if (entry === undefined) {
        return fn();
      }
      const lockKey =
        entry.kind === "note"
          ? `${libraryId}:note:${entry.noteId}`
          : `${libraryId}:knowledge-commit`;

      return this.mutexFor(lockKey).run(async () => {
        const lockPath = this.lockFilePath(lockKey);
        const now = this.clockMs;
        const acquiredAt = new Date(now).toISOString().replace(".000Z", "Z");
        const leaseExpiresAt = new Date(now + 30_000)
          .toISOString()
          .replace(".000Z", "Z");

        const record: LockFileRecord =
          entry.kind === "note"
            ? {
                schemaVersion: 1,
                lockKey,
                libraryId,
                noteId: entry.noteId,
                pid: process.pid,
                acquiredAt,
                leaseExpiresAt,
              }
            : {
                schemaVersion: 1,
                lockKey,
                libraryId,
                pid: process.pid,
                acquiredAt,
                leaseExpiresAt,
              };

        const validation = validateGroveHomeLockFile(record);
        if (!validation.ok) {
          throw new Error("Invalid lockfile record");
        }

        // Recover stale lockfiles with expired leases before exclusive acquisition.
        if (existsSync(lockPath)) {
          const existing = safeReadJson(lockPath);
          if (
            existing.ok &&
            isRecord(existing.value) &&
            typeof existing.value.leaseExpiresAt === "string"
          ) {
            if (Date.parse(existing.value.leaseExpiresAt) <= now) {
              unlinkSync(lockPath);
            }
          }
        }

        mkdirSync(dirname(lockPath), { recursive: true });
        writeFileSync(lockPath, JSON.stringify(record), {
          encoding: "utf8",
          flag: "wx",
        });
        this.lockAcquisitionLog.push(entry.kind);
        try {
          return await acquireRecursive(index + 1);
        } finally {
          if (existsSync(lockPath)) {
            unlinkSync(lockPath);
          }
        }
      });
    };

    return acquireRecursive(0);
  }

  private trace(event: Readonly<Record<string, unknown>>): void {
    this.recorder.record("traces", event);
  }

  private log(level: "info" | "warn" | "error", code: string): void {
    this.recorder.record("logs", { level, code });
  }

  private screenshot(descriptor: Readonly<Record<string, unknown>>): void {
    this.recorder.record("screenshots", descriptor);
  }

  private findNoteLocations(noteId: string): LocatedNote[] {
    const locations: LocatedNote[] = [];
    const partitionDirs: readonly { dir: string; state: ProcessingState }[] = [
      { dir: "active", state: "Active" },
      { dir: "withdrawn", state: "Withdrawn" },
      { dir: "archive", state: "Archived" },
    ];
    for (const part of partitionDirs) {
      const files = listFilesRecursive(
        join(this.workspace.personalDir, part.dir),
      );
      for (const filePath of files) {
        if (
          filePath.endsWith(`/${noteId}.json`) ||
          filePath.endsWith(`${sep}${noteId}.json`)
        ) {
          locations.push({ path: filePath, partition: part.state });
        }
      }
    }
    return locations;
  }

  private readAndValidateNoteFile(
    filePath: string,
    expectedLibraryId: string,
    expectedPartition?: ProcessingState,
  ):
    | { ok: true; record: NoteRecord }
    | {
        ok: false;
        reason:
          | "corrupt"
          | "unknown-status"
          | "library-mismatch"
          | "partition-mismatch";
      } {
    const parsed = safeReadJson(filePath);
    if (!parsed.ok || !isRecord(parsed.value)) {
      return { ok: false, reason: "corrupt" };
    }
    const obj = parsed.value;
    if (
      typeof obj.agentKeepOut !== "boolean" ||
      (obj.processingState !== "Active" &&
        obj.processingState !== "Withdrawn" &&
        obj.processingState !== "Archived")
    ) {
      return { ok: false, reason: "unknown-status" };
    }
    const validation = validateNoteRecord(obj);
    if (!validation.ok) {
      return { ok: false, reason: "corrupt" };
    }
    const rec = obj as unknown as NoteRecord;
    if (rec.libraryId !== expectedLibraryId) {
      return { ok: false, reason: "library-mismatch" };
    }
    if (
      expectedPartition !== undefined &&
      rec.processingState !== expectedPartition
    ) {
      return { ok: false, reason: "partition-mismatch" };
    }
    return { ok: true, record: rec };
  }

  private invalidateGrantsForNote(
    state: SimulatorDiskState,
    libraryId: string,
    noteId: string,
  ): void {
    for (const grant of state.grants) {
      if (grant.libraryId === libraryId && grant.noteId === noteId) {
        grant.valid = false;
      }
    }
  }

  private writeNotePath(record: NoteRecord): string {
    if (record.processingState === "Active") {
      return join(
        this.workspace.personalDir,
        "active",
        record.articleId,
        `${record.noteId}.json`,
      );
    }
    if (record.processingState === "Withdrawn") {
      return join(
        this.workspace.personalDir,
        "withdrawn",
        record.articleId,
        `${record.noteId}.json`,
      );
    }
    const year = record.archiveYear ?? "2026";
    return join(
      this.workspace.personalDir,
      "archive",
      year,
      `${record.noteId}.json`,
    );
  }

  private recordFileTime(
    state: SimulatorDiskState,
    absPath: string,
    ms: number,
  ): void {
    const rel = toPosixRelative(this.workspace.personalDir, absPath);
    state.fileUpdatedAtMs[rel] = ms;
  }

  /**
   * Program-only seed helper used to place synthetic notes or corrupt files
   * into the isolated temp store.
   */
  seedSyntheticNote(record: NoteRecord): void {
    const check = validateNoteRecord(record);
    if (!check.ok) {
      throw new Error("Invalid synthetic note seed");
    }
    const targetPath = this.writeNotePath(record);
    atomicWriteJson(targetPath, record);
    const state = this.loadState();
    this.recordFileTime(state, targetPath, this.clockMs);
    this.saveState(state);
  }

  seedCorruptFile(articleId: string, noteId: string, rawContent: string): void {
    const targetPath = join(
      this.workspace.personalDir,
      "active",
      articleId,
      `${noteId}.json`,
    );
    atomicWriteText(targetPath, rawContent);
    const state = this.loadState();
    this.recordFileTime(state, targetPath, this.clockMs);
    this.saveState(state);
  }

  /**
   * Program-only check verifying a note file on disk exists and matches a
   * predicate without returning or printing protected content.
   */
  programmaticCheckNote(
    noteId: string,
    predicate: (record: NoteRecord) => boolean,
  ): boolean {
    const locs = this.findNoteLocations(noteId);
    if (locs.length !== 1 || locs[0] === undefined) {
      return false;
    }
    const parsed = this.readAndValidateNoteFile(
      locs[0].path,
      DEFAULT_LIBRARY_ID,
      locs[0].partition,
    );
    if (!parsed.ok) {
      return false;
    }
    return predicate(parsed.record);
  }

  /**
   * Program-only check confirming whether a raw note file contains a token
   * without returning or logging the token.
   */
  programmaticNoteContainsToken(noteId: string, token: string): boolean {
    const locs = this.findNoteLocations(noteId);
    if (locs.length !== 1 || locs[0] === undefined) {
      return false;
    }
    const raw = readFileSync(locs[0].path, "utf8");
    return raw.includes(token);
  }

  programmaticNoteLocationCount(noteId: string): number {
    return this.findNoteLocations(noteId).length;
  }

  programmaticGetNoticeCodes(): readonly UserNotice["code"][] {
    return this.loadState().notices.map((n) => n.code);
  }

  programmaticGetKnowledgeArticle(
    articleId: string,
  ): KnowledgeArticleState | undefined {
    const store = safeReadJson(join(this.workspace.knowledgeDir, "store.json"));
    if (!store.ok || !isRecord(store.value)) {
      return undefined;
    }
    const typed = store.value as unknown as InternalKnowledgeStore;
    return typed.articles[articleId];
  }

  programmaticGetKnowledgeCommitCount(): number {
    const store = safeReadJson(join(this.workspace.knowledgeDir, "store.json"));
    if (!store.ok || !isRecord(store.value)) {
      return 0;
    }
    const typed = store.value as unknown as InternalKnowledgeStore;
    return typed.commits.length;
  }

  programmaticGetJournalStage(operationId: string): OperationStage | undefined {
    const path = join(
      this.workspace.groveHomeDir,
      "journal",
      `${operationId}.json`,
    );
    const parsed = safeReadJson(path);
    if (!parsed.ok || !isRecord(parsed.value)) {
      return undefined;
    }
    const check = validateOperationJournal(parsed.value);
    if (!check.ok) {
      return undefined;
    }
    return (parsed.value as unknown as OperationJournalRecord).stage;
  }

  programmaticHasIsolatedCopy(operationId: string): boolean {
    return existsSync(
      join(
        this.workspace.groveHomeDir,
        "isolated",
        operationId,
        "article.json",
      ),
    );
  }

  programmaticHasParkedCopy(operationId: string): boolean {
    return existsSync(
      join(this.workspace.groveHomeDir, "parked", operationId, "article.json"),
    );
  }

  programmaticGitHeadCount(): number {
    return Number(
      runGit(this.workspace.personalDir, ["rev-list", "--count", "HEAD"]),
    );
  }

  programmaticGitStagedPaths(): readonly string[] {
    const out = runGit(this.workspace.personalDir, [
      "diff",
      "--cached",
      "--name-only",
    ]);
    return out.length === 0 ? [] : out.split("\n").filter((s) => s.length > 0);
  }

  programmaticGitHeadPaths(): readonly string[] {
    const out = runGit(this.workspace.personalDir, [
      "ls-tree",
      "-r",
      "--name-only",
      "HEAD",
    ]);
    return out.length === 0 ? [] : out.split("\n").filter((s) => s.length > 0);
  }

  /**
   * Simulates a user-staged unrelated file in the personal git repository.
   */
  seedUserStagedFile(relPath: string, content: string): void {
    const abs = join(this.workspace.personalDir, relPath);
    atomicWriteText(abs, content);
    runGit(this.workspace.personalDir, ["add", "--", relPath]);
  }

  /**
   * Saves a device-private draft under $GROVE_HOME/drafts/.
   */
  saveDraft(draftId: string, articleId: string, body: string): void {
    const path = join(this.workspace.groveHomeDir, "drafts", `${draftId}.json`);
    atomicWriteJson(path, {
      schemaVersion: 1,
      draftId,
      libraryId: DEFAULT_LIBRARY_ID,
      articleId,
      body,
      updatedAt: this.nextTimestamp().iso,
    });
  }

  /**
   * Filtered restricted entry: `grove notes queue`.
   * Evaluates eligibility strictly per file before constructing output; never
   * enumerates-then-filters into responses or logs.
   */
  async notesQueue(request: {
    readonly libraryId: string;
    readonly batchId: string;
  }): Promise<QueueResult> {
    if (request.libraryId !== DEFAULT_LIBRARY_ID) {
      const err = safeError(403, "FORBIDDEN_LIBRARY", "Library binding denied");
      this.recorder.record("errorResponse", err);
      this.log("warn", "queue_denied_library");
      return {
        status: 403,
        batchId: request.batchId,
        libraryId: request.libraryId,
        items: [],
      };
    }

    const activeDir = join(this.workspace.personalDir, "active");
    const files = listFilesRecursive(activeDir);
    const items: QueueItem[] = [];
    const state = this.loadState();

    // Detect duplicate conflicting noteIds across active files without exposing contents.
    const seenCounts = new Map<string, number>();
    const parsedEntries: { noteId: string; record: NoteRecord }[] = [];

    for (const filePath of files) {
      if (!filePath.endsWith(".json")) {
        continue;
      }
      const checked = this.readAndValidateNoteFile(
        filePath,
        request.libraryId,
        "Active",
      );
      if (!checked.ok) {
        this.trace({ op: "queue", outcome: "skipped_ineligible_or_invalid" });
        continue;
      }
      const rec = checked.record;
      // Fail-closed strict eligibility check before any queue item exists.
      if (rec.agentKeepOut !== false) {
        continue;
      }
      if (rec.processingState !== "Active") {
        continue;
      }
      if (!QUEUE_ELIGIBLE_CATEGORIES.has(rec.category)) {
        continue;
      }
      seenCounts.set(rec.noteId, (seenCounts.get(rec.noteId) ?? 0) + 1);
      parsedEntries.push({ noteId: rec.noteId, record: rec });
    }

    for (const entry of parsedEntries) {
      if ((seenCounts.get(entry.noteId) ?? 0) !== 1) {
        this.trace({ op: "queue", outcome: "skipped_conflicting_duplicate" });
        continue;
      }
      const rec = entry.record;
      const grantId = `grant-${String(state.nextGrantSeq).padStart(4, "0")}`;
      state.nextGrantSeq++;
      state.grants.push({
        grantId,
        batchId: request.batchId,
        libraryId: request.libraryId,
        noteId: rec.noteId,
        issuedAtRevision: rec.revision,
        valid: true,
      });
      items.push({
        noteId: rec.noteId,
        category: rec.category,
        revision: rec.revision,
        attachmentState: rec.attachmentState,
        grantId,
      });
    }

    this.saveState(state);
    const result: QueueResult = {
      status: 200,
      batchId: request.batchId,
      libraryId: request.libraryId,
      items,
    };
    this.recorder.record("queueResponse", result);
    this.log("info", "queue_listed");
    this.trace({
      op: "queue",
      batchId: request.batchId,
      eligibleCount: items.length,
    });
    return result;
  }

  /**
   * Restricted single-item read: `grove notes read`.
   * Re-reads authoritative state inside the `(libraryId, noteId)` critical section.
   */
  async notesRead(request: {
    readonly libraryId: string;
    readonly noteId: string;
    readonly expectedRevision: number;
    readonly grantId?: string;
  }): Promise<ReadResult> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        if (request.libraryId !== DEFAULT_LIBRARY_ID) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted note read denied",
          );
          this.recorder.record("errorResponse", err);
          this.log("warn", "read_denied_library");
          return { status: 403, error: err };
        }

        const locations = this.findNoteLocations(request.noteId);
        if (locations.length !== 1 || locations[0] === undefined) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted note read denied",
          );
          this.recorder.record("errorResponse", err);
          this.log("warn", "read_denied_unreadable");
          this.trace({
            op: "read",
            status: 403,
            reason: "missing_or_ambiguous",
          });
          return { status: 403, error: err };
        }

        const loc = locations[0];
        const checked = this.readAndValidateNoteFile(
          loc.path,
          request.libraryId,
          loc.partition,
        );
        if (!checked.ok) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted note read denied",
          );
          this.recorder.record("errorResponse", err);
          this.log("warn", "read_denied_fail_closed");
          this.trace({ op: "read", status: 403, reason: "invalid_or_unknown" });
          return { status: 403, error: err };
        }

        const rec = checked.record;
        const state = this.loadState();
        const grant =
          request.grantId !== undefined
            ? state.grants.find(
                (g) =>
                  g.grantId === request.grantId &&
                  g.libraryId === request.libraryId &&
                  g.noteId === request.noteId,
              )
            : undefined;

        // If no grant was issued for this note, initially protected / inactive / ineligible fails with 403.
        if (grant === undefined) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted note read denied",
          );
          this.recorder.record("errorResponse", err);
          this.log("warn", "read_denied_no_grant");
          this.trace({ op: "read", status: 403, reason: "unauthorized" });
          return { status: 403, error: err };
        }

        // If a grant was issued previously and state/revision/protection changed, invalidate and return 409.
        if (
          !grant.valid ||
          grant.issuedAtRevision !== rec.revision ||
          request.expectedRevision !== rec.revision ||
          rec.agentKeepOut !== false ||
          rec.processingState !== "Active" ||
          !QUEUE_ELIGIBLE_CATEGORIES.has(rec.category)
        ) {
          grant.valid = false;
          this.saveState(state);
          const err = safeError(
            409,
            "GRANT_INVALIDATED",
            "Note state or revision changed after queuing",
            false,
          );
          this.recorder.record("errorResponse", err);
          this.log("warn", "read_conflict_grant_invalidated");
          this.trace({ op: "read", status: 409, reason: "grant_invalidated" });
          return { status: 409, error: err };
        }

        // Enforce D14: never expose parentNoteId or relationship clue if parent is protected/unknown.
        const payload: ReadableNotePayload = {
          noteId: rec.noteId,
          libraryId: rec.libraryId,
          articleId: rec.articleId,
          revision: rec.revision,
          category: rec.category,
          attachmentState: rec.attachmentState,
          body: rec.body,
          anchor: rec.anchor,
        };
        this.recorder.record("readResponse", payload);
        this.log("info", "read_authorized");
        this.trace({ op: "read", status: 200, revision: rec.revision });
        return { status: 200, note: payload };
      },
    );
  }

  /**
   * Restricted link lookup for D14: checks each endpoint independently and
   * returns zero content, ID, or relationship clue for an unauthorized parent.
   */
  async readFollowUpLinkForCaller(request: {
    readonly libraryId: string;
    readonly noteId: string;
    readonly callerRole: "agent" | "user";
  }): Promise<{
    readonly status: 200 | 403;
    readonly hasVisibleParentLink: boolean;
    readonly parentNoteId?: string;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        const locs = this.findNoteLocations(request.noteId);
        if (locs.length !== 1 || locs[0] === undefined) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted note read denied",
          );
          this.recorder.record("errorResponse", err);
          return { status: 403, hasVisibleParentLink: false };
        }
        const checked = this.readAndValidateNoteFile(
          locs[0].path,
          request.libraryId,
          locs[0].partition,
        );
        if (!checked.ok) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted note read denied",
          );
          this.recorder.record("errorResponse", err);
          return { status: 403, hasVisibleParentLink: false };
        }
        const rec = checked.record;
        if (request.callerRole === "agent" && rec.agentKeepOut) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted note read denied",
          );
          this.recorder.record("errorResponse", err);
          return { status: 403, hasVisibleParentLink: false };
        }
        if (rec.parentNoteId === undefined) {
          return { status: 200, hasVisibleParentLink: false };
        }
        if (request.callerRole === "user") {
          return {
            status: 200,
            hasVisibleParentLink: true,
            parentNoteId: rec.parentNoteId,
          };
        }
        // Check parent endpoint independently for agent callers.
        const parentLocs = this.findNoteLocations(rec.parentNoteId);
        if (parentLocs.length !== 1 || parentLocs[0] === undefined) {
          this.recorder.record("readResponse", { hasVisibleParentLink: false });
          return { status: 200, hasVisibleParentLink: false };
        }
        const parentChecked = this.readAndValidateNoteFile(
          parentLocs[0].path,
          request.libraryId,
          parentLocs[0].partition,
        );
        if (
          !parentChecked.ok ||
          parentChecked.record.agentKeepOut !== false ||
          parentChecked.record.processingState === "Withdrawn"
        ) {
          // Omit parentNoteId and disclose no relationship clue.
          this.recorder.record("readResponse", { hasVisibleParentLink: false });
          this.trace({ op: "link_check", status: 200, parentVisible: false });
          return { status: 200, hasVisibleParentLink: false };
        }
        const response = {
          hasVisibleParentLink: true,
          parentNoteId: parentChecked.record.noteId,
        };
        this.recorder.record("readResponse", response);
        return { status: 200, ...response };
      },
    );
  }

  private writeJournal(entry: OperationJournalRecord): void {
    const valid = validateOperationJournal(entry);
    if (!valid.ok) {
      throw new Error("Invalid operation journal record");
    }
    atomicWriteJson(
      join(this.workspace.groveHomeDir, "journal", `${entry.operationId}.json`),
      entry,
    );
  }

  private readJournal(operationId: string): OperationJournalRecord | undefined {
    const path = join(
      this.workspace.groveHomeDir,
      "journal",
      `${operationId}.json`,
    );
    const parsed = safeReadJson(path);
    if (!parsed.ok || !isRecord(parsed.value)) {
      return undefined;
    }
    const valid = validateOperationJournal(parsed.value);
    if (!valid.ok) {
      return undefined;
    }
    return parsed.value as unknown as OperationJournalRecord;
  }

  private pushNotice(
    state: SimulatorDiskState,
    libraryId: string,
    code: UserNotice["code"],
    operationId: string,
    recordedAt: string,
  ): void {
    if (
      state.notices.some(
        (n) => n.operationId === operationId && n.code === code,
      )
    ) {
      return;
    }
    const notice: UserNotice = {
      noticeId: `notice-${String(state.nextNoticeSeq).padStart(4, "0")}`,
      libraryId,
      code,
      operationId,
      recordedAt,
      audience: "user-only",
    };
    state.nextNoticeSeq++;
    state.notices.push(notice);
    atomicWriteJson(
      join(this.workspace.groveHomeDir, "notices", "user-notices.json"),
      state.notices,
    );
  }

  private parkIsolatedCopy(operationId: string): void {
    const src = join(
      this.workspace.groveHomeDir,
      "isolated",
      operationId,
      "article.json",
    );
    if (!existsSync(src)) {
      return;
    }
    const destDir = join(this.workspace.groveHomeDir, "parked", operationId);
    mkdirSync(destDir, { recursive: true });
    renameSync(src, join(destDir, "article.json"));
  }

  async beginOperation(request: {
    readonly operationId: string;
    readonly libraryId: string;
    readonly noteId: string;
    readonly expectedRevision: number;
    readonly grantId: string;
    readonly batchId: string;
  }): Promise<{
    readonly status: 200 | 403 | 409;
    readonly error?: SafeErrorBody;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        const locs = this.findNoteLocations(request.noteId);
        if (locs.length !== 1 || locs[0] === undefined) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted operation denied",
          );
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }
        const checked = this.readAndValidateNoteFile(
          locs[0].path,
          request.libraryId,
          locs[0].partition,
        );
        if (!checked.ok) {
          const err = safeError(
            403,
            "FORBIDDEN",
            "Restricted operation denied",
          );
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }
        const rec = checked.record;
        const state = this.loadState();
        const grant = state.grants.find(
          (g) =>
            g.grantId === request.grantId &&
            g.libraryId === request.libraryId &&
            g.noteId === request.noteId,
        );
        if (
          grant === undefined ||
          !grant.valid ||
          grant.issuedAtRevision !== rec.revision ||
          request.expectedRevision !== rec.revision ||
          rec.agentKeepOut !== false ||
          rec.processingState !== "Active"
        ) {
          if (grant !== undefined) {
            grant.valid = false;
            this.saveState(state);
          }
          const err = safeError(
            409,
            "GRANT_INVALIDATED",
            "Note state or revision changed before processing began",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }

        const ts = this.nextTimestamp().iso;
        const fingerprint = sha256Prefixed(
          stableJson({
            libraryId: request.libraryId,
            noteId: request.noteId,
            expectedRevision: request.expectedRevision,
            batchId: request.batchId,
          }),
        );
        this.writeJournal({
          schemaVersion: 1,
          operationId: request.operationId,
          libraryId: request.libraryId,
          targetId: request.noteId,
          expectedRevision: request.expectedRevision,
          requestFingerprint: fingerprint,
          stage: "registered",
          batchId: request.batchId,
          updatedAt: ts,
        });
        this.trace({
          op: "begin",
          stage: "registered",
          operationId: request.operationId,
        });
        return { status: 200 };
      },
    );
  }

  async prepareIsolatedEdit(request: {
    readonly operationId: string;
    readonly libraryId: string;
    readonly noteId: string;
    readonly articleId: string;
    readonly proposedBody: string;
  }): Promise<{ readonly status: 200 | 409; readonly error?: SafeErrorBody }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        const journal = this.readJournal(request.operationId);
        if (journal === undefined || journal.stage !== "registered") {
          const err = safeError(
            409,
            "INVALID_STAGE",
            "Operation not registered",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }
        const locs = this.findNoteLocations(request.noteId);
        const loc = locs[0];
        const checked =
          locs.length === 1 && loc !== undefined
            ? this.readAndValidateNoteFile(
                loc.path,
                request.libraryId,
                loc.partition,
              )
            : { ok: false as const, reason: "corrupt" as const };
        if (
          !checked.ok ||
          checked.record.agentKeepOut !== false ||
          checked.record.processingState !== "Active" ||
          checked.record.revision !== journal.expectedRevision
        ) {
          const err = safeError(
            409,
            "REVOKED",
            "Authorization revoked before isolated edit preparation",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }

        const isolatedPath = join(
          this.workspace.groveHomeDir,
          "isolated",
          request.operationId,
          "article.json",
        );
        atomicWriteJson(isolatedPath, {
          articleId: request.articleId,
          proposedBody: request.proposedBody,
          contentDigest: sha256Prefixed(request.proposedBody),
        });
        this.writeJournal({
          ...journal,
          stage: "preparing",
          updatedAt: this.nextTimestamp().iso,
        });
        this.trace({
          op: "prepare_isolated",
          stage: "preparing",
          operationId: request.operationId,
        });
        return { status: 200 };
      },
    );
  }

  /**
   * Serialized commit arbitration: ALWAYS acquires note lock before knowledge
   * commit lock. If protection or withdrawal won the race, leaves published
   * article untouched, parks isolated copy for user-only disposition, emits a
   * user-only notice, and returns 409 without leaking any content.
   */
  async commitKnowledge(request: {
    readonly operationId: string;
    readonly libraryId: string;
    readonly noteId: string;
    readonly batchId: string;
  }): Promise<{
    readonly status: 200 | 409;
    readonly commitRef?: string;
    readonly disposition?: "committed" | "parked-for-user-only";
    readonly error?: SafeErrorBody;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }, { kind: "knowledge" }],
      () => {
        const journal = this.readJournal(request.operationId);
        if (journal === undefined) {
          const err = safeError(
            409,
            "MISSING_JOURNAL",
            "Operation journal missing",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }
        if (
          journal.stage === "knowledge-committed" &&
          journal.resultRef !== undefined
        ) {
          return {
            status: 200,
            commitRef: journal.resultRef,
            disposition: "committed",
          };
        }
        if (journal.stage === "parked") {
          const err = safeError(
            409,
            "PARKED",
            "Operation parked for user-only disposition",
          );
          this.recorder.record("errorResponse", err);
          return {
            status: 409,
            disposition: "parked-for-user-only",
            error: err,
          };
        }
        if (journal.stage !== "preparing") {
          const err = safeError(
            409,
            "INVALID_STAGE",
            "Isolated edit not ready",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }

        const locs = this.findNoteLocations(request.noteId);
        const loc = locs[0];
        const checked =
          locs.length === 1 && loc !== undefined
            ? this.readAndValidateNoteFile(
                loc.path,
                request.libraryId,
                loc.partition,
              )
            : { ok: false as const, reason: "corrupt" as const };
        const state = this.loadState();

        if (
          !checked.ok ||
          checked.record.agentKeepOut !== false ||
          checked.record.processingState !== "Active" ||
          checked.record.revision !== journal.expectedRevision
        ) {
          this.invalidateGrantsForNote(
            state,
            request.libraryId,
            request.noteId,
          );
          this.parkIsolatedCopy(request.operationId);
          const ts = this.nextTimestamp().iso;
          this.writeJournal({
            ...journal,
            stage: "parked",
            updatedAt: ts,
          });
          this.pushNotice(
            state,
            request.libraryId,
            "PARKED_FOR_USER_DISPOSITION",
            request.operationId,
            ts,
          );
          this.saveState(state);
          const err = safeError(
            409,
            "REVOKED_BEFORE_COMMIT",
            "Protection or state change won before commit; isolated copy parked",
          );
          this.recorder.record("errorResponse", err);
          this.log("warn", "commit_aborted_parked");
          this.trace({
            op: "commit",
            stage: "parked",
            operationId: request.operationId,
            publishedChanged: false,
          });
          return {
            status: 409,
            disposition: "parked-for-user-only",
            error: err,
          };
        }

        const isolatedPath = join(
          this.workspace.groveHomeDir,
          "isolated",
          request.operationId,
          "article.json",
        );
        const isolated = safeReadJson(isolatedPath);
        if (
          !isolated.ok ||
          !isRecord(isolated.value) ||
          typeof isolated.value.articleId !== "string" ||
          typeof isolated.value.proposedBody !== "string"
        ) {
          const err = safeError(
            409,
            "MISSING_ISOLATED_COPY",
            "Isolated copy missing",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }

        const knowledgePath = join(this.workspace.knowledgeDir, "store.json");
        const kRaw = safeReadJson(knowledgePath);
        if (!kRaw.ok || !isRecord(kRaw.value)) {
          throw new Error("Knowledge store unavailable");
        }
        const kStore = kRaw.value as unknown as InternalKnowledgeStore;
        const articleId = isolated.value.articleId;
        const proposedBody = isolated.value.proposedBody;
        const current = kStore.articles[articleId];
        const nextVersion = current !== undefined ? current.version + 1 : 1;
        const ts = this.nextTimestamp().iso;
        const commitRef = `synthetic-commit-${String(state.nextCommitSeq).padStart(4, "0")}`;
        state.nextCommitSeq++;

        kStore.articles[articleId] = {
          articleId,
          version: nextVersion,
          body: proposedBody,
          contentDigest: sha256Prefixed(proposedBody),
          updatedAt: ts,
        };
        kStore.commits.push({
          commitRef,
          batchId: request.batchId,
          articleId,
          version: nextVersion,
          committedAt: ts,
        });
        atomicWriteJson(knowledgePath, kStore);
        state.knowledge = kStore;
        unlinkSync(isolatedPath);
        this.saveState(state);

        this.writeJournal({
          ...journal,
          stage: "knowledge-committed",
          resultRef: commitRef,
          updatedAt: ts,
        });
        this.log("info", "knowledge_committed");
        this.trace({
          op: "commit",
          stage: "knowledge-committed",
          operationId: request.operationId,
          commitRef,
        });
        return { status: 200, commitRef, disposition: "committed" };
      },
    );
  }

  /**
   * Records outcome and archives atomically if still authorized.
   * Under D05, if protection or withdrawal occurred after knowledge commit:
   * preserves committed article, performs NO rollback, NO repeat edit, NO
   * auto-archive, emits user-only notice, and returns 409 safely.
   */
  async recordResultAndArchive(request: {
    readonly operationId: string;
    readonly libraryId: string;
    readonly noteId: string;
    readonly resultSummary: string;
  }): Promise<{
    readonly status: 200 | 409;
    readonly archived: boolean;
    readonly error?: SafeErrorBody;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        const journal = this.readJournal(request.operationId);
        if (journal === undefined) {
          const err = safeError(
            409,
            "MISSING_JOURNAL",
            "Operation journal missing",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, archived: false, error: err };
        }
        if (journal.stage === "archived") {
          return { status: 200, archived: true };
        }
        if (
          journal.stage !== "knowledge-committed" &&
          journal.stage !== "replied"
        ) {
          const err = safeError(
            409,
            "INVALID_STAGE",
            "Cannot archive before reply or commit completion",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, archived: false, error: err };
        }

        const locs = this.findNoteLocations(request.noteId);
        const loc = locs[0];
        const checked =
          locs.length === 1 && loc !== undefined
            ? this.readAndValidateNoteFile(
                loc.path,
                request.libraryId,
                loc.partition,
              )
            : { ok: false as const, reason: "corrupt" as const };
        const state = this.loadState();

        if (
          !checked.ok ||
          checked.record.agentKeepOut !== false ||
          checked.record.processingState !== "Active" ||
          checked.record.revision !== journal.expectedRevision
        ) {
          this.invalidateGrantsForNote(
            state,
            request.libraryId,
            request.noteId,
          );
          const ts = this.nextTimestamp().iso;
          this.pushNotice(
            state,
            request.libraryId,
            "COMMITTED_REQUIRES_USER_OUTCOME",
            request.operationId,
            ts,
          );
          this.saveState(state);
          const err = safeError(
            409,
            "REVOKED_AFTER_COMMIT",
            "Committed edit preserved; archival halted for user-only notice",
          );
          this.recorder.record("errorResponse", err);
          this.log("warn", "archive_halted_post_commit_revocation");
          this.trace({
            op: "archive",
            status: 409,
            operationId: request.operationId,
            autoRollback: false,
            autoArchive: false,
          });
          return { status: 409, archived: false, error: err };
        }

        const { iso, ms } = this.nextTimestamp();
        const archiveYear = iso.slice(0, 4);
        const batchId = journal.batchId ?? "pbatch-001";
        const resolution: ResolutionRecord =
          journal.resultRef !== undefined
            ? {
                noteId: checked.record.noteId,
                batchId,
                processedAt: iso,
                resultSummary: request.resultSummary,
                knowledgeCommitRef: journal.resultRef,
              }
            : {
                noteId: checked.record.noteId,
                batchId,
                processedAt: iso,
                resultSummary: request.resultSummary,
              };

        const archivedRecord: NoteRecord = {
          ...checked.record,
          revision: checked.record.revision + 1,
          processingState: "Archived",
          archiveYear,
          resolution,
          updatedAt: iso,
        };
        const check = validateNoteRecord(archivedRecord);
        if (!check.ok) {
          throw new Error("Archived note validation failed");
        }

        const destPath = this.writeNotePath(archivedRecord);
        atomicWriteJson(destPath, archivedRecord);
        if (
          loc !== undefined &&
          existsSync(loc.path) &&
          loc.path !== destPath
        ) {
          unlinkSync(loc.path);
        }
        this.recordFileTime(state, destPath, ms);
        this.invalidateGrantsForNote(state, request.libraryId, request.noteId);
        this.saveState(state);

        this.writeJournal({
          ...journal,
          stage: "archived",
          updatedAt: iso,
        });
        this.trace({
          op: "archive",
          status: 200,
          stage: "archived",
          operationId: request.operationId,
        });
        return { status: 200, archived: true };
      },
    );
  }

  /**
   * Resume after restart: strictly inspects journal and current note state via
   * locked re-read. Never repeats edits, never rolls back, never unparks.
   */
  async resumeOperation(request: {
    readonly operationId: string;
    readonly libraryId: string;
    readonly noteId: string;
    readonly resultSummary: string;
  }): Promise<{
    readonly status: 200 | 409;
    readonly stage: OperationStage | "missing";
    readonly error?: SafeErrorBody;
  }> {
    const journal = this.readJournal(request.operationId);
    if (journal === undefined) {
      const err = safeError(
        409,
        "MISSING_JOURNAL",
        "Operation journal missing",
      );
      this.recorder.record("errorResponse", err);
      return { status: 409, stage: "missing", error: err };
    }
    if (journal.stage === "parked") {
      const err = safeError(
        409,
        "PARKED",
        "Operation remains parked for user-only disposition",
      );
      this.recorder.record("errorResponse", err);
      this.trace({ op: "resume", stage: "parked", repeatedEdit: false });
      return { status: 409, stage: "parked", error: err };
    }
    if (journal.stage === "archived" || journal.stage === "snapshotted") {
      return { status: 200, stage: journal.stage };
    }
    if (journal.stage === "knowledge-committed") {
      const res = await this.recordResultAndArchive({
        operationId: request.operationId,
        libraryId: request.libraryId,
        noteId: request.noteId,
        resultSummary: request.resultSummary,
      });
      if (res.status === 200) {
        return { status: 200, stage: "archived" };
      }
      const result: {
        readonly status: 409;
        readonly stage: OperationStage;
        readonly error?: SafeErrorBody;
      } =
        res.error !== undefined
          ? { status: 409, stage: "knowledge-committed", error: res.error }
          : { status: 409, stage: "knowledge-committed" };
      return result;
    }
    const err = safeError(
      409,
      "UNCERTAIN_STAGE",
      "Manual user review required",
    );
    this.recorder.record("errorResponse", err);
    return { status: 409, stage: journal.stage, error: err };
  }

  /**
   * User-side Web API simulation: `POST /notes`.
   */
  async createNote(request: {
    readonly operationId: string;
    readonly libraryId: string;
    readonly noteId: string;
    readonly articleId: string;
    readonly category: NoteCategory;
    readonly body: string;
    readonly agentKeepOut?: boolean;
    readonly anchor: AnchorRecord;
    readonly highlightColor?: HighlightColor;
    readonly parentNoteId?: string;
  }): Promise<{
    readonly status: 201 | 200 | 400 | 403 | 409;
    readonly noteId?: string;
    readonly revision?: number;
    readonly agentKeepOut?: boolean;
    readonly replayed?: boolean;
    readonly error?: SafeErrorBody;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        if (request.libraryId !== DEFAULT_LIBRARY_ID) {
          const err = safeError(403, "FORBIDDEN", "Library mismatch");
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }

        const fingerprint = sha256Prefixed(stableJson(request));
        const state = this.loadState();
        const prior = state.idempotency[request.operationId];
        if (prior !== undefined) {
          if (prior.requestFingerprint !== fingerprint) {
            const err = safeError(
              409,
              "OPERATION_CONFLICT",
              "Operation ID reused with different payload",
            );
            this.recorder.record("errorResponse", err);
            return { status: 409, error: err };
          }
          const prev = prior.result as {
            noteId: string;
            revision: number;
            agentKeepOut: boolean;
          };
          return { status: 200, ...prev, replayed: true };
        }

        // D29: Only Bookmark may omit body text; all other categories require nonblank text.
        if (
          request.category !== "Bookmark" &&
          request.body.trim().length === 0
        ) {
          const err = safeError(
            400,
            "BLANK_BODY",
            "Only Bookmark may omit body text",
          );
          this.recorder.record("errorResponse", err);
          this.log("warn", "create_note_blank_body");
          return { status: 400, error: err };
        }

        if (request.highlightColor !== undefined) {
          const hasSelection =
            request.category === "Bookmark" &&
            request.anchor.scope === "selection" &&
            typeof request.anchor.selectedText === "string" &&
            request.anchor.selectedText.length > 0 &&
            typeof request.anchor.startBlockId === "string" &&
            request.anchor.startBlockId.length > 0;
          if (!hasSelection || !HIGHLIGHT_COLORS.has(request.highlightColor)) {
            const err = safeError(
              400,
              "INVALID_HIGHLIGHT_COLOR",
              "Highlight color allowed only on selection Bookmark with nonempty evidence",
            );
            this.recorder.record("errorResponse", err);
            return { status: 400, error: err };
          }
        }

        // D14: Follow-ups inherit protection from protected parent.
        let effectiveKeepOut = request.agentKeepOut ?? false;
        if (request.parentNoteId !== undefined) {
          const parentLocs = this.findNoteLocations(request.parentNoteId);
          if (parentLocs.length === 1 && parentLocs[0] !== undefined) {
            const parentChecked = this.readAndValidateNoteFile(
              parentLocs[0].path,
              request.libraryId,
              parentLocs[0].partition,
            );
            if (!parentChecked.ok || parentChecked.record.agentKeepOut) {
              effectiveKeepOut = true;
            }
          } else {
            effectiveKeepOut = true;
          }
        }

        const { iso, ms } = this.nextTimestamp();
        const baseRecord: NoteRecord = {
          schemaVersion: 1,
          noteId: request.noteId,
          libraryId: request.libraryId,
          articleId: request.articleId,
          revision: 1,
          category: request.category,
          agentKeepOut: effectiveKeepOut,
          body: request.body,
          ...(request.highlightColor !== undefined
            ? { highlightColor: request.highlightColor }
            : {}),
          ...(request.parentNoteId !== undefined
            ? { parentNoteId: request.parentNoteId }
            : {}),
          initialAnchor: request.anchor,
          anchor: request.anchor,
          processingState: "Active",
          attachmentState: "Attached",
          createdAt: iso,
          updatedAt: iso,
        };
        const valid = validateNoteRecord(baseRecord);
        if (!valid.ok) {
          const err = safeError(400, "INVALID_RECORD", "Invalid note format");
          this.recorder.record("errorResponse", err);
          return { status: 400, error: err };
        }

        const dest = this.writeNotePath(baseRecord);
        atomicWriteJson(dest, baseRecord);
        this.recordFileTime(state, dest, ms);

        const summary = {
          noteId: baseRecord.noteId,
          revision: baseRecord.revision,
          agentKeepOut: baseRecord.agentKeepOut,
        };
        state.idempotency[request.operationId] = {
          requestFingerprint: fingerprint,
          result: summary,
        };
        this.saveState(state);
        return { status: 201, ...summary, replayed: false };
      },
    );
  }

  /**
   * User-side Web API simulation: `PATCH /notes/{id}`.
   * Cannot alter `agentKeepOut`, `initialAnchor`, `processingState`, or identity.
   */
  async saveNoteEdit(request: {
    readonly operationId: string;
    readonly libraryId: string;
    readonly noteId: string;
    readonly expectedRevision: number;
    readonly body: string;
    readonly category?: NoteCategory;
  }): Promise<{
    readonly status: 200 | 400 | 403 | 409;
    readonly revision?: number;
    readonly agentKeepOut?: boolean;
    readonly error?: SafeErrorBody;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        const locs = this.findNoteLocations(request.noteId);
        if (locs.length !== 1 || locs[0] === undefined) {
          const err = safeError(403, "FORBIDDEN", "Note unavailable");
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }
        const loc = locs[0];
        const checked = this.readAndValidateNoteFile(
          loc.path,
          request.libraryId,
          loc.partition,
        );
        if (!checked.ok) {
          const err = safeError(403, "FORBIDDEN", "Note unavailable");
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }
        const current = checked.record;
        const state = this.loadState();
        const fingerprint = sha256Prefixed(stableJson(request));
        const prior = state.idempotency[request.operationId];
        if (prior !== undefined) {
          if (prior.requestFingerprint !== fingerprint) {
            const err = safeError(
              409,
              "OPERATION_CONFLICT",
              "Operation ID reused with different payload",
            );
            this.recorder.record("errorResponse", err);
            return { status: 409, error: err };
          }
          const prev = prior.result as {
            revision: number;
            agentKeepOut: boolean;
          };
          return { status: 200, ...prev };
        }

        if (current.processingState !== "Active") {
          const err = safeError(
            409,
            "NOT_ACTIVE",
            "Only Active notes accept ordinary edits",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }
        if (request.expectedRevision !== current.revision) {
          const err = safeError(
            409,
            "STALE_REVISION",
            "Note revision changed; edit rejected without altering protection",
          );
          this.recorder.record("errorResponse", err);
          this.trace({
            op: "save_edit",
            status: 409,
            reason: "stale_revision",
          });
          return { status: 409, error: err };
        }

        const nextCategory = request.category ?? current.category;
        if (nextCategory !== "Bookmark" && request.body.trim().length === 0) {
          const err = safeError(
            400,
            "BLANK_BODY",
            "Only Bookmark may omit body text",
          );
          this.recorder.record("errorResponse", err);
          return { status: 400, error: err };
        }

        const { iso, ms } = this.nextTimestamp();
        const updated: NoteRecord = {
          ...current,
          category: nextCategory,
          body: request.body,
          // Protection is strictly preserved — ordinary edits cannot overwrite it.
          agentKeepOut: current.agentKeepOut,
          revision: current.revision + 1,
          updatedAt: iso,
        };
        if (
          nextCategory !== "Bookmark" &&
          updated.highlightColor !== undefined
        ) {
          const { highlightColor: _ignored, ...withoutColor } = updated;
          void _ignored;
          atomicWriteJson(loc.path, withoutColor);
          this.recordFileTime(state, loc.path, ms);
          const summary = {
            revision: withoutColor.revision,
            agentKeepOut: withoutColor.agentKeepOut,
          };
          state.idempotency[request.operationId] = {
            requestFingerprint: fingerprint,
            result: summary,
          };
          this.saveState(state);
          return { status: 200, ...summary };
        }

        atomicWriteJson(loc.path, updated);
        this.recordFileTime(state, loc.path, ms);
        const summary = {
          revision: updated.revision,
          agentKeepOut: updated.agentKeepOut,
        };
        state.idempotency[request.operationId] = {
          requestFingerprint: fingerprint,
          result: summary,
        };
        this.saveState(state);
        return { status: 200, ...summary };
      },
    );
  }

  /**
   * User-side Web API simulation: `PUT /notes/{id}/protection`.
   * Works independently in Active, Withdrawn, and Archived states.
   */
  async setProtection(request: {
    readonly operationId: string;
    readonly libraryId: string;
    readonly noteId: string;
    readonly agentKeepOut: boolean;
    readonly confirmRemoval?: boolean;
    readonly simulatePersistenceFailure?: boolean;
  }): Promise<{
    readonly status: 200 | 403 | 409 | 500;
    readonly agentKeepOut: boolean;
    readonly revision?: number;
    readonly error?: SafeErrorBody;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        const locs = this.findNoteLocations(request.noteId);
        if (locs.length !== 1 || locs[0] === undefined) {
          const err = safeError(403, "FORBIDDEN", "Note unavailable");
          this.recorder.record("errorResponse", err);
          return { status: 403, agentKeepOut: true, error: err };
        }
        const loc = locs[0];
        const checked = this.readAndValidateNoteFile(
          loc.path,
          request.libraryId,
          loc.partition,
        );
        if (!checked.ok) {
          const err = safeError(403, "FORBIDDEN", "Note unavailable");
          this.recorder.record("errorResponse", err);
          return { status: 403, agentKeepOut: true, error: err };
        }
        const current = checked.record;

        if (request.simulatePersistenceFailure) {
          const err = safeError(
            500,
            "PERSISTENCE_FAILURE",
            "Protection update failed; keeping actual previous state",
            true,
          );
          this.recorder.record("errorResponse", err);
          this.log("error", "protection_persistence_failed");
          return {
            status: 500,
            agentKeepOut: current.agentKeepOut,
            revision: current.revision,
            error: err,
          };
        }

        // Removing protection requires separate explicit confirmation.
        if (
          current.agentKeepOut &&
          !request.agentKeepOut &&
          request.confirmRemoval !== true
        ) {
          const err = safeError(
            409,
            "CONFIRMATION_REQUIRED",
            "Removing protection requires separate confirmation",
          );
          this.recorder.record("errorResponse", err);
          return {
            status: 409,
            agentKeepOut: true,
            revision: current.revision,
            error: err,
          };
        }

        const state = this.loadState();
        const { iso, ms } = this.nextTimestamp();
        const updated: NoteRecord = {
          ...current,
          agentKeepOut: request.agentKeepOut,
          revision: current.revision + 1,
          updatedAt: iso,
        };
        atomicWriteJson(loc.path, updated);
        this.recordFileTime(state, loc.path, ms);
        this.invalidateGrantsForNote(state, request.libraryId, request.noteId);
        this.saveState(state);
        this.trace({
          op: "set_protection",
          status: 200,
          revision: updated.revision,
          protected: updated.agentKeepOut,
        });
        return {
          status: 200,
          agentKeepOut: updated.agentKeepOut,
          revision: updated.revision,
        };
      },
    );
  }

  /**
   * User-side Web API simulation: `POST /notes/{id}/withdraw`.
   */
  async withdrawNote(request: {
    readonly libraryId: string;
    readonly noteId: string;
    readonly expectedRevision: number;
  }): Promise<{
    readonly status: 200 | 403 | 409;
    readonly revision?: number;
    readonly error?: SafeErrorBody;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        const locs = this.findNoteLocations(request.noteId);
        if (locs.length !== 1 || locs[0] === undefined) {
          const err = safeError(403, "FORBIDDEN", "Note unavailable");
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }
        const loc = locs[0];
        const checked = this.readAndValidateNoteFile(
          loc.path,
          request.libraryId,
          loc.partition,
        );
        if (!checked.ok) {
          const err = safeError(403, "FORBIDDEN", "Note unavailable");
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }
        const current = checked.record;
        if (
          current.processingState !== "Active" ||
          current.revision !== request.expectedRevision
        ) {
          const err = safeError(
            409,
            "CONFLICT",
            "Cannot withdraw note in current state",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }

        const { iso, ms } = this.nextTimestamp();
        const withdrawn: NoteRecord = {
          ...current,
          processingState: "Withdrawn",
          revision: current.revision + 1,
          updatedAt: iso,
        };
        const dest = this.writeNotePath(withdrawn);
        atomicWriteJson(dest, withdrawn);
        unlinkSync(loc.path);

        const state = this.loadState();
        this.recordFileTime(state, dest, ms);
        this.invalidateGrantsForNote(state, request.libraryId, request.noteId);
        this.saveState(state);
        this.screenshot({
          view: "highlights",
          visibleNoteIds: this.listUserHighlightIds(request.libraryId),
        });
        return { status: 200, revision: withdrawn.revision };
      },
    );
  }

  /**
   * User-side Web API simulation: `POST /notes/{id}/restore`.
   */
  async restoreNote(request: {
    readonly libraryId: string;
    readonly noteId: string;
    readonly expectedRevision: number;
  }): Promise<{
    readonly status: 200 | 403 | 409;
    readonly revision?: number;
    readonly agentKeepOut?: boolean;
    readonly error?: SafeErrorBody;
  }> {
    return this.withLocks(
      request.libraryId,
      [{ kind: "note", noteId: request.noteId }],
      () => {
        const locs = this.findNoteLocations(request.noteId);
        if (locs.length !== 1 || locs[0] === undefined) {
          const err = safeError(403, "FORBIDDEN", "Note unavailable");
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }
        const loc = locs[0];
        const checked = this.readAndValidateNoteFile(
          loc.path,
          request.libraryId,
          loc.partition,
        );
        if (!checked.ok) {
          const err = safeError(403, "FORBIDDEN", "Note unavailable");
          this.recorder.record("errorResponse", err);
          return { status: 403, error: err };
        }
        const current = checked.record;
        if (
          current.processingState !== "Withdrawn" ||
          current.revision !== request.expectedRevision
        ) {
          const err = safeError(
            409,
            "CONFLICT",
            "Cannot restore note in current state",
          );
          this.recorder.record("errorResponse", err);
          return { status: 409, error: err };
        }

        const { iso, ms } = this.nextTimestamp();
        const restored: NoteRecord = {
          ...current,
          processingState: "Active",
          agentKeepOut: current.agentKeepOut,
          revision: current.revision + 1,
          updatedAt: iso,
        };
        const dest = this.writeNotePath(restored);
        atomicWriteJson(dest, restored);
        unlinkSync(loc.path);

        const state = this.loadState();
        this.recordFileTime(state, dest, ms);
        // Never revive prior grants on restore.
        this.invalidateGrantsForNote(state, request.libraryId, request.noteId);
        this.saveState(state);
        return {
          status: 200,
          revision: restored.revision,
          agentKeepOut: restored.agentKeepOut,
        };
      },
    );
  }

  /**
   * User-side highlights view (active colored selection Bookmarks only).
   */
  listUserHighlightIds(libraryId: string): readonly string[] {
    const activeDir = join(this.workspace.personalDir, "active");
    const ids: string[] = [];
    for (const filePath of listFilesRecursive(activeDir)) {
      if (!filePath.endsWith(".json")) {
        continue;
      }
      const checked = this.readAndValidateNoteFile(
        filePath,
        libraryId,
        "Active",
      );
      if (
        checked.ok &&
        checked.record.category === "Bookmark" &&
        checked.record.highlightColor !== undefined
      ) {
        ids.push(checked.record.noteId);
      }
    }
    return ids.sort();
  }

  /**
   * Program-only snapshot: `grove notes snapshot`.
   * Uses a temporary GIT_INDEX_FILE so user staging in `.git/index` stays
   * untouched. Includes protected records strictly inside aggregate counts.
   * Returns exact 4 keys: `{ added, updated, archived, commitId }`.
   */
  async notesSnapshot(request: {
    readonly libraryId: string;
    readonly cutoffMs?: number;
  }): Promise<SnapshotReceipt> {
    const state = this.loadState();
    const cutoff =
      request.cutoffMs ?? Math.max(this.clockMs, state.lastClockMs ?? 0);
    const eligiblePartitions: readonly {
      dir: string;
      state: ProcessingState;
    }[] = [
      { dir: "active", state: "Active" },
      { dir: "withdrawn", state: "Withdrawn" },
      { dir: "archive", state: "Archived" },
    ];

    const currentNotes = new Map<
      string,
      {
        partition: ProcessingState;
        digest: string;
        relPath: string;
        absPath: string;
      }
    >();
    const eligiblePathsToStage: string[] = [];

    for (const part of eligiblePartitions) {
      const partDir = join(this.workspace.personalDir, part.dir);
      for (const absPath of listFilesRecursive(partDir)) {
        if (!absPath.endsWith(".json")) {
          continue;
        }
        const relPath = toPosixRelative(this.workspace.personalDir, absPath);
        const modMs = state.fileUpdatedAtMs[relPath];
        if (modMs !== undefined && modMs > cutoff) {
          continue;
        }
        const parsed = safeReadJson(absPath);
        if (
          !parsed.ok ||
          !isRecord(parsed.value) ||
          typeof parsed.value.noteId !== "string"
        ) {
          continue;
        }
        const raw = readFileSync(absPath, "utf8");
        currentNotes.set(parsed.value.noteId, {
          partition: part.state,
          digest: sha256Prefixed(raw),
          relPath,
          absPath,
        });
        eligiblePathsToStage.push(relPath);
      }
    }

    let added = 0;
    let updated = 0;
    let archived = 0;
    const nextHeadNotes: Record<
      string,
      { partition: ProcessingState; digest: string }
    > = {};

    // Carry forward deferred post-cutoff head entries verbatim so they remain tracked.
    for (const [noteId, prev] of Object.entries(state.headNoteDigests)) {
      const cur = currentNotes.get(noteId);
      if (cur === undefined) {
        // Check if it still exists on disk as a post-cutoff write; if so keep previous head entry.
        const stillExists = this.findNoteLocations(noteId).length > 0;
        if (stillExists) {
          nextHeadNotes[noteId] = prev;
        }
        continue;
      }
      nextHeadNotes[noteId] = { partition: cur.partition, digest: cur.digest };
      if (cur.digest !== prev.digest || cur.partition !== prev.partition) {
        if (prev.partition !== "Archived" && cur.partition === "Archived") {
          archived++;
        } else {
          updated++;
        }
      }
    }

    for (const [noteId, cur] of currentNotes.entries()) {
      if (state.headNoteDigests[noteId] !== undefined) {
        continue;
      }
      nextHeadNotes[noteId] = { partition: cur.partition, digest: cur.digest };
      if (cur.partition === "Archived") {
        archived++;
      } else {
        added++;
      }
    }

    const favPath = join(this.workspace.personalDir, "favorites.json");
    let nextFavoritesDigest = state.headFavoritesDigest;
    if (existsSync(favPath)) {
      const favRel = "favorites.json";
      const favMod = state.fileUpdatedAtMs[favRel];
      if (favMod === undefined || favMod <= cutoff) {
        const currentFavDigest = sha256Prefixed(readFileSync(favPath, "utf8"));
        if (currentFavDigest !== state.headFavoritesDigest) {
          updated++;
          nextFavoritesDigest = currentFavDigest;
          eligiblePathsToStage.push(favRel);
        }
      }
    }

    if (added === 0 && updated === 0 && archived === 0) {
      const emptyReceipt: SnapshotReceipt = {
        added: 0,
        updated: 0,
        archived: 0,
        commitId: "",
      };
      this.recorder.record("snapshotReceipt", emptyReceipt);
      this.log("info", "snapshot_no_changes");
      this.trace({ op: "snapshot", changed: false });
      return emptyReceipt;
    }

    const batchId = `pbatch-${String(state.nextBatchSeq).padStart(3, "0")}`;
    state.nextBatchSeq++;
    const iso = this.nextTimestamp().iso;
    const changeRecord = {
      schemaVersion: 1,
      libraryId: request.libraryId,
      batchId,
      repositoryKind: "personal",
      recordedAt: iso,
      snapshotSummary: { added, updated, archived },
      events: [
        {
          eventId: `ev-${batchId}`,
          batchId,
          subjectType: "personal-snapshot",
          subjectId: batchId,
          affectedArticleIds: [DEFAULT_ARTICLE_ID],
          kind: "Updated",
          time: iso,
          summary: "Aggregate snapshot counts only",
          visibility: "private",
        },
      ],
    };
    const changeCheck = validateChangeBatchRecord(changeRecord);
    if (!changeCheck.ok) {
      throw new Error("Invalid snapshot change batch record");
    }
    const changeRelPath = `records/changes/${batchId}.json`;
    atomicWriteJson(
      join(this.workspace.personalDir, changeRelPath),
      changeRecord,
    );
    eligiblePathsToStage.push(changeRelPath);

    // Stage and commit exclusively via a temporary GIT_INDEX_FILE so user staging is preserved.
    const oldHead = runGit(this.workspace.personalDir, ["rev-parse", "HEAD"]);
    const tempIndexPath = join(
      this.workspace.groveHomeDir,
      `.git-index-${randomUUID()}`,
    );
    let commitId: string;
    try {
      const tempEnv = { GIT_INDEX_FILE: tempIndexPath };
      runGit(this.workspace.personalDir, ["read-tree", "HEAD"], tempEnv);

      // Remove tracked eligible note paths that were moved out of their old location.
      const trackedEligible = runGit(this.workspace.personalDir, [
        "ls-tree",
        "-r",
        "--name-only",
        "HEAD",
        "--",
        "active",
        "withdrawn",
        "archive",
      ]);
      const eligibleSet = new Set(eligiblePathsToStage);
      if (trackedEligible.length > 0) {
        for (const tracked of trackedEligible.split("\n")) {
          const baseName = tracked.split("/").pop() ?? "";
          const trackedNoteId = baseName.endsWith(".json")
            ? baseName.slice(0, -5)
            : "";
          const deferredPostCutoff =
            trackedNoteId.length > 0 &&
            nextHeadNotes[trackedNoteId] !== undefined &&
            !currentNotes.has(trackedNoteId);
          if (
            tracked.length > 0 &&
            !eligibleSet.has(tracked) &&
            !deferredPostCutoff &&
            !existsSync(join(this.workspace.personalDir, tracked))
          ) {
            runGit(
              this.workspace.personalDir,
              ["rm", "--cached", "--ignore-unmatch", "--", tracked],
              tempEnv,
            );
          }
        }
      }

      if (eligiblePathsToStage.length > 0) {
        runGit(
          this.workspace.personalDir,
          ["add", "--", ...eligiblePathsToStage],
          tempEnv,
        );
      }
      const treeId = runGit(
        this.workspace.personalDir,
        ["write-tree"],
        tempEnv,
      );
      commitId = runGit(
        this.workspace.personalDir,
        ["commit-tree", treeId, "-p", oldHead, "-m", `snapshot ${batchId}`],
        tempEnv,
      );
      runGit(this.workspace.personalDir, [
        "update-ref",
        "HEAD",
        commitId,
        oldHead,
      ]);
      // Keep user's staged unrelated paths intact; only sync eligible paths with new HEAD.
      runGit(this.workspace.personalDir, [
        "reset",
        "HEAD",
        "--",
        "active",
        "withdrawn",
        "archive",
        "favorites.json",
        "records/changes",
      ]);
    } finally {
      if (existsSync(tempIndexPath)) {
        unlinkSync(tempIndexPath);
      }
    }

    state.headNoteDigests = nextHeadNotes;
    state.headFavoritesDigest = nextFavoritesDigest;
    this.saveState(state);

    const receipt: SnapshotReceipt = { added, updated, archived, commitId };
    this.recorder.record("snapshotReceipt", receipt);
    this.log("info", "snapshot_committed");
    this.trace({ op: "snapshot", changed: true, added, updated, archived });
    return receipt;
  }
}

export {
  DEFAULT_ARTICLE_ID,
  DEFAULT_LIBRARY_ID,
  DEFAULT_TIMESTAMP,
  FIXED_CONTENT_VERSION,
  TEXT_VERSION,
  makeArticleAnchor,
  makeSelectionAnchor,
};
