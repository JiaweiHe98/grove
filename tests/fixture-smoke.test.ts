import assert from "node:assert/strict";
import { expect, test } from "vitest";

function assertFixtureExpectation(actual: number, expected: number) {
  assert.equal(
    actual,
    expected,
    "Fixture mismatch: expected " +
      String(expected) +
      " but received " +
      String(actual),
  );
}

test("fixture harness passes when actual matches frozen expectation", () => {
  expect(() => assertFixtureExpectation(270, 270)).not.toThrow();
});

test("fixture harness fails when expectation is deliberately wrong", () => {
  expect(() => assertFixtureExpectation(270, 999)).toThrow(
    "Fixture mismatch: expected 999 but received 270",
  );
});
