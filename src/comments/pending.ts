import { UUID_RE } from "@/posts/constants";

/** Where Google sends a reader back to after they tapped Svara on a comment while signed out. */
export function replyCallback(postId: string, commentId: string): string {
  return `/?post=${postId}&replyTo=${commentId}`;
}

/** A comment id from the query string (`replyTo`, or `show` from a reply email); null unless it's a uuid. */
export function parseCommentId(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}
