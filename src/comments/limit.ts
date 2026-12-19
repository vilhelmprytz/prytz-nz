import { and, count, eq, gt, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { commentLog } from "@/db/schema";
import { addComment, type AddedComment } from "./repo";

/** Per reader: 5 comments in any 10 minutes and 50 in any 24 hours. The admin has no limit. */
export const COMMENT_LIMITS = [
  { max: 5, windowMs: 10 * 60_000 },
  { max: 50, windowMs: 24 * 3600_000 },
] as const;
const RETENTION_MS = 24 * 3600_000;

async function isOverLimit(db: Db, userId: string, now: Date): Promise<boolean> {
  for (const { max, windowMs } of COMMENT_LIMITS) {
    const [{ n }] = await db
      .select({ n: count() })
      .from(commentLog)
      .where(and(eq(commentLog.userId, userId), gt(commentLog.createdAt, new Date(now.getTime() - windowMs))));
    if (n >= max) return true;
  }
  return false;
}

/**
 * `addComment`, unless the reader has used up their comments. A per-reader advisory lock adds one person's comments
 * one at a time, so a burst of parallel requests can't all pass the count before any is logged.
 */
export async function addCommentWithinLimit(
  db: Db,
  input: Parameters<typeof addComment>[1],
  now: Date,
): Promise<AddedComment | "limited"> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`comment:${input.userId}`}))`);
    if (await isOverLimit(tx, input.userId, now)) return "limited";
    const added = await addComment(tx, input);
    await tx.insert(commentLog).values({ userId: input.userId, createdAt: now });
    await tx.delete(commentLog).where(lt(commentLog.createdAt, new Date(now.getTime() - RETENTION_MS)));
    return added;
  });
}
