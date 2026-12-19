import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import type { Db } from "@/db/client";
import { comments, postEmailSubscribers, posts, user } from "@/db/schema";
import { createTestDb } from "@/db/test-db";
import type { NoticeDeps } from "./admin-notices";
import { sendCommentReplyEmail } from "./comment-reply";
import type { Mailer, OutgoingEmail } from "./smtp";
import { addSubscriber } from "./subscribers";

const anna = { id: "anna", name: "Anna Lind" };
const original = "Vilken utsikt!\nVar det kallt?";
const answer = "Iskallt.\nMen värt det.";

let db: Db;
let postId: string;
let eriks: string;
let admins: string;
let reply: string;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "erik", name: "Erik Prytz", email: "erik@gmail.com", emailVerified: true },
    { id: "anna", name: "Anna Lind", email: "anna@example.com", emailVerified: true },
    { id: "admin", name: "Vilhelm Prytz", email: "Admin@Example.com", emailVerified: true },
  ]);
  [{ id: postId }] = await db
    .insert(posts)
    .values({ title: "Milford Sound", status: "published" })
    .returning({ id: posts.id });
  [{ id: eriks }, { id: admins }] = await db
    .insert(comments)
    .values([
      { postId, userId: "erik", body: original },
      { postId, userId: "admin", body: "Välkomna!" },
    ])
    .returning({ id: comments.id });
  [{ id: reply }] = await db
    .insert(comments)
    .values({ postId, userId: "anna", body: answer, replyToUserId: "erik", replyToCommentId: eriks })
    .returning({ id: comments.id });
  // Commenting puts people on the list, as the comment repo does.
  for (const id of ["erik", "anna", "admin"]) await addSubscriber(db, id, "comment");
});

function fakeMailer(error?: unknown) {
  const sent: OutgoingEmail[] = [];
  const close = vi.fn();
  const mailer: Mailer = {
    async send(email) {
      if (error) throw error;
      sent.push(email);
    },
    verify: vi.fn(),
    close,
  };
  return { mailer, sent, close };
}

function deps(mailer: Mailer | null) {
  const log = { info: vi.fn(), error: vi.fn() };
  const d: NoticeDeps & { db: Db } = {
    db,
    mailer,
    siteUrl: "https://prytz.nz",
    from: "prytz.nz <noreply@prytz.nz>",
    adminEmail: "admin@example.com",
    log,
  };
  return { deps: d, log };
}

async function tokenOf(userId: string): Promise<string> {
  const [row] = await db
    .select({ token: postEmailSubscribers.unsubscribeToken })
    .from(postEmailSubscribers)
    .where(eq(postEmailSubscribers.userId, userId));
  return row.token;
}

test("one Swedish email to the person replied to, quoting both, reply-to the admin, with one-click unsubscribe; logs ids only", async () => {
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);

  await sendCommentReplyEmail(d, { commentId: reply, replier: anna });

  const token = await tokenOf("erik");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    from: "prytz.nz <noreply@prytz.nz>",
    to: { name: "Erik Prytz", address: "erik@gmail.com" },
    replyTo: "admin@example.com",
    subject: "Anna Lind svarade på din kommentar om Milford Sound",
    headers: {
      "List-Unsubscribe": `<https://prytz.nz/unsubscribe/one-click?t=${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
  expect(sent[0].text).toContain("Hej Erik!");
  expect(sent[0].text).toContain(answer);
  expect(sent[0].text).toContain(`Din kommentar:\n${original}`);
  expect(sent[0].text).toContain(`https://prytz.nz/?post=${postId}&show=${reply}`);
  // Readers never see each other's addresses.
  expect(JSON.stringify(sent[0])).not.toContain("anna@example.com");
  expect(close).toHaveBeenCalledTimes(1);
  expect(log.info).toHaveBeenCalledWith("[notify] comment reply email sent (comment %s, user %s)", reply, "anna");

  const logged = JSON.stringify([...log.info.mock.calls, ...log.error.mock.calls]);
  expect(logged).not.toContain("Iskallt");
  expect(logged).not.toContain("Vilken utsikt");
  expect(logged).not.toContain("erik@gmail.com");
  expect(logged).not.toContain("anna@example.com");
});

