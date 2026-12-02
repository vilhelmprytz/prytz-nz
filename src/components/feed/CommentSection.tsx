"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/auth/auth-client";
import { COMMENT_MAX_LENGTH } from "@/comments/body";
import { addCommentAction, deleteCommentAction, type CommentResult } from "@/comments/actions";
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
}: {
  postId: string;
  initial: CommentView[];
  signedIn: boolean;
  /** Set after the Google round trip from "Logga in … för att kommentera": focus this post's box. */
  focusBox?: boolean;
  /** Set after the Google round trip: the reaction the reader tapped on one of this post's comments. */
  pendingReact?: { commentId: string; index: number };
}) {
  const router = useRouter();
  const [all, setAll] = useState(initial);
  // A pending reaction may be on a comment the fold would hide.
  const [expanded, setExpanded] = useState(pendingReact !== undefined);
  const [text, setText] = useState("");
  const [canWrite, setCanWrite] = useState(signedIn);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<"failed" | "limited" | null>(null);
  const busy = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const focusDone = useRef(false);
  const reacting = useRef(false);
  const pendingReactDone = useRef(false);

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
      if (apply(await addCommentAction(postId, text))) setText("");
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

  function signIn() {
    void authClient.signIn.social({ provider: "google", callbackURL: `/?post=${postId}&comment=1` });
  }

  useEffect(() => {
    if (!focusBox || focusDone.current) return;
    focusDone.current = true;
    // The feed scrolls the post's top into view in its own effect, which runs after this one; focus after that, or
    // the box ends up below the fold.
    requestAnimationFrame(() => {
      box.current?.focus({ preventScroll: true });
      box.current?.scrollIntoView({ block: "center" });
    });
    router.replace(`/?post=${postId}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focus once, after the Google round trip
  }, [focusBox]);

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
            <li key={c.id} data-testid="comment">
              <div className={styles.commentMeta}>
                <span className={styles.commentName}>{c.name}</span>
                <span aria-hidden="true">·</span>
                <time dateTime={c.createdAt}>{c.when}</time>
                {c.canDelete && (
                  <button type="button" className={styles.commentDelete} onClick={() => void remove(c.id)}>
                    Ta bort
                  </button>
                )}
              </div>
              <p className={styles.commentBody}>{c.body}</p>
              <CommentReactions reactions={c.reactions} onToggle={(index) => void toggleReaction(c.id, index)} />
            </li>
          ))}
        </ul>
      )}
      {canWrite ? (
        <form className={styles.commentForm} onSubmit={(e) => void send(e)}>
          <textarea
            ref={box}
            className={styles.commentBox}
            aria-label="Skriv en kommentar"
            placeholder="Skriv en kommentar…"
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
