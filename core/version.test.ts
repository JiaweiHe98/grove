import { describe, expect, test } from "vitest";
import { computeBuildId, computeScopeId } from "./identity.js";
import {
  computeContentVersion,
  computeMetaVersion,
  computeResourceVersion,
  evaluateChangeEffects,
} from "./version.js";

describe("core/version", () => {
  const baseContent = {
    title: "Aperture [f-stop] guide",
    headings: [{ level: 2, text: "Light path", anchor: "light-path" }],
    body: "Moving from f/4 to f/2.8 doubles opening area.",
    footnotes: [{ id: "1", text: "First minimum condition." }],
    codeBlocks: [{ language: "ts", code: "const area = Math.PI * r * r;" }],
    mathBlocks: [{ display: true, tex: "a \\sin\\theta = \\lambda" }],
    resolvedLinkTargetIds: ["kb-exposure-quick"],
    resolvedAssetIds: ["asset-slit"],
  };

  const baseMeta = {
    summary: "Compare light transmission across aperture stops.",
    tags: ["Photography", "Optics"],
    aliases: ["f-stop", "光圈"],
    relations: [
      { kind: "related", target: "kb-depth-en", reason: "Governs depth." },
    ],
    labels: [],
  };

  test("contentVersion is invariant to moves, link path rewrites, and metadata edits", () => {
    const scopeId = computeScopeId({
      libraryId: "lib-alpha",
      mode: "full",
      roots: [],
      memberArticleIds: ["kb-aperture"],
    });
    const cv1 = computeContentVersion(baseContent);
    const mv1 = computeMetaVersion(baseMeta);
    const rv1 = computeResourceVersion({ bytes: "<svg>v1</svg>" });
    const build1 = computeBuildId({
      libraryId: "lib-alpha",
      scopeId,
      articleVersions: {
        "kb-aperture": { contentVersion: cv1, metaVersion: mv1 },
      },
      assetVersions: { "asset-slit": rv1 },
      renderConfig: { path: "content/optics/aperture.md" },
      parserVersion: "1.0.0",
      indexVersion: "1.0.0",
      textVersion: "1.0.0",
    });

    const snap1 = {
      articleId: "kb-aperture",
      route: "/a/kb-aperture/",
      relativePath: "content/optics/aperture.md",
      contentVersion: cv1,
      metaVersion: mv1,
      resourceVersions: { "asset-slit": rv1 },
      buildId: build1,
    };

    // Move only
    const buildMove = computeBuildId({
      libraryId: "lib-alpha",
      scopeId,
      articleVersions: {
        "kb-aperture": { contentVersion: cv1, metaVersion: mv1 },
      },
      assetVersions: { "asset-slit": rv1 },
      renderConfig: { path: "content/imaging/aperture.md" },
      parserVersion: "1.0.0",
      indexVersion: "1.0.0",
      textVersion: "1.0.0",
    });
    const moveEffects = evaluateChangeEffects(snap1, {
      ...snap1,
      relativePath: "content/imaging/aperture.md",
      buildId: buildMove,
    });
    expect(moveEffects.changeKind).toBe("move-only");
    expect(moveEffects.articleIdChanged).toBe(false);
    expect(moveEffects.routeChanged).toBe(false);
    expect(moveEffects.contentVersionChanged).toBe(false);
    expect(moveEffects.metaVersionChanged).toBe(false);
    expect(moveEffects.buildIdChanged).toBe(true);
    expect(moveEffects.contentUpdateDateChanged).toBe(false);
    expect(moveEffects.translationStaled).toBe(false);
    expect(moveEffects.approvalInvalidated).toBe(true);

    // Metadata edit
    const mv2 = computeMetaVersion({
      ...baseMeta,
      tags: ["Optics", "Photography", "Diffraction"],
    });
    const buildMeta = computeBuildId({
      libraryId: "lib-alpha",
      scopeId,
      articleVersions: {
        "kb-aperture": { contentVersion: cv1, metaVersion: mv2 },
      },
      assetVersions: { "asset-slit": rv1 },
      parserVersion: "1.0.0",
      indexVersion: "1.0.0",
      textVersion: "1.0.0",
    });
    const metaEffects = evaluateChangeEffects(snap1, {
      ...snap1,
      metaVersion: mv2,
      buildId: buildMeta,
    });
    expect(metaEffects.changeKind).toBe("catalog-metadata-edit");
    expect(metaEffects.contentVersionChanged).toBe(false);
    expect(metaEffects.metaVersionChanged).toBe(true);
    expect(metaEffects.contentUpdateDateChanged).toBe(false);
    expect(metaEffects.translationStaled).toBe(false);
    expect(metaEffects.approvalInvalidated).toBe(true);

    // Body edit
    const cv2 = computeContentVersion({
      ...baseContent,
      body: "Moving from f/4 to f/2.8 roughly doubles opening area.",
    });
    const buildBody = computeBuildId({
      libraryId: "lib-alpha",
      scopeId,
      articleVersions: {
        "kb-aperture": { contentVersion: cv2, metaVersion: mv1 },
      },
      assetVersions: { "asset-slit": rv1 },
      parserVersion: "1.0.0",
      indexVersion: "1.0.0",
      textVersion: "1.0.0",
    });
    const bodyEffects = evaluateChangeEffects(snap1, {
      ...snap1,
      contentVersion: cv2,
      buildId: buildBody,
    });
    expect(bodyEffects.changeKind).toBe("body-edit");
    expect(bodyEffects.contentVersionChanged).toBe(true);
    expect(bodyEffects.metaVersionChanged).toBe(false);
    expect(bodyEffects.contentUpdateDateChanged).toBe(true);
    expect(bodyEffects.translationStaled).toBe(true);
    expect(bodyEffects.approvalInvalidated).toBe(true);

    // Same-name image replacement
    const rv2 = computeResourceVersion({ bytes: "<svg>v2</svg>" });
    const buildImg = computeBuildId({
      libraryId: "lib-alpha",
      scopeId,
      articleVersions: {
        "kb-aperture": { contentVersion: cv1, metaVersion: mv1 },
      },
      assetVersions: { "asset-slit": rv2 },
      parserVersion: "1.0.0",
      indexVersion: "1.0.0",
      textVersion: "1.0.0",
    });
    const imgEffects = evaluateChangeEffects(snap1, {
      ...snap1,
      resourceVersions: { "asset-slit": rv2 },
      buildId: buildImg,
    });
    expect(imgEffects.changeKind).toBe("same-name-image-replacement");
    expect(imgEffects.resourceVersionChanged).toBe(true);
    expect(imgEffects.contentUpdateDateChanged).toBe(true);
    expect(imgEffects.affectedArticlesUpdated).toBe(true);
    expect(imgEffects.translationStaled).toBe(true);
    expect(imgEffects.approvalInvalidated).toBe(true);
  });

  test("resourceVersion tracks dependency version changes", () => {
    const a = computeResourceVersion({
      bytes: "img",
      dependencies: [{ assetId: "sub", version: "sha256:11" }],
    });
    const b = computeResourceVersion({
      bytes: "img",
      dependencies: [{ assetId: "sub", version: "sha256:22" }],
    });
    expect(a).not.toBe(b);
  });

  test("produces locale-independent golden digests for content, meta, and resource versions", () => {
    expect(computeContentVersion(baseContent)).toBe(
      "sha256:a13ee795e238ec0616d7466202a5d9408e2623dd9a52d707d8632d1df5dddb7a",
    );
    expect(
      computeMetaVersion({
        summary: baseMeta.summary,
        tags: baseMeta.tags,
        aliases: ["chi", "d", "h"],
        relations: baseMeta.relations,
        labels: ["Opinion"],
      }),
    ).toBe(
      "sha256:8071a65b26f262d133d27e6ee007e1de8fab963e852d95194b3d4cd56ff12ceb",
    );
    expect(
      computeResourceVersion({
        bytes: "<svg>v1</svg>",
        dependencies: [
          { assetId: "sub-b", version: "sha256:22" },
          { assetId: "sub-a", version: "sha256:11" },
        ],
      }),
    ).toBe(
      "sha256:002c6f0f243700e1c3f4baf639807d1744daa34263d42387b1d69d6c0aa8ed6a",
    );
  });
});
