import { expect, test } from "vitest";
import { createThrottle } from "./throttle";

const MIN = 60_000;

test("lets `max` through per key in the window, then refuses", () => {
  const throttle = createThrottle(3, 60 * MIN);
  expect([0, 1, 2, 3].map((m) => throttle.take("a", m * MIN))).toEqual([true, true, true, false]);
});

test("each key has its own count", () => {
  const throttle = createThrottle(1, 60 * MIN);
  expect(throttle.take("a", 0)).toBe(true);
  expect(throttle.take("a", 0)).toBe(false);
  expect(throttle.take("b", 0)).toBe(true);
});

test("the window slides: a slot frees when the oldest pass is a window old; refusals don't count", () => {
  const throttle = createThrottle(2, 60 * MIN);
  throttle.take("a", 0);
  throttle.take("a", 30 * MIN);
  expect(throttle.take("a", 45 * MIN)).toBe(false);
  expect(throttle.take("a", 59 * MIN)).toBe(false);
  expect(throttle.take("a", 60 * MIN)).toBe(true);
  expect(throttle.take("a", 61 * MIN)).toBe(false);
  expect(throttle.take("a", 90 * MIN)).toBe(true);
});
