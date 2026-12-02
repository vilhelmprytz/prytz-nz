"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { getViewer } from "@/auth/viewer";
import { getDb, type Db } from "@/db/client";
import { getEnv } from "@/env";
import { assertReader } from "@/gate/access";
import { noticeDepsFromEnv, sendCommentNotice } from "@/notify/admin-notices";
import { UUID_RE } from "@/posts/constants";
import { listCommentReactions } from "@/reactions/comment-repo";
import { parseCommentBody } from "./body";
import { addCommentWithinLimit } from "./limit";
import { addComment, deleteComment, listComments } from "./repo";
import { toCommentViews, type CommentView, type CommentViewer } from "./view";

/** `rateLimited`: the reader has used up their comments for now (see `COMMENT_LIMITS`); nothing was stored. */
export type CommentResult = { needsSignIn: true } | { rateLimited: true } | { comments: CommentView[] };

/** The post's whole list, reactions included: the browser replaces its list with this one. */
async function currentComments(db: Db, postId: string, viewer: CommentViewer): Promise<CommentResult> {
  const [rows, reactionRows] = await Promise.all([listComments(db, [postId]), listCommentReactions(db, [postId])]);
  return { comments: toCommentViews(rows, reactionRows, viewer, new Date()) };
}

export async function addCommentAction(postId: string, body: string): Promise<CommentResult> {
  await assertReader();
  const viewer = await getViewer(await headers());
  if (!viewer.user) return { needsSignIn: true };
  if (typeof postId !== "string" || !UUID_RE.test(postId)) throw new Error("Not found");
  const parsed = parseCommentBody(body);
  if (parsed === null) throw new Error("Bad comment");
  const db = getDb();
  const input = { postId, userId: viewer.user.id, body: parsed };
  if (viewer.isAdmin) await addComment(db, input);
  else if ((await addCommentWithinLimit(db, input, new Date())) === "limited") return { rateLimited: true };
  // One email to the admin per comment (not their own), after the response so posting stays quick.
  if (!viewer.isAdmin) {
    const commenter = viewer.user;
    after(() => sendCommentNotice({ db, ...noticeDepsFromEnv(getEnv()) }, { postId, body: parsed, commenter }));
  }
  return currentComments(db, postId, { userId: viewer.user.id, isAdmin: viewer.isAdmin });
}

/** Deleting something that isn't yours, or is already gone, deletes nothing and returns the list as it is. */
export async function deleteCommentAction(postId: string, commentId: string): Promise<CommentResult> {
  await assertReader();
  const viewer = await getViewer(await headers());
  if (!viewer.user) return { needsSignIn: true };
  for (const id of [postId, commentId]) {
    if (typeof id !== "string" || !UUID_RE.test(id)) throw new Error("Not found");
  }
  const db = getDb();
  await deleteComment(db, { postId, commentId, userId: viewer.user.id, isAdmin: viewer.isAdmin });
  return currentComments(db, postId, { userId: viewer.user.id, isAdmin: viewer.isAdmin });
}
