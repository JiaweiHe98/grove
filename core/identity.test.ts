import { describe, expect, test } from "vitest";
import { GROVE_ERROR_CODES, GroveError } from "./errors.js";
import { sha256Prefixed } from "./hash.js";
import {
  assertEntityId,
  computeBuildId,
  computeScopeId,
  deriveArticleCategoryPath,
  deriveArticleRoute,
  detectPathCollisions,
  isValidEntityId,
  validateArticlePaths,
  validateDecodedRelativePosixPath,
  validateRelativePosixPath,
} from "./identity.js";

describe("core/identity", () => {
  test("validates entity IDs strictly without rewriting", () => {
    for (const id of [
      "lib-alpha",
      "kb-aperture",
      "0-index",
      "kb_depth_zh",
      "tg-dof",
    ]) {
      expect(isValidEntityId(id)).toBe(true);
      expect(assertEntityId(id)).toBe(id);
    }
    for (const bad of [
      "KB-Aperture",
      "-leading-dash",
      "_leading_under",
      "kb aperture",
      "kb/aperture",
      "光圈",
      "",
    ]) {
      expect(isValidEntityId(bad)).toBe(false);
      expect(() => assertEntityId(bad)).toThrow(GroveError);
    }
  });

  test("validates NFC relative POSIX paths and rejects escapes or collisions", () => {
    expect(validateRelativePosixPath("content/optics/aperture.md")).toBe(
      "content/optics/aperture.md",
    );
    expect(() => validateRelativePosixPath("/abs/path.md")).toThrow(GroveError);
    expect(() => validateRelativePosixPath("content\\win.md")).toThrow(
      GroveError,
    );
    expect(() => validateRelativePosixPath("../outside/secret.md")).toThrow(
      GroveError,
    );
    expect(() => validateRelativePosixPath("content/e\u0301cole.md")).toThrow(
      GroveError,
    );
    expect(() =>
      validateDecodedRelativePosixPath("content/%2e%2e/secret.md"),
    ).toThrow(GroveError);

    try {
      validateRelativePosixPath("../outside/secret.md");
    } catch (err) {
      expect(err).toBeInstanceOf(GroveError);
      expect((err as GroveError).code).toBe(GROVE_ERROR_CODES.PATH_ESCAPE);
    }

    const collisions = detectPathCollisions([
      "content/optics/Aperture.md",
      "content/optics/aperture.md",
    ]);
    expect(collisions).toHaveLength(1);
    expect(collisions[0]?.kind).toBe("case-collision");
  });

  test("blocks file-vs-dir collisions, index-typed media dirs, and nested child md", () => {
    const fileVsDir = validateArticlePaths([
      { path: "content/optics/lens-guide.md", type: "tutorial" },
      { path: "content/optics/lens-guide/index.md", type: "tutorial" },
    ]);
    expect(fileVsDir.some((i) => i.kind === "file-vs-dir-collision")).toBe(
      true,
    );

    const nested = validateArticlePaths([
      { path: "content/optics/lens-guide/index.md", type: "tutorial" },
      { path: "content/optics/lens-guide/sub.md", type: "concept" },
    ]);
    expect(nested.some((i) => i.kind === "nested-child-in-dir-article")).toBe(
      true,
    );

    const indexMedia = validateArticlePaths([
      {
        path: "content/optics/lens-guide/index.md",
        type: "index",
        isMediaDirectoryArticle: true,
      },
    ]);
    expect(indexMedia.some((i) => i.kind === "dir-article-index-type")).toBe(
      true,
    );
  });

  test("derives routes, categoryPath, scopeId, and buildId deterministically", () => {
    expect(deriveArticleRoute("kb-aperture", "article")).toBe(
      "/a/kb-aperture/",
    );
    expect(deriveArticleRoute("kb-cat-optics", "category", "/notes/")).toBe(
      "/notes/c/kb-cat-optics/",
    );
    expect(
      deriveArticleCategoryPath("content/optics/aperture.md", "concept"),
    ).toBe("optics");
    expect(
      deriveArticleCategoryPath(
        "content/optics/lens-guide/index.md",
        "tutorial",
      ),
    ).toBe("optics");
    expect(deriveArticleCategoryPath("content/optics/index.md", "index")).toBe(
      "optics",
    );

    const fullA = computeScopeId({
      libraryId: "lib-alpha",
      mode: "full",
      roots: [],
      memberArticleIds: ["kb-aperture"],
    });
    const fullB = computeScopeId({
      libraryId: "lib-alpha",
      mode: "full",
      roots: [],
      memberArticleIds: ["kb-aperture", "kb-depth-en"],
    });
    expect(isValidEntityId(fullA)).toBe(true);
    expect(fullA).toBe(fullB);

    const selA = computeScopeId({
      libraryId: "lib-alpha",
      mode: "selected",
      roots: ["kb-aperture", "kb-depth-en"],
      memberArticleIds: ["kb-depth-en", "kb-aperture"],
    });
    const selB = computeScopeId({
      libraryId: "lib-alpha",
      mode: "selected",
      roots: ["kb-depth-en", "kb-aperture"],
      memberArticleIds: ["kb-aperture", "kb-depth-en"],
    });
    expect(selA).toBe(selB);
    expect(selA).not.toBe(fullA);

    const cv = sha256Prefixed("content");
    const mv = sha256Prefixed("meta");
    const buildId = computeBuildId({
      libraryId: "lib-alpha",
      scopeId: fullA,
      articleVersions: {
        "kb-aperture": { contentVersion: cv, metaVersion: mv },
      },
      parserVersion: "1.0.0",
      indexVersion: "1.0.0",
      textVersion: "1.0.0",
    });
    expect(isValidEntityId(buildId)).toBe(true);
    expect(
      computeBuildId({
        libraryId: "lib-alpha",
        scopeId: fullA,
        articleVersions: {
          "kb-aperture": { contentVersion: cv, metaVersion: mv },
        },
        parserVersion: "1.0.0",
        indexVersion: "1.0.0",
        textVersion: "1.0.0",
        basePath: "/docs",
      }),
    ).not.toBe(buildId);
  });
});
