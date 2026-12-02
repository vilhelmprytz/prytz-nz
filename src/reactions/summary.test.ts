import { expect, test } from "vitest";
import type { Reaction } from "./emoji";
import { formatReactors, summarizeReactions, toggleInSummary, type ReactionRow } from "./summary";

const r = (emoji: Reaction, userId: string, name: string, minute: number): ReactionRow => ({
  postId: "p",
  emoji,
  userId,
  name,
  createdAt: new Date(Date.UTC(2026, 9, 27, 12, minute)),
});

test.each([
  [["Mamma"], "Mamma"],
  [["Mamma", "Erik"], "Mamma och Erik"],
  [["Mamma", "Erik", "Anna"], "Mamma, Erik och Anna"],
  [["Du", "Mamma", "Erik", "Anna", "Lisa"], "Du, Mamma och 3 andra"],
  [["Mamma", "Erik", "Anna", "Lisa"], "Mamma, Erik och 2 andra"],
])("%j → %s", (names, text) => {
  expect(formatReactors(names)).toBe(text);
});

test("summary: REACTIONS order, first names, viewer as Du first, mine flag", () => {
  const rows = [r("👍", "u1", "Erik Prytz", 1), r("❤️", "u2", "Mum", 2), r("❤️", "me", "Vilhelm Prytz", 3)];
  expect(summarizeReactions(rows, "me")).toEqual([
    { emoji: "❤️", count: 2, names: ["Du", "Mum"], mine: true },
    { emoji: "👍", count: 1, names: ["Erik"], mine: false },
  ]);
});

test("signed-out viewer sees names only", () => {
  expect(summarizeReactions([r("😂", "u1", "Anna Lind", 1)], null)).toEqual([
    { emoji: "😂", count: 1, names: ["Anna"], mine: false },
  ]);
});

test("toggleInSummary adds a new emoji in REACTIONS order, as Du", () => {
  expect(toggleInSummary([{ emoji: "😂", count: 1, names: ["Anna"], mine: false }], "❤️")).toEqual([
    { emoji: "❤️", count: 1, names: ["Du"], mine: true },
    { emoji: "😂", count: 1, names: ["Anna"], mine: false },
  ]);
});

test("toggleInSummary: joining puts Du first; leaving removes Du, and an emoji at 0 disappears", () => {
  expect(toggleInSummary([{ emoji: "❤️", count: 2, names: ["Anna", "Erik"], mine: false }], "❤️")).toEqual([
    { emoji: "❤️", count: 3, names: ["Du", "Anna", "Erik"], mine: true },
  ]);
  expect(
    toggleInSummary([{ emoji: "❤️", count: 3, names: ["Du", "Anna", "Erik"], mine: true }], "❤️"),
  ).toEqual([{ emoji: "❤️", count: 2, names: ["Anna", "Erik"], mine: false }]);
  expect(toggleInSummary([{ emoji: "❤️", count: 1, names: ["Du"], mine: true }], "❤️")).toEqual([]);
});
