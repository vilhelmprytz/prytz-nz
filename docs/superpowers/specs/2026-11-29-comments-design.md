# Comments on posts: design

Date: 2026-11-29
Status: reviewed by a builder (nothing open), awaiting Vilhelm's approval
Builds on: reactions (`src/reactions/`, commit `4566dfc`) and the subscriber list and admin emails (`docs/superpowers/specs/2026-11-25-subscriber-admin-design.md`).

## Why

Readers can react to a post with an emoji but can't write anything. Vilhelm wants readers to be able to comment on posts.

## What success looks like

- A signed-in reader writes a few lines under a post, taps **Skicka**, and the comment appears under the post. Everyone else sees it the next time they load the feed.
- A reader who isn't signed in taps **Logga in med Google för att kommentera**, signs in, and lands back on that post with the comment box focused.
- Vilhelm gets an email for each comment (not his own) with the text in it, and can answer with a comment of his own.
- A commenter can delete their own comment; Vilhelm can delete any comment.

## Anti-goals

- Anyone without the family password (or an admin session) reading or posting comments.
- Comments on drafts, or comments loaded for posts the reader can't see.
- Comment text injecting HTML or script into the page or the admin email.
- Posting a comment failing or slowing down because the email to the admin failed.
- Comment text or email addresses in the server log.
- User ids or email addresses of commenters sent to the browser.
- The feed getting noticeably slower: comments cost one extra query per feed page, never one per post.

## Non-goals

- Replies or threads. Each post has one flat list, oldest first.
- Editing a comment. Delete it and write it again.
- Emails to commenters (when someone else comments, or when Vilhelm answers). Only Vilhelm gets emails.
- Live updates. Other people's new comments appear on the next feed load, or when you post one yourself (see below).
- Commenting without signing in (name only).
- Approving comments before they show.
- An admin page that lists comments. Moderation happens on the feed.
- Rate limiting or spam filtering beyond the family password and Google sign-in.
- Links, formatting, mentions or images in comments. Plain text only, and links aren't made clickable.
- Comments in the new-post email; comment counts on the admin post list.
- Reacting to comments.

## Decided by Vilhelm

Accepted in the conversation on 2026-11-29:

- **Google sign-in is required to comment**, the same sign-in as reactions. Reading comments needs only the family password.
- **Flat comments**, no threads.
- **Comments show immediately**, with no approval step.
- **Vilhelm (the admin) can delete any comment; a commenter can delete their own.**
- **One email to Vilhelm per comment.**
- **Commenting puts the commenter on the new-post email list**, like reacting does.
- **Comments load with the feed** (approach A below).
- **Signed-out readers see a sign-in button** where the comment box would be.

