import { describe, expect, it } from "vitest";
import { allocate } from "../src/allocate";

describe("allocate", () => {
  it.each([
    [100, [1, 1, 1], [34, 33, 33]],
    [5, [3, 7], [2, 3]],
    [10, [1, 0, 1], [5, 0, 5]],
    [100, [1, 2, 3], [17, 33, 50]],
    [-100, [1, 1, 1], [-34, -33, -33]],
    [9007199254740021, [3, 7], [2702159776422006, 6305039478318015]],
  ])("splits %d by %j", (total, weights, expected) => {
    expect(allocate(total, weights)).toEqual(expected);
  });

  it.each([
    [100, []],
    [100, [0, 0]],
    [100, [-1, 2]],
    [1.5, [1]],
  ])("rejects %d by %j", (total, weights) => {
    expect(() => allocate(total, weights)).toThrow();
  });
});
