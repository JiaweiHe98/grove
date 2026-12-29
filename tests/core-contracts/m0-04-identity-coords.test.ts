import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  GROVE_ERROR_CODES,
  GroveError,
  TEXT_VERSION,
  assertEntityId,
  codePointRangeToUtf16Range,
  computeAssetDigest,
  computeBuildId,
  computeContentVersion,
  computeHighlightSegments,
  computeMetaVersion,
  computeResourceVersion,
  computeScopeId,
  countCodePoints,
  createWholeBlockAnchor,
  deriveArticleCategoryPath,
  deriveArticleRoute,
  evaluateChangeEffects,
  extractBlockTextMap,
  isValidEntityId,
  joinCanonicalBlocks,
  manualReattachAnchor,
  mapCodePointToNodeOffset,
  mapNodeOffsetToCodePoint,
  normalizeCodeText,
  normalizeInlineProse,
  normalizeProseWithHardBreaks,
  relocateSelectionAnchor,
  sha256Hex,
  sha256Prefixed,
  sliceByCodePoints,
  utf16RangeToCodePointRange,
  validateAnchor,
  validateArticlePaths,
  validateHighlightColor,
  validateRelativePosixPath,
  type ArticleType,
  type BlockKind,
  type CoordinateNode,
} from "../../core/index.js";

interface Expectations {
  readonly entityIdRules: {
    readonly validSamples: readonly string[];
    readonly invalidSamples: readonly { readonly value: string }[];
  };
  readonly pathAndDirectoryRules: {
    readonly validCases: readonly {
      readonly id: string;
      readonly path: string;
      readonly type: ArticleType;
      readonly route: string;
      readonly categoryPath: string;
    }[];
    readonly invalidCases: readonly {
      readonly id: string;
      readonly path?: string;
      readonly paths?: readonly string[];
      readonly type?: ArticleType;
      readonly parentType?: ArticleType;
      readonly symlinkTarget?: string;
    }[];
  };
  readonly versionInvariance: readonly {
    readonly id: string;
    readonly expected: Readonly<Record<string, boolean>>;
  }[];
  readonly unicodeCoordinates: {
    readonly textVersion: string;
    readonly samples: readonly {
      readonly id: string;
      readonly text?: string;
      readonly totalCodePoints?: number;
      readonly totalUtf16Units?: number;
      readonly targets?: readonly {
        readonly substring: string;
        readonly codePointRange: readonly [number, number];
        readonly utf16Range: readonly [number, number];
      }[];
      readonly nfdText?: string;
      readonly nfdCodePoints?: number;
      readonly nfdAccentRange?: readonly [number, number];
      readonly nfcText?: string;
      readonly nfcCodePoints?: number;
      readonly nfcAccentRange?: readonly [number, number];
      readonly excludedElements?: readonly string[];
      readonly blockKinds?: readonly BlockKind[];
    }[];
    readonly invalidControls: readonly {
      readonly id: string;
      readonly text: string;
      readonly codePointRange?: readonly [number, number];
      readonly utf16Range?: readonly [number, number];
      readonly selected?: string;
      readonly expectedAttachmentState?: string;
    }[];
  };
}

const f01f02 = JSON.parse(
  readFileSync("tests/expectations/f01-f02-content-and-identity.json", "utf8"),
) as Expectations;

const manifest = JSON.parse(
  readFileSync("tests/fixtures/manifests/libraries-manifest.json", "utf8"),
) as {
  readonly files: readonly {
    readonly relativePath: string;
    readonly sha256: string;
  }[];
};

