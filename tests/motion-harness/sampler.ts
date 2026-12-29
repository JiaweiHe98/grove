/**
 * Pure frame-by-frame motion sampling types and evaluator for D38 / M0-08.
 * Zero browser, DOM, or Node filesystem coupling so it runs in any TS runtime.
 */

export type CapturePoint =
  | "pre-click"
  | "press"
  | "first-paint"
  | "per-rendered-frame"
  | "async-completion"
  | "settled";

export const REQUIRED_CAPTURE_POINTS: readonly CapturePoint[] = [
  "pre-click",
  "press",
  "first-paint",
  "per-rendered-frame",
  "async-completion",
  "settled",
] as const;

export type AnchorAxis = "x" | "y" | "width" | "height";

export const ANCHOR_AXES: readonly AnchorAxis[] = [
  "x",
  "y",
  "width",
  "height",
] as const;

export const DEFAULT_MAX_PEAK_CSS_PX = 1;
export const DEFAULT_MIN_FRAME_SAMPLES = 3;
export const DEFAULT_MAX_FRAME_GAP_MS = 50;

export interface AnchorRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MotionFrameSample {
  readonly frameIndex: number;
  readonly timestampMs: number;
  readonly capturePoint: CapturePoint;
  readonly anchors: Readonly<Record<string, AnchorRect | null>>;
}

export interface MotionScenarioConfig {
  readonly scenarioId: string;
  readonly anchors: readonly string[];
  readonly allowedReflowAxes?:
    Readonly<Record<string, readonly AnchorAxis[]>> | undefined;
  readonly maxPeakCssPx?: number | undefined;
  readonly minFrameSamples?: number | undefined;
  readonly maxFrameGapMs?: number | undefined;
  readonly requiredCapturePoints?: readonly CapturePoint[] | undefined;
  readonly stableObservationMs?: number | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface MotionTrace {
  readonly scenarioId: string;
  readonly samples: readonly MotionFrameSample[];
  readonly interrupted: boolean;
  readonly timedOut: boolean;
  readonly missingReason?: string | undefined;
}

export interface AxisDisplacement {
  readonly axis: AnchorAxis;
  readonly stationary: boolean;
  readonly baselineValue: number;
  readonly peakValue: number;
  readonly peakDeltaCssPx: number;
  readonly finalValue: number;
  readonly finalDeltaCssPx: number;
  readonly peakFrameIndex: number;
  readonly peakSampleIndex: number;
  readonly exceeded: boolean;
}

export interface AnchorDisplacementSummary {
  readonly anchorId: string;
  readonly baseline: AnchorRect | null;
  readonly peakDeltaCssPx: number;
  readonly peakAxis: AnchorAxis | null;
  readonly finalDeltaCssPx: number;
  readonly peakFrameIndex: number | null;
  readonly peakSampleIndex: number | null;
  readonly peakNeighbors: readonly MotionFrameSample[];
  readonly axes: Readonly<Record<AnchorAxis, AxisDisplacement>> | null;
  readonly exceededStationaryAxis: boolean;
  readonly missingSampleIndices: readonly number[];
}

export type MotionFailureCode =
  | "TRACE_INTERRUPTED"
  | "TRACE_TIMED_OUT"
  | "MISSING_BASELINE"
  | "MISSING_CAPTURE_POINT"
  | "INSUFFICIENT_FRAME_SAMPLES"
  | "MISSING_FRAME"
  | "MISSING_ANCHOR_MEASUREMENT"
  | "NON_FINITE_MEASUREMENT"
  | "STATIONARY_AXIS_EXCEEDED";

export interface MotionFailureReason {
  readonly code: MotionFailureCode;
  readonly message: string;
  readonly anchorId?: string | undefined;
  readonly axis?: AnchorAxis | undefined;
  readonly capturePoint?: CapturePoint | undefined;
  readonly sampleIndex?: number | undefined;
  readonly frameIndex?: number | undefined;
  readonly observed?: number | undefined;
  readonly limit?: number | undefined;
}

export interface MotionEvaluationResult {
  readonly scenarioId: string;
  readonly verdict: "Pass" | "Fail";
  readonly maxPeakCssPx: number;
  readonly minFrameSamples: number;
  readonly maxFrameGapMs: number;
  readonly frameSampleCount: number;
  readonly totalSampleCount: number;
  readonly presentCapturePoints: readonly CapturePoint[];
  readonly missingCapturePoints: readonly CapturePoint[];
  readonly interrupted: boolean;
  readonly timedOut: boolean;
  readonly anchors: Readonly<Record<string, AnchorDisplacementSummary>>;
  readonly globalPeakDeltaCssPx: number;
  readonly globalFinalDeltaCssPx: number;
  readonly reasons: readonly MotionFailureReason[];
}

function isFiniteRect(rect: AnchorRect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  );
}

