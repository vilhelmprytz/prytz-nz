# Emails to a comment's author about reactions: design

Date: 2026-12-11
Status: built, awaiting Vilhelm's review
Builds on: reactions on comments (`docs/superpowers/specs/2026-12-02-comment-reactions-design.md`, which listed "Emails to the comment's author" as a non-goal; this reverses that).

## Why

Vilhelm asked: when someone comments on a post and someone else reacts to it, does the commenter get an email? They didn't. Only the admin was emailed about comment reactions.

## Behaviour

- **When:** a reaction is added to a comment. Not when it's taken back.
- **Who gets it:** the comment's author, unless they reacted themselves, or the author is the admin (who already gets the English admin email). The admin reacting to a reader's comment emails that reader *(Claude's call: probably the reaction readers care about most)*.
- **Only people on the list:** the author must still be on the new-post email list with a verified address. Commenting puts them there; anyone who unsubscribed or was removed gets nothing *(Claude's call: one switch for all emails to readers, so "stop emailing me" is never ignored)*.
- **Unsubscribe:** the email carries the author's own unsubscribe link and the one-click `List-Unsubscribe` headers, as new-post emails do. The `/unsubscribe` page now says "Vill du sluta få mejl från prytz.nz?" instead of naming only new posts.
- **Language:** Swedish, like everything readers see. The same layout as new-post emails:

  ```
  Subject: Erik Prytz reagerade 😂 på din kommentar om Milford Sound

  Hej Anna!

  Erik Prytz reagerade 😂 på din kommentar om Milford Sound:

  Vilken utsikt!
  Var det kallt?

  Se inlägget: https://prytz.nz/?post=…

  Du får det här mejlet eftersom du har kommenterat ett inlägg på prytz.nz.
  Sluta få de här mejlen: https://prytz.nz/unsubscribe?t=…
  ```

  A reactor with no name shows as "Någon". The whole comment is quoted, since the emoji alone wouldn't say which comment.
- **Privacy:** the reactor's account name only, never their address. Reply-To is `ADMIN_EMAIL`, as for new-post emails.
- **Limit:** a reader's added reaction counts once against their existing `reactionEmails` budget (10 an hour), covering both the admin email and the author email. The admin's reactions have no limit.
- **Sending:** after the response with `after()`, one connection per email; never throws. Logs carry ids only: `[notify] comment author email sent (comment <id>, user <reactor id>)`, `… not sent: comment <id> not found`, `… not sent: author of comment <id> is off the list`, `… failed (…)` with addresses redacted.

## Not done

- No digest or per-recipient cap: five people reacting send five emails. Within the per-reactor limit, someone who takes a reaction back and adds it again sends another email.
- Commenters aren't emailed about reactions to the post, or about new comments or replies.
- The admin's pages still call the list "new-post emails".
