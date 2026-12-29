import { describe, expect, test } from "vitest";
import { GROVE_ERROR_CODES, GroveError, isGroveError } from "./errors.js";
import { canonicalJson, sha256Hex, sha256Prefixed } from "./hash.js";

describe("core/errors", () => {
  test("GroveError serializes safely without stack or raw body", () => {
    const err = new GroveError(
      GROVE_ERROR_CODES.INVALID_ENTITY_ID,
      "Entity ID rejected",
      { field: "articleId" },
    );
    expect(isGroveError(err)).toBe(true);
    expect(isGroveError(new Error("plain"))).toBe(false);
    expect(err.toJSON()).toEqual({
      name: "GroveError",
      code: "INVALID_ENTITY_ID",
      message: "Entity ID rejected",
      field: "articleId",
    });
  });
});

describe("core/hash", () => {
  test("matches FIPS 180-4 SHA-256 test vectors", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(
      sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    ).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(sha256Prefixed("abc")).toBe(
      "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("hashes Uint8Array and multibyte Unicode sequences consistently", () => {
    const sample = "甲😀乙 e\u0301cole école";
    expect(sha256Hex(sample)).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex(new Uint8Array([0, 1, 2, 255]))).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex("e\u0301cole")).not.toBe(sha256Hex("école"));
  });

  test("canonicalJson sorts keys recursively and rejects non-finite numbers", () => {
    expect(
      canonicalJson({
        b: 2,
        a: { d: 4, c: 3 },
        skip: undefined,
        arr: [1, undefined],
      }),
    ).toBe('{"a":{"c":3,"d":4},"arr":[1,null],"b":2}');
    const withNumericAndProto = JSON.parse(
      '{"2":"two","10":"ten","__proto__":1,"a":3}',
    ) as Record<string, unknown>;
    expect(canonicalJson(withNumericAndProto)).toBe(
      '{"10":"ten","2":"two","__proto__":1,"a":3}',
    );
    expect(() => canonicalJson(Number.NaN)).toThrow(GroveError);
    expect(() => canonicalJson(Number.POSITIVE_INFINITY)).toThrow(GroveError);
    expect(() => canonicalJson(undefined)).toThrow(GroveError);
  });
});
