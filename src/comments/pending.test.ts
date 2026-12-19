import { expect, test } from "vitest";
import { parseCommentId, replyCallback } from "./pending";

const post = "11111111-1111-4111-8111-111111111111";
const comment = "22222222-2222-4222-8222-222222222222";

test("replyCallback: back to the post with the comment to answer", () => {
  expect(replyCallback(post, comment)).toBe(`/?post=${post}&replyTo=${comment}`);
});

test("parseCommentId: a uuid, or null for anything else", () => {
  expect(parseCommentId(comment)).toBe(comment);
  expect(parseCommentId(undefined)).toBeNull();
  expect(parseCommentId([comment])).toBeNull();
  expect(parseCommentId("nope")).toBeNull();
});
