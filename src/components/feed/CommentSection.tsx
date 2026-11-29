"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/auth/auth-client";
import { COMMENT_MAX_LENGTH } from "@/comments/body";
import { addCommentAction, deleteCommentAction, type CommentResult } from "@/comments/actions";
import { visibleComments, type CommentView } from "@/comments/view";
import styles from "./feed.module.css";

export function CommentSection({
  postId,
  initial,
  signedIn,
  focusBox,
}: {
  postId: string;
  initial: CommentView[];
  signedIn: boolean;
  /** Set after the Google round trip from "Logga in … för att kommentera": focus this post's box. */
  focusBox?: boolean;
}) {
  const router = useRouter();
  const [all, setAll] = useState(initial);
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState("");
  const [canWrite, setCanWrite] = useState(signedIn);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const focusDone = useRef(false);

  /** Applies a server answer; true when it carried the list. */
  function apply(result: CommentResult): boolean {
    if ("comments" in result) {
      setAll(result.comments);
      return true;
    }
    setCanWrite(false);
    return false;
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || !text.trim()) return;
    busy.current = true;
    setSending(true);
    setFailed(false);
    try {
      if (apply(await addCommentAction(postId, text))) setText("");
    } catch {
      setFailed(true);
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
            {failed && (
              <p role="alert" className={styles.commentError}>
                Kunde inte skicka. Försök igen.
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