Everything else marked *(Claude's call)* below is Claude's proposal for Vilhelm to check.

## Approaches considered

How comments reach the page:

- **A. With the feed (chosen).** The home page and `/api/feed` load each post's comments next to its reactions, in one query per feed page. Scrolling needs no extra request, and it's the least new code. The cost is larger feed responses, which is fine at family scale (tens of comments per post at most).
- **B. On demand.** The feed carries only a count, and tapping "N kommentarer" fetches the list from a new gated route. The feed stays lighter, but every open adds a round trip and a loading state, plus one more route to protect.
- **C. A hosted comment service** (Disqus, Giscus and the like). Ruled out: the site is private behind the family password and serves everything through the app. An embed would need its own accounts and would put family comments on someone else's servers.

How a signed-out reader gets to write:

- **Sign-in button first (chosen).** It works like the reactions round trip: Google's `callbackURL` carries `?post=<id>&comment=1`.
- **Box first, with the draft kept in `sessionStorage` across the Google redirect.** Smoother, but more to get right: restoring the draft, a post that's gone in the meantime, a sign-in that's cancelled.

## Data

A new table, `comments`:

| Column | Meaning |
|---|---|
| `id` | uuid primary key with a random default. |
| `post_id` | The post. References `posts`, cascading on delete. |
| `user_id` | The commenter. References `user`, cascading on delete. |
| `body` | The text after trimming, 1 to 2000 characters. |
| `created_at` | timestamptz, defaults to now. |

- An index on `(post_id, created_at)`.
- A check constraint `char_length(body) between 1 and 2000`, backing up the server's own check *(Claude's call)*.
- Migration `0007`, generated with drizzle-kit. It only adds a table; nothing existing changes.
- Deleting a comment deletes the row, with no "comment deleted" placeholder and no way to bring it back *(Claude's call: someone who deletes their own comment expects it gone, and the browser confirm guards against slips)*. This is the one call that's hard to change later: hiding comments instead would add a `deleted_at` column, and comments deleted before that change stay gone.
- Deleting a post or a user deletes their comments. Comments on an unpublished post stay in the database and show again if the post is republished, the same as reactions.

## Who can do what

- **Read:** anyone who can see the feed (family password or admin session). Comments are loaded only for the published posts on the feed page being served.
- **Write:** any signed-in account (the same rule as reactions), and only on a published post. The server action calls `assertReader()` and then checks the session. Signed out, it returns `{ needsSignIn: true }` like `toggleReactionAction`, and the box turns into the sign-in button. On a post that isn't published, it fails.
- **Delete:** the comment's author or the admin, checked on the server. The client only decides whether to show the button.

## The feed

Each `FeedItem` gets `comments: CommentView[]`, oldest first. They're loaded for the page's posts in one query, joined with `user` for the name, at the same step as `withReactions` in both `src/app/page.tsx` and `src/app/api/feed/route.ts`.

```ts
type CommentView = {
  id: string;
  name: string; // the commenter's account name, or "Någon" when it's empty
  body: string;
  createdAt: string; // ISO timestamp
  canDelete: boolean; // the viewer wrote it, or the viewer is the admin
};
```

- **Name:** the full account name ("Erik Prytz"), not the first name only as reactions use. A comment has room for it, and two Eriks would otherwise look the same *(Claude's call)*.
- No user ids or email addresses go to the browser.

## On the page

The comments go under each post's reactions, in Swedish like the rest of the reader UI.

Signed in as Erik, on a post with more than 3 comments (the admin would see **Ta bort** on every comment):

```
❤️ 3  👍 1  😂  😮  🙌
❤️ Mamma, Erik och Anna

Visa alla 7 kommentarer
Erik Prytz · 28 nov 14:05                          Ta bort
Vilken utsikt! Var det kallt?
Vilhelm Prytz · 28 nov 21:30
Iskallt. Men värt det.

┌──────────────────────────────────────────────┐
│ Skriv en kommentar…                           │
└──────────────────────────────────────────────┘
                                         [Skicka]
```

Signed out:

```
Erik Prytz · 28 nov 14:05
Vilken utsikt! Var det kallt?

[Logga in med Google för att kommentera]
```

- **How many show:** with 3 comments or fewer, all of them. With more, the 2 newest, under a **Visa alla N kommentarer** button that shows the rest. They're already loaded, so no request is made *(Claude's call)*.
- **Each comment:** the name, a short Swedish date and time ("28 nov 14:05"), and the text with its line breaks kept. It's rendered as text, never as HTML.
- **Date and time** are shown in a fixed time zone, Europe/Stockholm, so the server and the browser render the same text and hydration doesn't mismatch. Most readers are in Sweden *(Claude's call)*. Add the year only for comments from an earlier year.
- **No comments yet:** only the box (or the sign-in button) shows, with no heading *(Claude's call)*.
- **Ta bort** appears on comments with `canDelete`. It asks "Ta bort kommentaren?" (the browser's confirm) and then removes the comment from the list. Deleting sends no email.
- **The box:** a textarea with the placeholder "Skriv en kommentar…" that grows with the text up to a few lines, limited to 2000 characters.
  - Enter adds a new line; only the button sends *(Claude's call: phones and older relatives)*.
  - **Skicka** is disabled while the box is empty (or only whitespace) and while sending.
  - On success the box clears, and the list is replaced by the post's current comments as returned by the server, so the reader also sees comments others added since the page loaded. The list expands if needed so the new comment is visible.
  - On failure, "Kunde inte skicka. Försök igen." shows under the box and the text stays.
  - Nothing is inserted before the server confirms, unlike reactions. Losing written text is worse than a short wait *(Claude's call)*.
- **Signed out:** **Logga in med Google för att kommentera** starts Google sign-in with `callbackURL` `/?post=<id>&comment=1`. Back on the page, `?post=` scrolls to the post as it already does, that post's box gets focus, and the URL is cleaned to `/?post=<id>` the way reactions clean `&react=`.

## Email to Vilhelm for each comment

- **When:** a comment is added by anyone but the admin. Not on delete.
- **To** `ADMIN_EMAIL`, **from** `SMTP_FROM`, **Reply-To** the commenter's address, so he can also answer privately.
- **English**, plain text plus a simple HTML version, with every value escaped:

  ```
  Subject: Erik Prytz commented on Milford Sound

  Erik Prytz (erik@gmail.com) commented on Milford Sound:

  Vilken utsikt! Var det kallt?

  See the post: https://prytz.nz/?post=<post id>
  ```

  With an empty name, the address takes its place, as in reaction emails (the existing `describe`). The whole comment goes in, with its line breaks kept in the HTML version. The subject never contains comment text.
- Sent after the response with `after()` through the existing `deliver()` in `src/notify/admin-notices.ts`, like reaction emails. A failure is logged and not shown to the reader. A post deleted in the meantime sends nothing.
- **Logging:** `[notify] comment email sent (post <id>, user <id>)` / `failed`, with ids only and never the text or an address.
- **SMTP off:** nothing is sent; one log line says so.

## The new-post email list

- Adding a comment calls `addSubscriber`, as adding a reaction does. A commenter not on the list joins. Someone who unsubscribed or was removed stays off. A typed address matching their verified email is linked rather than duplicated.
- A new `source` value, `comment`, keeps the email footer accurate *(Claude's call)*:
  - The footer reads "Du får det här mejlet eftersom du har kommenterat ett inlägg på prytz.nz."
  - `/admin/subscribers` shows "commented".
  - Someone who reacted before commenting keeps `reaction`, because `addSubscriber` leaves an existing row alone.
  - `source` is a plain text column with no constraint, so the new value needs no migration. `addSubscriber` takes the source as a parameter, defaulting to `reaction`.

## Constraints

- No new dependencies or services.
- The migration only adds a table and runs at container start like the others.
- Server actions check access themselves (`assertReader()`), not only the proxy.
- Next.js 16 differs from older versions: read the relevant guide in `node_modules/next/dist/docs/` before writing code (see `AGENTS.md`).

## Left to the builder

- Module layout. Expected: `src/comments/` with `repo.ts`, `actions.ts` and a feed step, mirroring `src/reactions/`.
- Whether `withReactions` becomes one combined feed step or gets a sibling.
- The server actions' exact shapes. Adding a comment returns the post's current comments; deleting one may too.
- Input validation (zod is already a dependency).
- Styling in `feed.module.css`, matching the reactions block, and how the textarea grows.
- The test strategy. It should include:
  - **Repo:**
    - Adding: works on a published post; refused on a draft or a missing post; trims; rejects empty, whitespace-only and over-2000 text.
    - Listing: oldest first, for several posts in one query, with names; `canDelete` for the author, the admin and another reader.
    - Deleting: works for the author and the admin; refused for another reader; comments go when their post is deleted.
  - **Actions:** fail without the gate; return `needsSignIn` when signed out.
  - **List:** commenting adds a row with `source = 'comment'`; it doesn't resubscribe someone who left or was removed; a row created by reacting keeps `reaction`; the footer for `comment`; the admin page label.
  - **Comment email:**
    - When: sent on add; not for the admin; not on delete; nothing when SMTP is off.
    - Content: HTML in the comment is escaped; the empty-name form; Reply-To.
  - **e2e:**
    - A signed-in reader posts a comment, sees it, still sees it after a reload, and deletes it.
    - A signed-out reader sees the sign-in button, and tapping it starts Google sign-in.
    - The admin sees **Ta bort** on a reader's comment and can delete it.
    - A reader doesn't see **Ta bort** on someone else's comment.
- README: comments in the intro (the Better Auth line and the "can only react" sentence) and the comment email in the Email section.
