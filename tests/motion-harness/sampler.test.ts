import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_MAX_PEAK_CSS_PX,
  REQUIRED_CAPTURE_POINTS,
  evaluateMotionTrace,
  type AnchorRect,
  type CapturePoint,
  type MotionFrameSample,
  type MotionScenarioConfig,
  type MotionTrace,
} from "./sampler.js";

const BASE_HEADER: AnchorRect = { x: 0, y: 0, width: 1440, height: 56 };
const BASE_BODY: AnchorRect = { x: 380, y: 328, width: 680, height: 1200 };

function makeSample(
  frameIndex: number,
  capturePoint: CapturePoint,
  overrides?: {
    readonly header?: AnchorRect | null;
    readonly body?: AnchorRect | null;
  },
): MotionFrameSample {
  return {
    frameIndex,
    timestampMs: frameIndex * 16.6,
    capturePoint,
    anchors: {
      header: overrides?.header === undefined ? BASE_HEADER : overrides.header,
      body: overrides?.body === undefined ? BASE_BODY : overrides.body,
    },
  };
}

function makeStableTrace(scenarioId = "stable-case"): MotionTrace {
  return {
    scenarioId,
    interrupted: false,
    timedOut: false,
    samples: [
      makeSample(0, "pre-click"),
      makeSample(1, "press"),
      makeSample(2, "first-paint"),
      makeSample(3, "per-rendered-frame", {
        body: { ...BASE_BODY, y: BASE_BODY.y + 0.5 },
      }),
      makeSample(4, "per-rendered-frame", {
        body: { ...BASE_BODY, y: BASE_BODY.y - 0.25 },
      }),
      makeSample(5, "per-rendered-frame"),
      makeSample(6, "async-completion"),
      makeSample(7, "settled"),
    ],
  };
}

const DEFAULT_CONFIG: MotionScenarioConfig = {
  scenarioId: "stable-case",
  anchors: ["header", "body"],
};

describe("motion sampler expectations alignment", () => {
  test("REQUIRED_CAPTURE_POINTS and default peak limit match d38-d39-plans.json", () => {
    const raw = readFileSync(
      resolve("tests/expectations/d38-d39-plans.json"),
      "utf8",
    );
    const parsed = JSON.parse(raw) as {
      d38VisualAndMotion: {
        stationaryAxisMaxPeakCssPx: number;
        motionSampling: { capturePoints: string[] };
      };
    };
    expect(REQUIRED_CAPTURE_POINTS).toEqual(
      parsed.d38VisualAndMotion.motionSampling.capturePoints,
    );
    expect(DEFAULT_MAX_PEAK_CSS_PX).toBe(
      parsed.d38VisualAndMotion.stationaryAxisMaxPeakCssPx,
    );
  });
});