function collectPeakNeighbors(
  samples: readonly MotionFrameSample[],
  peakSampleIndex: number | null,
): readonly MotionFrameSample[] {
  if (peakSampleIndex === null || samples.length === 0) {
    return [];
  }
  const start = Math.max(0, peakSampleIndex - 1);
  const end = Math.min(samples.length, peakSampleIndex + 2);
  return samples.slice(start, end);
}

function findLastSampleWithCapturePoint(
  samples: readonly MotionFrameSample[],
  capturePoint: CapturePoint,
): MotionFrameSample | undefined {
  for (let i = samples.length - 1; i >= 0; i--) {
    const sample = samples[i];
    if (sample !== undefined && sample.capturePoint === capturePoint) {
      return sample;
    }
  }
  return undefined;
}

export function evaluateMotionTrace(
  trace: MotionTrace,
  config: MotionScenarioConfig,
): MotionEvaluationResult {
  const maxPeakCssPx = config.maxPeakCssPx ?? DEFAULT_MAX_PEAK_CSS_PX;
  const minFrameSamples = config.minFrameSamples ?? DEFAULT_MIN_FRAME_SAMPLES;
  const maxFrameGapMs = config.maxFrameGapMs ?? DEFAULT_MAX_FRAME_GAP_MS;
  const requiredCapturePoints =
    config.requiredCapturePoints ?? REQUIRED_CAPTURE_POINTS;

  if (!Number.isFinite(maxPeakCssPx) || maxPeakCssPx < 0) {
    throw new RangeError("maxPeakCssPx must be a finite non-negative number.");
  }
  if (!Number.isInteger(minFrameSamples) || minFrameSamples < 1) {
    throw new RangeError("minFrameSamples must be a positive integer.");
  }
  if (!Number.isFinite(maxFrameGapMs) || maxFrameGapMs <= 0) {
    throw new RangeError("maxFrameGapMs must be a finite positive number.");
  }

  const reasons: MotionFailureReason[] = [];

  if (trace.interrupted) {
    reasons.push({
      code: "TRACE_INTERRUPTED",
      message: trace.missingReason ?? "Motion sampling trace was interrupted.",
    });
  }

  if (trace.timedOut) {
    reasons.push({
      code: "TRACE_TIMED_OUT",
      message:
        trace.missingReason ??
        "Motion scenario timed out before completion signal resolved.",
    });
  }

  const presentSet = new Set<CapturePoint>();
  let frameSampleCount = 0;
  let prevRendered: {
    readonly sample: MotionFrameSample;
    readonly sampleIndex: number;
  } | null = null;
  for (let sampleIndex = 0; sampleIndex < trace.samples.length; sampleIndex++) {
    const sample = trace.samples[sampleIndex];
    if (sample === undefined) {
      continue;
    }
    presentSet.add(sample.capturePoint);
    if (sample.capturePoint === "per-rendered-frame") {
      frameSampleCount += 1;
    }
    const isRenderedFrame =
      sample.capturePoint === "first-paint" ||
      sample.capturePoint === "per-rendered-frame";
    if (isRenderedFrame) {
      if (prevRendered !== null) {
        const frameDelta = sample.frameIndex - prevRendered.sample.frameIndex;
        if (!Number.isFinite(frameDelta)) {
          reasons.push({
            code: "NON_FINITE_MEASUREMENT",
            capturePoint: sample.capturePoint,
            sampleIndex,
            frameIndex: sample.frameIndex,
            message: `Non-finite frameIndex transition at sample ${sampleIndex}.`,
          });
        } else if (frameDelta > 1) {
          reasons.push({
            code: "MISSING_FRAME",
            capturePoint: sample.capturePoint,
            sampleIndex,
            frameIndex: sample.frameIndex,
            observed: frameDelta,
            limit: 1,
            message: `Rendered frameIndex jumped from ${prevRendered.sample.frameIndex} to ${sample.frameIndex} (delta ${frameDelta} > 1).`,
          });
        }
        const timestampDeltaMs =
          sample.timestampMs - prevRendered.sample.timestampMs;
        if (!Number.isFinite(timestampDeltaMs)) {
          reasons.push({
            code: "NON_FINITE_MEASUREMENT",
            capturePoint: sample.capturePoint,
            sampleIndex,
            frameIndex: sample.frameIndex,
            message: `Non-finite timestamp transition at sample ${sampleIndex}.`,
          });
        } else if (timestampDeltaMs > maxFrameGapMs) {
          reasons.push({
            code: "MISSING_FRAME",
            capturePoint: sample.capturePoint,
            sampleIndex,
            frameIndex: sample.frameIndex,
            observed: timestampDeltaMs,
            limit: maxFrameGapMs,
            message: `Rendered frame timestamp gap ${timestampDeltaMs.toFixed(1)} ms (frames ${prevRendered.sample.frameIndex} -> ${sample.frameIndex}) exceeded limit ${maxFrameGapMs} ms.`,
          });
        }
      }
      prevRendered = { sample, sampleIndex };
    }
  }

  const presentCapturePoints = [...presentSet];
  const missingCapturePoints = requiredCapturePoints.filter(
    (point) => !presentSet.has(point),
  );
  for (const missingPoint of missingCapturePoints) {
    reasons.push({
      code: "MISSING_CAPTURE_POINT",
      capturePoint: missingPoint,
      message: `Required capture point "${missingPoint}" is missing.`,
    });
  }

  if (frameSampleCount < minFrameSamples) {
    reasons.push({
      code: "INSUFFICIENT_FRAME_SAMPLES",
      observed: frameSampleCount,
      limit: minFrameSamples,
      message: `Continuous per-rendered-frame count ${frameSampleCount} is below required minimum ${minFrameSamples}.`,
    });
  }

  if (config.anchors.length === 0) {
    reasons.push({
      code: "MISSING_ANCHOR_MEASUREMENT",
      message: "No anchors were configured for motion evaluation.",
    });
  }

  const baselineIndex = trace.samples.findIndex(
    (sample) => sample.capturePoint === "pre-click",
  );
  const baselineSample =
    baselineIndex >= 0 ? trace.samples[baselineIndex] : undefined;

  if (baselineSample === undefined) {
    reasons.push({
      code: "MISSING_BASELINE",
      capturePoint: "pre-click",
      message: 'Baseline sample with capture point "pre-click" is missing.',
    });
  }

  const finalSample =
    findLastSampleWithCapturePoint(trace.samples, "settled") ??
    trace.samples[trace.samples.length - 1];

  const anchorSummaries: Record<string, AnchorDisplacementSummary> = {};
  let globalPeakDeltaCssPx = 0;
  let globalFinalDeltaCssPx = 0;

  for (const anchorId of config.anchors) {
    const allowedSet = new Set<AnchorAxis>(
      config.allowedReflowAxes?.[anchorId] ?? [],
    );
    const missingSampleIndices: number[] = [];

    const baselineRect =
      baselineSample !== undefined
        ? (baselineSample.anchors[anchorId] ?? null)
        : null;

    if (baselineSample !== undefined && baselineRect === null) {
      reasons.push({
        code: "MISSING_BASELINE",
        anchorId,
        capturePoint: "pre-click",
        sampleIndex: baselineIndex,
        frameIndex: baselineSample.frameIndex,
        message: `Baseline measurement missing for anchor "${anchorId}".`,
      });
    } else if (baselineRect !== null && !isFiniteRect(baselineRect)) {
      reasons.push({
        code: "NON_FINITE_MEASUREMENT",
        anchorId,
        capturePoint: "pre-click",
        sampleIndex: baselineIndex,
        frameIndex: baselineSample?.frameIndex,
        message: `Baseline measurement contains non-finite coordinate for anchor "${anchorId}".`,
      });
    }

    const usableBaseline =
      baselineRect !== null && isFiniteRect(baselineRect) ? baselineRect : null;

    for (
      let sampleIndex = 0;
      sampleIndex < trace.samples.length;
      sampleIndex++
    ) {
      const sample = trace.samples[sampleIndex];
      if (sample === undefined) {
        continue;
      }
      const rect = sample.anchors[anchorId] ?? null;
      if (rect === null) {
        missingSampleIndices.push(sampleIndex);
        if (sampleIndex !== baselineIndex) {
          reasons.push({
            code: "MISSING_ANCHOR_MEASUREMENT",
            anchorId,
            capturePoint: sample.capturePoint,
            sampleIndex,
            frameIndex: sample.frameIndex,
            message: `Missing measurement for anchor "${anchorId}" at sample ${sampleIndex} (frame ${sample.frameIndex}, ${sample.capturePoint}).`,
          });
        }
      } else if (!isFiniteRect(rect)) {
        missingSampleIndices.push(sampleIndex);
        if (sampleIndex !== baselineIndex) {
          reasons.push({
            code: "NON_FINITE_MEASUREMENT",
            anchorId,
            capturePoint: sample.capturePoint,
            sampleIndex,
            frameIndex: sample.frameIndex,
            message: `Non-finite measurement for anchor "${anchorId}" at sample ${sampleIndex} (frame ${sample.frameIndex}, ${sample.capturePoint}).`,
          });
        }
      }
    }

    if (usableBaseline === null) {
      anchorSummaries[anchorId] = {
        anchorId,
        baseline: null,
        peakDeltaCssPx: 0,
        peakAxis: null,
        finalDeltaCssPx: 0,
        peakFrameIndex: null,
        peakSampleIndex: null,
        peakNeighbors: [],
        axes: null,
        exceededStationaryAxis: false,
        missingSampleIndices,
      };
      continue;
    }

    const finalRectCandidate =
      finalSample !== undefined
        ? (finalSample.anchors[anchorId] ?? null)
        : null;
    const usableFinal =
      finalRectCandidate !== null && isFiniteRect(finalRectCandidate)
        ? finalRectCandidate
        : null;

    const axisEntries = {} as Record<AnchorAxis, AxisDisplacement>;
    const hasStationaryAxis = ANCHOR_AXES.some((axis) => !allowedSet.has(axis));

    let anchorPeakDelta = -1;
    let anchorPeakAxis: AnchorAxis | null = null;
    let anchorPeakFrameIndex: number | null = null;
    let anchorPeakSampleIndex: number | null = null;
    let anchorFinalDelta = 0;
    let exceededStationaryAxis = false;

    for (const axis of ANCHOR_AXES) {
      const stationary = !allowedSet.has(axis);
      const baselineValue = usableBaseline[axis];
      let peakValue = baselineValue;
      let peakDeltaCssPx = 0;
      let peakFrameIndex = baselineSample?.frameIndex ?? 0;
      let peakSampleIndex = baselineIndex >= 0 ? baselineIndex : 0;

      for (
        let sampleIndex = 0;
        sampleIndex < trace.samples.length;
        sampleIndex++
      ) {
        const sample = trace.samples[sampleIndex];
        if (sample === undefined) {
          continue;
        }
        const rect = sample.anchors[anchorId] ?? null;
        if (rect === null || !isFiniteRect(rect)) {
          continue;
        }
        const value = rect[axis];
        const delta = Math.abs(value - baselineValue);
        if (delta > peakDeltaCssPx) {
          peakDeltaCssPx = delta;
          peakValue = value;
          peakFrameIndex = sample.frameIndex;
          peakSampleIndex = sampleIndex;
        }
      }

      const finalValue =
        usableFinal !== null ? usableFinal[axis] : baselineValue;
      const finalDeltaCssPx =
        usableFinal !== null ? Math.abs(finalValue - baselineValue) : 0;
      const exceeded = stationary && peakDeltaCssPx > maxPeakCssPx;

      if (exceeded) {
        exceededStationaryAxis = true;
        reasons.push({
          code: "STATIONARY_AXIS_EXCEEDED",
          anchorId,
          axis,
          sampleIndex: peakSampleIndex,
          frameIndex: peakFrameIndex,
          observed: peakDeltaCssPx,
          limit: maxPeakCssPx,
          message: `Stationary axis "${axis}" on anchor "${anchorId}" peaked at ${peakDeltaCssPx} CSS px (frame ${peakFrameIndex}), exceeding limit ${maxPeakCssPx} CSS px (final delta ${finalDeltaCssPx} CSS px).`,
        });
      }

      axisEntries[axis] = {
        axis,
        stationary,
        baselineValue,
        peakValue,
        peakDeltaCssPx,
        finalValue,
        finalDeltaCssPx,
        peakFrameIndex,
        peakSampleIndex,
        exceeded,
      };

      const countsForSummary = hasStationaryAxis ? stationary : true;
      if (countsForSummary && peakDeltaCssPx > anchorPeakDelta) {
        anchorPeakDelta = peakDeltaCssPx;
        anchorPeakAxis = axis;
        anchorPeakFrameIndex = peakFrameIndex;
        anchorPeakSampleIndex = peakSampleIndex;
      }
      if (countsForSummary && finalDeltaCssPx > anchorFinalDelta) {
        anchorFinalDelta = finalDeltaCssPx;
      }
    }

    const normalizedPeakDelta = anchorPeakDelta >= 0 ? anchorPeakDelta : 0;
    if (hasStationaryAxis) {
      globalPeakDeltaCssPx = Math.max(
        globalPeakDeltaCssPx,
        normalizedPeakDelta,
      );
      globalFinalDeltaCssPx = Math.max(globalFinalDeltaCssPx, anchorFinalDelta);
    }

    anchorSummaries[anchorId] = {
      anchorId,
      baseline: usableBaseline,
      peakDeltaCssPx: normalizedPeakDelta,
      peakAxis: anchorPeakAxis,
      finalDeltaCssPx: anchorFinalDelta,
      peakFrameIndex: anchorPeakFrameIndex,
      peakSampleIndex: anchorPeakSampleIndex,
      peakNeighbors: collectPeakNeighbors(trace.samples, anchorPeakSampleIndex),
      axes: axisEntries,
      exceededStationaryAxis,
      missingSampleIndices,
    };
  }

  return {
    scenarioId: config.scenarioId,
    verdict: reasons.length === 0 ? "Pass" : "Fail",
    maxPeakCssPx,
    minFrameSamples,
    maxFrameGapMs,
    frameSampleCount,
    totalSampleCount: trace.samples.length,
    presentCapturePoints,
    missingCapturePoints,
    interrupted: trace.interrupted,
    timedOut: trace.timedOut,
    anchors: anchorSummaries,
    globalPeakDeltaCssPx,
    globalFinalDeltaCssPx,
    reasons,
  };
}
