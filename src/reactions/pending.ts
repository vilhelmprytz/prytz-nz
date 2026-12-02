import { UUID_RE } from "@/posts/constants";
import { REACTIONS } from "./emoji";

/** Where Google sends a reader back to after they tapped `REACTIONS[index]` on a comment while signed out. */
export function commentReactCallback(postId: string, commentId: string, index: number): string {
  return `/?post=${postId}&commentReact=${commentId}.${index}`;
}

/** Reads `commentReact` (`<commentId>.<index>`) from the query string; null unless both parts are valid. */
export function parseCommentReact(value: unknown): { commentId: string; index: number } | null {
  if (typeof value !== "string") return null;
  const match = /^([^.]+)\.(\d+)$/.exec(value);
  if (!match || !UUID_RE.test(match[1])) return null;
  const index = Number(match[2]);
  return REACTIONS[index] ? { commentId: match[1], index } : null;
}
