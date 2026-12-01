import type { Db } from "@/db/client";
import { listComments } from "@/comments/repo";
import { toCommentViews, type CommentViewer } from "@/comments/view";
import { listCommentReactions } from "@/reactions/comment-repo";
import { listReactions } from "@/reactions/repo";
import { summarizeReactions } from "@/reactions/summary";
import type { FeedItemPage, FeedPage } from "./types";

/** Adds each post's reactions, comments and comment reactions: one query each for the whole page, never one per post. */
export async function withFeedExtras(
  db: Db,
  page: FeedPage,
  viewer: CommentViewer,
  now: Date = new Date(),
): Promise<FeedItemPage> {
  const ids = page.posts.map((p) => p.id);
  const [reactionRows, commentRows, commentReactionRows] = await Promise.all([
    listReactions(db, ids),
    listComments(db, ids),
    listCommentReactions(db, ids),
  ]);
  return {
    nextCursor: page.nextCursor,
    posts: page.posts.map((post) =>
      Object.assign({}, post, {
        reactions: summarizeReactions(
          reactionRows.filter((r) => r.postId === post.id),
          viewer.userId,
        ),
        comments: toCommentViews(
          commentRows.filter((c) => c.postId === post.id),
          commentReactionRows,
          viewer,
          now,
        ),
      }),
    ),
  };
}
