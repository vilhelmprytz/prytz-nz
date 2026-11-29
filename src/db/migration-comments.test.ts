import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import type { Db } from "./client";
import { comments, posts, user } from "./schema";
import { createTestDb } from "./test-db";

let db: Db;
let postId: string;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values({ id: "u1", name: "Erik", email: "erik@example.com" });
  [{ id: postId }] = await db.insert(posts).values({ status: "published", title: "P" }).returning({ id: posts.id });
});

test("a comment is deleted with its post, and with its user", async () => {
  await db.insert(comments).values({ postId, userId: "u1", body: "Hej" });
  await db.delete(posts).where(eq(posts.id, postId));
  expect(await db.select().from(comments)).toEqual([]);

  [{ id: postId }] = await db.insert(posts).values({ status: "published" }).returning({ id: posts.id });
  await db.insert(comments).values({ postId, userId: "u1", body: "Hej igen" });
  await db.delete(user).where(eq(user.id, "u1"));
  expect(await db.select().from(comments)).toEqual([]);
});

test("body length: 1 and 2000 characters are accepted; '' and 2001 are rejected by the database", async () => {
  await db.insert(comments).values({ postId, userId: "u1", body: "x" });
  await db.insert(comments).values({ postId, userId: "u1", body: "x".repeat(2000) });
  await expect(db.insert(comments).values({ postId, userId: "u1", body: "" })).rejects.toThrow();
  await expect(db.insert(comments).values({ postId, userId: "u1", body: "x".repeat(2001) })).rejects.toThrow();
  expect(await db.select().from(comments)).toHaveLength(2);
});

test("2000 emoji are 2000 characters to the database", async () => {
  const body = "😀".repeat(2000);
  expect(body.length).toBe(4000);
  await db.insert(comments).values({ postId, userId: "u1", body });
  expect(await db.select().from(comments)).toHaveLength(1);
});
