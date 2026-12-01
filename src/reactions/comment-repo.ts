import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { commentReactions, comments, posts, user } from "@/db/schema";
import { addSubscriber } from "@/notify/subscribers";
import { isReaction, type Reaction } from "./emoji";
import type { CommentReactionRow } from "./summary";

/** Like `toggleReaction`, on a comment: the comment must be on `postId`, and that post published. */
export async function toggleCommentReaction(
  db: Db,
  input: { postId: string; commentId: string; userId: string; emoji: Reaction },
): Promise<"added" | "removed"> {
  if (!isReaction(input.emoji)) throw new Error("Bad emoji");
  const [comment] = await db
    .select({ id: comments.id })
    .from(comments)
    .innerJoin(posts, and(eq(posts.id, comments.postId), eq(posts.status, "published")))
    .where(and(eq(comments.id, input.commentId), eq(comments.postId, input.postId)));
  if (!comment) throw new Error("Not found");

  const key = and(
    eq(commentReactions.commentId, input.commentId),
    eq(commentReactions.userId, input.userId),
    eq(commentReactions.emoji, input.emoji),
  );
  const removed = await db.delete(commentReactions).where(key).returning({ commentId: commentReactions.commentId });
  if (removed.length > 0) return "removed";
  await db
    .insert(commentReactions)
    .values({ commentId: input.commentId, userId: input.userId, emoji: input.emoji })
    .onConflictDoNothing();
  // Like reacting to a post, this puts someone on the new-post email list; taking it back doesn't remove them.
  await addSubscriber(db, input.userId);
  return "added";
}

/** Reactions on every comment of these posts, in one query. Unpublished posts' comments are left out. */
export async function listCommentReactions(db: Db, postIds: string[]): Promise<CommentReactionRow[]> {
  if (postIds.length === 0) return [];
  const rows = await db
    .select({
      commentId: commentReactions.commentId,
      emoji: commentReactions.emoji,
      userId: commentReactions.userId,
      name: user.name,
      createdAt: commentReactions.createdAt,
    })
    .from(commentReactions)
    .innerJoin(comments, eq(comments.id, commentReactions.commentId))
    .innerJoin(posts, and(eq(posts.id, comments.postId), eq(posts.status, "published")))
    .innerJoin(user, eq(user.id, commentReactions.userId))
    .where(inArray(comments.postId, postIds))
    .orderBy(asc(commentReactions.createdAt));
  return rows.flatMap((r) => (isReaction(r.emoji) ? [{ ...r, emoji: r.emoji }] : []));
}
