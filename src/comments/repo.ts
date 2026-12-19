import { and, asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "@/db/client";
import { comments, posts, user } from "@/db/schema";
import { addSubscriber } from "@/notify/subscribers";
import { parseCommentBody } from "./body";
import type { CommentRow } from "./view";

export type AddedComment = { id: string; replyToUserId: string | null };

/**
 * `body` must already be parsed (trimmed, 1–2000 characters). Only published posts take comments. A reply pings the
 * author of `replyToCommentId` only when that comment is on the same post and isn't the commenter's own; otherwise the
 * text is saved as an ordinary comment, so nothing written is lost.
 */
export async function addComment(
  db: Db,
  input: { postId: string; userId: string; body: string; replyToCommentId?: string | null },
): Promise<AddedComment> {
  const { replyToCommentId, ...comment } = input;
  if (parseCommentBody(comment.body) !== comment.body) throw new Error("Bad comment");
  const [post] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(and(eq(posts.id, comment.postId), eq(posts.status, "published")));
  if (!post) throw new Error("Not found");
  const [answered] = replyToCommentId
    ? await db
        .select({ id: comments.id, userId: comments.userId })
        .from(comments)
        .where(and(eq(comments.id, replyToCommentId), eq(comments.postId, comment.postId)))
    : [];
  const reply =
    answered && answered.userId !== comment.userId
      ? { replyToUserId: answered.userId, replyToCommentId: answered.id }
      : { replyToUserId: null, replyToCommentId: null };
  let id: string;
  try {
    [{ id }] = await db
      .insert(comments)
      .values({ ...comment, ...reply })
      .returning({ id: comments.id });
  } catch {
    // Drizzle's error quotes the query's parameters, comment text included; keep that out of the server log.
    throw new Error("Could not save comment");
  }
  // Like reacting, commenting puts someone on the new-post email list.
  await addSubscriber(db, comment.userId, "comment");
  return { id, replyToUserId: reply.replyToUserId };
}

const replyUser = alias(user, "reply_user");

export async function listComments(db: Db, postIds: string[]): Promise<CommentRow[]> {
  if (postIds.length === 0) return [];
  return db
    .select({
      id: comments.id,
      postId: comments.postId,
      userId: comments.userId,
      name: user.name,
      body: comments.body,
      createdAt: comments.createdAt,
      replyToName: replyUser.name,
    })
    .from(comments)
    .innerJoin(user, eq(user.id, comments.userId))
    .leftJoin(replyUser, eq(replyUser.id, comments.replyToUserId))
    // Only published posts: comments on an unpublished post stay hidden until it's published again.
    .innerJoin(posts, and(eq(posts.id, comments.postId), eq(posts.status, "published")))
    .where(inArray(comments.postId, postIds))
    .orderBy(asc(comments.createdAt), asc(comments.id));
}

/** The author or the admin. False when nothing was deleted: not theirs, already gone, or on another post. */
export async function deleteComment(
  db: Db,
  input: { postId: string; commentId: string; userId: string; isAdmin: boolean },
): Promise<boolean> {
  const deleted = await db
    .delete(comments)
    .where(
      and(
        eq(comments.id, input.commentId),
        eq(comments.postId, input.postId),
        input.isAdmin ? undefined : eq(comments.userId, input.userId),
      ),
    )
    .returning({ id: comments.id });
  return deleted.length > 0;
}
