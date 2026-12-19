"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { getViewer } from "@/auth/viewer";
import { getDb, type Db } from "@/db/client";
import { getEnv } from "@/env";
import { assertReader } from "@/gate/access";
import { noticeDepsFromEnv, sendCommentNotice } from "@/notify/admin-notices";
import { sendCommentReplyEmail } from "@/notify/comment-reply";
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

/**
 * `replyToCommentId`, from Svara: the comment this one answers. The server decides whom that pings (see `addComment`);
 * a comment that's gone by now makes this an ordinary comment.
 */
export async function addCommentAction(
  postId: string,
  body: string,
  replyToCommentId?: string | null,
): Promise<CommentResult> {
  await assertReader();
  const viewer = await getViewer(await headers());
  if (!viewer.user) return { needsSignIn: true };
  if (typeof postId !== "string" || !UUID_RE.test(postId)) throw new Error("Not found");
  if (replyToCommentId != null && (typeof replyToCommentId !== "string" || !UUID_RE.test(replyToCommentId))) {
    throw new Error("Not found");
  }
  const parsed = parseCommentBody(body);
  if (parsed === null) throw new Error("Bad comment");
  const db = getDb();
  const input = { postId, userId: viewer.user.id, body: parsed, replyToCommentId };
  const added = viewer.isAdmin ? await addComment(db, input) : await addCommentWithinLimit(db, input, new Date());
  if (added === "limited") return { rateLimited: true };
  // After the response so posting stays quick: one email to the admin per comment (not their own), and one to the
  // person a reply answers. Each send closes the mailer it's given, so each gets its own.
  const commenter = viewer.user;
  const toAdmin = !viewer.isAdmin;
  const { replyToUserId } = added;
  if (toAdmin || replyToUserId) {
    after(async () => {
      const deps = () => ({ db, ...noticeDepsFromEnv(getEnv()) });
      if (toAdmin) await sendCommentNotice(deps(), { postId, body: parsed, commenter, replyToUserId });
      if (replyToUserId) {
        await sendCommentReplyEmail(deps(), { commentId: added.id, replier: { id: commenter.id, name: commenter.name } });
      }
    });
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
