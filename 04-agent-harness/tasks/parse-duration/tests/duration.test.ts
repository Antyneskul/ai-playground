// Deliberately weak: two examples of valid input and nothing else.
import { expect, it } from "vitest";
import { parseDuration } from "../src/duration";

it("parses hours and minutes", () => {
  expect(parseDuration("1h30m")).toBe(5400);
});

it("parses seconds", () => {
  expect(parseDuration("45s")).toBe(45);
});