describe("evaluateMotionTrace", () => {
  test("passes when all stationary axes remain within 1 CSS px across all required points", () => {
    const result = evaluateMotionTrace(makeStableTrace(), DEFAULT_CONFIG);
    expect(result.verdict).toBe("Pass");
    expect(result.reasons).toEqual([]);
    expect(result.missingCapturePoints).toEqual([]);
    expect(result.frameSampleCount).toBe(3);
    expect(result.globalPeakDeltaCssPx).toBe(0.5);
    expect(result.globalFinalDeltaCssPx).toBe(0);
    expect(result.anchors["body"]?.peakDeltaCssPx).toBe(0.5);
    expect(result.anchors["body"]?.peakFrameIndex).toBe(3);
    expect(
      result.anchors["body"]?.peakNeighbors.map((s) => s.frameIndex),
    ).toEqual([2, 3, 4]);
  });

  test("fails transient 24 CSS px Y-axis jump and return with peak frame and neighbors preserved", () => {
    const trace: MotionTrace = {
      scenarioId: "jump-24-and-return",
      interrupted: false,
      timedOut: false,
      samples: [
        makeSample(0, "pre-click"),
        makeSample(1, "press"),
        makeSample(2, "first-paint"),
        makeSample(3, "per-rendered-frame"),
        makeSample(4, "per-rendered-frame", {
          body: { ...BASE_BODY, y: BASE_BODY.y + 24 },
        }),
        makeSample(5, "per-rendered-frame"),
        makeSample(6, "async-completion"),
        makeSample(7, "settled"),
      ],
    };

    const result = evaluateMotionTrace(trace, {
      ...DEFAULT_CONFIG,
      scenarioId: "jump-24-and-return",
    });

    expect(result.verdict).toBe("Fail");
    const body = result.anchors["body"];
    expect(body).toBeDefined();
    expect(body?.exceededStationaryAxis).toBe(true);
    expect(body?.peakAxis).toBe("y");
    expect(body?.peakDeltaCssPx).toBe(24);
    expect(body?.finalDeltaCssPx).toBe(0);
    expect(body?.axes?.y.peakDeltaCssPx).toBe(24);
    expect(body?.axes?.y.finalDeltaCssPx).toBe(0);
    expect(body?.peakFrameIndex).toBe(4);
    expect(body?.peakNeighbors.map((s) => s.frameIndex)).toEqual([3, 4, 5]);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "STATIONARY_AXIS_EXCEEDED",
          anchorId: "body",
          axis: "y",
          frameIndex: 4,
          observed: 24,
          limit: 1,
        }),
      ]),
    );
  });

  test("clips peakNeighbors cleanly when peak occurs on the last sample", () => {
    const trace: MotionTrace = {
      scenarioId: "peak-at-end",
      interrupted: false,
      timedOut: false,
      samples: [
        makeSample(0, "pre-click"),
        makeSample(1, "press"),
        makeSample(2, "first-paint"),
        makeSample(3, "per-rendered-frame"),
        makeSample(4, "per-rendered-frame"),
        makeSample(5, "per-rendered-frame"),
        makeSample(6, "async-completion"),
        makeSample(7, "settled", {
          body: { ...BASE_BODY, y: BASE_BODY.y + 8 },
        }),
      ],
    };
    const result = evaluateMotionTrace(trace, DEFAULT_CONFIG);
    expect(result.verdict).toBe("Fail");
    expect(
      result.anchors["body"]?.peakNeighbors.map((s) => s.frameIndex),
    ).toEqual([6, 7]);
  });

  test("fails when a required capture point such as first-paint or async-completion is missing", () => {
    const withoutFirstPaint: MotionTrace = {
      ...makeStableTrace(),
      samples: makeStableTrace().samples.filter(
        (s) => s.capturePoint !== "first-paint",
      ),
    };
    const firstPaintResult = evaluateMotionTrace(
      withoutFirstPaint,
      DEFAULT_CONFIG,
    );
    expect(firstPaintResult.verdict).toBe("Fail");
    expect(firstPaintResult.missingCapturePoints).toEqual(["first-paint"]);
    expect(firstPaintResult.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_CAPTURE_POINT",
          capturePoint: "first-paint",
        }),
      ]),
    );

    const withoutAsync: MotionTrace = {
      ...makeStableTrace(),
      samples: makeStableTrace().samples.filter(
        (s) => s.capturePoint !== "async-completion",
      ),
    };
    const asyncResult = evaluateMotionTrace(withoutAsync, DEFAULT_CONFIG);
    expect(asyncResult.verdict).toBe("Fail");
    expect(asyncResult.missingCapturePoints).toEqual(["async-completion"]);
    expect(asyncResult.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_CAPTURE_POINT",
          capturePoint: "async-completion",
        }),
      ]),
    );
  });

  test("fails when continuous frame samples are fewer than minFrameSamples", () => {
    const trace: MotionTrace = {
      scenarioId: "too-few-frames",
      interrupted: false,
      timedOut: false,
      samples: [
        makeSample(0, "pre-click"),
        makeSample(1, "press"),
        makeSample(2, "first-paint"),
        makeSample(3, "per-rendered-frame"),
        makeSample(4, "per-rendered-frame"),
        makeSample(5, "async-completion"),
        makeSample(6, "settled"),
      ],
    };
    const result = evaluateMotionTrace(trace, DEFAULT_CONFIG);
    expect(result.verdict).toBe("Fail");
    expect(result.frameSampleCount).toBe(2);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "INSUFFICIENT_FRAME_SAMPLES",
          observed: 2,
          limit: 3,
        }),
      ]),
    );
  });

  test("fails when trace is interrupted", () => {
    const trace: MotionTrace = {
      ...makeStableTrace("interrupted"),
      interrupted: true,
      missingReason: "rAF dropped during navigation",
    };
    const result = evaluateMotionTrace(trace, DEFAULT_CONFIG);
    expect(result.verdict).toBe("Fail");
    expect(result.interrupted).toBe(true);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "TRACE_INTERRUPTED" }),
      ]),
    );
  });

  test("fails when trace timed out", () => {
    const trace: MotionTrace = {
      ...makeStableTrace("timed-out"),
      timedOut: true,
      missingReason: "Async completion exceeded 500ms",
    };
    const result = evaluateMotionTrace(trace, DEFAULT_CONFIG);
    expect(result.verdict).toBe("Fail");
    expect(result.timedOut).toBe(true);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "TRACE_TIMED_OUT" }),
      ]),
    );
  });

  test("enforces exact 1.0 CSS px boundary: 1.0 passes and 1.01 fails", () => {
    const exactBoundary: MotionTrace = {
      ...makeStableTrace("exact-1px"),
      samples: makeStableTrace("exact-1px").samples.map((sample) =>
        sample.frameIndex === 4
          ? makeSample(4, "per-rendered-frame", {
              body: { ...BASE_BODY, y: BASE_BODY.y + 1.0 },
            })
          : sample,
      ),
    };
    const passResult = evaluateMotionTrace(exactBoundary, DEFAULT_CONFIG);
    expect(passResult.verdict).toBe("Pass");
    expect(passResult.anchors["body"]?.peakDeltaCssPx).toBe(1.0);

    const overBoundary: MotionTrace = {
      ...makeStableTrace("over-1px"),
      samples: makeStableTrace("over-1px").samples.map((sample) =>
        sample.frameIndex === 4
          ? makeSample(4, "per-rendered-frame", {
              body: { ...BASE_BODY, y: BASE_BODY.y + 1.01 },
            })
          : sample,
      ),
    };
    const failResult = evaluateMotionTrace(overBoundary, DEFAULT_CONFIG);
    expect(failResult.verdict).toBe("Fail");
    expect(failResult.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "STATIONARY_AXIS_EXCEEDED",
          anchorId: "body",
          axis: "y",
          limit: 1,
        }),
      ]),
    );
  });

  test("fails when pre-click baseline or an anchor measurement in any frame is missing", () => {
    const missingBaseline: MotionTrace = {
      ...makeStableTrace(),
      samples: makeStableTrace().samples.filter(
        (s) => s.capturePoint !== "pre-click",
      ),
    };
    const missingBaselineRes = evaluateMotionTrace(
      missingBaseline,
      DEFAULT_CONFIG,
    );
    expect(missingBaselineRes.verdict).toBe("Fail");
    expect(missingBaselineRes.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "MISSING_BASELINE" }),
      ]),
    );

    const missingAnchorInFrame: MotionTrace = {
      ...makeStableTrace(),
      samples: makeStableTrace().samples.map((sample) =>
        sample.frameIndex === 4
          ? makeSample(4, "per-rendered-frame", { body: null })
          : sample,
      ),
    };
    const missingAnchorRes = evaluateMotionTrace(
      missingAnchorInFrame,
      DEFAULT_CONFIG,
    );
    expect(missingAnchorRes.verdict).toBe("Fail");
    expect(missingAnchorRes.anchors["body"]?.missingSampleIndices).toEqual([4]);
    expect(missingAnchorRes.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_ANCHOR_MEASUREMENT",
          anchorId: "body",
          frameIndex: 4,
        }),
      ]),
    );
  });

  test("fails non-finite coordinate measurements", () => {
    const trace: MotionTrace = {
      ...makeStableTrace(),
      samples: makeStableTrace().samples.map((sample) =>
        sample.frameIndex === 3
          ? makeSample(3, "per-rendered-frame", {
              body: { ...BASE_BODY, y: Number.NaN },
            })
          : sample,
      ),
    };
    const result = evaluateMotionTrace(trace, DEFAULT_CONFIG);
    expect(result.verdict).toBe("Fail");
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "NON_FINITE_MEASUREMENT",
          anchorId: "body",
          frameIndex: 3,
        }),
      ]),
    );
  });

  test("respects per-anchor allowedReflowAxes while still policing stationary axes", () => {
    const trace: MotionTrace = {
      ...makeStableTrace("reflow-allowed"),
      samples: makeStableTrace("reflow-allowed").samples.map((sample) =>
        sample.frameIndex === 4
          ? makeSample(4, "per-rendered-frame", {
              body: { ...BASE_BODY, width: BASE_BODY.width + 40 },
            })
          : sample,
      ),
    };
    const reflowPass = evaluateMotionTrace(trace, {
      ...DEFAULT_CONFIG,
      allowedReflowAxes: { body: ["width", "height"] },
    });
    expect(reflowPass.verdict).toBe("Pass");
    expect(reflowPass.anchors["body"]?.axes?.width.peakDeltaCssPx).toBe(40);
    expect(reflowPass.anchors["body"]?.axes?.width.stationary).toBe(false);

    const reflowFailOnStationaryY = evaluateMotionTrace(
      {
        ...trace,
        samples: trace.samples.map((sample) =>
          sample.frameIndex === 4
            ? makeSample(4, "per-rendered-frame", {
                body: {
                  ...BASE_BODY,
                  width: BASE_BODY.width + 40,
                  y: BASE_BODY.y + 5,
                },
              })
            : sample,
        ),
      },
      {
        ...DEFAULT_CONFIG,
        allowedReflowAxes: { body: ["width", "height"] },
      },
    );
    expect(reflowFailOnStationaryY.verdict).toBe("Fail");
    expect(reflowFailOnStationaryY.anchors["body"]?.peakAxis).toBe("y");
    expect(reflowFailOnStationaryY.anchors["body"]?.peakDeltaCssPx).toBe(5);
  });

  test("fails when frameIndex jumps across rendered frames even with interrupted=false", () => {
    const trace: MotionTrace = {
      scenarioId: "frame-index-gap",
      interrupted: false,
      timedOut: false,
      samples: [
        makeSample(0, "pre-click"),
        makeSample(1, "press"),
        makeSample(2, "first-paint"),
        { ...makeSample(10, "per-rendered-frame"), timestampMs: 166.2 },
        { ...makeSample(11, "per-rendered-frame"), timestampMs: 182.8 },
        { ...makeSample(12, "per-rendered-frame"), timestampMs: 199.4 },
        { ...makeSample(12, "async-completion"), timestampMs: 205 },
        { ...makeSample(12, "settled"), timestampMs: 320 },
      ],
    };

    const result = evaluateMotionTrace(trace, {
      ...DEFAULT_CONFIG,
      scenarioId: "frame-index-gap",
    });

    expect(result.verdict).toBe("Fail");
    expect(result.interrupted).toBe(false);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_FRAME",
          frameIndex: 10,
          observed: 8,
          limit: 1,
        }),
      ]),
    );
  });

  test("fails when continuous frameIndex has a 120 ms timestamp gap even with interrupted=false", () => {
    const trace: MotionTrace = {
      scenarioId: "timestamp-gap-120ms",
      interrupted: false,
      timedOut: false,
      samples: [
        makeSample(0, "pre-click"),
        makeSample(1, "press"),
        { ...makeSample(2, "first-paint"), timestampMs: 33.2 },
        { ...makeSample(3, "per-rendered-frame"), timestampMs: 153.2 },
        { ...makeSample(4, "per-rendered-frame"), timestampMs: 169.8 },
        { ...makeSample(5, "per-rendered-frame"), timestampMs: 186.4 },
        { ...makeSample(5, "async-completion"), timestampMs: 190 },
        { ...makeSample(5, "settled"), timestampMs: 310 },
      ],
    };

    const result = evaluateMotionTrace(trace, {
      ...DEFAULT_CONFIG,
      scenarioId: "timestamp-gap-120ms",
    });

    expect(result.verdict).toBe("Fail");
    expect(result.interrupted).toBe(false);
    expect(result.maxFrameGapMs).toBe(50);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MISSING_FRAME",
          frameIndex: 3,
          limit: 50,
        }),
      ]),
    );
    const gapReason = result.reasons.find(
      (r) => r.code === "MISSING_FRAME" && r.frameIndex === 3 && r.limit === 50,
    );
    expect(gapReason?.observed).toBeCloseTo(120, 5);
  });
});
