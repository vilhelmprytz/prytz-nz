import "server-only";
import { eq } from "drizzle-orm";
import { isAdminUser } from "@/auth/admin";
import type { Db } from "@/db/client";
import { comments, posts, user } from "@/db/schema";
import type { Env } from "@/env";
import { escapeHtml } from "./email";
import { createMailer, redactAddresses, type Mailer } from "./smtp";
import type { Person } from "./subscribers";

/** Emails to the admin (English, like the admin pages): a reaction, a comment, a comment reaction, an unsubscribe. */
export type NoticeDeps = {
  mailer: Mailer | null;
  siteUrl: string;
  from: string;
  adminEmail: string;
  log?: Pick<Console, "info" | "error">;
};

export function noticeDepsFromEnv(env: Env): NoticeDeps {
  return { mailer: createMailer(env), siteUrl: env.BETTER_AUTH_URL, from: env.SMTP_FROM ?? "", adminEmail: env.ADMIN_EMAIL };
}

export type Notice = { subject: string; text: string; html: string };

type Who = { name: string; email: string };

/** `Erik` for the subject, `Erik (erik@gmail.com)` for the body; the address alone when there's no name. */
function describe({ name, email }: Who): { who: string; label: string } {
  const trimmed = name.trim();
  return trimmed ? { who: trimmed, label: `${trimmed} (${email})` } : { who: email, label: email };
}

/** `quoteHtml`, when given, is already escaped and goes between the sentence and the link. */
function html(title: string, sentence: string, link: { text: string; url: string }, quoteHtml?: string): string {
  const e = escapeHtml;
  const quote = quoteHtml === undefined ? "" : `\n<p style="margin-left:12px;padding-left:12px;border-left:3px solid #ddd;">${quoteHtml}</p>`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${e(title)}</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#1f1d1a;">
<p>${e(sentence)}</p>${quote}
<p><a href="${e(link.url)}">${e(link.text)}</a></p>
</body>
</html>
`;
}

export function buildReactionNotice(input: {
  siteUrl: string;
  reactor: Who;
  emoji: string;
  post: { id: string; title: string };
}): Notice {
  const { who, label } = describe(input.reactor);
  const postUrl = new URL(`/?${new URLSearchParams({ post: input.post.id })}`, input.siteUrl).toString();
  const subject = `${who} reacted ${input.emoji} to ${input.post.title}`;
  const sentence = `${label} reacted ${input.emoji} to ${input.post.title}.`;
  return {
    subject,
    text: `${sentence}\n\nSee the post: ${postUrl}\n`,
    html: html(subject, sentence, { text: "See the post", url: postUrl }),
  };
}

/** `replyTo`, for a reply: whom it answers, as the subject shows them ("Anna Lind", or "you" for the admin). */
export function buildCommentNotice(input: {
  siteUrl: string;
  commenter: Who;
  body: string;
  post: { id: string; title: string };
  replyTo?: string | null;
}): Notice {
  const { who, label } = describe(input.commenter);
  const postUrl = new URL(`/?${new URLSearchParams({ post: input.post.id })}`, input.siteUrl).toString();
  const did = input.replyTo ? `replied to ${input.replyTo} on` : "commented on";
  const subject = `${who} ${did} ${input.post.title}`;
  const sentence = `${label} ${did} ${input.post.title}:`;
  return {
    subject,
    text: `${sentence}\n\n${input.body}\n\nSee the post: ${postUrl}\n`,
    html: html(subject, sentence, { text: "See the post", url: postUrl }, escapeHtml(input.body).replace(/\n/g, "<br>")),
  };
}

/** `author` is the comment author's name, or `null` when the comment is the admin's own. */
export function buildCommentReactionNotice(input: {
  siteUrl: string;
  reactor: Who;
  emoji: string;
  comment: { body: string; author: string | null };
  post: { id: string; title: string };
}): Notice {
  const { who, label } = describe(input.reactor);
  const whose = input.comment.author === null ? "your comment" : `${input.comment.author}'s comment`;
  const postUrl = new URL(`/?${new URLSearchParams({ post: input.post.id })}`, input.siteUrl).toString();
  const subject = `${who} reacted ${input.emoji} to ${whose} on ${input.post.title}`;
  const sentence = `${label} reacted ${input.emoji} to ${whose} on ${input.post.title}:`;
  return {
    subject,
    text: `${sentence}\n\n${input.comment.body}\n\nSee the post: ${postUrl}\n`,
    html: html(
      subject,
      sentence,
      { text: "See the post", url: postUrl },
      escapeHtml(input.comment.body).replace(/\n/g, "<br>"),
    ),
  };
}

export function buildUnsubscribeNotice(input: { siteUrl: string; person: Who }): Notice {
  const { who, label } = describe(input.person);
  const listUrl = new URL("/admin/subscribers", input.siteUrl).toString();
  const subject = `${who} unsubscribed from new-post emails`;
  const sentence = `${label} unsubscribed from new-post emails.`;
  return {
    subject,
    text: `${sentence}\n\nSubscribers: ${listUrl}\n`,
    html: html(subject, sentence, { text: "Subscribers", url: listUrl }),
  };
}

