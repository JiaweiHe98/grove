import type { SectionMappingEntry } from "../core/index.js";

export type NavigationIntent = "ordinary" | "continue" | "explicit" | "history";

export interface IntentResolutionInput {
  readonly triggerIntentAttr: string | null;
  readonly queryIntent: string | null;
  readonly hash: string;
  readonly isPopState: boolean;
  readonly hasHistorySnapshot: boolean;
}

/**
 * Resolves the single positioning owner for a navigation event (docs/09).
 */
export function resolveNavigationIntent(
  input: IntentResolutionInput,
): NavigationIntent {
  if (input.isPopState && input.hasHistorySnapshot) {
    return "history";
  }
  const cleanHash = input.hash.replace(/^#/, "").trim();
  if (cleanHash.length > 0 && cleanHash !== "top") {
    return "explicit";
  }
  if (
    input.triggerIntentAttr === "continue" ||
    input.queryIntent === "continue"
  ) {
    return "continue";
  }
  return "ordinary";
}

export type FragmentResolutionResult =
  | {
      readonly status: "exact" | "mapped";
      readonly targetAnchor: string;
      readonly notice: null;
    }
  | {
      readonly status: "missing";
      readonly targetAnchor: null;
      readonly notice: string;
    };

/**
 * Resolves an explicit fragment target against verified heading anchors,
 * explicit `sectionMappings` (D25), and build-local block IDs (`#blk-xxxx`).
 * Never guesses targets by ordinal.
 */
export function resolveFragmentTarget(
  rawFragment: string,
  availableAnchors: readonly string[],
  sectionMappings: readonly SectionMappingEntry[],
  availableBlockIds?: readonly string[],
): FragmentResolutionResult {
  let decoded = rawFragment.replace(/^#/, "").trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return {
      status: "missing",
      targetAnchor: null,
      notice: "Section unavailable. Opened the article at the top.",
    };
  }
  if (!decoded) {
    return {
      status: "missing",
      targetAnchor: null,
      notice: "Section unavailable. Opened the article at the top.",
    };
  }
  if (availableAnchors.includes(decoded)) {
    return { status: "exact", targetAnchor: decoded, notice: null };
  }
  if (availableBlockIds && availableBlockIds.includes(decoded)) {
    return { status: "exact", targetAnchor: decoded, notice: null };
  }
  const mapping = sectionMappings.find((m) => m.oldFragment === decoded);
  if (mapping && availableAnchors.includes(mapping.newFragment)) {
    return {
      status: "mapped",
      targetAnchor: mapping.newFragment,
      notice: null,
    };
  }
  if (decoded.startsWith("blk-")) {
    return {
      status: "missing",
      targetAnchor: null,
      notice:
        "Target block is unavailable after an update. Opened the article at the top.",
    };
  }
  return {
    status: "missing",
    targetAnchor: null,
    notice: "Section unavailable. Opened the article at the top.",
  };
}
