import { describe, expect, it } from "vitest";
import { allocate } from "../src/allocate";

describe("allocate (grading)", () => {
  it.each([
    [0, [1, 2], [0, 0]],
    [-1, [1, 1, 1], [-1, 0, 0]],
    [7, [0, 0, 5], [0, 0, 7]],
    [10, [1, 1, 1, 1], [3, 3, 2, 2]],
    [1000, [7, 11, 13], [226, 355, 419]],
    [-5, [3, 7], [-2, -3]],
    [9007199254740028, [3, 7], [2702159776422008, 6305039478318020]],
    [-9007199254740035, [3, 7], [-2702159776422011, -6305039478318024]],
  ])("splits %d by %j", (total, weights, expected) => {
    expect(allocate(total, weights)).toEqual(expected);
  });

  it("always adds up and never returns -0", () => {
    for (let total = -25; total <= 25; total++) {
      for (const weights of [[1], [1, 1], [2, 3, 5], [0, 1, 0, 9], [7, 7, 7]]) {
        const shares = allocate(total, weights);
        expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
        expect(shares.some((share) => Object.is(share, -0))).toBe(false);
      }
    }
  });

  it.each([
    [Number.NaN, [1]],
    [Number.POSITIVE_INFINITY, [1]],
    [2 ** 53, [1]],
    [100, [1.5, 1]],
    [100, [Number.NaN]],
    [100, [0]],
  ])("rejects %d by %j", (total, weights) => {
    expect(() => allocate(total, weights)).toThrow(Error);
  });
});
