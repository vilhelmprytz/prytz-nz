import { beforeEach, expect, test } from "vitest";
import type { Db } from "@/db/client";
import { commentLog, comments, posts, user } from "@/db/schema";
import { createTestDb } from "@/db/test-db";
import { addCommentWithinLimit } from "./limit";

const T0 = Date.UTC(2026, 11, 2, 12);
const at = (min: number) => new Date(T0 + min * 60_000);
let db: Db;
let postId: string;
let draftId: string;

const added = { id: expect.any(String), replyToUserId: null };
const add = (now: Date, userId = "a") => addCommentWithinLimit(db, { postId, userId, body: "Hej" }, now);

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "a", name: "Erik", email: "erik@example.com" },
    { id: "b", name: "Mum", email: "mum@example.com" },
  ]);
  [{ id: postId }] = await db.insert(posts).values({ status: "published", title: "P" }).returning({ id: posts.id });
  [{ id: draftId }] = await db.insert(posts).values({ status: "draft" }).returning({ id: posts.id });
});

test("5 comments in 10 minutes are added; the 6th is refused and not stored", async () => {
  for (const m of [0, 1, 2, 3, 4]) expect(await add(at(m))).toMatchObject(added);
  expect(await add(at(5))).toBe("limited");
  expect(await db.select().from(comments)).toHaveLength(5);
});

test("a slot frees once the oldest of the 5 is 10 minutes old", async () => {
  for (const m of [0, 1, 2, 3, 4]) await add(at(m));
  expect(await add(at(9))).toBe("limited");
  expect(await add(at(10))).toMatchObject(added);
});

test("at most 50 a day, however spread out", async () => {
  for (let i = 0; i < 50; i++) expect(await add(at(i * 15))).toMatchObject(added);
  expect(await add(at(50 * 15))).toBe("limited");
  // The first one is a day old: one slot back.
  expect(await add(at(24 * 60))).toMatchObject(added);
});

test("deleting comments doesn't give slots back", async () => {
  for (const m of [0, 1, 2, 3, 4]) await add(at(m));
  await db.delete(comments);
  expect(await add(at(5))).toBe("limited");
});

test("each person has their own limit", async () => {
  for (const m of [0, 1, 2, 3, 4]) await add(at(m), "a");
  expect(await add(at(5), "a")).toBe("limited");
  expect(await add(at(5), "b")).toMatchObject(added);
});

test("parallel comments can't get past the limit", async () => {
  const results = await Promise.all(Array.from({ length: 12 }, () => add(at(0))));
  expect(results.filter((r) => r !== "limited")).toHaveLength(5);
  expect(results.filter((r) => r === "limited")).toHaveLength(7);
  expect(await db.select().from(comments)).toHaveLength(5);
});

test("a comment that fails (draft post, bad body) throws and uses no slot", async () => {
  await expect(addCommentWithinLimit(db, { postId: draftId, userId: "a", body: "Hej" }, at(0))).rejects.toThrow(
    "Not found",
  );
  await expect(addCommentWithinLimit(db, { postId, userId: "a", body: " " }, at(0))).rejects.toThrow("Bad comment");
  expect(await db.select().from(commentLog)).toEqual([]);
});

test("log rows older than a day are cleared as new comments arrive", async () => {
  await db.insert(commentLog).values({ userId: "b", createdAt: at(-25 * 60) });
  await add(at(0));
  expect((await db.select().from(commentLog)).map((r) => r.userId)).toEqual(["a"]);
});
