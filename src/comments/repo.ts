import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { comments, posts, user } from "@/db/schema";
import { addSubscriber } from "@/notify/subscribers";
import { parseCommentBody } from "./body";
import type { CommentRow } from "./view";

/** `body` must already be parsed (trimmed, 1–2000 characters). Only published posts take comments. */
export async function addComment(db: Db, input: { postId: string; userId: string; body: string }): Promise<void> {
  if (parseCommentBody(input.body) !== input.body) throw new Error("Bad comment");
  const [post] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(and(eq(posts.id, input.postId), eq(posts.status, "published")));
  if (!post) throw new Error("Not found");
  await db.insert(comments).values(input);
  // Like reacting, commenting puts someone on the new-post email list.
  await addSubscriber(db, input.userId, "comment");
}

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
    })
    .from(comments)
    .innerJoin(user, eq(user.id, comments.userId))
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
