# Reactions on comments: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let signed-in readers react to comments with the same five emoji as posts, shown as chips plus a ☺ picker, with an email to the admin for each reaction someone else adds.

**Architecture:**
- A new `comment_reactions` table. Repo functions in `src/reactions/comment-repo.ts`, next to the post reaction repo, reusing `summarizeReactions` and `formatReactors`.
- Each `CommentView` carries `reactions: ReactionSummary[]`. They load with the feed (one more query per page, in the same `Promise.all` as comments), and the comment actions return them, so the list a comment action sends back never drops chips.
- `toggleCommentReactionAction` joins `toggleReactionAction` in `src/reactions/actions.ts`. The admin email reuses `deliver()`.
- A client `CommentReactions` component renders under each comment. `CommentSection` owns the state and the sign-in round trip (`?post=<id>&commentReact=<commentId>.<index>`).

**Tech Stack:** Next.js 16 (server actions, `after()`), Drizzle ORM and drizzle-kit, Postgres (PGlite in unit tests), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-02-comment-reactions-design.md`

## Global Constraints

- The emoji are exactly `REACTIONS` from `src/reactions/emoji.ts` (❤️ 👍 😂 😮 🙌), in that order everywhere.
- Reader UI copy is Swedish: the ☺ button's `aria-label` is `Reagera`; names use `formatReactors` with "Du" first. The admin email is English.
- Nothing sent to the browser carries a user id or an email address (`ReactionSummary` already doesn't).
- Comment reactions cost one query per feed page, never one per post or per comment.
- The admin email runs in `after()`, never throws into the request, logs ids only (no comment text, no addresses), and closes the mailer.
- The migration only adds the new table. The post `reactions` table and its queries don't change.
- No new dependencies.
- Before writing the server action or touching `useRouter`, read `node_modules/next/dist/docs/01-app/03-api-reference/01-directives/use-server.md`, `01-app/03-api-reference/04-functions/after.md` and `use-router.md` (see `AGENTS.md`).
- Checks: `npm test`, `npm run lint`, `npx tsc --noEmit`, and `npm run test:e2e` (the compose db must be running).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Adding or deleting a comment after others have reactions:** the list the comment action returns replaces the client's list, so it must carry every comment's reactions or the chips vanish until reload. Test in Task 3.
2. **Back from Google sign-in to a comment that's folded away** (4+ comments, only the newest 2 shown) **or that was deleted meanwhile:** the folded case opens the list and adds the reaction; the deleted case adds nothing and throws nothing; both clean the URL to `/?post=<id>`. e2e in Task 6.
3. **A double tap on a chip:** it toggles once. The guard is a `useRef` busy flag, as in `ReactionRow`. e2e in Task 6.
4. **A session that expired since the page loaded,** then tapping an emoji: the action returns `needsSignIn`, nothing is written, the chip rolls back, and later taps start Google sign-in. Action test in Task 5; the UI rule is in Task 6 Step 5.
5. **A comment deleted, or its post unpublished, between page load and the tap or the email:** the action throws `Not found` (the chip rolls back), and a queued email sends nothing. Tests in Tasks 2 and 4.

---

### Task 1: The `comment_reactions` table

**Files:**
- Modify: `src/db/schema.ts` (after `comments`)
- Create: `drizzle/0008_comment_reactions.sql`, `drizzle/meta/0008_snapshot.json`, plus the `_journal.json` entry (all generated)
- Test: `src/db/migration-comment-reactions.test.ts`

**Interfaces:**
- Produces: `commentReactions = pgTable("comment_reactions", …)`:
  - `commentId`: `uuid("comment_id").notNull()`, referencing `comments.id` with cascade on delete
  - `userId`: `text("user_id").notNull()`, referencing `user.id` with cascade on delete
  - `emoji`: `text("emoji").notNull()`
  - `createdAt`: `createdAt()`
  - `primaryKey({ columns: [t.commentId, t.userId, t.emoji] })`
  - Doc comment: `/** Like \`reactions\`, on a comment. Deleting the comment deletes them. */`

- [ ] **Step 1: Write the failing tests** (PGlite via `createTestDb()`, one user, one published post, one comment, in the style of `migration-comments.test.ts`):

```ts
test("a comment reaction is deleted with its comment, with its post, and with its user")
test("one person can't add the same emoji twice to a comment; another emoji or another person can")
// second identical insert rejects; ("😂", same user) and ("❤️", other user) are accepted → 3 rows
```

- [ ] **Step 2: Run** `npx vitest run src/db/migration-comment-reactions.test.ts`. Expected: FAIL (`commentReactions` not exported).
- [ ] **Step 3: Add the table,** then run `npx drizzle-kit generate --name comment_reactions`. Check that the SQL only creates the table, its primary key and its two foreign keys.
- [ ] **Step 4: Run** `npx drizzle-kit generate` again. Expected: `No schema changes`.
- [ ] **Step 5: Run** `npx vitest run src/db/`, then `npm test`. Expected: PASS.
- [ ] **Step 6: Commit:** `git add src/db drizzle && git commit -m "feat: comment_reactions table"`

---

### Task 2: Summary helpers and the comment reaction repo

**Files:**
- Modify: `src/reactions/summary.ts`, `src/components/feed/ReactionRow.tsx`
- Create: `src/reactions/comment-repo.ts`
- Test: `src/reactions/summary.test.ts`, `src/reactions/comment-repo.test.ts`

**Interfaces:**
- Consumes: `commentReactions` (Task 1); `addSubscriber(db, userId)` from `src/notify/subscribers.ts` (default source `reaction`).
- Produces, in `src/reactions/summary.ts`:
  - `type Reacted = Pick<ReactionRow, "emoji" | "userId" | "name" | "createdAt">`, and `summarizeReactions(rows: Reacted[], viewerId: string | null)` (parameter widened; behaviour unchanged).
  - `type CommentReactionRow = Reacted & { commentId: string }`
  - `toggleInSummary(list: ReactionSummary[], emoji: Reaction): ReactionSummary[]`: today's `toggledLocally` from `ReactionRow.tsx`, moved and keyed by emoji instead of index. `ReactionRow` calls `toggleInSummary(before, REACTIONS[index])` and drops its local copy.
- Produces, in `src/reactions/comment-repo.ts`:
  - `toggleCommentReaction(db: Db, input: { postId: string; commentId: string; userId: string; emoji: Reaction }): Promise<"added" | "removed">`: throws `Bad emoji` for a non-`REACTIONS` emoji, and `Not found` unless the comment exists, belongs to `postId`, and that post is published. Same delete-then-insert as `toggleReaction`; adding calls `addSubscriber(db, userId)`.
  - `listCommentReactions(db: Db, postIds: string[]): Promise<CommentReactionRow[]>`: one query joining `comments` (by `postId`), published `posts`, and `user` for the name; oldest first; `[]` for no ids; drops rows whose emoji isn't in `REACTIONS`.

- [ ] **Step 1: Write the failing summary tests:**

```ts
test("toggleInSummary adds a new emoji in REACTIONS order, as Du")
// [{ emoji: "😂", count: 1, names: ["Anna"], mine: false }] + "❤️"
// → [{ emoji: "❤️", count: 1, names: ["Du"], mine: true }, { emoji: "😂", count: 1, names: ["Anna"], mine: false }]
test("toggleInSummary: joining puts Du first; leaving removes Du, and an emoji at 0 disappears")
// ❤️ {2, ["Anna","Erik"], false} → {3, ["Du","Anna","Erik"], true}; ❤️ {1, ["Du"], true} → []
```

- [ ] **Step 2: Write the failing repo tests** (PGlite; users, a published post with a comment, a draft post with a comment):

```ts
test("toggle adds then removes")                 // "added", listCommentReactions → [{ commentId, emoji: "😂", userId, name }], then "removed" → []
test("a comment on a draft, a missing comment, or the wrong post id → Not found; unknown emoji → Bad emoji")
test("listCommentReactions covers every comment on the given posts in one call, skips unpublished posts, [] for no ids")
test("reacting to a comment puts the person on the email list; taking it back keeps them there")
test("a rejected reaction adds nobody to the list")
```

- [ ] **Step 3: Run** `npx vitest run src/reactions/`. Expected: FAIL (missing exports).
- [ ] **Step 4: Implement** the helpers and the repo, and switch `ReactionRow` to `toggleInSummary`.
- [ ] **Step 5: Run** `npx vitest run src/reactions/` and `npx tsc --noEmit`. Expected: PASS, no type errors.
- [ ] **Step 6: Commit:** `git commit -m "feat: comment reaction repo; share the optimistic toggle with post reactions"`

---

### Task 3: Reactions on each comment, in the feed and in comment action results

**Files:**
- Modify: `src/comments/view.ts`, `src/posts/feed-items.ts`, `src/comments/actions.ts`
- Test: `src/comments/view.test.ts`, `src/posts/feed-items.test.ts`, `src/comments/actions.test.ts`

**Interfaces:**
- Consumes: `listCommentReactions`, `CommentReactionRow`, `summarizeReactions` (Task 2).
- Produces:
  - `CommentView` gains `reactions: ReactionSummary[]` (type-only import from `@/reactions/summary`; `view.ts` stays importable by client code).
  - `toCommentViews(rows: CommentRow[], reactionRows: CommentReactionRow[], viewer: CommentViewer, now: Date): CommentView[]`: each comment gets `summarizeReactions(<its rows>, viewer.userId)`.
  - `withFeedExtras` adds `listCommentReactions(db, ids)` to its `Promise.all`. `currentComments` in `src/comments/actions.ts` loads `listComments` and `listCommentReactions` for the post the same way.

- [ ] **Step 1: Write the failing tests:**

```ts
// view.test.ts (existing calls pass [] as the new second argument)
test("toCommentViews: each comment gets its own reactions, the viewer's as Du")
// feed-items.test.ts
test("comment reactions load with the feed, on the right comment of the right post")
// comments/actions.test.ts: Erik's comment has Vilhelm's ❤️
test("adding or deleting a comment returns the list with other comments' reactions intact")
// both results: the Erik comment has reactions [{ emoji: "❤️", count: 1, names: ["Vilhelm"], mine: false }]
```

- [ ] **Step 2: Run** `npx vitest run src/comments/ src/posts/feed-items.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the type, the new parameter, and both loaders.
- [ ] **Step 4: Run** `npm test` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit:** `git commit -m "feat: load comment reactions with the feed and with comment actions"`

