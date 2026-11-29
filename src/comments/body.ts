export const COMMENT_MAX_LENGTH = 2000;

/**
 * The text as stored: trimmed, 1 to 2000 characters, or null. JS counts UTF-16 units, never fewer than Postgres'
 * char_length, so anything that passes here also passes the database's check.
 */
export function parseCommentBody(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const body = raw.trim();
  return body.length >= 1 && body.length <= COMMENT_MAX_LENGTH ? body : null;
}
