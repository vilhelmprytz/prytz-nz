"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { getViewer } from "@/auth/viewer";
import { getDb } from "@/db/client";
import { getEnv } from "@/env";
import { assertReader } from "@/gate/access";
import { noticeDepsFromEnv, sendCommentReactionNotice, sendReactionNotice } from "@/notify/admin-notices";
import { sendCommentAuthorEmail } from "@/notify/comment-author";
import { reactionEmails } from "@/notify/throttle";
import { UUID_RE } from "@/posts/constants";
import { listCommentReactions, toggleCommentReaction } from "./comment-repo";
import { REACTIONS } from "./emoji";
import { listReactions, toggleReaction } from "./repo";
import { summarizeReactions, type ReactionSummary } from "./summary";

export async function toggleReactionAction(
  postId: string,
  emojiIndex: number,
): Promise<{ needsSignIn: true } | { reactions: ReactionSummary[] }> {
  await assertReader();
  const viewer = await getViewer(await headers());
  if (!viewer.user) return { needsSignIn: true };
  const emoji = REACTIONS[emojiIndex];
  if (!emoji) throw new Error("Bad emoji");
  const db = getDb();
  const result = await toggleReaction(db, { postId, userId: viewer.user.id, emoji });
  // One email to the admin per added reaction (not their own, and within `reactionEmails`), after the response so
  // reacting stays instant.
  if (result === "added" && !viewer.isAdmin && reactionEmails.take(viewer.user.id, Date.now())) {
    const reactor = viewer.user;
    after(() => sendReactionNotice({ db, ...noticeDepsFromEnv(getEnv()) }, { postId, emoji, reactor }));
  }
  return { reactions: summarizeReactions(await listReactions(db, [postId]), viewer.user.id) };
}

/** Like `toggleReactionAction`, on a comment of `postId`. Returns that comment's reactions. */
export async function toggleCommentReactionAction(
  postId: string,
  commentId: string,
  emojiIndex: number,
): Promise<{ needsSignIn: true } | { reactions: ReactionSummary[] }> {
  await assertReader();
  const viewer = await getViewer(await headers());
  if (!viewer.user) return { needsSignIn: true };
  for (const id of [postId, commentId]) {
    if (typeof id !== "string" || !UUID_RE.test(id)) throw new Error("Not found");
  }
  const emoji = REACTIONS[emojiIndex];
  if (!emoji) throw new Error("Bad emoji");
  const db = getDb();
  const result = await toggleCommentReaction(db, { postId, commentId, userId: viewer.user.id, emoji });
  // Per added reaction: one email to the admin (as for posts; not for their own) and one to the comment's author (see
  // `sendCommentAuthorEmail`). A reader's reaction counts once against their `reactionEmails` budget; the admin has none.
  if (result === "added" && (viewer.isAdmin || reactionEmails.take(viewer.user.id, Date.now()))) {
    const reactor = viewer.user;
    const toAdmin = !viewer.isAdmin;
    after(async () => {
      // Each send opens and closes its own connection.
      if (toAdmin) await sendCommentReactionNotice({ db, ...noticeDepsFromEnv(getEnv()) }, { commentId, emoji, reactor });
      await sendCommentAuthorEmail({ db, ...noticeDepsFromEnv(getEnv()) }, { commentId, emoji, reactor });
    });
  }
  const rows = (await listCommentReactions(db, [postId])).filter((r) => r.commentId === commentId);
  return { reactions: summarizeReactions(rows, viewer.user.id) };
}