test("the answered comment deleted meanwhile: still sent, without 'Din kommentar'", async () => {
  await db.delete(comments).where(eq(comments.id, eriks));
  const { mailer, sent } = fakeMailer();
  await sendCommentReplyEmail(deps(mailer).deps, { commentId: reply, replier: anna });
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain(answer);
  expect(sent[0].text).not.toContain("Din kommentar");
});

test("nothing for an ordinary comment, a reply to the admin's comment, or a reply whose author is the replier", async () => {
  const [ordinary, toAdmin, toSelf] = await db
    .insert(comments)
    .values([
      { postId, userId: "anna", body: "Hej" },
      { postId, userId: "anna", body: "Tack!", replyToUserId: "admin", replyToCommentId: admins },
      { postId, userId: "erik", body: "Ja", replyToUserId: "erik", replyToCommentId: eriks },
    ])
    .returning({ id: comments.id });
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);
  await sendCommentReplyEmail(d, { commentId: ordinary.id, replier: anna });
  await sendCommentReplyEmail(d, { commentId: toAdmin.id, replier: anna });
  await sendCommentReplyEmail(d, { commentId: toSelf.id, replier: { id: "erik", name: "Erik Prytz" } });
  expect(sent).toEqual([]);
  expect(log.info).not.toHaveBeenCalled();
  expect(log.error).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(3);
});

test("the recipient off the list, or unverified: nothing sent, logged as off the list", async () => {
  const { mailer, sent } = fakeMailer();
  const { deps: d, log } = deps(mailer);

  await db
    .update(postEmailSubscribers)
    .set({ unsubscribedAt: new Date(), unsubscribedBy: "self" })
    .where(eq(postEmailSubscribers.userId, "erik"));
  await sendCommentReplyEmail(d, { commentId: reply, replier: anna });

  await db.delete(postEmailSubscribers).where(eq(postEmailSubscribers.userId, "erik"));
  await addSubscriber(db, "erik", "comment");
  await db.update(user).set({ emailVerified: false }).where(eq(user.id, "erik"));
  await sendCommentReplyEmail(d, { commentId: reply, replier: anna });

  expect(sent).toEqual([]);
  expect(log.info).toHaveBeenCalledTimes(2);
  expect(log.info).toHaveBeenCalledWith(
    "[notify] comment reply email not sent: recipient of comment %s is off the list",
    reply,
  );
});

test("a deleted reply sends nothing and logs not found; no SMTP sends nothing; a failure doesn't throw and is redacted", async () => {
  const gone = "00000000-0000-0000-0000-000000000000";
  const missing = fakeMailer();
  const { deps: d, log } = deps(missing.mailer);
  await sendCommentReplyEmail(d, { commentId: gone, replier: anna });
  expect(missing.sent).toEqual([]);
  expect(log.info).toHaveBeenCalledWith("[notify] comment reply email not sent: comment %s not found", gone);
  expect(missing.close).toHaveBeenCalledTimes(1);

  const off = deps(null);
  await sendCommentReplyEmail(off.deps, { commentId: reply, replier: anna });
  expect(off.log.info).toHaveBeenCalledWith("[notify] %s email not sent: SMTP not configured", "comment reply");

  const failing = fakeMailer(new Error("550 <erik@gmail.com> rejected mail; reply-to <admin@example.com>"));
  await expect(
    sendCommentReplyEmail({ ...d, mailer: failing.mailer }, { commentId: reply, replier: anna }),
  ).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalledWith(
    "[notify] comment reply email failed (comment %s, user %s)",
    reply,
    "anna",
    expect.stringContaining("rejected mail"),
  );
  const logged = JSON.stringify(log.error.mock.calls).toLowerCase();
  expect(logged).not.toContain("erik@gmail.com");
  expect(logged).not.toContain("admin@example.com");
  expect(failing.close).toHaveBeenCalledTimes(1);
});
