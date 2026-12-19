import { expect, test } from "vitest";
import { formatCommentTime, toCommentViews, visibleComments, type CommentRow } from "./view";

const now = new Date("2026-11-29T12:00:00Z");

test("formatCommentTime: Stockholm time, Swedish month, no dot", () => {
  expect(formatCommentTime(new Date("2026-11-28T13:05:00Z"), now)).toBe("28 nov 14:05");
  expect(formatCommentTime(new Date("2026-07-01T10:00:00Z"), now)).toBe("1 jul 12:00");
  expect(formatCommentTime(new Date("2026-05-03T07:09:00Z"), now)).toBe("3 maj 09:09");
  // Already 2026 in Stockholm, so no year.
  expect(formatCommentTime(new Date("2025-12-31T23:30:00Z"), now)).toBe("1 jan 00:30");
  expect(formatCommentTime(new Date("2025-06-01T10:00:00Z"), now)).toBe("1 jun 2025 12:00");
});

const row = (r: Partial<CommentRow> & Pick<CommentRow, "id" | "userId" | "createdAt">): CommentRow => ({
  postId: "p1",
  name: "Erik Prytz",
  body: "Hej",
  replyToName: null,
  ...r,
});

test("toCommentViews: oldest first, 'Någon' for an empty name, canDelete for author and admin only", () => {
  const rows = [
    row({ id: "c2", userId: "b", name: "  ", body: "Andra", createdAt: new Date("2026-11-28T14:00:00Z") }),
    row({ id: "c1", userId: "a", createdAt: new Date("2026-11-28T13:05:00Z") }),
  ];

  const asA = toCommentViews(rows, [], { userId: "a", isAdmin: false }, now);
  expect(asA).toEqual([
    { id: "c1", name: "Erik Prytz", body: "Hej", createdAt: "2026-11-28T13:05:00.000Z", when: "28 nov 14:05", canDelete: true, replyTo: null, canReply: false, reactions: [] },
    { id: "c2", name: "Någon", body: "Andra", createdAt: "2026-11-28T14:00:00.000Z", when: "28 nov 15:00", canDelete: false, replyTo: null, canReply: true, reactions: [] },
  ]);
  expect(Object.keys(asA[0])).not.toContain("userId");
  expect(Object.keys(asA[0])).not.toContain("postId");

  expect(toCommentViews(rows, [], { userId: null, isAdmin: false }, now).map((c) => c.canDelete)).toEqual([false, false]);
  expect(toCommentViews(rows, [], { userId: "admin", isAdmin: true }, now).map((c) => c.canDelete)).toEqual([true, true]);
});

test("toCommentViews: each comment gets its own reactions, the viewer's as Du", () => {
  const rows = [
    row({ id: "c1", userId: "a", createdAt: new Date("2026-11-28T13:05:00Z") }),
    row({ id: "c2", userId: "b", createdAt: new Date("2026-11-28T14:00:00Z") }),
  ];
  const reacted = (commentId: string, emoji: "❤️" | "😂", userId: string, name: string, minute: number) => ({
    commentId,
    emoji,
    userId,
    name,
    createdAt: new Date(Date.UTC(2026, 10, 28, 15, minute)),
  });
  const views = toCommentViews(
    rows,
    [reacted("c2", "😂", "b", "Anna Lind", 1), reacted("c1", "❤️", "a", "Erik Prytz", 2), reacted("c1", "❤️", "b", "Anna Lind", 3)],
    { userId: "a", isAdmin: false },
    now,
  );
  expect(views.map((c) => [c.id, c.reactions])).toEqual([
    ["c1", [{ emoji: "❤️", count: 2, names: ["Du", "Anna"], mine: true }]],
    ["c2", [{ emoji: "😂", count: 1, names: ["Anna"], mine: false }]],
  ]);
});

test("toCommentViews: replyTo is the name, 'Någon' when empty, null for ordinary comments", () => {
  const rows = [
    row({ id: "c1", userId: "a", replyToName: "Erik Prytz", createdAt: new Date("2026-11-28T13:00:00Z") }),
    row({ id: "c2", userId: "a", replyToName: "  ", createdAt: new Date("2026-11-28T14:00:00Z") }),
    row({ id: "c3", userId: "a", createdAt: new Date("2026-11-28T15:00:00Z") }),
  ];
  expect(toCommentViews(rows, [], { userId: "b", isAdmin: false }, now).map((c) => c.replyTo)).toEqual([
    "Erik Prytz",
    "Någon",
    null,
  ]);
});

test("toCommentViews: canReply false on your own comments, true on others' and when signed out", () => {
  const rows = [
    row({ id: "c1", userId: "a", createdAt: new Date("2026-11-28T13:00:00Z") }),
    row({ id: "c2", userId: "b", createdAt: new Date("2026-11-28T14:00:00Z") }),
  ];
  expect(toCommentViews(rows, [], { userId: "a", isAdmin: true }, now).map((c) => c.canReply)).toEqual([false, true]);
  expect(toCommentViews(rows, [], { userId: null, isAdmin: false }, now).map((c) => c.canReply)).toEqual([true, true]);
});

test("visibleComments: all up to 3; the newest 2 beyond that unless expanded", () => {
  expect(visibleComments([], false)).toEqual({ shown: [], collapsed: false });
  expect(visibleComments([1, 2, 3], false)).toEqual({ shown: [1, 2, 3], collapsed: false });
  expect(visibleComments([1, 2, 3, 4], false)).toEqual({ shown: [3, 4], collapsed: true });
  expect(visibleComments([1, 2, 3, 4], true)).toEqual({ shown: [1, 2, 3, 4], collapsed: false });
});