---

### Task 4: The comment reaction email to the admin

**Files:**
- Modify: `src/notify/admin-notices.ts`
- Test: `src/notify/admin-notices.test.ts`

**Interfaces:**
- Consumes: `commentReactions`' parent rows (`comments`, `posts`, `user`); `isAdminUser` from `src/auth/admin.ts`.
- Produces:
  - `deliver`'s `kind` union gains `"comment reaction"`.
  - `buildCommentReactionNotice(input: { siteUrl: string; reactor: Who; emoji: string; comment: { body: string; author: string | null }; post: { id: string; title: string } }): Notice`. `author: null` means the comment is the admin's own. Copy, exactly:
    - Subject: `${who} reacted ${emoji} to ${author}'s comment on ${title}`, or `${who} reacted ${emoji} to your comment on ${title}`
    - Text: `${label} reacted ${emoji} to ${author}'s comment on ${title}:\n\n${body}\n\nSee the post: ${postUrl}\n` (`your comment` likewise)
    - HTML: `html(subject, sentence, { text: "See the post", url: postUrl }, <escaped body, \n → <br>>)`, as `buildCommentNotice` does.
  - `sendCommentReactionNotice(deps: NoticeDeps & { db: Db }, input: { commentId: string; emoji: string; reactor: { id: string; name: string; email: string } }): Promise<void>`. It loads the comment's body, its post's id and title, and its author's name, email and `emailVerified` in one query. `author` is `null` when `isAdminUser(author, deps.adminEmail)`, otherwise the trimmed name, or the email address if the name is empty. Logs:
    - not found: `"[notify] comment reaction email not sent: comment %s not found", commentId`
    - sent: `"[notify] comment reaction email sent (comment %s, user %s)", commentId, reactor.id`
    - failed: `"[notify] comment reaction email failed (comment %s, user %s)", commentId, reactor.id, message`

