import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  assertEntityId,
  canonicalJson,
  sha256Hex,
  sha256Prefixed,
} from "../core/index.js";
import {
  parseChangeSequencesRecord,
  type ChangeSequencesRecord,
  type LoadedKnowledgeLibrary,
} from "../content/index.js";

export interface ChangeSequencesObservation {
  readonly record: ChangeSequencesRecord;
  readonly hadContinuousHistory: boolean;
  readonly sourceChanged: boolean;
  readonly imageChanged: boolean;
}

interface SequenceFingerprintState {
  readonly schemaVersion: 1;
  readonly libraryId: string;
  readonly sourceFingerprint: string;
  readonly imageFingerprint: string;
}

const SEQUENCE_FILE = "change-sequences.json";
const SEQUENCE_STATE_FILE = "change-sequences.state.json";

export function resolveExportGroveHome(override?: string): string {
  if (override !== undefined && override.length > 0) {
    return resolve(override);
  }
  const envHome = process.env["GROVE_HOME"];
  if (envHome !== undefined && envHome.length > 0) {
    return resolve(envHome);
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "grove");
  }
  if (process.platform === "win32") {
    const localAppData = process.env["LOCALAPPDATA"];
    return join(
      localAppData && localAppData.length > 0
        ? localAppData
        : join(homedir(), "AppData", "Local"),
      "grove",
    );
  }
  const xdgState = process.env["XDG_STATE_HOME"];
  return join(
    xdgState && xdgState.length > 0
      ? xdgState
      : join(homedir(), ".local", "state"),
    "grove",
  );
}

export function getLibraryDeviceDir(
  groveHome: string,
  libraryId: string,
): string {
  assertEntityId(libraryId, "libraryId");
  return join(groveHome, "libraries", libraryId);
}

export function getChangeSequencesPath(
  groveHome: string,
  libraryId: string,
): string {
  return join(getLibraryDeviceDir(groveHome, libraryId), SEQUENCE_FILE);
}

function getSequenceStatePath(groveHome: string, libraryId: string): string {
  return join(getLibraryDeviceDir(groveHome, libraryId), SEQUENCE_STATE_FILE);
}

