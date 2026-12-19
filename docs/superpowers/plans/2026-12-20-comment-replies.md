# Replying to a comment: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A **Svara** button on each comment that makes the new comment a reply to that comment's author, shown as "@Name", with a Swedish email to the person replied to and a "replied to …" subject on the admin's email.

**Architecture:**
- Two nullable columns on `comments` (`reply_to_user_id`, `reply_to_comment_id`, both `on delete set null`). The server resolves the author from the comment id; the client never sends a user id.
- `addComment` takes an optional `replyToCommentId` and returns the new comment's id and whom it answers. `listComments` left-joins the replied-to user's name in its existing one query. `CommentView` gains `replyTo` and `canReply`.
- A new `sendCommentReplyEmail` (sibling of `sendCommentAuthorEmail`) and `buildCommentReplyEmail` (in `email.ts`). `sendCommentNotice` learns whom a reply answers.
- `CommentSection` owns the "Svarar … ✕" state, the signed-out round trip (`?post=<id>&replyTo=<commentId>`) and the email link (`?post=<id>&show=<commentId>`).

**Tech Stack:** Next.js 16 (server actions, `after()`), Drizzle ORM and drizzle-kit, Postgres (PGlite in unit tests), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-comment-replies-design.md`

## Global Constraints

- Reader UI and reader emails are Swedish; the admin email is English. Exact copy: **Svara**, `Svarar <name>` with a **✕** button (`aria-label="Svara inte"`), placeholder `Skriv ett svar…` while replying (`Skriv en kommentar…` otherwise; the textarea's `aria-label` stays `Skriv en kommentar`), `@<name>` before a reply's text.
- Nothing sent to the browser carries a user id or an email address. `replyTo` is a display name only.
- The client sends only a comment id. The server decides whom a reply pings, and only from a comment on the same published post that isn't the replier's own; otherwise the text is saved as an ordinary comment.
- Comments still cost one query per feed page (the reply name is a join in `listComments`, not a new query).
- Emails run in `after()`, never throw into the request, log ids only (no comment text, no addresses), and close the mailer.
- The migration only adds the two nullable columns and their foreign keys.
- No new dependencies.
- Before writing the action or touching `useRouter`, read `node_modules/next/dist/docs/app/api-reference/directives/use-server.md`, `…/functions/after.md` and `…/functions/use-router.md` (see `AGENTS.md`).
- Checks: `npm test`, `npm run lint`, `npx tsc --noEmit`, and `npm run test:e2e` (the compose db must be running).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **The comment you tapped Svara on is deleted before you send:** the text is saved as an ordinary comment, nobody is pinged, the "Svarar …" line clears with the box. Action test in Task 5.
2. **The person replied to has left the email list, or never verified their address:** the reply is saved and shows "@name", but no email goes to them. Sender test in Task 3.
3. **Empty account names:** the "@" shows `@Någon` on the page; a nameless replier reads "Någon svarade …" in the email; in the admin email a nameless reader shows as their address. Tests in Tasks 2, 3 and 4.
4. **Back from Google sign-in to a comment that's gone or turned out to be your own:** the box is focused without a "Svarar" line, nothing throws, the URL is cleaned to `/?post=<id>`. e2e in Task 6.
5. **The email link to a reply that's folded away, or deleted since:** the folded case expands the list and scrolls the reply into view; the deleted case just opens the post; both clean the URL. e2e in Task 6.

---

### Task 1: The reply columns

**Files:**
- Modify: `src/db/schema.ts` (`comments`)
- Create (generated): `drizzle/0010_comment_replies.sql`, `drizzle/meta/0010_snapshot.json`, the `_journal.json` entry
- Test: `src/db/migration-comment-replies.test.ts`

**Interfaces:**
- Produces on `comments`:
  - `replyToUserId: text("reply_to_user_id").references(() => user.id, { onDelete: "set null" })`
  - `replyToCommentId: uuid("reply_to_comment_id").references((): AnyPgColumn => comments.id, { onDelete: "set null" })`
  - Update the table's doc comment: `/** Flat, oldest first, plain text. A reply names whom it answers (and which comment); deleting removes the row. */`

- [ ] **Step 1: Write the failing tests** (PGlite via `createTestDb()`, users `erik` and `anna`, one published post, in the style of `migration-comment-log.test.ts`):

```ts
test("existing and ordinary comments have null in both reply columns")
// insert a comment without the fields → replyToUserId and replyToCommentId are null
test("deleting the answered comment nulls reply_to_comment_id and keeps reply_to_user_id")
// erik's comment E; anna's reply R { replyToUserId: "erik", replyToCommentId: E }; delete E
// → R still exists with { replyToUserId: "erik", replyToCommentId: null }
test("deleting the replied-to user keeps the reply as an ordinary comment")
// delete user erik → erik's comments are gone (cascade), R remains with both columns null
```

- [ ] **Step 2: Run** `npx vitest run src/db/migration-comment-replies.test.ts`. Expected: FAIL (no such columns).
- [ ] **Step 3: Add the columns,** then run `npx drizzle-kit generate --name comment_replies`. Check the SQL only adds two nullable columns and two `ON DELETE set null` foreign keys.
- [ ] **Step 4: Run** `npx drizzle-kit generate` again. Expected: `No schema changes`.
- [ ] **Step 5: Run** the test file and `npx tsc --noEmit`. Expected: PASS, no errors.
- [ ] **Step 6: Commit** `feat: reply columns on comments`.

---

### Task 2: Store and list replies

**Files:**
- Modify: `src/comments/repo.ts`, `src/comments/limit.ts`, `src/comments/view.ts`
- Test: `src/comments/repo.test.ts`, `src/comments/limit.test.ts`, `src/comments/view.test.ts`

**Interfaces:**
- Consumes: the Task 1 columns.
- Produces:
  - `export type AddedComment = { id: string; replyToUserId: string | null }` (in `repo.ts`)
  - `addComment(db: Db, input: { postId: string; userId: string; body: string; replyToCommentId?: string | null }): Promise<AddedComment>`
    - Looks up `replyToCommentId` among comments with `postId === input.postId`. Stores both reply columns only if found and its `userId !== input.userId`; otherwise both null. Everything else as today (published check, body check, error wrapping, `addSubscriber`).
  - `addCommentWithinLimit(db, input /* same input type as addComment */, now): Promise<AddedComment | "limited">`
  - `CommentRow` gains `replyToName: string | null` (the replied-to user's `name`, null for an ordinary comment or a deleted user). `listComments` gets it with a left join on `alias(user, "reply_user")` from `drizzle-orm/pg-core`.
  - `CommentView` gains `replyTo: string | null` (`replyToName.trim() || "Någon"`, or null) and `canReply: boolean` (`viewer.userId === null || row.userId !== viewer.userId`).

- [ ] **Step 1: Write the failing tests.**

`repo.test.ts`:
```ts
test("addComment with replyToCommentId stores the comment and its author, and returns them")
// erik's E on postId; anna replies → returns { id, replyToUserId: "erik" }; row has replyToCommentId: E
test("a reply to a comment on another post, a missing comment, or your own comment is stored as an ordinary comment")
// each → replyToUserId: null, row has both columns null, body stored
test("listComments returns replyToName: the name, null for ordinary comments, still one query")
// anna's reply to erik → replyToName "Erik Prytz"; erik's E → null
```

`limit.test.ts`: change every `.toBe("added")` to `.toMatchObject({ id: expect.any(String), replyToUserId: null })` (a helper `const added = { id: expect.any(String), replyToUserId: null }` keeps it short).

`view.test.ts`: add `replyToName: null` to the `row()` defaults, add `replyTo: null, canReply: …` to the two exact `toEqual` objects (`canReply: false` for c1 and `true` for c2 as viewer `a`), then:
```ts
test("toCommentViews: replyTo is the name, 'Någon' when empty, null for ordinary comments")
// rows with replyToName "Erik Prytz", "  ", null → "Erik Prytz", "Någon", null
test("toCommentViews: canReply false on your own comments, true on others' and when signed out")
```

- [ ] **Step 2: Run** `npx vitest run src/comments`. Expected: the new and changed tests FAIL.
- [ ] **Step 3: Implement** the interfaces above in `repo.ts`, `limit.ts` and `view.ts`. `addComment` uses `.returning({ id: comments.id })`. `addCommentAction` in `actions.ts` must still compile: for now treat a non-`"limited"` result as added (Task 5 rewrites it).
- [ ] **Step 4: Run** `npx vitest run src/comments src/posts` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: store and list comment replies`.