/** Sends one notice to the admin. Never throws; the caller's response has already gone. */
async function deliver(
  deps: NoticeDeps,
  kind: "reaction" | "comment" | "comment reaction" | "unsubscribe",
  replyTo: string,
  build: () => Promise<Notice | null>,
  logged: { sent: () => void; failed: (message: string) => void },
): Promise<void> {
  const { mailer, from, adminEmail, log = console } = deps;
  if (!mailer) {
    log.info("[notify] %s email not sent: SMTP not configured", kind);
    return;
  }
  try {
    const notice = await build();
    if (!notice) return;
    await mailer.send({ from, to: { name: "", address: adminEmail }, replyTo, ...notice, headers: {} });
    logged.sent();
  } catch (error) {
    logged.failed(redactAddresses(error, [adminEmail, replyTo]));
  } finally {
    mailer.close();
  }
}

/** Someone (not the admin) added a reaction. Loads the post's title; a post deleted meanwhile sends nothing. */
export async function sendReactionNotice(
  deps: NoticeDeps & { db: Db },
  input: { postId: string; emoji: string; reactor: { id: string; name: string; email: string } },
): Promise<void> {
  const { db, log = console } = deps;
  const { postId, emoji, reactor } = input;
  await deliver(
    deps,
    "reaction",
    reactor.email,
    async () => {
      const [post] = await db.select({ id: posts.id, title: posts.title }).from(posts).where(eq(posts.id, postId));
      if (!post) {
        log.info("[notify] reaction email not sent: post %s not found", postId);
        return null;
      }
      return buildReactionNotice({ siteUrl: deps.siteUrl, reactor, emoji, post });
    },
    {
      sent: () => log.info("[notify] reaction email sent (post %s, user %s)", postId, reactor.id),
      failed: (message) => log.error("[notify] reaction email failed (post %s, user %s)", postId, reactor.id, message),
    },
  );
}

/**
 * Someone (not the admin) commented. Loads the post's title; a post deleted meanwhile sends nothing. For a reply,
 * `replyToUserId` is whom it answers: the subject names them ("you" for the admin), or says "commented" once they're gone.
 */
export async function sendCommentNotice(
  deps: NoticeDeps & { db: Db },
  input: {
    postId: string;
    body: string;
    commenter: { id: string; name: string; email: string };
    replyToUserId?: string | null;
  },
): Promise<void> {
  const { db, log = console } = deps;
  const { postId, body, commenter, replyToUserId } = input;
  await deliver(
    deps,
    "comment",
    commenter.email,
    async () => {
      const [post] = await db.select({ id: posts.id, title: posts.title }).from(posts).where(eq(posts.id, postId));
      if (!post) {
        log.info("[notify] comment email not sent: post %s not found", postId);
        return null;
      }
      const [answered] = replyToUserId
        ? await db
            .select({ name: user.name, email: user.email, emailVerified: user.emailVerified })
            .from(user)
            .where(eq(user.id, replyToUserId))
        : [];
      const replyTo = answered && (isAdminUser(answered, deps.adminEmail) ? "you" : describe(answered).who);
      return buildCommentNotice({ siteUrl: deps.siteUrl, commenter, body, post, replyTo });
    },
    {
      sent: () => log.info("[notify] comment email sent (post %s, user %s)", postId, commenter.id),
      failed: (message) => log.error("[notify] comment email failed (post %s, user %s)", postId, commenter.id, message),
    },
  );
}

/** Someone (not the admin) reacted to a comment. A comment deleted meanwhile sends nothing. */
export async function sendCommentReactionNotice(
  deps: NoticeDeps & { db: Db },
  input: { commentId: string; emoji: string; reactor: { id: string; name: string; email: string } },
): Promise<void> {
  const { db, log = console } = deps;
  const { commentId, emoji, reactor } = input;
  await deliver(
    deps,
    "comment reaction",
    reactor.email,
    async () => {
      const [found] = await db
        .select({
          body: comments.body,
          postId: posts.id,
          title: posts.title,
          name: user.name,
          email: user.email,
          emailVerified: user.emailVerified,
        })
        .from(comments)
        .innerJoin(posts, eq(posts.id, comments.postId))
        .innerJoin(user, eq(user.id, comments.userId))
        .where(eq(comments.id, commentId));
      if (!found) {
        log.info("[notify] comment reaction email not sent: comment %s not found", commentId);
        return null;
      }
      const author = isAdminUser(found, deps.adminEmail) ? null : describe(found).who;
      return buildCommentReactionNotice({
        siteUrl: deps.siteUrl,
        reactor,
        emoji,
        comment: { body: found.body, author },
        post: { id: found.postId, title: found.title },
      });
    },
    {
      sent: () => log.info("[notify] comment reaction email sent (comment %s, user %s)", commentId, reactor.id),
      failed: (message) =>
        log.error("[notify] comment reaction email failed (comment %s, user %s)", commentId, reactor.id, message),
    },
  );
}

/** Someone unsubscribed themselves. The admin's own unsubscribe sends nothing. */
export async function sendUnsubscribeNotice(deps: NoticeDeps, person: Person): Promise<void> {
  const { log = console } = deps;
  if (person.email.trim().toLowerCase() === deps.adminEmail.trim().toLowerCase()) return;
  await deliver(
    deps,
    "unsubscribe",
    person.email,
    async () => buildUnsubscribeNotice({ siteUrl: deps.siteUrl, person }),
    {
      sent: () => log.info("[notify] unsubscribe email sent (subscriber %s)", person.id),
      failed: (message) => log.error("[notify] unsubscribe email failed (subscriber %s)", person.id, message),
    },
  );
}
