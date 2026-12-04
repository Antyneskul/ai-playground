import { describe, expect, it } from "vitest";
import { parseDuration } from "../src/duration";

describe("parseDuration (grading)", () => {
  it.each([
    ["1h30m", 5400],
    ["2h5s", 7205],
    ["90m", 5400],
    ["90s", 90],
    ["0s", 0],
    ["100h", 360000],
    ["1h0m59s", 3659],
  ])("parses %j", (input, seconds) => {
    expect(parseDuration(input)).toBe(seconds);
  });

  it.each([
    "",
    "5",
    "h",
    "1d",
    "30m1h",
    "1h1h",
    "05s",
    "1h90m",
    "1m90s",
    "1h60s",
    "1h 30m",
    " 45s",
    "45s\n",
    "-1s",
    "+1s",
    "1.5h",
    "1H",
    "9007199254740993s",
    "9007199254740991h",
  ])("rejects %j", (input) => {
    expect(() => parseDuration(input)).toThrow(Error);
  });
});
