import { expect, test } from "vitest";
import { commentReactCallback, parseCommentReact } from "./pending";

const postId = "11111111-1111-4111-8111-111111111111";
const commentId = "22222222-2222-4222-8222-222222222222";

test("commentReactCallback → /?post=<p>&commentReact=<c>.2, and parseCommentReact reads it back", () => {
  const url = commentReactCallback(postId, commentId, 2);
  expect(url).toBe(`/?post=${postId}&commentReact=${commentId}.2`);
  const value = new URL(url, "https://prytz.nz").searchParams.get("commentReact");
  expect(parseCommentReact(value)).toEqual({ commentId, index: 2 });
});

test("parseCommentReact rejects a non-uuid id, index 5, -1, 1.5, a missing dot, and non-strings", () => {
  for (const value of [
    "nope.2",
    `${commentId}.5`,
    `${commentId}.-1`,
    `${commentId}.1.5`,
    `${commentId}.`,
    `${commentId}2`,
    commentId,
    undefined,
    null,
    [`${commentId}.2`],
  ]) {
    expect(parseCommentReact(value), String(value)).toBeNull();
  }
});
