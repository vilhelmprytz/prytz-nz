import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import type { Db } from "@/db/client";
import { comments, postEmailSubscribers, posts, user } from "@/db/schema";
import { createTestDb } from "@/db/test-db";
import { listCommentReactions, toggleCommentReaction } from "./comment-repo";

let db: Db;
let postId: string;
let otherPostId: string;
let draftId: string;
let commentId: string;
let otherCommentId: string;
let draftCommentId: string;
const userId = "user-1";

async function addComment(onPost: string): Promise<string> {
  const [{ id }] = await db
    .insert(comments)
    .values({ postId: onPost, userId: "author", body: "Hej" })
    .returning({ id: comments.id });
  return id;
}

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: userId, name: "Mum Prytz", email: "mum@example.com", emailVerified: true },
    { id: "author", name: "Erik Prytz", email: "erik@example.com", emailVerified: true },
  ]);
  [{ id: postId }, { id: otherPostId }, { id: draftId }] = await db
    .insert(posts)
    .values([{ status: "published", title: "P" }, { status: "published", title: "Q" }, { status: "published" }])
    .returning({ id: posts.id });
  commentId = await addComment(postId);
  otherCommentId = await addComment(otherPostId);
  draftCommentId = await addComment(draftId);
  // Comments can only be written on published posts; this one was unpublished afterwards.
  await db.update(posts).set({ status: "draft" }).where(eq(posts.id, draftId));
});

test("toggle adds then removes", async () => {
  expect(await toggleCommentReaction(db, { postId, commentId, userId, emoji: "😂" })).toBe("added");
  expect(await listCommentReactions(db, [postId])).toMatchObject([
    { commentId, emoji: "😂", userId, name: "Mum Prytz" },
  ]);
  expect(await toggleCommentReaction(db, { postId, commentId, userId, emoji: "😂" })).toBe("removed");
  expect(await listCommentReactions(db, [postId])).toEqual([]);
});

test("a comment on a draft, a missing comment, or the wrong post id → Not found; unknown emoji → Bad emoji", async () => {
  await expect(
    toggleCommentReaction(db, { postId: draftId, commentId: draftCommentId, userId, emoji: "❤️" }),
  ).rejects.toThrow("Not found");
  await expect(
    toggleCommentReaction(db, { postId, commentId: "00000000-0000-0000-0000-000000000000", userId, emoji: "❤️" }),
  ).rejects.toThrow("Not found");
  await expect(
    toggleCommentReaction(db, { postId, commentId: otherCommentId, userId, emoji: "❤️" }),
  ).rejects.toThrow("Not found");
  await expect(
    toggleCommentReaction(db, { postId, commentId, userId, emoji: "💩" as never }),
  ).rejects.toThrow("Bad emoji");
  expect(await listCommentReactions(db, [postId, otherPostId, draftId])).toEqual([]);
});

test("listCommentReactions covers every comment on the given posts in one call, skips unpublished posts, [] for no ids", async () => {
  await toggleCommentReaction(db, { postId, commentId, userId, emoji: "❤️" });
  await toggleCommentReaction(db, { postId: otherPostId, commentId: otherCommentId, userId: "author", emoji: "🙌" });
  // Reacted while the post was up, then it was unpublished.
  await db.update(posts).set({ status: "published" }).where(eq(posts.id, draftId));
  await toggleCommentReaction(db, { postId: draftId, commentId: draftCommentId, userId, emoji: "😮" });
  await db.update(posts).set({ status: "draft" }).where(eq(posts.id, draftId));

  const rows = await listCommentReactions(db, [postId, otherPostId, draftId]);
  expect(rows.map((r) => [r.commentId, r.emoji, r.name])).toEqual([
    [commentId, "❤️", "Mum Prytz"],
    [otherCommentId, "🙌", "Erik Prytz"],
  ]);
  expect(await listCommentReactions(db, [])).toEqual([]);
});

test("reacting to a comment puts the person on the email list; taking it back keeps them there", async () => {
  await toggleCommentReaction(db, { postId, commentId, userId, emoji: "❤️" });
  await toggleCommentReaction(db, { postId, commentId, userId, emoji: "❤️" });
  expect(await db.select().from(postEmailSubscribers)).toMatchObject([
    { userId, source: "reaction", unsubscribedAt: null },
  ]);
});

test("a rejected reaction adds nobody to the list", async () => {
  await expect(
    toggleCommentReaction(db, { postId: draftId, commentId: draftCommentId, userId, emoji: "❤️" }),
  ).rejects.toThrow("Not found");
  expect(await db.select().from(postEmailSubscribers)).toEqual([]);
});
