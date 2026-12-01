# Reactions on comments: design

Date: 2026-12-02
Status: approved by Vilhelm on 2026-12-02
Builds on: reactions (`src/reactions/`) and comments (`docs/superpowers/specs/2026-11-29-comments-design.md`, which listed "Reacting to comments" as a non-goal; this reverses that).

## Why

Readers can react to a post and comment on it, but can't react to a comment. Vilhelm wants comments to take the same reactions as posts: "Do like before."

## What success looks like

- Under a comment, a signed-in reader taps ☺, picks 😂, and a `😂 1` chip appears under that comment. Tapping the chip takes it back.
- Tapping ☺ shows the five emoji and who reacted with what ("❤️ Du och Erik · 😂 Anna"), even for readers who aren't signed in.
- A reader who isn't signed in taps an emoji, signs in with Google, and lands back on the post with that reaction added.
- Vilhelm gets an email for each reaction someone else adds to any comment, quoting the comment.

## Non-goals

- Any emoji beyond the post set (❤️ 👍 😂 😮 🙌).
- Emails to the comment's author. Only Vilhelm gets emails, as with comments.
- Reaction counts on the admin pages or in new-post emails.
- Live updates; others' reactions appear on the next feed load.

## Anti-goals

- Comment reactions breaking or slowing post reactions. The post `reactions` table and its queries stay as they are.
- One query per comment. Comment reactions load with the feed in one query per feed page.
- Comment text, user ids or email addresses in the server log, and user ids or email addresses sent to the browser.
- Reacting to a comment on an unpublished post, or to a deleted comment.

## Approaches

- **A new `comment_reactions` table (chosen).** Columns `comment_id` (cascade on comment delete), `user_id` (cascade on user delete), `emoji`, `created_at`; primary key `(comment_id, user_id, emoji)`. Mirrors `reactions` exactly.
- **Reuse `reactions` with a nullable `comment_id`.** Ruled out: the primary key `(post_id, user_id, emoji)` would have to change on live data, and every post-reaction query would have to filter out comment rows.

Layout (picked by Vilhelm, option A of two): only the emoji people used show as chips, plus a small ☺ button. The other option, all five buttons under every comment as on posts, was ruled out as too busy (three comments would put fifteen buttons under a post).

## Behaviour (as post reactions, unless noted)

- **Who:** anyone signed in with Google, the admin included, on a comment whose post is published. Same `assertReader()` → session check → `{ needsSignIn: true }` pattern as `toggleReactionAction`.
- **Toggle:** Slack-style; each person switches each emoji on or off per comment. Reacting to your own comment is allowed.
- **Optimistic:** the chip updates before the server answers and rolls back on failure, like post reactions.
- **Names:** first names, earliest first, with "Du" first: `summarizeReactions` and `formatReactors` reused.
- **Email list:** adding a comment reaction calls `addSubscriber` with source `reaction`; taking it back keeps them on the list.
- **Admin email:** one per added reaction, not the admin's own, sent with `after()` through `deliver()`. Removing a reaction sends nothing. Subject `Erik Prytz reacted 😂 to Anna Lind's comment on <post title>`, or `… to your comment on …` when the comment is the admin's. The body quotes the whole comment and links to the post *(Claude's call: one comment can't be identified from the emoji alone)*. A comment deleted before the email goes out sends nothing.
- **Deleting a comment** deletes its reactions (cascade).

## The page

```
Mamma Prytz · 28 nov 14:05
Vilken utsikt!
[❤️ 2] [😂 1] [☺]
```

- Chips for used emoji only, in the order of the post set, each with its count; yours highlighted (`aria-pressed`). Tapping one switches your reaction on or off. Each chip's `title` lists the names, for computers *(Claude's call)*.
- A comment with no reactions shows only the ☺ button, small and quiet, on the same line as the chips (`aria-label="Reagera"`).
- ☺ opens a panel under the comment: the five emoji (yours highlighted) and, if any, a line of who reacted with what. Picking an emoji closes the panel *(Claude's call)*. Tapping ☺ again also closes it.
- **Signed out:** chips and the panel work the same, but tapping an emoji starts Google sign-in with a `callbackURL` that carries the post, the comment and the emoji. Back on the page, the post scrolls into view, the reaction is added unless it's already there, and the URL is cleaned to `/?post=<id>`, as `&react=` is today.

## Left to the builder

- The query-string name for the pending comment reaction.
- Whether `CommentView` carries `reactions: ReactionSummary[]` directly, and how `summarizeReactions` is generalised over post and comment rows.
- Module layout (a sibling of `src/reactions/repo.ts`, or new functions in it) and the styling in `feed.module.css`.

## Tests

- Repo (PGlite): toggle adds then removes; comment on an unpublished post or a missing comment → Not found; bad emoji rejected; deleting the comment removes its reactions; reacting adds to the email list; listing for several posts' comments in one call.
- Notice builder: subject and body for someone else's comment and for the admin's own comment; comment text HTML-escaped.
- Action: signed out → `{ needsSignIn: true }`; admin's own reaction sends no email.
- Browser (Playwright): react via ☺, see the chip, take it back; the signed-out round trip lands with the reaction added.
- README: comment reactions under **Emails to you** and **Comments**.
