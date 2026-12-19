"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { useMapHidden } from "@/components/map/use-map-hidden";
import type { FeedItemPage, RoutePoint } from "@/posts/types";
import { SITE_SUBTITLE, SITE_TITLE } from "@/site";
import { CommentSection } from "./CommentSection";
import { Feed, type FeedHandle } from "./Feed";
import { ReactionRow } from "./ReactionRow";
import styles from "./feed.module.css";

const TripMap = dynamic(() => import("@/components/map/TripMap"), { ssr: false });

export function TripLayout({
  initialPage,
  route,
  focusPostId,
  signedIn,
  pendingReact,
  pendingComment,
  pendingCommentReact,
  pendingReply,
  showComment,
}: {
  initialPage: FeedItemPage;
  route: RoutePoint[];
  focusPostId: string | null;
  signedIn: boolean;
  pendingReact: { postId: string; index: number } | null;
  /** The post whose comment box gets focus after the Google round trip. */
  pendingComment: string | null;
  /** The comment reaction tapped before the Google round trip. */
  pendingCommentReact: { postId: string; commentId: string; index: number } | null;
  /** The comment whose Svara was tapped before the Google round trip. */
  pendingReply: { postId: string; commentId: string } | null;
  /** The comment a reply email links to. */
  showComment: { postId: string; commentId: string } | null;
}) {
  const [activeId, setActiveId] = useState<string | null>(focusPostId ?? initialPage.posts[0]?.id ?? null);
  const [mapHidden, setMapHidden] = useMapHidden();
  const feed = useRef<FeedHandle>(null);

  function selectFromMap(id: string) {
    setActiveId(id);
    void feed.current?.showPost(id);
  }

  return (
    <div className={styles.app} data-map-hidden={mapHidden}>
      <Feed
        ref={feed}
        initialPage={initialPage}
        focusPostId={focusPostId}
        activeId={activeId}
        onActiveChange={setActiveId}
        renderExtras={(post) => (
          <>
            <ReactionRow
              postId={post.id}
              initial={post.reactions}
              signedIn={signedIn}
              pendingReact={pendingReact?.postId === post.id ? pendingReact.index : undefined}
            />
            <CommentSection
              postId={post.id}
              initial={post.comments}
              signedIn={signedIn}
              focusBox={pendingComment === post.id}
              pendingReact={pendingCommentReact?.postId === post.id ? pendingCommentReact : undefined}
              pendingReply={pendingReply?.postId === post.id ? pendingReply.commentId : undefined}
              showComment={showComment?.postId === post.id ? showComment.commentId : undefined}
            />
          </>
        )}
        header={
          <header className={styles.top}>
            <div>
              <h1 className={styles.brand}>{SITE_TITLE}</h1>
              <p className={styles.subtitle}>{SITE_SUBTITLE}</p>
            </div>
            {!mapHidden && (
              <button type="button" className={styles.mapToggle} onClick={() => setMapHidden(true)}>
                Dölj kartan
              </button>
            )}
          </header>
        }
      />
      <aside className={styles.mapSlot} data-testid="trip-map" aria-label="Karta över resan">
        {!mapHidden && (
          <TripMap points={route} activeId={activeId} onSelect={selectFromMap} onHide={() => setMapHidden(true)} />
        )}
      </aside>
      {mapHidden && (
        <button type="button" className={styles.showMap} onClick={() => setMapHidden(false)}>
          Visa kartan
        </button>
      )}
    </div>
  );
}
