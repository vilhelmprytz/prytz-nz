import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import type { Db } from "./client";
import { comments, posts, user } from "./schema";
import { createTestDb } from "./test-db";

let db: Db;
let postId: string;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "erik", name: "Erik", email: "erik@example.com" },
    { id: "anna", name: "Anna", email: "anna@example.com" },
  ]);
  [{ id: postId }] = await db.insert(posts).values({ status: "published" }).returning({ id: posts.id });
});

async function eriksCommentAndAnnasReply(): Promise<{ eriks: string; reply: string }> {
  const [{ id: eriks }] = await db
    .insert(comments)
    .values({ postId, userId: "erik", body: "Var det kallt?" })
    .returning({ id: comments.id });
  const [{ id: reply }] = await db
    .insert(comments)
    .values({ postId, userId: "anna", body: "Iskallt.", replyToUserId: "erik", replyToCommentId: eriks })
    .returning({ id: comments.id });
  return { eriks, reply };
}

test("existing and ordinary comments have null in both reply columns", async () => {
  await db.insert(comments).values({ postId, userId: "erik", body: "Hej" });
  expect(await db.select().from(comments)).toMatchObject([{ replyToUserId: null, replyToCommentId: null }]);
});

test("deleting the answered comment nulls reply_to_comment_id and keeps reply_to_user_id", async () => {
  const { eriks, reply } = await eriksCommentAndAnnasReply();
  await db.delete(comments).where(eq(comments.id, eriks));
  expect(await db.select().from(comments)).toMatchObject([
    { id: reply, body: "Iskallt.", replyToUserId: "erik", replyToCommentId: null },
  ]);
});

test("deleting the replied-to user keeps the reply as an ordinary comment", async () => {
  const { reply } = await eriksCommentAndAnnasReply();
  await db.delete(user).where(eq(user.id, "erik"));
  expect(await db.select().from(comments)).toMatchObject([
    { id: reply, userId: "anna", replyToUserId: null, replyToCommentId: null },
  ]);
});
