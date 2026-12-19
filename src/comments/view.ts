import { summarizeReactions, type CommentReactionRow, type ReactionSummary } from "@/reactions/summary";

export type CommentRow = {
  id: string;
  postId: string;
  userId: string;
  name: string;
  body: string;
  createdAt: Date;
  /** Whom a reply answers (their account name); null for an ordinary comment or once that account is gone. */
  replyToName: string | null;
};

/** What the browser gets: no user ids, no email addresses. `when` is formatted on the server. */
export type CommentView = {
  id: string;
  name: string;
  body: string;
  createdAt: string;
  when: string;
  canDelete: boolean;
  /** Whom it answers, shown as "@name"; null for an ordinary comment. */
  replyTo: string | null;
  /** Svara shows: not on your own comments; on every comment when signed out (tapping it signs you in). */
  canReply: boolean;
  reactions: ReactionSummary[];
};

export type CommentViewer = { userId: string | null; isAdmin: boolean };

const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];

const stockholmParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Stockholm",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function partsOf(date: Date): Record<"year" | "month" | "day" | "hour" | "minute", string> {
  const parts = Object.fromEntries(stockholmParts.formatToParts(date).map((p) => [p.type, p.value]));
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute };
}

/**
 * `28 nov 14:05` in Stockholm time, with the year (`1 jun 2025 12:00`) when it isn't this year. Fixed month names
 * rather than ICU's Swedish abbreviations, which carry a dot and vary between versions.
 */
export function formatCommentTime(createdAt: Date, now: Date): string {
  const p = partsOf(createdAt);
  const year = p.year === partsOf(now).year ? "" : ` ${p.year}`;
  return `${Number(p.day)} ${MONTHS[Number(p.month) - 1]}${year} ${p.hour}:${p.minute}`;
}

export function toCommentViews(
  rows: CommentRow[],
  reactionRows: CommentReactionRow[],
  viewer: CommentViewer,
  now: Date,
): CommentView[] {
  return [...rows]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((row) => ({
      id: row.id,
      name: row.name.trim() || "Någon",
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      when: formatCommentTime(row.createdAt, now),
      canDelete: viewer.isAdmin || (viewer.userId !== null && row.userId === viewer.userId),
      replyTo: row.replyToName === null ? null : row.replyToName.trim() || "Någon",
      canReply: viewer.userId === null || row.userId !== viewer.userId,
      reactions: summarizeReactions(
        reactionRows.filter((r) => r.commentId === row.id),
        viewer.userId,
      ),
    }));
}

const SHOW_ALL_UP_TO = 3;
const SHOWN_WHEN_COLLAPSED = 2;

/** Up to 3 comments show in full; beyond that the newest 2, until the reader expands. */
export function visibleComments<T>(all: T[], expanded: boolean): { shown: T[]; collapsed: boolean } {
  if (expanded || all.length <= SHOW_ALL_UP_TO) return { shown: all, collapsed: false };
  return { shown: all.slice(-SHOWN_WHEN_COLLAPSED), collapsed: true };
}
