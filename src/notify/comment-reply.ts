import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { isAdminUser } from "@/auth/admin";
import type { Db } from "@/db/client";
import { comments, postEmailSubscribers, posts, user } from "@/db/schema";
import type { NoticeDeps } from "./admin-notices";
import { buildCommentReplyEmail } from "./email";
import { redactAddresses } from "./smtp";
import { personColumns } from "./subscribers";

const answered = alias(comments, "answered");

/**
 * Someone replied to a comment: tell the person it answers, in Swedish, quoting both. Nothing for an ordinary comment,
 * a reply to yourself, or a reply to the admin (who gets the admin email instead). Only to someone still on the email
 * list, whose unsubscribe link it carries. Replies go to the admin, and the replier's address is never shown. Never
 * throws; the caller's response has already gone.
 */
export async function sendCommentReplyEmail(
  deps: NoticeDeps & { db: Db },
  input: { commentId: string; replier: { id: string; name: string } },
): Promise<void> {
  const { db, mailer, siteUrl, from, adminEmail, log = console } = deps;
  const { commentId, replier } = input;
  if (!mailer) {
    log.info("[notify] %s email not sent: SMTP not configured", "comment reply");
    return;
  }
  let address = "";
  try {
    const [found] = await db
      .select({
        body: comments.body,
        recipientId: comments.replyToUserId,
        // Null for an ordinary comment, or once the person replied to is gone.
        account: { email: user.email, emailVerified: user.emailVerified },
        post: { id: posts.id, title: posts.title },
        original: answered.body,
        // Null when the recipient isn't on the list, has left it, or can't receive (an unverified sign-in).
        token: postEmailSubscribers.unsubscribeToken,
        name: personColumns.name,
        email: personColumns.email,
      })
      .from(comments)
      .innerJoin(posts, eq(posts.id, comments.postId))
      .leftJoin(user, eq(user.id, comments.replyToUserId))
      .leftJoin(answered, eq(answered.id, comments.replyToCommentId))
      .leftJoin(
        postEmailSubscribers,
        and(
          eq(postEmailSubscribers.userId, comments.replyToUserId),
          isNull(postEmailSubscribers.unsubscribedAt),
          eq(user.emailVerified, true),
        ),
      )
      .where(eq(comments.id, commentId));
    if (!found) {
      log.info("[notify] comment reply email not sent: comment %s not found", commentId);
      return;
    }
    if (!found.recipientId || !found.account || found.recipientId === replier.id) return;
    if (isAdminUser(found.account, adminEmail)) return;
    if (!found.token) {
      log.info("[notify] comment reply email not sent: recipient of comment %s is off the list", commentId);
      return;
    }
    address = found.email;
    const email = buildCommentReplyEmail({
      siteUrl,
      post: found.post,
      recipientName: found.name,
      replierName: replier.name,
      reply: { id: commentId, body: found.body },
      original: found.original,
      unsubscribeToken: found.token,
    });
    await mailer.send({
      from,
      to: { name: found.name, address },
      replyTo: adminEmail,
      subject: email.subject,
      text: email.text,
      html: email.html,
      headers: {
        "List-Unsubscribe": `<${email.oneClickUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
    log.info("[notify] comment reply email sent (comment %s, user %s)", commentId, replier.id);
  } catch (error) {
    log.error(
      "[notify] comment reply email failed (comment %s, user %s)",
      commentId,
      replier.id,
      redactAddresses(error, [address, adminEmail]),
    );
  } finally {
    mailer.close();
  }
}
