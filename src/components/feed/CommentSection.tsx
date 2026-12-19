"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/auth/auth-client";
import { COMMENT_MAX_LENGTH } from "@/comments/body";
import { addCommentAction, deleteCommentAction, type CommentResult } from "@/comments/actions";
import { replyCallback } from "@/comments/pending";
import { visibleComments, type CommentView } from "@/comments/view";
import { toggleCommentReactionAction } from "@/reactions/actions";
import { REACTIONS } from "@/reactions/emoji";
import { commentReactCallback } from "@/reactions/pending";
import { toggleInSummary, type ReactionSummary } from "@/reactions/summary";
import { CommentReactions } from "./CommentReactions";
import styles from "./feed.module.css";

export function CommentSection({
  postId,
  initial,
  signedIn,
  focusBox,
  pendingReact,
  pendingReply,
  showComment,
}: {
  postId: string;
  initial: CommentView[];
  signedIn: boolean;
  /** Set after the Google round trip from "Logga in … för att kommentera": focus this post's box. */
  focusBox?: boolean;
  /** Set after the Google round trip: the reaction the reader tapped on one of this post's comments. */
  pendingReact?: { commentId: string; index: number };
  /** Set after the Google round trip from Svara: the comment to answer. */
  pendingReply?: string;
  /** Set from a reply email's link: the comment to open the list at. */
  showComment?: string;
}) {
  const router = useRouter();
  const [all, setAll] = useState(initial);
  // A pending reaction, or the comment an email links to, may be on a comment the fold would hide.
  const [expanded, setExpanded] = useState(
    pendingReact !== undefined || (showComment !== undefined && initial.some((c) => c.id === showComment)),
  );
  const [text, setText] = useState("");
  /**
   * Svara was tapped: the next comment answers this one. Back from Google after Svara, that comment, unless it's gone
   * by now or turned out to be your own.
   */
  const [replyingTo, setReplyingTo] = useState<{ commentId: string; name: string } | null>(() => {
    const answering = pendingReply ? initial.find((c) => c.id === pendingReply && c.canReply) : undefined;
    return answering ? { commentId: answering.id, name: answering.name } : null;
  });
  const [canWrite, setCanWrite] = useState(signedIn);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<"failed" | "limited" | null>(null);
  // Only while that comment is still in the list: once it's deleted, the next comment is an ordinary one.
  const replying = replyingTo && all.some((c) => c.id === replyingTo.commentId) ? replyingTo : null;
  const busy = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const focusDone = useRef(false);
  const reacting = useRef(false);
  const pendingReactDone = useRef(false);
  const showDone = useRef(false);

  /** Applies a server answer; true when it carried the list. */
  function apply(result: CommentResult): boolean {
    if ("comments" in result) {
      setAll(result.comments);
      return true;
    }
    // Over the comment limit: keep the text so they can send it later.
    if ("rateLimited" in result) setError("limited");
    else setCanWrite(false);
    return false;
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || !text.trim()) return;
    busy.current = true;
    setSending(true);
    setError(null);
    try {
      if (apply(await addCommentAction(postId, text, replying?.commentId ?? null))) {
        setText("");
        setReplyingTo(null);
      }
    } catch {
      setError("failed");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function remove(commentId: string) {
    if (!window.confirm("Ta bort kommentaren?")) return;
    try {
      apply(await deleteCommentAction(postId, commentId));
    } catch {
      // Leave the list as it is.
    }
  }

  function setReactions(commentId: string, reactions: ReactionSummary[]) {
    setAll((list) => list.map((c) => (c.id === commentId ? { ...c, reactions } : c)));
  }

  async function toggleReaction(commentId: string, index: number) {
    if (!canWrite) {
      await authClient.signIn.social({ provider: "google", callbackURL: commentReactCallback(postId, commentId, index) });
      return;
    }
    const before = all.find((c) => c.id === commentId)?.reactions;
    if (reacting.current || !before) return;
    reacting.current = true;
    setReactions(commentId, toggleInSummary(before, REACTIONS[index]));
    try {
      const result = await toggleCommentReactionAction(postId, commentId, index);
      if ("reactions" in result) {
        setReactions(commentId, result.reactions);
      } else {
        // Signed out since the page loaded: undo, and the next tap starts sign-in.
        setReactions(commentId, before);
        setCanWrite(false);
      }
    } catch {
      setReactions(commentId, before);
    } finally {
      reacting.current = false;
    }
  }

  function focusBoxInView() {
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: "center" });
  }

  function startReply(comment: CommentView) {
    if (!canWrite) {
      void authClient.signIn.social({ provider: "google", callbackURL: replyCallback(postId, comment.id) });
      return;
    }
    setReplyingTo({ commentId: comment.id, name: comment.name });
    focusBoxInView();
  }

  function signIn() {
    void authClient.signIn.social({ provider: "google", callbackURL: `/?post=${postId}&comment=1` });
  }

  useEffect(() => {
    if ((!focusBox && !pendingReply) || focusDone.current) return;
    focusDone.current = true;
    // The feed scrolls the post's top into view in its own effect, which runs after this one; focus after that, or
    // the box ends up below the fold.
    requestAnimationFrame(focusBoxInView);
    router.replace(`/?post=${postId}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focus once, after the Google round trip
  }, [focusBox, pendingReply]);

  useEffect(() => {
    if (!showComment || showDone.current) return;
    showDone.current = true;
    // The list starts expanded when the comment is in it; a deleted one just opens the post. After the feed's own
    // scroll, as above.
    if (initial.some((c) => c.id === showComment)) {
      requestAnimationFrame(() =>
        document.getElementById(`comment-${showComment}`)?.scrollIntoView({ block: "center" }),
      );
    }
    router.replace(`/?post=${postId}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- show once, from the email link
  }, [showComment]);

  useEffect(() => {
    if (!pendingReact || pendingReactDone.current) return;
    pendingReactDone.current = true;
    const { commentId, index } = pendingReact;
    const comment = initial.find((c) => c.id === commentId);
    const alreadyMine = comment?.reactions.some((r) => r.emoji === REACTIONS[index] && r.mine) ?? false;
    // A comment deleted since the tap gets nothing; the URL is cleaned either way.
    const apply =
      !comment || alreadyMine
        ? Promise.resolve()
        : toggleCommentReactionAction(postId, commentId, index).then((result) => {
            if ("reactions" in result) setReactions(commentId, result.reactions);
          });
    void apply.catch(() => {}).finally(() => router.replace(`/?post=${postId}`, { scroll: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- apply the pending reaction once
  }, [pendingReact]);

  const { shown, collapsed } = visibleComments(all, expanded);

  return (
    <section className={styles.comments} data-testid="comments" aria-label="Kommentarer">
      {collapsed && (
        <button type="button" className={styles.commentMore} onClick={() => setExpanded(true)}>
          Visa alla {all.length} kommentarer
        </button>
      )}
      {shown.length > 0 && (
        <ul className={styles.commentList}>
          {shown.map((c) => (
            <li key={c.id} id={`comment-${c.id}`} data-testid="comment">
              <div className={styles.commentMeta}>
                <span className={styles.commentName}>{c.name}</span>
                <span aria-hidden="true">·</span>
                <time dateTime={c.createdAt}>{c.when}</time>
                {c.canReply && (
                  <button type="button" className={styles.commentReply} onClick={() => startReply(c)}>
                    Svara
                  </button>
                )}
                {c.canDelete && (
                  <button type="button" className={styles.commentDelete} onClick={() => void remove(c.id)}>
                    Ta bort
                  </button>
                )}
              </div>
              <p className={styles.commentBody}>
                {c.replyTo !== null && (
                  <>
                    <span className={styles.commentReplyTo}>@{c.replyTo}</span>{" "}
                  </>
                )}
                {c.body}
              </p>
              <CommentReactions reactions={c.reactions} onToggle={(index) => void toggleReaction(c.id, index)} />
            </li>
          ))}
        </ul>
      )}
      {canWrite ? (
        <form className={styles.commentForm} onSubmit={(e) => void send(e)}>
          {replying && (
            <div className={styles.commentReplying}>
              <span>Svarar {replying.name}</span>
              <button
                type="button"
                className={styles.commentReplyCancel}
                aria-label="Svara inte"
                onClick={() => setReplyingTo(null)}
              >
                ✕
              </button>
            </div>
          )}
          <textarea
            ref={box}
            className={styles.commentBox}
            aria-label="Skriv en kommentar"
            placeholder={replying ? "Skriv ett svar…" : "Skriv en kommentar…"}
            maxLength={COMMENT_MAX_LENGTH}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className={styles.commentActions}>
            {error && (
              <p role="alert" className={styles.commentError}>
                {error === "limited" ? "Vänta en stund innan du kommenterar igen." : "Kunde inte skicka. Försök igen."}
              </p>
            )}
            <button type="submit" className={styles.commentSend} disabled={sending || !text.trim()}>
              Skicka
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className={styles.commentSignIn} onClick={signIn}>
          Logga in med Google för att kommentera
        </button>
      )}
    </section>
  );
}
