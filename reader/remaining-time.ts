/**
 * Pure browser-safe remaining reading time estimator (RT-09, V05, docs/08).
 * Uses per-block build-time weighted seconds and text code-point offsets inside
 * the current block so the remaining estimate stays invariant across font,
 * spacing, width, focus, and sidebar reflow while updating cleanly on scroll
 * and version switches.
 */

export interface BlockReadingWeight {
  readonly blockId: string;
  readonly readSeconds: number;
  readonly totalCodePoints: number;
  readonly isPartialSplittable: boolean;
}

export interface ReadingTimeAnchor {
  readonly blockIndex: number;
  readonly codePointOffset: number;
  readonly isUncertain?: boolean;
}

/**
 * Computes remaining reading seconds after `anchor`, or `null` when the article
 * uses an uncalibrated language or the reading anchor is uncertain (so callers
 * omit the display instead of inventing `"0 min"`).
 */
export function computeRemainingSeconds(
  blocks: readonly BlockReadingWeight[],
  anchor: ReadingTimeAnchor | null,
  options: { readonly isUncalibratedLanguage: boolean },
): number | null {
  if (options.isUncalibratedLanguage) return null;
  if (blocks.length === 0) return null;
  if (!anchor || anchor.isUncertain) return null;

  const idx = Math.max(0, Math.min(anchor.blockIndex, blocks.length - 1));
  const current = blocks[idx]!;
  let remaining = 0;

  if (current.readSeconds > 0) {
    if (current.isPartialSplittable && current.totalCodePoints > 0) {
      const clampedOffset = Math.max(
        0,
        Math.min(anchor.codePointOffset, current.totalCodePoints),
      );
      const fraction =
        (current.totalCodePoints - clampedOffset) / current.totalCodePoints;
      remaining += current.readSeconds * fraction;
    } else {
      remaining += current.readSeconds;
    }
  }

  for (let i = idx + 1; i < blocks.length; i++) {
    const w = blocks[i]!.readSeconds;
    if (Number.isFinite(w) && w > 0) {
      remaining += w;
    }
  }

  return Math.max(0, remaining);
}

/**
 * Formats a remaining reading duration label (e.g. `"4 min left"`, `"<1 min left"`).
 * Returns `null` when unavailable so callers hide the badge.
 */
export function formatRemainingTimeLabel(
  remainingSeconds: number | null,
): string | null {
  if (remainingSeconds === null || !Number.isFinite(remainingSeconds)) {
    return null;
  }
  if (remainingSeconds <= 0) return "<1 min left";
  if (remainingSeconds < 60) return "<1 min left";
  return `${Math.ceil(remainingSeconds / 60)} min left`;
}
