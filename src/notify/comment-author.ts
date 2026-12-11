import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { isAdminUser } from "@/auth/admin";
import type { Db } from "@/db/client";
import { comments, postEmailSubscribers, posts, user } from "@/db/schema";
import type { NoticeDeps } from "./admin-notices";
import { buildCommentReactionEmail } from "./email";
import { redactAddresses } from "./smtp";
import { personColumns } from "./subscribers";

/**
 * Someone reacted to a comment: tell the comment's author, in Swedish. Nothing for your own comment, nor for the
 * admin's (they get the admin email instead). Only to someone still on the email list, whose unsubscribe link it
 * carries: leaving the list stops these too. Replies go to the admin, and the reactor's address is never shown.
 * Never throws; the caller's response has already gone.
 */
export async function sendCommentAuthorEmail(
  deps: NoticeDeps & { db: Db },
  input: { commentId: string; emoji: string; reactor: { id: string; name: string } },
): Promise<void> {
  const { db, mailer, siteUrl, from, adminEmail, log = console } = deps;
  const { commentId, emoji, reactor } = input;
  if (!mailer) {
    log.info("[notify] %s email not sent: SMTP not configured", "comment author");
    return;
  }
  let address = "";
  try {
    const [found] = await db
      .select({
        body: comments.body,
        authorId: comments.userId,
        account: { email: user.email, emailVerified: user.emailVerified },
        post: { id: posts.id, title: posts.title },
        // Null when the author isn't on the list, has left it, or can't receive (an unverified sign-in).
        token: postEmailSubscribers.unsubscribeToken,
        name: personColumns.name,
        email: personColumns.email,
      })
      .from(comments)
      .innerJoin(posts, eq(posts.id, comments.postId))
      .innerJoin(user, eq(user.id, comments.userId))
      .leftJoin(
        postEmailSubscribers,
        and(
          eq(postEmailSubscribers.userId, comments.userId),
          isNull(postEmailSubscribers.unsubscribedAt),
          eq(user.emailVerified, true),
        ),
      )
      .where(eq(comments.id, commentId));
    if (!found) {
      log.info("[notify] comment author email not sent: comment %s not found", commentId);
      return;
    }
    if (found.authorId === reactor.id || isAdminUser(found.account, adminEmail)) return;
    if (!found.token) {
      log.info("[notify] comment author email not sent: author of comment %s is off the list", commentId);
      return;
    }
    address = found.email;
    const email = buildCommentReactionEmail({
      siteUrl,
      post: found.post,
      recipientName: found.name,
      reactorName: reactor.name,
      emoji,
      comment: found.body,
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
    log.info("[notify] comment author email sent (comment %s, user %s)", commentId, reactor.id);
  } catch (error) {
    log.error(
      "[notify] comment author email failed (comment %s, user %s)",
      commentId,
      reactor.id,
      redactAddresses(error, [address, adminEmail]),
    );
  } finally {
    mailer.close();
  }
}
