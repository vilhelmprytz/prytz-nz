import { expect, test } from "vitest";
import { COMMENT_MAX_LENGTH, parseCommentBody } from "./body";

test("trims; 1 and 2000 characters pass; '', spaces and newlines, 2001 fail; non-strings fail", () => {
  expect(COMMENT_MAX_LENGTH).toBe(2000);
  expect(parseCommentBody("  hej \n")).toBe("hej");
  expect(parseCommentBody("rad ett\nrad två")).toBe("rad ett\nrad två");
  expect(parseCommentBody("x")).toBe("x");
  expect(parseCommentBody("x".repeat(2000))).toBe("x".repeat(2000));
  expect(parseCommentBody(` ${"x".repeat(2000)} `)).toBe("x".repeat(2000));
  expect(parseCommentBody("")).toBeNull();
  expect(parseCommentBody(" \n\t ")).toBeNull();
  expect(parseCommentBody("x".repeat(2001))).toBeNull();
  expect(parseCommentBody(42)).toBeNull();
  expect(parseCommentBody(null)).toBeNull();
  expect(parseCommentBody(undefined)).toBeNull();
});

test("a NUL character is refused (Postgres can't store it)", () => {
  expect(parseCommentBody("hej\u0000då")).toBeNull();
});