- [ ] **Step 1: Write the failing tests** (reuse the file's `fakeMailer`, `deps`, `commenter` and `commentBody`; add an `Anna Lind` author and an admin user `admin@example.com` with `emailVerified: true`):

```ts
test("comment reaction notice: subject and text, exactly")
// reactor Erik Prytz (erik@gmail.com), author "Anna Lind", 😂, post { id: "p1", title: "Milford Sound" }
// subject "Erik Prytz reacted 😂 to Anna Lind's comment on Milford Sound"
// text "Erik Prytz (erik@gmail.com) reacted 😂 to Anna Lind's comment on Milford Sound:\n\nVilken utsikt!\nVar det kallt?\n\nSee the post: https://prytz.nz/?post=p1\n"
test("comment reaction notice on the admin's own comment says 'your comment'")
// subject "Erik Prytz reacted 😂 to your comment on Milford Sound"
test("comment reaction notice html: body and author escaped, line breaks kept; the subject has no body")
test("sendCommentReactionNotice: one email to the admin, reply-to the reactor, closes the mailer, logs ids only")
// on Anna's comment → "…Anna Lind's comment…"; on the admin's comment → "…your comment…"; logs contain no body text and no addresses
test("sendCommentReactionNotice for a deleted comment sends nothing; a failure doesn't throw")
```

- [ ] **Step 2: Run** `npx vitest run src/notify/admin-notices.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both functions.
- [ ] **Step 4: Run** `npx vitest run src/notify/`. Expected: PASS.
- [ ] **Step 5: Commit:** `git commit -m "feat: email the admin about each comment reaction"`

---

### Task 5: The server action

**Files:**
- Modify: `src/reactions/actions.ts`
- Test: `src/reactions/actions.test.ts` (new; mock setup copied from `src/comments/actions.test.ts`, mocking `sendCommentReactionNotice`)

**Interfaces:**
- Consumes: `toggleCommentReaction`, `listCommentReactions`, `summarizeReactions` (Task 2); `sendCommentReactionNotice` (Task 4); `UUID_RE` from `src/posts/constants.ts`.
- Produces: `toggleCommentReactionAction(postId: string, commentId: string, emojiIndex: number): Promise<{ needsSignIn: true } | { reactions: ReactionSummary[] }>`. The order follows `toggleReactionAction`: `assertReader()`, then the session (`needsSignIn` when signed out), then both ids against `UUID_RE` (`Not found`), then `REACTIONS[emojiIndex]` (`Bad emoji`). On `"added"` by someone who isn't the admin, it schedules `sendCommentReactionNotice` with `after()`. It returns that comment's summary for the viewer.

- [ ] **Step 1: Write the failing tests:**

```ts
test("without the gate: Forbidden, nothing written")
test("signed out: needsSignIn, nothing written, no email")
test("a reader's reaction is stored, returns that comment's summary as Du, and schedules one admin email")
// → { reactions: [{ emoji: "😂", count: 1, names: ["Du"], mine: true }] }; after() runs →
//   sendCommentReactionNotice called with (objectContaining({ db }), { commentId, emoji: "😂", reactor: mum })
test("taking a reaction back sends no email; the admin's own reaction sends no email")
test("non-uuid ids → Not found; emoji index 5, -1 or 1.5 → Bad emoji; nothing written")
```

- [ ] **Step 2: Run** `npx vitest run src/reactions/actions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the action.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit:** `git commit -m "feat: toggle a reaction on a comment"`

---

### Task 6: Chips and the ☺ picker on the page, with the sign-in round trip

**Files:**
- Create: `src/reactions/pending.ts`, `src/reactions/pending.test.ts`, `src/components/feed/CommentReactions.tsx`
- Modify: `src/app/page.tsx`, `src/components/feed/TripLayout.tsx`, `src/components/feed/CommentSection.tsx`, `src/components/feed/feed.module.css`, `README.md`
- Test: `e2e/comments.spec.ts`

**Interfaces:**
- Consumes: `toggleCommentReactionAction` (Task 5), `toggleInSummary` (Task 2), `CommentView.reactions` (Task 3), `formatReactors`.
- Produces:
  - `src/reactions/pending.ts` (no server imports): `commentReactCallback(postId: string, commentId: string, index: number): string`, which returns `/?post=${postId}&commentReact=${commentId}.${index}`; and `parseCommentReact(value: unknown): { commentId: string; index: number } | null`, which accepts only a `UUID_RE` id, a `.`, and an integer with `REACTIONS[index]` defined.
  - `page.tsx` builds `pendingCommentReact: { postId: string; commentId: string; index: number } | null`, only with a valid `post`, a signed-in viewer and a parsed `commentReact`. `TripLayout` passes `{ commentId, index }` as `CommentSection`'s new `pendingReact` prop to the matching post.
  - `CommentReactions({ reactions, onToggle }: { reactions: ReactionSummary[]; onToggle: (index: number) => void })`, rendered under each comment's body, holding only its own `open` state.

- [ ] **Step 1: Write the failing `pending.test.ts`:**

```ts
test("commentReactCallback → /?post=<p>&commentReact=<c>.2, and parseCommentReact reads it back")
test("parseCommentReact rejects a non-uuid id, index 5, -1, 1.5, a missing dot, and non-strings")
```

- [ ] **Step 2: Run** `npx vitest run src/reactions/pending.test.ts`. Expected: FAIL. **Implement** `pending.ts`; run again. Expected: PASS.
- [ ] **Step 3: Write the failing e2e tests** in `e2e/comments.spec.ts`. Seed comments with the existing `seedComment`, and reactions with `insert into comment_reactions`. Each test ends with `delete from comments`, which cascades. Scope chip lookups to the comment's `data-testid="comment-reactions"` and picker clicks to `data-testid="reaction-picker"`.
  - Signed-in reader, **"react with ☺, see the chip, reload, take it back"**: on an admin comment on `museum`, click `Reagera` and pick 😂 in the picker, waiting for the POST. The chip `😂 1` has `aria-pressed="true"` and the picker is closed. After a reload the chip is still there. Clicking it (waiting for the POST) removes it.
  - Signed-in reader, **"a double tap on a chip toggles once"**: the admin has ❤️ on a comment. Double-click the reader's `❤️ 1` chip and wait for the POST. After a reload the chip reads `❤️ 2`.
  - Signed-in reader, **"back from sign-in, a folded comment opens and gets the reaction"**: seed `Ett Två Tre Fyra` on `stockholm`, as in the fold test, then go to `/?post=<stockholm>&commentReact=<Ett id>.2`. `Ett` is shown with `😂 1`, and the URL becomes `/?post=<stockholm>`.
  - Signed-in reader, **"back from sign-in to a deleted comment: nothing breaks, the URL is cleaned"**: go to `/?post=<museum>&commentReact=00000000-0000-0000-0000-000000000000.0`. Expect the URL `/?post=<museum>`.
  - Gated but signed out (`x-forwarded-for: 203.0.113.32`), **"the picker shows who reacted; tapping an emoji starts Google sign-in"**: the admin's comment has the admin's ❤️. Click `Reagera`. The picker shows `❤️ Vilhelm`. Picking 😂 sends a `sign-in/social` request with `callbackURL` `/?post=<museum>&commentReact=<id>.2`.
- [ ] **Step 4: Run** `npm run test:e2e -- e2e/comments.spec.ts`. Expected: the new tests FAIL and the existing ones pass.
- [ ] **Step 5: Implement the UI:**
  - **`CommentReactions`:**
    - A chip for each used emoji, in `REACTIONS` order: a `button` with `aria-pressed={mine}`, `title={names.join(", ")}` and accessible name `${emoji} ${count}` (a text space between them).
    - Then the ☺ button: `aria-label="Reagera"`, `aria-expanded={open}`.
    - When open, a panel (`data-testid="reaction-picker"`) with the five emoji as buttons (`aria-pressed={mine}`). Below them, when there are reactions, a `<p>` of `` reactions.map((s) => `${s.emoji} ${formatReactors(s.names)}`).join(" · ") ``.
    - Picking an emoji or tapping ☺ again closes the panel.
  - **`CommentSection`** gets `toggleReaction(commentId, index)`:
    - When the reader can't write (`!canWrite`), it starts `authClient.signIn.social({ provider: "google", callbackURL: commentReactCallback(...) })`.
    - Otherwise it uses a `useRef` busy flag of its own, updates that comment in `all` with `toggleInSummary`, calls the action, and sets the returned `reactions`.
    - On a throw it rolls back. On `needsSignIn` it rolls back and runs `setCanWrite(false)`.
  - **Pending reaction:**
    - `expanded` starts `true` when `pendingReact` is set.
    - A once-only effect calls the action unless the comment is missing from `initial` or the reaction is already `mine`, then always runs `router.replace(\`/?post=${postId}\`, { scroll: false })`, as `ReactionRow` does.
  - **CSS** in `feed.module.css`: smaller siblings of `.reaction`/`.reactionMine` for the chips (about 28px tall, 14px emoji). A quiet ☺ in `var(--muted)`, at least 28×28. The picker row and its 13px muted names line.
- [ ] **Step 6: Run** `npm run test:e2e`, `npm test`, `npm run lint`, `npx tsc --noEmit`. Expected: all PASS, including the post reaction e2e that exercises the refactored `ReactionRow`.
- [ ] **Step 7: README:**
  - In **Emails to you**, after the comment sentence, add: `each time someone else reacts to a comment (quoting the comment; your own don't count, and taking a reaction back sends nothing)`.
  - In **Comments**, add: `Anyone signed in can react to a comment with the same five emoji as posts: tap ☺ under it, which also shows who reacted.`
- [ ] **Step 8: Commit:** `git commit -m "feat: reaction chips and ☺ picker under each comment"`
