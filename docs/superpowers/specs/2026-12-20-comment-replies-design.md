# Replying to a comment: design

Date: 2026-12-20
Status: reviewed by a builder (one question, settled below as Claude's call), awaiting Vilhelm's approval
Builds on: comments (`docs/superpowers/specs/2026-11-29-comments-design.md`, which listed "Replies or threads" and "Emails to commenters … when Vilhelm answers" as non-goals; this reverses the second and keeps the list flat) and emails to a comment's author (`docs/superpowers/specs/2026-12-11-comment-author-emails-design.md`).

## Why

Vilhelm asked whether you can reply to someone's comment on a post. You can't: comments are one flat list, and a commenter never hears that someone answered them. He wants to be able to answer someone, and for that person to get an email when he (or anyone else) does. He doesn't need threads: an "@"-style ping is enough ("svara genom att pinga").

## What success looks like

- Under Erik's comment, Vilhelm taps **Svara**. Above the comment box, "Svarar Erik Prytz ✕" appears and the box gets focus. He writes "Iskallt. Men värt det." and taps **Skicka**.
- The new comment lands at the bottom of the post's list like any other comment, shown as "@Erik Prytz Iskallt. Men värt det."
- Erik gets a Swedish email saying Vilhelm replied to his comment, with both texts in it and a link that opens the post with that reply in view.
- Anyone signed in can do the same to anyone else's comment, and the email goes to whoever wrote the comment they replied to.

## Decided by Vilhelm

In the conversation on 2026-12-20:

- **No threads.** The list stays flat, oldest first. A reply is a comment that names the person it answers.
- **A Svara button on each comment** (option A). The other option was typing "@" and picking names from a list (Slack-style), which could ping several people and anyone at all. It was ruled out as roughly twice the work, harder to get right on a phone, and more than "reply by pinging" needs. It could be added on top later.
- **Email to the person replied to**, whether the reply is Vilhelm's or someone else's.

Everything marked *(Claude's call)* below is Claude's proposal for Vilhelm to check.

## Approaches considered

- **A. A Svara button that ties the new comment to the comment's author (chosen).** The comment knows exactly whom it answers, so the ping is never ambiguous (two Eriks), no list of names goes to the browser, and it's one tap on a phone. One person per reply, and only someone who has commented on that post.
- **B. Type "@" and pick a name from a list.** Several people per comment, anywhere in the text. Needs a list of people sent to the browser, an autocomplete that works on phones, and mentions found in the text and stored apart from it. Ruled out by Vilhelm (above).
- **C. Real threads (replies indented under the comment).** Ruled out by Vilhelm: not needed.

## Non-goals

- Threads, indentation, or grouping a reply under the comment it answers.
- Pinging more than one person per comment, or pinging someone by typing "@".
- Pinging someone who hasn't commented on that post.
- Emails to anyone other than the person replied to: not to others who commented on the post, not to the people earlier in a back-and-forth.
- Emails about new comments on a post you commented on (without a reply to you).
- Editing a comment or changing whom it replies to.
- An unsend: deleting a reply sends nothing, and an email already sent stays sent.
- Linking reaction emails to the comment (they keep linking to the post).
- Showing, on a reply, which comment it answered (only whom).

## Anti-goals

- User ids or email addresses of commenters sent to the browser; the replier's address in the reader's email.
- An email to someone who left the email list or was removed from it.
- Posting a reply failing or slowing down because an email failed.
- Comment text or email addresses in the server log.
- Text someone wrote being lost because the comment they were replying to was deleted in the meantime.
- A reply pinging someone through a comment on another post, on an unpublished post, or one that doesn't exist.
- The feed getting slower: replies add nothing beyond a join in the existing comments query.

## Data

Two new nullable columns on `comments`, set together when a reply is saved and null for an ordinary comment:

| Column | Meaning |
|---|---|
| `reply_to_user_id` | Whom the comment answers: what the page shows ("@Erik Prytz") and whom the email goes to. References `user`, `on delete set null`. |
| `reply_to_comment_id` | The comment it answers. References `comments`, `on delete set null`. |

- Migration `0010`, generated with drizzle-kit. It only adds nullable columns; existing comments stay ordinary comments.
- **Both whom and which comment** *(Claude's call)*. The person keeps "@Erik Prytz" on the reply if Erik later deletes the comment that was answered. The comment lets the email quote it, and keeps the door open to jumping to it or grouping replies later, which couldn't be added for old replies if only the person were stored. It costs one column, no extra join, and nothing more sent to the browser.
- Erik deleting the comment answered sets `reply_to_comment_id` to null; the reply keeps "@Erik Prytz".
- If the person replied to deletes their account, their own comments go (as today) and replies to them become ordinary comments.

## Who can reply to what

- **Anyone signed in**, the admin included, to any comment on the same published post that isn't their own.
- The server action takes an optional `replyToCommentId`. The server looks that comment up on the same published post and stores it with its author. The client never sends a user id.
- **The comment replied to is gone, is on another post, or is the replier's own:** the text is saved as an ordinary comment and no one is pinged *(Claude's call: never lose what someone wrote; the "Svarar …" line disappears when the list refreshes)*.
- The existing comment limit (5 in 10 minutes, 50 a day, none for the admin) covers replies; nothing new.

## The feed

`CommentView` gains two fields:

```ts
replyTo: string | null; // the full name of whom it answers ("Någon" when the name is empty), or null
canReply: boolean;      // false on the viewer's own comments; true for every comment when signed out
```

- `listComments` adds a left join from `reply_to_user_id` to `user` for the name, in the same one query per feed page.
- Still no user ids or addresses in the view.

## On the page

```
Erik Prytz · 28 nov 14:05                    Svara
Vilken utsikt! Var det kallt?

Vilhelm Prytz · 28 nov 21:30                 Svara
@Erik Prytz Iskallt. Men värt det.

Svarar Erik Prytz ✕
┌──────────────────────────────────────────────┐
│ Skriv ett svar…                               │
└──────────────────────────────────────────────┘
                                        [Skicka]
```

(As Anna sees it, after tapping **Svara** on Erik's comment. The admin would also see **Ta bort** on every comment, and no **Svara** on his own.)

- **Svara** sits in the comment's top line, next to **Ta bort** when that shows. Hidden on your own comments *(Claude's call: "@yourself" means nothing)*.
- **Tapping Svara** sets "Svarar <name> ✕" above the box, changes the placeholder to "Skriv ett svar…", focuses the box and scrolls it into view. Text already in the box stays. Tapping **Svara** on another comment switches whom you're answering. **✕** goes back to an ordinary comment, keeping the text.
- **Sending:** as today. On success the box and the "Svarar …" line clear. On failure both stay.
- **A reply on the page** shows "@Erik Prytz" before the text, on the same line, in the comment's own colour but semibold *(Claude's call, matching the names in the comment's top line)*. It's not part of the stored text, so it doesn't count toward the 2000 characters and can't be edited away after sending.
- **Signed out:** **Svara** shows on every comment. Tapping it starts Google sign-in with a `callbackURL` that carries the post and the comment, like the comment-reaction round trip. Back on the page, the post scrolls into view, the box is focused with "Svarar <name>" set, and the URL is cleaned to `/?post=<id>`. If that comment is gone by then, or turns out to be their own, the box is focused without it.

## Email to the person replied to

- **When:** a reply is added. Not for a reply to yourself (the server never stores one), and not when the person replied to is the admin: the admin already gets the English admin email for every comment (below).
- **Only people on the list:** the person replied to must still be on the email list with a verified address, the same rule as reaction emails. Commenting puts them on it, so most commenters are; anyone who unsubscribed or was removed gets nothing.
- **Swedish**, plain text plus HTML, in the same layout as the other reader emails (`readerEmail` in `src/notify/email.ts`), every value escaped, line breaks kept in the HTML:

  ```
  Subject: Vilhelm Prytz svarade på din kommentar om Milford Sound

  Hej Erik!

  Vilhelm Prytz svarade på din kommentar om Milford Sound:

  Iskallt. Men värt det.

  Din kommentar:
  Vilken utsikt! Var det kallt?

  Se inlägget: https://prytz.nz/?post=…&…

  Du får det här mejlet eftersom du har kommenterat ett inlägg på prytz.nz.
  Sluta få de här mejlen: https://prytz.nz/unsubscribe?t=…
  ```

  - The reply is quoted, then the comment it answered, read through `reply_to_comment_id` *(Claude's call: a busy post can have several of Erik's comments)*. If that comment was deleted before the email goes out, the "Din kommentar" part is left out and the email still goes.
  - A replier with no name shows as "Någon". The subject never contains comment text.
- **Privacy:** the replier's account name only, never their address. Reply-To is `ADMIN_EMAIL`, as for the other reader emails.
- **Unsubscribe:** the recipient's own link and the one-click `List-Unsubscribe` headers, as reaction emails.
- **The link** opens the post with the reply in view: a new query parameter carries the reply's id, the post's comments expand if the reply would be folded under "Visa alla N kommentarer", the reply scrolls into view, and the URL is cleaned to `/?post=<id>` *(Claude's call)*. A reply deleted since then just opens the post.
- **Sending:** after the response with `after()`, one connection, never throws, like `sendCommentAuthorEmail`. A post or reply deleted in the meantime sends nothing.
- **Logging** with ids only: `[notify] comment reply email sent (comment <reply id>, user <replier id>)`, `… not sent: comment <id> not found`, `… not sent: recipient of comment <id> is off the list`, `… failed (…)` with addresses redacted.
- **SMTP off:** nothing is sent; one log line says so.

## The admin's email

- A reader's reply still sends the admin the existing English comment email (the admin's own replies send none, as today).
- Its subject and first line say whom it answers *(Claude's call)*: `Erik Prytz replied to Anna Lind on Milford Sound`, or `Erik Prytz replied to you on Milford Sound` when the comment answered is the admin's. The rest is unchanged: the reply quoted, Reply-To the replier, a link to the post.

## Constraints

- No new dependencies or services.
- The migration only adds a nullable column and runs at container start like the others.
- Server actions check access themselves (`assertReader()`), not only the proxy.
- Next.js 16 differs from older versions: read the relevant guide in `node_modules/next/dist/docs/` before writing code (see `AGENTS.md`).

## Left to the builder

- The names of the new query parameters (the signed-out round trip and the email link), following `src/reactions/pending.ts`.
- Whether `addCommentAction` takes a third argument or an options object, and how the reply target flows through `addComment` and `addCommentWithinLimit`.
- Module layout for the reply email: a sibling of `src/notify/comment-author.ts`, or alongside it.
- Styling in `feed.module.css`: the **Svara** button (like **Ta bort**), the "Svarar … ✕" line, the "@name".
- The test strategy. It should include:
  - **Migration:** existing comments get null in both columns; deleting the answered comment nulls `reply_to_comment_id` and keeps `reply_to_user_id`; deleting the replied-to user nulls `reply_to_user_id` and keeps the reply.
  - **Repo:** a reply stores the comment replied to and its author; a comment on another post, a missing comment, or your own comment stores an ordinary comment; listing returns the "@" name, "Någon" for an empty name, and null for ordinary comments, still in one query.
  - **View:** `canReply` false on your own comments, true on others' and for signed-out viewers.
  - **Actions:** a reply needs the gate and sign-in like any comment; the client can't choose the user pinged.
  - **Reply email:** sent to the comment's author; not when replying to the admin's comment; not to someone off the list or unverified; content escaped; "Någon" for an empty name; the "Din kommentar" part left out when that comment is gone; unsubscribe headers; Reply-To the admin; nothing when SMTP is off.
  - **Admin email:** the "replied to …" subject for a reply to a reader and to the admin; unchanged for an ordinary comment.
  - **e2e:**
    - A signed-in reader taps **Svara** on another's comment, sends, and sees "@<name>" on the new comment, also after a reload.
    - **✕** sends an ordinary comment.
    - No **Svara** on your own comment.
    - A signed-out reader's **Svara** starts Google sign-in.
    - The email link with a folded reply opens the list and shows the reply. The newest 2 comments always show, so the seed needs at least 4 comments with the reply third from last or earlier.
- README: replies under **Comments** and the reply email under **Emails**.