function nodeSha256(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

describe("M0-04 core contracts cross-checked against Node and frozen expectations", () => {
  test("pure-TS SHA-256 matches node:crypto across padding boundaries and lib-alpha bytes", () => {
    for (const len of [0, 1, 2, 55, 56, 63, 64, 65, 119, 120, 128, 1024]) {
      const payload = "a".repeat(len);
      expect(sha256Hex(payload)).toBe(nodeSha256(payload));
    }

    const unicodeSamples = [
      "甲😀乙",
      "e\u0301cole",
      "école",
      "条件概率 Bayes probabilité conditionnelle",
      "\uD800lone\uDC00",
    ];
    for (const sample of unicodeSamples) {
      expect(sha256Hex(sample)).toBe(nodeSha256(Buffer.from(sample, "utf8")));
    }

    const binary = Uint8Array.from(
      Array.from({ length: 300 }, (_, i) => (i * 37) % 256),
    );
    expect(sha256Hex(binary)).toBe(nodeSha256(binary));

    for (const entry of manifest.files.filter((f) =>
      f.relativePath.startsWith("libraries/lib-alpha/"),
    )) {
      const bytes = readFileSync("tests/fixtures/" + entry.relativePath);
      expect(sha256Prefixed(bytes)).toBe(entry.sha256);
    }
  });

  test("enforces all frozen entityIdRules without rewriting", () => {
    for (const id of f01f02.entityIdRules.validSamples) {
      expect(isValidEntityId(id)).toBe(true);
      expect(assertEntityId(id)).toBe(id);
    }
    for (const sample of f01f02.entityIdRules.invalidSamples) {
      expect(isValidEntityId(sample.value)).toBe(false);
      expect(() => assertEntityId(sample.value)).toThrow(GroveError);
    }
  });

  test("enforces all frozen pathAndDirectoryRules", () => {
    for (const valid of f01f02.pathAndDirectoryRules.validCases) {
      expect(validateRelativePosixPath(valid.path)).toBe(valid.path);
      expect(deriveArticleCategoryPath(valid.path, valid.type)).toBe(
        valid.categoryPath,
      );
      const id = valid.route.split("/")[2]!;
      const kind = valid.type === "index" ? "category" : "article";
      expect(deriveArticleRoute(id, kind)).toBe(valid.route);
    }

    for (const invalid of f01f02.pathAndDirectoryRules.invalidCases) {
      if (invalid.id === "external-symlink") {
        expect(() => validateRelativePosixPath(invalid.symlinkTarget!)).toThrow(
          GroveError,
        );
      } else if (invalid.id === "path-escape") {
        expect(() => validateRelativePosixPath(invalid.path!)).toThrow(
          GroveError,
        );
      } else if (invalid.id === "case-collision") {
        const issues = validateArticlePaths(
          invalid.paths!.map((p) => ({ path: p, type: "concept" })),
        );
        expect(issues.some((i) => i.kind === "case-collision")).toBe(true);
      } else if (invalid.id === "dir-article-index-type") {
        const issues = validateArticlePaths([
          {
            path: invalid.path!,
            type: invalid.type!,
            isMediaDirectoryArticle: true,
          },
        ]);
        expect(issues.some((i) => i.kind === "dir-article-index-type")).toBe(
          true,
        );
      } else if (invalid.id === "dir-and-file-collision") {
        const issues = validateArticlePaths(
          invalid.paths!.map((p) => ({ path: p, type: "tutorial" })),
        );
        expect(issues.some((i) => i.kind === "file-vs-dir-collision")).toBe(
          true,
        );
      } else if (invalid.id === "nested-child-in-dir-article") {
        const issues = validateArticlePaths([
          { path: invalid.paths![0]!, type: invalid.parentType! },
          { path: invalid.paths![1]!, type: "concept" },
        ]);
        expect(
          issues.some((i) => i.kind === "nested-child-in-dir-article"),
        ).toBe(true);
      }
    }
  });

  test("matches all 4 frozen versionInvariance scenarios using lib-alpha slit.svg", () => {
    const slitBytes = readFileSync(
      "tests/fixtures/libraries/lib-alpha/content/optics/assets/slit.svg",
    );
    const identities = JSON.parse(
      readFileSync(
        "tests/fixtures/libraries/lib-alpha/records/identities.json",
        "utf8",
      ),
    ) as {
      readonly assets: readonly {
        readonly assetId: string;
        readonly digest: string;
      }[];
    };
    const slitRecord = identities.assets.find(
      (a) => a.assetId === "asset-slit",
    )!;
    expect(computeAssetDigest(slitBytes)).toBe(slitRecord.digest);

    const baseContent = {
      title: "Aperture [f-stop] guide",
      headings: [{ level: 2, text: "Light path", anchor: "light-path" }],
      body: "Moving from f/4 to f/2.8 [approx.] doubles opening area and admits more light.",
      footnotes: [
        {
          id: "1",
          text: "First minimum condition in far-field single-slit diffraction.",
        },
      ],
      codeBlocks: [
        {
          language: "ts",
          code: "function area(r: number): number {\n  return Math.PI * r * r;\n}",
        },
      ],
      mathBlocks: [{ display: true, tex: "a \\sin\\theta = \\lambda" }],
      resolvedLinkTargetIds: ["kb-exposure-quick"],
      resolvedAssetIds: ["asset-slit"],
    };
    const baseMeta = {
      summary:
        "Compare light transmission and diffraction across aperture stops.",
      tags: ["Photography", "Optics"],
      aliases: ["f-stop", "光圈"],
      relations: [
        {
          kind: "related",
          target: "kb-depth-en",
          reason: "Aperture size directly governs depth of field.",
        },
      ],
      labels: [],
    };
    const scopeId = computeScopeId({
      libraryId: "lib-alpha",
      mode: "full",
      roots: [],
      memberArticleIds: ["kb-aperture"],
    });
    const cv1 = computeContentVersion(baseContent);
    const mv1 = computeMetaVersion(baseMeta);
    const rv1 = computeResourceVersion({ bytes: slitBytes });
    const makeBuildId = (
      cv: string,
      mv: string,
      rv: string,
      cfg: Readonly<Record<string, unknown>>,
    ) =>
      computeBuildId({
        libraryId: "lib-alpha",
        scopeId,
        articleVersions: {
          "kb-aperture": { contentVersion: cv, metaVersion: mv },
        },
        assetVersions: { "asset-slit": rv },
        renderConfig: cfg,
        parserVersion: "1.0.0",
        indexVersion: "1.0.0",
        textVersion: TEXT_VERSION,
      });

    const before = {
      articleId: "kb-aperture",
      route: deriveArticleRoute("kb-aperture", "article"),
      relativePath: "content/optics/aperture.md",
      contentVersion: cv1,
      metaVersion: mv1,
      resourceVersions: { "asset-slit": rv1 },
      buildId: makeBuildId(cv1, mv1, rv1, {
        path: "content/optics/aperture.md",
      }),
    };

    for (const scenario of f01f02.versionInvariance) {
      let after = before;
      if (scenario.id === "move-only") {
        // Equivalent relative link rewrite preserves resolvedLinkTargetIds and contentVersion.
        const movedCv = computeContentVersion({ ...baseContent });
        expect(movedCv).toBe(cv1);
        after = {
          ...before,
          relativePath: "content/imaging/aperture.md",
          contentVersion: movedCv,
          buildId: makeBuildId(movedCv, mv1, rv1, {
            path: "content/imaging/aperture.md",
          }),
        };
      } else if (scenario.id === "catalog-metadata-edit") {
        const mv2 = computeMetaVersion({
          ...baseMeta,
          summary: "Updated searchable summary.",
          tags: ["Optics", "Photography", "Diffraction"],
        });
        after = {
          ...before,
          metaVersion: mv2,
          buildId: makeBuildId(cv1, mv2, rv1, {
            path: "content/optics/aperture.md",
          }),
        };
      } else if (scenario.id === "body-edit") {
        const cv2 = computeContentVersion({
          ...baseContent,
          body: baseContent.body + " Revised sentence.",
        });
        after = {
          ...before,
          contentVersion: cv2,
          buildId: makeBuildId(cv2, mv1, rv1, {
            path: "content/optics/aperture.md",
          }),
        };
      } else if (scenario.id === "same-name-image-replacement") {
        const replacedBytes = Buffer.concat([
          slitBytes,
          Buffer.from("<!-- rev2 -->", "utf8"),
        ]);
        const rv2 = computeResourceVersion({ bytes: replacedBytes });
        after = {
          ...before,
          resourceVersions: { "asset-slit": rv2 },
          buildId: makeBuildId(cv1, mv1, rv2, {
            path: "content/optics/aperture.md",
          }),
        };
      }

      const effects = evaluateChangeEffects(before, after);
      expect(effects.changeKind).toBe(scenario.id);
      for (const [key, expectedValue] of Object.entries(scenario.expected)) {
        expect(
          (effects as unknown as Record<string, unknown>)[key],
          `${scenario.id}.${key}`,
        ).toBe(expectedValue);
      }
    }
  });

  test("verifies all frozen unicodeCoordinates samples, lib-alpha DOF text, and invalidControls", () => {
    expect(TEXT_VERSION).toBe(f01f02.unicodeCoordinates.textVersion);

    const dofZh = readFileSync(
      "tests/fixtures/libraries/lib-alpha/content/optics/depth-of-field-zh.md",
      "utf8",
    );
    expect(dofZh).toContain("甲😀乙");
    expect(dofZh).toContain("e\u0301cole");
    expect(dofZh).toContain("école");

    for (const sample of f01f02.unicodeCoordinates.samples) {
      if (sample.id === "d30-cjk-emoji-cjk") {
        const text = sample.text!;
        expect(countCodePoints(text)).toBe(sample.totalCodePoints);
        expect(text.length).toBe(sample.totalUtf16Units);
        for (const t of sample.targets!) {
          expect(sliceByCodePoints(text, ...t.codePointRange)).toBe(
            t.substring,
          );
          expect(codePointRangeToUtf16Range(text, ...t.codePointRange)).toEqual(
            t.utf16Range,
          );
          expect(utf16RangeToCodePointRange(text, ...t.utf16Range)).toEqual(
            t.codePointRange,
          );
        }
      } else if (sample.id === "d30-combining-nfd-vs-nfc") {
        expect(countCodePoints(sample.nfdText!)).toBe(sample.nfdCodePoints);
        expect(
          sliceByCodePoints(sample.nfdText!, ...sample.nfdAccentRange!),
        ).toBe("e\u0301");
        expect(countCodePoints(sample.nfcText!)).toBe(sample.nfcCodePoints);
        expect(
          sliceByCodePoints(sample.nfcText!, ...sample.nfcAccentRange!),
        ).toBe("é");
      } else if (sample.id === "whitespace-normalization") {
        expect(normalizeInlineProse("a  \t\n b")).toBe("a b");
        expect(normalizeProseWithHardBreaks(["a  b", "c\td"])).toBe("a b\nc d");
        expect(normalizeCodeText("  x\r\n  y\rz")).toBe("  x\n  y\nz");
        expect(joinCanonicalBlocks([{ text: "p1" }, { text: "p2" }])).toBe(
          "p1\np2",
        );
      } else if (sample.id === "data-grove-ignore-exclusions") {
        const children: CoordinateNode[] = sample.excludedElements!.map(
          (role) => ({
            kind: "element",
            tag: "span",
            attrs: { "data-grove-ignore": "", "data-role": role },
            children: [{ kind: "text", value: `[${role}]` }],
          }),
        );
        const textNodeIndex = Math.floor(children.length / 2);
        children.splice(textNodeIndex, 0, { kind: "text", value: "甲😀乙" });
        const root: CoordinateNode = { kind: "element", tag: "div", children };
        const map = extractBlockTextMap(root, "paragraph");
        expect(map.canonicalText).toBe("甲😀乙");
        expect(mapNodeOffsetToCodePoint(root, map, [textNodeIndex], 3)).toBe(2);
        expect(mapCodePointToNodeOffset(map, 2)).toEqual({
          nodePath: [textNodeIndex],
          utf16Offset: 3,
        });
      } else if (sample.id === "indivisible-block-anchors") {
        const cv = sha256Prefixed("doc");
        for (const kind of sample.blockKinds!) {
          const anchor = createWholeBlockAnchor({
            contentVersion: cv,
            blockId: "blk-x",
            blockKind: kind as "display-math" | "figure" | "mermaid-diagram",
          });
          expect(() => validateAnchor(anchor)).not.toThrow();
          expect(() => validateAnchor({ ...anchor, startOffset: 0 })).toThrow(
            GroveError,
          );
        }
      }
    }

    for (const control of f01f02.unicodeCoordinates.invalidControls) {
      if (control.codePointRange) {
        expect(() =>
          codePointRangeToUtf16Range(control.text, ...control.codePointRange!),
        ).toThrow(GroveError);
      } else if (control.utf16Range) {
        try {
          utf16RangeToCodePointRange(control.text, ...control.utf16Range);
          expect.unreachable("Expected SURROGATE_SPLIT error");
        } catch (err) {
          expect(err).toBeInstanceOf(GroveError);
          expect((err as GroveError).code).toBe(
            GROVE_ERROR_CODES.SURROGATE_SPLIT,
          );
        }
      } else if (control.id === "ambiguous-duplicate-selection") {
        const v1 = sha256Prefixed("v1");
        const v2 = sha256Prefixed("v2");
        const anchor = {
          scope: "selection" as const,
          contentVersion: v1,
          textVersion: TEXT_VERSION,
          startBlockId: "blk-1",
          endBlockId: "blk-1",
          startOffset: 0,
          endOffset: control.selected!.length,
          selectedText: control.selected!,
          prefixContext: "",
          suffixContext: "",
        };
        const res = relocateSelectionAnchor(anchor, v2, [
          {
            blockId: "blk-1",
            kind: "paragraph",
            order: 0,
            text: control.text,
          },
        ]);
        expect(res.attachmentState).toBe(control.expectedAttachmentState);
      }
    }

    // Highlight color & overlap & manual reattach smoke
    const cv = sha256Prefixed("hl");
    const sel = {
      scope: "selection" as const,
      contentVersion: cv,
      textVersion: TEXT_VERSION,
      startBlockId: "blk-2",
      endBlockId: "blk-2",
      startOffset: 2,
      endOffset: 10,
      selectedText: "narrower",
    };
    expect(() =>
      validateHighlightColor({
        category: "Bookmark",
        anchor: sel,
        highlightColor: "Blue",
      }),
    ).not.toThrow();
    expect(
      computeHighlightSegments([
        { noteId: "n1", color: "Yellow", startOffset: 2, endOffset: 8 },
        { noteId: "n2", color: "Green", startOffset: 5, endOffset: 10 },
      ]).some((seg) => seg.isOverlap && seg.pattern === "hatched"),
    ).toBe(true);
    const reattached = manualReattachAnchor(
      { initialAnchor: sel, anchor: sel },
      { ...sel, startBlockId: "blk-3", endBlockId: "blk-3" },
    );
    expect(reattached.initialAnchor.startBlockId).toBe("blk-2");
    expect(reattached.anchor.startBlockId).toBe("blk-3");
  });

  test("computeMetaVersion and computeResourceVersion are identical across LC_ALL=cs_CZ.UTF-8 and LC_ALL=C", () => {
    const script = [
      'import { existsSync } from "node:fs";',
      'import { registerHooks } from "node:module";',
      'import { join } from "node:path";',
      'import { fileURLToPath, pathToFileURL } from "node:url";',
      "registerHooks({",
      "  resolve(specifier, context, nextResolve) {",
      '    if ((specifier.startsWith("./") || specifier.startsWith("../")) && specifier.endsWith(".js") && context.parentURL?.startsWith("file://")) {',
      '      const tsPath = join(fileURLToPath(context.parentURL), "..", specifier.slice(0, -3) + ".ts");',
      "      if (existsSync(tsPath)) return { url: pathToFileURL(tsPath).href, shortCircuit: true };",
      "    }",
      "    return nextResolve(specifier, context);",
      "  }",
      "});",
      'const { computeMetaVersion, computeResourceVersion } = await import("./core/version.ts");',
      "const out = {",
      "  meta: computeMetaVersion({",
      '    summary: "Compare light transmission across aperture stops.",',
      '    tags: ["Photography", "Optics"],',
      '    aliases: ["chi", "d", "h"],',
      '    relations: [{ kind: "related", target: "kb-depth-en", reason: "Governs depth." }],',
      '    labels: ["Opinion"],',
      "  }),",
      "  resource: computeResourceVersion({",
      '    bytes: "<svg>v1</svg>",',
      '    dependencies: [{ assetId: "sub-b", version: "sha256:22" }, { assetId: "sub-a", version: "sha256:11" }],',
      "  }),",
      "};",
      "console.log(JSON.stringify(out));",
    ].join("\n");

    const runWithLocale = (lcAll: string) =>
      JSON.parse(
        execFileSync(process.execPath, ["--input-type=module", "-e", script], {
          encoding: "utf8",
          env: { ...process.env, LC_ALL: lcAll, LANG: lcAll },
        }),
      ) as { readonly meta: string; readonly resource: string };

    const cResult = runWithLocale("C");
    const csResult = runWithLocale("cs_CZ.UTF-8");
    expect(csResult).toEqual(cResult);
    expect(cResult.meta).toBe(
      "sha256:8071a65b26f262d133d27e6ee007e1de8fab963e852d95194b3d4cd56ff12ceb",
    );
    expect(cResult.resource).toBe(
      "sha256:002c6f0f243700e1c3f4baf639807d1744daa34263d42387b1d69d6c0aa8ed6a",
    );
  });
});
