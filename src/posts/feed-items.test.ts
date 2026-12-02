import { beforeEach, expect, test } from "vitest";
import type { Db } from "@/db/client";
import { commentReactions, comments, posts, reactions, user } from "@/db/schema";
import { createTestDb } from "@/db/test-db";
import { withFeedExtras } from "./feed-items";
import type { FeedPost } from "./types";

let db: Db;
let p1: string;
let p2: string;

const feedPost = (id: string): FeedPost => ({
  id,
  title: "T",
  description: "",
  placeName: "",
  takenAtLocal: "2026-11-14T10:00:00",
  headline: { id: "h", kind: "photo", width: 4, height: 3, displayUrl: "/d", thumbUrl: "/t" },
  photos: [],
});

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "a", name: "Erik Prytz", email: "erik@example.com" },
    { id: "b", name: "Mum", email: "mum@example.com" },
  ]);
  [{ id: p1 }, { id: p2 }] = await db
    .insert(posts)
    .values([{ status: "published" }, { status: "published" }])
    .returning({ id: posts.id });
});

test("each post gets its own reactions and comments; comments oldest first with canDelete for the viewer", async () => {
  await db.insert(reactions).values({ postId: p1, userId: "b", emoji: "❤️" });
  await db.insert(comments).values([
    { postId: p1, userId: "b", body: "Andra", createdAt: new Date("2026-11-28T14:00:00Z") },
    { postId: p1, userId: "a", body: "Första", createdAt: new Date("2026-11-28T13:00:00Z") },
    { postId: p2, userId: "b", body: "På två", createdAt: new Date("2026-11-28T15:00:00Z") },
  ]);

  const page = await withFeedExtras(
    db,
    { posts: [feedPost(p1), feedPost(p2)], nextCursor: "c" },
    { userId: "a", isAdmin: false },
    new Date("2026-11-29T12:00:00Z"),
  );

  expect(page.nextCursor).toBe("c");
  const [first, second] = page.posts;
  expect(first.reactions).toMatchObject([{ emoji: "❤️", count: 1, mine: false }]);
  expect(first.comments.map((c) => [c.name, c.body, c.canDelete, c.when])).toEqual([
    ["Erik Prytz", "Första", true, "28 nov 14:00"],
    ["Mum", "Andra", false, "28 nov 15:00"],
  ]);
  expect(second.reactions).toEqual([]);
  expect(second.comments.map((c) => c.body)).toEqual(["På två"]);
});

test("comment reactions load with the feed, on the right comment of the right post", async () => {
  const [c1, c2] = await db
    .insert(comments)
    .values([
      { postId: p1, userId: "b", body: "Ett", createdAt: new Date("2026-11-28T13:00:00Z") },
      { postId: p2, userId: "a", body: "Två", createdAt: new Date("2026-11-28T14:00:00Z") },
    ])
    .returning({ id: comments.id });
  await db.insert(commentReactions).values([
    { commentId: c1.id, userId: "a", emoji: "😂" },
    { commentId: c2.id, userId: "b", emoji: "🙌" },
  ]);

  const page = await withFeedExtras(
    db,
    { posts: [feedPost(p1), feedPost(p2)], nextCursor: null },
    { userId: "a", isAdmin: false },
    new Date("2026-11-29T12:00:00Z"),
  );

  expect(page.posts.map((p) => p.comments.map((c) => [c.body, c.reactions]))).toEqual([
    [["Ett", [{ emoji: "😂", count: 1, names: ["Du"], mine: true }]]],
    [["Två", [{ emoji: "🙌", count: 1, names: ["Mum"], mine: false }]]],
  ]);
});