function atomicWriteJson(targetPath: string, payload: unknown): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${String(process.pid)}-${String(Date.now())}`;
  writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  renameSync(tmpPath, targetPath);
}

function collectSharingMarkdownDigests(
  libraryRealRoot: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  const sharingDir = join(libraryRealRoot, "sharing");
  if (!existsSync(sharingDir)) return out;

  const walk = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        const rel = relative(libraryRealRoot, full).split(sep).join("/");
        out[rel] = sha256Prefixed(readFileSync(full));
      }
    }
  };
  walk(sharingDir);
  return out;
}

/**
 * Computes separate deterministic byte fingerprints for:
 * 1) Source text files (published `content/` Markdown + `sharing/` variant Markdown + config/records)
 * 2) Image/asset files (all loaded published assets under `content/`)
 */
export function computeLibraryFingerprints(library: LoadedKnowledgeLibrary): {
  readonly sourceFingerprint: string;
  readonly imageFingerprint: string;
} {
  const sourceDigests: Record<string, string> = {};
  for (const art of library.articles) {
    const full = join(library.realRootDir, art.sourceRelativePath);
    sourceDigests[art.sourceRelativePath] = sha256Prefixed(readFileSync(full));
  }
  const sharingDigests = collectSharingMarkdownDigests(library.realRootDir);
  for (const [rel, digest] of Object.entries(sharingDigests)) {
    sourceDigests[rel] = digest;
  }

  const imageDigests: Record<string, string> = {};
  for (const [rel, asset] of library.assetByRelativePath.entries()) {
    imageDigests[rel] = asset.digest;
  }

  return {
    sourceFingerprint: `sha256:${sha256Hex(canonicalJson(sourceDigests))}`,
    imageFingerprint: `sha256:${sha256Hex(canonicalJson(imageDigests))}`,
  };
}

/**
 * Reads and updates device-local monotonic `change-sequences.json` under
 * `$GROVE_HOME/libraries/{libraryId}/`.
 *
 * Contract guarantees (docs/10, D03, D26):
 * - Stored strictly in device state (`$GROVE_HOME`), never dirtying the knowledge Git tree.
 * - Separate monotonic `sourceChangeSequence` and `imageChangeSequence`.
 * - Restoring previous bytes advances the sequence rather than rewinding it.
 * - Missing or corrupted prior history sets `hadContinuousHistory = false`, forcing
 *   fresh human review before reusing any approval.
 */
export function observeLibraryChangeSequences(
  library: LoadedKnowledgeLibrary,
  groveHomeOverride?: string,
): ChangeSequencesObservation {
  const groveHome = resolveExportGroveHome(groveHomeOverride);
  const libraryId = library.config.libraryId;
  const seqPath = getChangeSequencesPath(groveHome, libraryId);
  const statePath = getSequenceStatePath(groveHome, libraryId);

  const { sourceFingerprint, imageFingerprint } =
    computeLibraryFingerprints(library);
  const now = new Date().toISOString();

  let prevRecord: ChangeSequencesRecord | null = null;
  let prevState: SequenceFingerprintState | null = null;

  if (existsSync(seqPath) && existsSync(statePath)) {
    try {
      prevRecord = parseChangeSequencesRecord(
        JSON.parse(readFileSync(seqPath, "utf8")) as unknown,
        seqPath,
      );
      const rawState = JSON.parse(
        readFileSync(statePath, "utf8"),
      ) as Partial<SequenceFingerprintState>;
      if (
        rawState.schemaVersion === 1 &&
        rawState.libraryId === libraryId &&
        typeof rawState.sourceFingerprint === "string" &&
        typeof rawState.imageFingerprint === "string" &&
        prevRecord.libraryId === libraryId
      ) {
        prevState = {
          schemaVersion: 1,
          libraryId: rawState.libraryId,
          sourceFingerprint: rawState.sourceFingerprint,
          imageFingerprint: rawState.imageFingerprint,
        };
      }
    } catch {
      prevRecord = null;
      prevState = null;
    }
  }

  if (!prevRecord || !prevState) {
    // No continuous history available: initialize at sequence 1 and mark discontinuous
    // so any pre-existing approval cannot be reused blindly.
    const initialRecord: ChangeSequencesRecord = {
      schemaVersion: 1,
      libraryId,
      sourceChangeSequence: 1,
      imageChangeSequence: 1,
      updatedAt: now,
    };
    const initialState: SequenceFingerprintState = {
      schemaVersion: 1,
      libraryId,
      sourceFingerprint,
      imageFingerprint,
    };
    atomicWriteJson(seqPath, initialRecord);
    atomicWriteJson(statePath, initialState);
    return {
      record: initialRecord,
      hadContinuousHistory: false,
      sourceChanged: false,
      imageChanged: false,
    };
  }

  const sourceChanged = prevState.sourceFingerprint !== sourceFingerprint;
  const imageChanged = prevState.imageFingerprint !== imageFingerprint;

  if (!sourceChanged && !imageChanged) {
    return {
      record: prevRecord,
      hadContinuousHistory: true,
      sourceChanged: false,
      imageChanged: false,
    };
  }

  const updatedRecord: ChangeSequencesRecord = {
    schemaVersion: 1,
    libraryId,
    sourceChangeSequence:
      prevRecord.sourceChangeSequence + (sourceChanged ? 1 : 0),
    imageChangeSequence:
      prevRecord.imageChangeSequence + (imageChanged ? 1 : 0),
    updatedAt: now,
  };
  const updatedState: SequenceFingerprintState = {
    schemaVersion: 1,
    libraryId,
    sourceFingerprint,
    imageFingerprint,
  };

  atomicWriteJson(seqPath, updatedRecord);
  atomicWriteJson(statePath, updatedState);

  return {
    record: updatedRecord,
    hadContinuousHistory: true,
    sourceChanged,
    imageChanged,
  };
}
