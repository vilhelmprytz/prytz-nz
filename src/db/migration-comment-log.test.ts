import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import type { Db } from "./client";
import { commentLog, comments, posts, user } from "./schema";
import { createTestDb } from "./test-db";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values({ id: "u1", name: "Erik", email: "erik@example.com" });
});

test("a comment_log row outlives its comment, but not its user", async () => {
  const [{ id: postId }] = await db.insert(posts).values({ status: "published" }).returning({ id: posts.id });
  await db.insert(comments).values({ postId, userId: "u1", body: "Hej" });
  await db.insert(commentLog).values({ userId: "u1" });

  await db.delete(comments);
  expect(await db.select().from(commentLog)).toHaveLength(1);

  await db.delete(user).where(eq(user.id, "u1"));
  expect(await db.select().from(commentLog)).toEqual([]);
});