---

### Task 3: The email to the person replied to

**Files:**
- Modify: `src/notify/email.ts`
- Create: `src/notify/comment-reply.ts`
- Test: `src/notify/email.test.ts`, `src/notify/comment-reply.test.ts`

**Interfaces:**
- Consumes: the Task 1 columns.
- Produces:
  - `readerUrls(siteUrl, postId, unsubscribeToken, showCommentId?: string)`: when given, `postUrl` is `/?post=<id>&show=<commentId>` (built with `URLSearchParams`).
  - `export type CommentReplyEmailInput = { siteUrl: string; post: { id: string; title: string }; recipientName: string; replierName: string; reply: { id: string; body: string }; original: string | null; unsubscribeToken: string }`
  - `buildCommentReplyEmail(input: CommentReplyEmailInput): ReaderEmail`, through `readerEmail`, footer `COMMENTED`.
  - `sendCommentReplyEmail(deps: NoticeDeps & { db: Db }, input: { commentId: string; replier: { id: string; name: string } }): Promise<void>` (`commentId` is the reply's id).

Exact copy (`who = replierName.trim() || "Någon"`):
```
Subject: <who> svarade på din kommentar om <post title>

Hej Erik!

<who> svarade på din kommentar om <post title>:

<reply body>

Din kommentar:
<original body>

Se inlägget: https://prytz.nz/?post=<post id>&show=<reply id>

Du får det här mejlet eftersom du har kommenterat ett inlägg på prytz.nz.
Sluta få de här mejlen: https://prytz.nz/unsubscribe?t=<token>
```
With `original: null`, the blank line, `Din kommentar:` and the original are left out. In the HTML, each body is a quote block like `buildCommentReactionEmail`'s (escaped, `\n` → `<br>`), with `Din kommentar:` as a small muted paragraph before the second.

`sendCommentReplyEmail` mirrors `sendCommentAuthorEmail`: one query from the reply (`comments`) joining `posts`, the recipient `user` on `reply_to_user_id`, the list row (left join, subscribed and verified), the recipient's `personColumns`, and the answered comment's body (left join on an alias of `comments` via `reply_to_comment_id`). Returns silently when `reply_to_user_id` is null, equals `replier.id`, or the recipient `isAdminUser`. `to` the recipient, `replyTo: adminEmail`, the `List-Unsubscribe` headers. Log lines, exactly:
- `"[notify] %s email not sent: SMTP not configured"` with `"comment reply"`
- `"[notify] comment reply email not sent: comment %s not found"`
- `"[notify] comment reply email not sent: recipient of comment %s is off the list"`
- `"[notify] comment reply email sent (comment %s, user %s)"` (reply id, replier id)
- `"[notify] comment reply email failed (comment %s, user %s)"` plus `redactAddresses(error, [address, adminEmail])`

- [ ] **Step 1: Write the failing tests.**

`email.test.ts`:
```ts
test("comment reply email: subject and plain text, exactly")   // the full text above, as one string
test("comment reply email without the original leaves 'Din kommentar' out")
test("comment reply email from someone with no name says Någon")
test("comment reply email html: both bodies escaped, line breaks kept, the post link carries show=")
```

`comment-reply.test.ts` (copy the setup and `fakeMailer`/`deps` helpers from `comment-author.test.ts`; Erik's comment E, Anna's reply R to it, both on the list):
```ts
test("one Swedish email to the person replied to, quoting both, reply-to the admin, with one-click unsubscribe; logs ids only")
// to { name: "Erik Prytz", address: "erik@gmail.com" }, subject "Anna Lind svarade på din kommentar om Milford Sound",
// text contains both bodies and `?post=<id>&show=<R>`; JSON of the email doesn't contain anna's address;
// logs don't contain either body or either address
test("the answered comment deleted meanwhile: still sent, without 'Din kommentar'")
test("nothing for an ordinary comment, a reply to the admin's comment, or a reply whose author is the replier")
test("the recipient off the list, or unverified: nothing sent, logged as off the list")
test("a deleted reply sends nothing and logs not found; no SMTP sends nothing; a failure doesn't throw and is redacted")
```

- [ ] **Step 2: Run** `npx vitest run src/notify/email.test.ts src/notify/comment-reply.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `readerUrls`' new parameter, `buildCommentReplyEmail`, and `src/notify/comment-reply.ts` (`import "server-only"`).
- [ ] **Step 4: Run** the two files plus `npx vitest run src/notify` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: email the person a comment replies to`.

---

### Task 4: "replied to …" in the admin's email

**Files:**
- Modify: `src/notify/admin-notices.ts`
- Test: `src/notify/admin-notices.test.ts`

**Interfaces:**
- Produces:
  - `buildCommentNotice(input: { siteUrl; commenter: Who; body; post; replyTo?: string | null })`. With `replyTo`, subject `${who} replied to ${replyTo} on ${post.title}` and sentence `${label} replied to ${replyTo} on ${post.title}:`; without, unchanged.
  - `sendCommentNotice(deps, input: { postId: string; body: string; commenter: { id; name; email }; replyToUserId?: string | null })`. When `replyToUserId` is set, it loads that user's `name`, `email`, `emailVerified` in the same `build` step: `replyTo` is `"you"` if `isAdminUser(…, adminEmail)`, else `describe({ name, email }).who`; a user gone meanwhile → no `replyTo` (plain "commented").

- [ ] **Step 1: Write the failing tests:**
```ts
test("comment notice for a reply: 'replied to Anna Lind on …', exactly")
// subject "Erik Prytz replied to Anna Lind on Milford Sound", text starts "Erik Prytz (erik@gmail.com) replied to Anna Lind on Milford Sound:"
test("sendCommentNotice for a reply to the admin says 'replied to you'; to a nameless reader, their address; to a deleted user, 'commented'")
```
- [ ] **Step 2: Run** `npx vitest run src/notify/admin-notices.test.ts`. Expected: the new tests FAIL, the old ones PASS.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the admin's comment email says whom a reply answers`.

---

### Task 5: The reply in the comment action

**Files:**
- Modify: `src/comments/actions.ts`
- Test: `src/comments/actions.test.ts`

**Interfaces:**
- Consumes: `addComment`/`addCommentWithinLimit` → `AddedComment` (Task 2), `sendCommentReplyEmail` (Task 3), `sendCommentNotice`'s `replyToUserId` (Task 4).
- Produces: `addCommentAction(postId: string, body: string, replyToCommentId?: string | null): Promise<CommentResult>`.
  - `replyToCommentId` that's neither null/undefined nor a UUID string → throw `"Not found"`.
  - After a successful add, one `after()` callback when there's anything to send: the admin notice (readers only, with `replyToUserId`), then the reply email when `replyToUserId` is set (`{ commentId: added.id, replier: { id, name } }`). Nothing scheduled for the admin's ordinary comment, as today.

- [ ] **Step 1: Write the failing tests** (mock `@/notify/comment-reply` with a `sendCommentReplyEmail` spy, next to the existing `sendCommentNotice` mock):
```ts
test("a reader's reply stores whom it answers, returns replyTo, and schedules the admin email and the reply email")
// Mum replies to Erik's comment → result.comments has { body, replyTo: "Erik Prytz" };
// sendCommentNotice called with { postId, body, commenter: mum, replyToUserId: "a" };
// sendCommentReplyEmail called with { commentId: <new id>, replier: { id: "b", name: "Mum" } }
test("the admin's reply schedules only the reply email")
test("a reply to a comment deleted meanwhile is saved as an ordinary comment and emails only the admin")
test("a malformed replyToCommentId throws 'Not found' and stores nothing")
```
- [ ] **Step 2: Run** `npx vitest run src/comments/actions.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: reply to a comment from the comment action`.

---

### Task 6: Svara on the page

**Files:**
- Create: `src/comments/pending.ts`, `src/comments/pending.test.ts`
- Modify: `src/app/page.tsx`, `src/components/feed/TripLayout.tsx`, `src/components/feed/CommentSection.tsx`, `src/components/feed/feed.module.css`, `README.md`
- Test: `e2e/comments.spec.ts`

**Interfaces:**
- Consumes: `CommentView.replyTo` / `canReply` (Task 2), `addCommentAction`'s third argument (Task 5).
- Produces:
  - `replyCallback(postId: string, commentId: string): string` → `/?post=<postId>&replyTo=<commentId>`
  - `parseCommentId(value: unknown): string | null` → the value if it's a UUID string (`UUID_RE`), else null
  - `page.tsx`: `pendingReply` (`{ postId, commentId } | null`, only for a signed-in viewer with a valid `post`) from `replyTo`, and `showComment` (`{ postId, commentId } | null`, any viewer) from `show`. `TripLayout` passes them to the matching post's `CommentSection` as `pendingReply?: string` and `showComment?: string` (comment ids).
  - `CommentSection` state `replyingTo: { commentId: string; name: string } | null`.

Behaviour (from the spec's "On the page"):
- **Svara** in each comment's meta line when `canReply`, before **Ta bort**. Signed in: sets `replyingTo`, focuses the box and scrolls it to the centre. Signed out (`!canWrite`): `authClient.signIn.social({ provider: "google", callbackURL: replyCallback(postId, c.id) })`.
- Above the box while replying: `Svarar <name>` and a **✕** that sets `replyingTo` to null. Text is kept when switching or cancelling.
- Send passes `replyingTo?.commentId`; success clears the text and `replyingTo`; failure keeps both.
- Each comment's `<li>` gets `id={`comment-${c.id}`}`. A reply's body paragraph starts with `<span className={styles.commentReplyTo}>@{c.replyTo}</span>` and a space.
- `pendingReply`: once, like `focusBox` — if the comment is in `initial` with `canReply`, set `replyingTo`; then focus the box in `requestAnimationFrame` and `router.replace(`/?post=${postId}`, { scroll: false })`.
- `showComment`: once — if the comment is in `initial`, expand the list and, in `requestAnimationFrame`, scroll `#comment-<id>` to the centre; clean the URL either way.

- [ ] **Step 1: Write the failing unit tests** in `pending.test.ts`: `replyCallback` builds the exact path; `parseCommentId` accepts a UUID and returns null for `undefined`, an array, `"nope"`.
- [ ] **Step 2: Write the failing e2e tests** in `e2e/comments.spec.ts` (`seedComment` gains an optional `replyTo?: { userEmail: string; commentId: string }` that fills both columns):
```ts
// signed-in reader (Mum):
test("Svara on someone else's comment sends a reply shown as @name, also after a reload")
// admin's comment; Svara → "Svarar Vilhelm Prytz" visible, box focused, placeholder "Skriv ett svar…";
// send → the new comment contains "@Vilhelm Prytz" and the text; the line is gone; reload → still there;
// select reply_to_user_id → the admin's id
test("✕ sends an ordinary comment")              // no "@" in the new comment, reply_to_user_id null
test("no Svara on your own comment")
test("back from Google sign-in with replyTo: the box is focused with 'Svarar <name>', the URL is cleaned")
test("back from Google sign-in with replyTo to your own or a deleted comment: focused without 'Svarar', URL cleaned")
test("the email link to a folded reply expands the list and shows it; to a deleted one just opens the post")
// 5 comments on stockholm with the reply 3rd of 5 (folded: only the newest 2 show); goto ?post=…&show=<reply>
// → "Visa alla" gone, the reply in viewport, URL `/?post=<id>`
// gated but signed out (own x-forwarded-for, e.g. 203.0.113.33):
test("Svara starts Google sign-in with the replyTo callback")
```
- [ ] **Step 3: Run** `npx vitest run src/comments/pending.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** `pending.ts`, `page.tsx`, `TripLayout.tsx`, `CommentSection.tsx`. Style `.commentReply` (the Svara button, like `.commentDelete`; whichever of Svara/Ta bort comes first carries `margin-left: auto`), `.commentReplying` (the "Svarar … ✕" line, muted 13px), and `.commentReplyTo` (`font-weight: 600`).
- [ ] **Step 5: Run** `npm test`, `npm run lint`, `npx tsc --noEmit`, then `npm run test:e2e`. Expected: all PASS.
- [ ] **Step 6: README.** Under **Comments**: anyone signed in can tap **Svara** on someone else's comment; the reply shows "@Name" in the flat list. Under **Emails to commenters**: the person replied to gets a Swedish email ("Vilhelm Prytz svarade på din kommentar om …") quoting the reply and their comment, linking to the reply, same list and unsubscribe rules, never for replies to you (your English comment email says "replied to you" instead). Under **Emails to you**: a reply's email says whom it answers.
- [ ] **Step 7: Commit** `feat: Svara on comments` (code, styles, e2e, README).
