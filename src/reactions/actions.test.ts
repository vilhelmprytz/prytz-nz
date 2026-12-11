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
const sendCommentReactionNotice = vi.hoisted(() => vi.fn(async () => {}));
const sendCommentAuthorEmail = vi.hoisted(() => vi.fn(async () => {}));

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
vi.mock("@/notify/admin-notices", () => ({
  noticeDepsFromEnv: () => ({}),
  sendReactionNotice: vi.fn(),
  sendCommentReactionNotice,
}));
vi.mock("@/notify/comment-author", () => ({ sendCommentAuthorEmail }));

const { toggleCommentReactionAction, toggleReactionAction } = await import("./actions");

const mum = { id: "b", name: "Mum", email: "mum@example.com", emailVerified: true };
const vilhelm = { id: "admin", name: "Vilhelm Prytz", email: "admin@example.com", emailVerified: true };
let postId: string;
let commentId: string;
const LAUGH = 2; // 😂 in REACTIONS

beforeEach(async () => {
  state.db = await createTestDb();
  state.hasGate = true;
  state.viewer = { user: mum, isAdmin: false };
  after.mockClear();
  sendCommentReactionNotice.mockClear();
  sendCommentAuthorEmail.mockClear();
  await state.db.insert(user).values([{ id: "a", name: "Erik Prytz", email: "erik@example.com" }, { ...mum }, { ...vilhelm }]);
  [{ id: postId }] = await state.db.insert(posts).values({ status: "published", title: "P" }).returning({ id: posts.id });
  [{ id: commentId }] = await state.db
    .insert(comments)
    .values({ postId, userId: "a", body: "Eriks" })
    .returning({ id: comments.id });
});

test("without the gate: Forbidden, nothing written", async () => {
  state.hasGate = false;
  await expect(toggleCommentReactionAction(postId, commentId, LAUGH)).rejects.toThrow("Forbidden");
  expect(await state.db.select().from(commentReactions)).toEqual([]);
});

test("signed out: needsSignIn, nothing written, no email", async () => {
  state.viewer = { user: null, isAdmin: false };
  expect(await toggleCommentReactionAction(postId, commentId, LAUGH)).toEqual({ needsSignIn: true });
  expect(await state.db.select().from(commentReactions)).toEqual([]);
  expect(after).not.toHaveBeenCalled();
});

test("a reader's reaction is stored, returns that comment's summary as Du, and emails the admin and the comment's author", async () => {
  expect(await toggleCommentReactionAction(postId, commentId, LAUGH)).toEqual({
    reactions: [{ emoji: "😂", count: 1, names: ["Du"], mine: true }],
  });
  expect(await state.db.select().from(commentReactions)).toMatchObject([{ commentId, userId: "b", emoji: "😂" }]);

  expect(after).toHaveBeenCalledTimes(1);
  await after.mock.calls[0][0]();
  const input = { commentId, emoji: "😂", reactor: mum };
  expect(sendCommentReactionNotice).toHaveBeenCalledWith(expect.objectContaining({ db: state.db }), input);
  expect(sendCommentAuthorEmail).toHaveBeenCalledWith(expect.objectContaining({ db: state.db }), input);
});

test("only that comment's reactions come back", async () => {
  const [{ id: other }] = await state.db
    .insert(comments)
    .values({ postId, userId: "a", body: "Annan" })
    .returning({ id: comments.id });
  await state.db.insert(commentReactions).values({ commentId: other, userId: "a", emoji: "❤️" });
  expect(await toggleCommentReactionAction(postId, commentId, LAUGH)).toEqual({
    reactions: [{ emoji: "😂", count: 1, names: ["Du"], mine: true }],
  });
});

test("taking a reaction back sends no email", async () => {
  await toggleCommentReactionAction(postId, commentId, LAUGH);
  after.mockClear();
  expect(await toggleCommentReactionAction(postId, commentId, LAUGH)).toEqual({ reactions: [] });
  expect(after).not.toHaveBeenCalled();
});

test("the admin's reaction emails only the comment's author, and isn't held to the reader limit", async () => {
  state.viewer = { user: vilhelm, isAdmin: true };
  await toggleCommentReactionAction(postId, commentId, LAUGH);
  expect(await state.db.select().from(commentReactions)).toMatchObject([{ userId: "admin" }]);
  expect(after).toHaveBeenCalledTimes(1);
  await after.mock.calls[0][0]();
  expect(sendCommentReactionNotice).not.toHaveBeenCalled();
  expect(sendCommentAuthorEmail).toHaveBeenCalledWith(expect.anything(), { commentId, emoji: "😂", reactor: vilhelm });

  // Off and on 11 more times: every "on" still emails the author.
  for (let i = 0; i < 11; i++) {
    await toggleCommentReactionAction(postId, commentId, LAUGH);
    await toggleCommentReactionAction(postId, commentId, LAUGH);
  }
  expect(after).toHaveBeenCalledTimes(12);
});

test("non-uuid ids → Not found; emoji index 5, -1 or 1.5 → Bad emoji; nothing written", async () => {
  await expect(toggleCommentReactionAction("nope", commentId, LAUGH)).rejects.toThrow("Not found");
  await expect(toggleCommentReactionAction(postId, "nope", LAUGH)).rejects.toThrow("Not found");
  await expect(toggleCommentReactionAction(postId, 42 as unknown as string, LAUGH)).rejects.toThrow("Not found");
  for (const index of [5, -1, 1.5]) {
    await expect(toggleCommentReactionAction(postId, commentId, index)).rejects.toThrow("Bad emoji");
  }
  expect(await state.db.select().from(commentReactions)).toEqual([]);
});

test("10 reaction emails an hour per reader, posts and comments together; after that reacting still works, silently", async () => {
  // Someone no other test reacts as: the email budget lives in memory for the whole file.
  const kusin = { id: "c", name: "Kusin", email: "kusin@example.com", emailVerified: true };
  await state.db.insert(user).values({ ...kusin });
  state.viewer = { user: kusin, isAdmin: false };
  const HEART = 0; // ❤️ in REACTIONS
  // Each "on" is one email: 6 on the post, 4 on the comment.
  for (let i = 0; i < 6; i++) {
    await toggleReactionAction(postId, HEART);
    await toggleReactionAction(postId, HEART);
  }
  for (let i = 0; i < 4; i++) {
    await toggleCommentReactionAction(postId, commentId, LAUGH);
    await toggleCommentReactionAction(postId, commentId, LAUGH);
  }
  expect(after).toHaveBeenCalledTimes(10);

  expect(await toggleCommentReactionAction(postId, commentId, LAUGH)).toEqual({
    reactions: [{ emoji: "😂", count: 1, names: ["Du"], mine: true }],
  });
  expect(await toggleReactionAction(postId, HEART)).toMatchObject({ reactions: [{ emoji: "❤️", mine: true }] });
  expect(after).toHaveBeenCalledTimes(10);
});
