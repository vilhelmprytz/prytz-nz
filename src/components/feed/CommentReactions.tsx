"use client";

import { useRef, useState } from "react";
import { REACTIONS } from "@/reactions/emoji";
import { formatReactors, type ReactionSummary } from "@/reactions/summary";
import styles from "./feed.module.css";

/** Chips for the emoji people used on a comment, and ☺ to pick any of the five and see who reacted. */
export function CommentReactions({
  reactions,
  onToggle,
}: {
  reactions: ReactionSummary[];
  /** The reader taps `REACTIONS[index]`; the comment section does the rest, sign-in included. */
  onToggle: (index: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const reactButton = useRef<HTMLButtonElement>(null);

  return (
    <div className={styles.commentReactions} data-testid="comment-reactions">
      <div className={styles.commentChips}>
        {reactions.map((s) => (
          <button
            key={s.emoji}
            type="button"
            aria-pressed={s.mine}
            title={s.names.join(", ")}
            className={s.mine ? styles.commentChipMine : styles.commentChip}
            onClick={() => onToggle(REACTIONS.indexOf(s.emoji))}
          >
            {s.emoji} <span className={styles.reactionCount}>{s.count}</span>
          </button>
        ))}
        <button
          ref={reactButton}
          type="button"
          className={styles.commentReact}
          aria-label="Reagera"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {/* Text presentation, so it takes the muted colour instead of rendering as a bright emoji. */}
          {"☺︎"}
        </button>
      </div>
      {open && (
        <div className={styles.reactionPicker} data-testid="reaction-picker">
          <div className={styles.commentChips}>
            {REACTIONS.map((emoji, index) => {
              const mine = reactions.some((r) => r.emoji === emoji && r.mine);
              return (
                <button
                  key={emoji}
                  type="button"
                  aria-pressed={mine}
                  className={mine ? styles.commentChipMine : styles.commentChip}
                  onClick={() => {
                    setOpen(false);
                    // The panel goes away with this button in it; keep keyboard focus where the reader was.
                    reactButton.current?.focus();
                    onToggle(index);
                  }}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
          {reactions.length > 0 && (
            <p className={styles.reactionPickerNames}>
              {reactions.map((s) => `${s.emoji} ${formatReactors(s.names)}`).join(" · ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
