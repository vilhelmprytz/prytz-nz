import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import type { Db } from "@/db/client";
import { comments, postEmailSubscribers, posts, user } from "@/db/schema";
import { createTestDb } from "@/db/test-db";
import { addComment, deleteComment, listComments } from "./repo";

let db: Db;
let postId: string;
let otherPostId: string;
let draftId: string;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "a", name: "Erik Prytz", email: "erik@example.com", emailVerified: true },
    { id: "b", name: "Mum", email: "mum@example.com", emailVerified: true },
  ]);
  [{ id: postId }, { id: otherPostId }] = await db
    .insert(posts)
    .values([
      { status: "published", title: "P" },
      { status: "published", title: "Q" },
    ])
    .returning({ id: posts.id });
  [{ id: draftId }] = await db.insert(posts).values({ status: "draft" }).returning({ id: posts.id });
});

test("addComment stores the text and puts the commenter on the list as 'comment'", async () => {
  await addComment(db, { postId, userId: "a", body: "Vilken utsikt!\nVar det kallt?" });
  expect(await db.select().from(comments)).toMatchObject([{ postId, userId: "a", body: "Vilken utsikt!\nVar det kallt?" }]);
  expect(await db.select().from(postEmailSubscribers)).toMatchObject([{ userId: "a", source: "comment" }]);
});

test("addComment refuses a draft or missing post (Not found) and an untrimmed or empty body (Bad comment), adding nobody to the list", async () => {
  await expect(addComment(db, { postId: draftId, userId: "a", body: "Hej" })).rejects.toThrow("Not found");
  await expect(
    addComment(db, { postId: "00000000-0000-0000-0000-000000000000", userId: "a", body: "Hej" }),
  ).rejects.toThrow("Not found");
  await expect(addComment(db, { postId, userId: "a", body: " Hej " })).rejects.toThrow("Bad comment");
  await expect(addComment(db, { postId, userId: "a", body: "" })).rejects.toThrow("Bad comment");
  await expect(addComment(db, { postId, userId: "a", body: "x".repeat(2001) })).rejects.toThrow("Bad comment");
  expect(await db.select().from(comments)).toEqual([]);
  expect(await db.select().from(postEmailSubscribers)).toEqual([]);
});

test("listComments: several posts in one call, oldest first, with names; [] for no ids", async () => {
  await db.insert(comments).values([
    { postId, userId: "b", body: "Andra", createdAt: new Date("2026-11-28T14:00:00Z") },
    { postId: otherPostId, userId: "a", body: "Annan", createdAt: new Date("2026-11-28T13:30:00Z") },
    { postId, userId: "a", body: "Första", createdAt: new Date("2026-11-28T13:00:00Z") },
  ]);
  const rows = await listComments(db, [postId, otherPostId]);
  expect(rows.map((r) => [r.postId === postId ? "P" : "Q", r.name, r.body])).toEqual([
    ["P", "Erik Prytz", "Första"],
    ["Q", "Erik Prytz", "Annan"],
    ["P", "Mum", "Andra"],
  ]);
  expect(rows[0]).toMatchObject({ userId: "a", createdAt: new Date("2026-11-28T13:00:00Z") });
  expect(await listComments(db, [])).toEqual([]);
});

test("deleteComment: the author can; the admin can; another reader can't (false, row kept)", async () => {
  const [mine, theirs] = await db
    .insert(comments)
    .values([
      { postId, userId: "a", body: "Min" },
      { postId, userId: "b", body: "Deras" },
    ])
    .returning({ id: comments.id });

  expect(await deleteComment(db, { postId, commentId: theirs.id, userId: "a", isAdmin: false })).toBe(false);
  expect(await db.select().from(comments)).toHaveLength(2);

  expect(await deleteComment(db, { postId, commentId: mine.id, userId: "a", isAdmin: false })).toBe(true);
  expect(await deleteComment(db, { postId, commentId: theirs.id, userId: "admin", isAdmin: true })).toBe(true);
  expect(await db.select().from(comments)).toEqual([]);
});

test("deleteComment: an id that's already gone, or on another post → false", async () => {
  const [c] = await db.insert(comments).values({ postId, userId: "a", body: "Hej" }).returning({ id: comments.id });
  expect(await deleteComment(db, { postId: otherPostId, commentId: c.id, userId: "a", isAdmin: true })).toBe(false);
  expect(await deleteComment(db, { postId, commentId: c.id, userId: "a", isAdmin: false })).toBe(true);
  expect(await deleteComment(db, { postId, commentId: c.id, userId: "a", isAdmin: false })).toBe(false);
});

test("listComments leaves out comments on posts that aren't published (any more)", async () => {
  await db.insert(comments).values([
    { postId, userId: "a", body: "Synlig" },
    { postId: otherPostId, userId: "a", body: "Avpublicerad" },
  ]);
  await db.update(posts).set({ status: "draft" }).where(eq(posts.id, otherPostId));
  expect((await listComments(db, [postId, otherPostId])).map((r) => r.body)).toEqual(["Synlig"]);
});

test("a failed insert doesn't carry the comment text in its error", async () => {
  const error = await addComment(db, { postId, userId: "nobody", body: "hemlig text" }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
  expect(String((error as Error).message)).not.toContain("hemlig text");
  expect((error as Error).cause).toBeUndefined();
});

test("addComment with replyToCommentId stores the comment and its author, and returns them", async () => {
  const [eriks] = await db.insert(comments).values({ postId, userId: "a", body: "Var det kallt?" }).returning({ id: comments.id });
  const added = await addComment(db, { postId, userId: "b", body: "Iskallt.", replyToCommentId: eriks.id });
  expect(added).toEqual({ id: expect.any(String), replyToUserId: "a" });
  const [row] = await db.select().from(comments).where(eq(comments.id, added.id));
  expect(row).toMatchObject({ userId: "b", body: "Iskallt.", replyToUserId: "a", replyToCommentId: eriks.id });
});

test("a reply to a comment on another post, a missing comment, or your own comment is stored as an ordinary comment", async () => {
  const [elsewhere, mine] = await db
    .insert(comments)
    .values([
      { postId: otherPostId, userId: "a", body: "Annan" },
      { postId, userId: "b", body: "Min" },
    ])
    .returning({ id: comments.id });
  for (const replyToCommentId of [elsewhere.id, "00000000-0000-0000-0000-000000000000", mine.id]) {
    const added = await addComment(db, { postId, userId: "b", body: "Svar", replyToCommentId });
    expect(added.replyToUserId).toBeNull();
    const [row] = await db.select().from(comments).where(eq(comments.id, added.id));
    expect(row).toMatchObject({ body: "Svar", replyToUserId: null, replyToCommentId: null });
  }
});

test("listComments returns replyToName: the name, null for ordinary comments", async () => {
  const [eriks] = await db
    .insert(comments)
    .values({ postId, userId: "a", body: "Var det kallt?", createdAt: new Date("2026-11-28T13:00:00Z") })
    .returning({ id: comments.id });
  await db.insert(comments).values({
    postId,
    userId: "b",
    body: "Iskallt.",
    replyToUserId: "a",
    replyToCommentId: eriks.id,
    createdAt: new Date("2026-11-28T14:00:00Z"),
  });
  const rows = await listComments(db, [postId]);
  expect(rows.map((r) => [r.name, r.body, r.replyToName])).toEqual([
    ["Erik Prytz", "Var det kallt?", null],
    ["Mum", "Iskallt.", "Erik Prytz"],
  ]);
});
