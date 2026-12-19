import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import type { Viewer } from "@/auth/viewer";
import type { Db } from "@/db/client";
import { commentReactions, comments, posts, user } from "@/db/schema";
import { createTestDb } from "@/db/test-db";

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  hasGate: true,
  viewer: { user: null, isAdmin: false } as Viewer,
}));

const after = vi.hoisted(() => vi.fn<(callback: () => unknown) => void>());
type Send = (deps: { db: unknown; mailer?: unknown }, input: unknown) => Promise<void>;
const sendCommentNotice = vi.hoisted(() => vi.fn<Send>(async () => {}));
const sendCommentReplyEmail = vi.hoisted(() => vi.fn<Send>(async () => {}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/server", () => ({ after }));
vi.mock("@/gate/access", () => ({
  assertReader: async () => {
    if (!state.hasGate) throw new Error("Forbidden");
  },
}));
vi.mock("@/auth/viewer", () => ({ getViewer: async () => state.viewer }));
vi.mock("@/db/client", () => ({ getDb: () => state.db }));
vi.mock("@/env", () => ({ getEnv: () => ({}) }));
// A new mailer each time, as the real one: each send closes the mailer it was given.
vi.mock("@/notify/admin-notices", () => ({ noticeDepsFromEnv: () => ({ mailer: {} }), sendCommentNotice }));
vi.mock("@/notify/comment-reply", () => ({ sendCommentReplyEmail }));

const { addCommentAction, deleteCommentAction } = await import("./actions");

/**
 * The input of a send's only call, on this test's database. Not `toHaveBeenCalledWith`: on a mismatch it prints the
 * arguments, and the deps carry the whole database, which takes minutes to format.
 */
function onlyInput(send: typeof sendCommentNotice): unknown {
  expect(send.mock.calls.length).toBe(1);
  expect(send.mock.calls[0][0].db === state.db).toBe(true);
  return send.mock.calls[0][1];
}

const mum = { id: "b", name: "Mum", email: "mum@example.com", emailVerified: true };
const vilhelm = { id: "admin", name: "Vilhelm Prytz", email: "admin@example.com", emailVerified: true };
let postId: string;

beforeEach(async () => {
  state.db = await createTestDb();
  state.hasGate = true;
  state.viewer = { user: mum, isAdmin: false };
  after.mockClear();
  sendCommentNotice.mockClear();
  sendCommentReplyEmail.mockClear();
  await state.db.insert(user).values([
    { id: "a", name: "Erik Prytz", email: "erik@example.com" },
    { ...mum },
    { ...vilhelm },
  ]);
  [{ id: postId }] = await state.db.insert(posts).values({ status: "published", title: "P" }).returning({ id: posts.id });
});

test("without the gate, both actions throw Forbidden and write nothing", async () => {
  state.hasGate = false;
  const [c] = await state.db.insert(comments).values({ postId, userId: "b", body: "Hej" }).returning({ id: comments.id });
  await expect(addCommentAction(postId, "Hej")).rejects.toThrow("Forbidden");
  await expect(deleteCommentAction(postId, c.id)).rejects.toThrow("Forbidden");
  expect(await state.db.select().from(comments)).toHaveLength(1);
});

test("signed out (session expired): needsSignIn, nothing written", async () => {
  state.viewer = { user: null, isAdmin: false };
  const [c] = await state.db.insert(comments).values({ postId, userId: "b", body: "Hej" }).returning({ id: comments.id });
  expect(await addCommentAction(postId, "Ny")).toEqual({ needsSignIn: true });
  expect(await deleteCommentAction(postId, c.id)).toEqual({ needsSignIn: true });
  expect((await state.db.select().from(comments)).map((r) => r.body)).toEqual(["Hej"]);
  expect(after).not.toHaveBeenCalled();
});

test("a reader's comment is stored trimmed, returned in the list, and schedules one admin email", async () => {
  const result = await addCommentAction(postId, "  Vilken utsikt!\nVar det kallt?  ");
  expect(result).toMatchObject({
    comments: [{ name: "Mum", body: "Vilken utsikt!\nVar det kallt?", canDelete: true }],
  });
  expect((await state.db.select().from(comments)).map((r) => r.body)).toEqual(["Vilken utsikt!\nVar det kallt?"]);

  expect(after).toHaveBeenCalledTimes(1);
  await after.mock.calls[0][0]();
  expect(onlyInput(sendCommentNotice)).toEqual({
    postId,
    body: "Vilken utsikt!\nVar det kallt?",
    commenter: mum,
    replyToUserId: null,
  });
  expect(sendCommentReplyEmail.mock.calls.length).toBe(0);
});

test("the admin's own comment sends no email", async () => {
  state.viewer = { user: vilhelm, isAdmin: true };
  await addCommentAction(postId, "Iskallt. Men värt det.");
  expect(await state.db.select().from(comments)).toHaveLength(1);
  expect(after).not.toHaveBeenCalled();
});

test("a reader's 6th comment in 10 minutes is refused: rateLimited, not stored, no email", async () => {
  for (let i = 1; i <= 5; i++) expect(await addCommentAction(postId, `Nr ${i}`)).toHaveProperty("comments");
  expect(await addCommentAction(postId, "Nr 6")).toEqual({ rateLimited: true });
  expect(await state.db.select().from(comments)).toHaveLength(5);
  expect(after).toHaveBeenCalledTimes(5);
});

test("the admin has no comment limit", async () => {
  state.viewer = { user: vilhelm, isAdmin: true };
  for (let i = 1; i <= 6; i++) expect(await addCommentAction(postId, `Nr ${i}`)).toHaveProperty("comments");
  expect(await state.db.select().from(comments)).toHaveLength(6);
});

test("an empty body throws 'Bad comment'; a non-uuid post id throws 'Not found'", async () => {
  await expect(addCommentAction(postId, " \n ")).rejects.toThrow("Bad comment");
  await expect(addCommentAction(postId, 42 as unknown as string)).rejects.toThrow("Bad comment");
  await expect(addCommentAction("nope", "Hej")).rejects.toThrow("Not found");
  await expect(deleteCommentAction(postId, "nope")).rejects.toThrow("Not found");
  expect(await state.db.select().from(comments)).toEqual([]);
});

test("deleting someone else's comment, or one already gone, returns the current list unchanged", async () => {
  const [theirs] = await state.db
    .insert(comments)
    .values({ postId, userId: "a", body: "Eriks" })
    .returning({ id: comments.id });

  const notMine = await deleteCommentAction(postId, theirs.id);
  expect(notMine).toMatchObject({ comments: [{ id: theirs.id, body: "Eriks", canDelete: false }] });

  const gone = await deleteCommentAction(postId, "00000000-0000-0000-0000-000000000000");
  expect(gone).toMatchObject({ comments: [{ id: theirs.id }] });

  state.viewer = { user: vilhelm, isAdmin: true };
  expect(await deleteCommentAction(postId, theirs.id)).toEqual({ comments: [] });
});

test("adding or deleting a comment returns the list with other comments' reactions intact", async () => {
  const [eriks] = await state.db
    .insert(comments)
    .values({ postId, userId: "a", body: "Eriks" })
    .returning({ id: comments.id });
  await state.db.insert(commentReactions).values({ commentId: eriks.id, userId: "admin", emoji: "❤️" });
  const vilhelmsHeart = [{ emoji: "❤️", count: 1, names: ["Vilhelm"], mine: false }];

  const added = await addCommentAction(postId, "Mums");
  expect(added).toMatchObject({ comments: [{ id: eriks.id, reactions: vilhelmsHeart }, { body: "Mums", reactions: [] }] });

  const mine = "comments" in added ? added.comments[1].id : "";
  const deleted = await deleteCommentAction(postId, mine);
  expect(deleted).toEqual({ comments: [expect.objectContaining({ id: eriks.id, reactions: vilhelmsHeart })] });
});

async function eriksComment(): Promise<string> {
  const [c] = await state.db
    .insert(comments)
    // A minute back: two comments with the same timestamp would list in random (id) order.
    .values({ postId, userId: "a", body: "Var det kallt?", createdAt: new Date(Date.now() - 60_000) })
    .returning({ id: comments.id });
  return c.id;
}

test("a reader's reply stores whom it answers, returns replyTo, and schedules the admin email and the reply email", async () => {
  const eriks = await eriksComment();
  const result = await addCommentAction(postId, "Iskallt.", eriks);
  expect(result).toMatchObject({ comments: [{ id: eriks, replyTo: null }, { body: "Iskallt.", replyTo: "Erik Prytz" }] });
  const [, reply] = await state.db.select().from(comments).orderBy(comments.createdAt);
  expect(reply).toMatchObject({ userId: "b", replyToUserId: "a", replyToCommentId: eriks });

  expect(after).toHaveBeenCalledTimes(1);
  await after.mock.calls[0][0]();
  expect(onlyInput(sendCommentNotice)).toEqual({ postId, body: "Iskallt.", commenter: mum, replyToUserId: "a" });
  expect(onlyInput(sendCommentReplyEmail)).toEqual({ commentId: reply.id, replier: { id: "b", name: "Mum" } });
  // The admin email closes its mailer, so the reply email needs its own.
  expect(sendCommentNotice.mock.calls[0][0].mailer === sendCommentReplyEmail.mock.calls[0][0].mailer).toBe(false);
});

test("the admin's reply schedules only the reply email", async () => {
  state.viewer = { user: vilhelm, isAdmin: true };
  const eriks = await eriksComment();
  await addCommentAction(postId, "Iskallt.", eriks);
  expect(after).toHaveBeenCalledTimes(1);
  await after.mock.calls[0][0]();
  expect(sendCommentNotice.mock.calls.length).toBe(0);
  expect(onlyInput(sendCommentReplyEmail)).toEqual({
    commentId: expect.any(String),
    replier: { id: "admin", name: "Vilhelm Prytz" },
  });
});

test("a reply to a comment deleted meanwhile is saved as an ordinary comment and emails only the admin", async () => {
  const eriks = await eriksComment();
  await state.db.delete(comments).where(eq(comments.id, eriks));
  const result = await addCommentAction(postId, "Iskallt.", eriks);
  expect(result).toMatchObject({ comments: [{ body: "Iskallt.", replyTo: null }] });
  await after.mock.calls[0][0]();
  expect(onlyInput(sendCommentNotice)).toMatchObject({ replyToUserId: null });
  expect(sendCommentReplyEmail.mock.calls.length).toBe(0);
});

test("a malformed replyToCommentId throws 'Not found' and stores nothing", async () => {
  await expect(addCommentAction(postId, "Hej", "nope")).rejects.toThrow("Not found");
  await expect(addCommentAction(postId, "Hej", 42 as unknown as string)).rejects.toThrow("Not found");
  expect(await state.db.select().from(comments)).toEqual([]);
  expect(after).not.toHaveBeenCalled();
});
