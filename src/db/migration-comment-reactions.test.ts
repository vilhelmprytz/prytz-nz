import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import type { Db } from "./client";
import { commentReactions, comments, posts, user } from "./schema";
import { createTestDb } from "./test-db";

let db: Db;
let postId: string;
let commentId: string;

async function addComment(): Promise<string> {
  const [{ id }] = await db.insert(comments).values({ postId, userId: "u1", body: "Hej" }).returning({ id: comments.id });
  return id;
}

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "Erik", email: "erik@example.com" },
    { id: "u2", name: "Anna", email: "anna@example.com" },
  ]);
  [{ id: postId }] = await db.insert(posts).values({ status: "published", title: "P" }).returning({ id: posts.id });
  commentId = await addComment();
});

test("a comment reaction is deleted with its comment, with its post, and with its user", async () => {
  await db.insert(commentReactions).values({ commentId, userId: "u2", emoji: "❤️" });
  await db.delete(comments).where(eq(comments.id, commentId));
  expect(await db.select().from(commentReactions)).toEqual([]);

  commentId = await addComment();
  await db.insert(commentReactions).values({ commentId, userId: "u2", emoji: "❤️" });
  await db.delete(posts).where(eq(posts.id, postId));
  expect(await db.select().from(commentReactions)).toEqual([]);

  [{ id: postId }] = await db.insert(posts).values({ status: "published" }).returning({ id: posts.id });
  commentId = await addComment();
  await db.insert(commentReactions).values({ commentId, userId: "u2", emoji: "❤️" });
  await db.delete(user).where(eq(user.id, "u2"));
  expect(await db.select().from(commentReactions)).toEqual([]);
});

test("one person can't add the same emoji twice to a comment; another emoji or another person can", async () => {
  await db.insert(commentReactions).values({ commentId, userId: "u2", emoji: "❤️" });
  await expect(db.insert(commentReactions).values({ commentId, userId: "u2", emoji: "❤️" })).rejects.toThrow();
  await db.insert(commentReactions).values({ commentId, userId: "u2", emoji: "😂" });
  await db.insert(commentReactions).values({ commentId, userId: "u1", emoji: "❤️" });
  expect(await db.select().from(commentReactions)).toHaveLength(3);
});
