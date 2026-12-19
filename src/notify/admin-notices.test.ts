import { beforeEach, expect, test, vi } from "vitest";
import type { Db } from "@/db/client";
import { comments, posts, user } from "@/db/schema";
import { createTestDb } from "@/db/test-db";
import {
  buildCommentNotice,
  buildCommentReactionNotice,
  buildReactionNotice,
  buildUnsubscribeNotice,
  sendCommentNotice,
  sendCommentReactionNotice,
  sendReactionNotice,
  sendUnsubscribeNotice,
  type NoticeDeps,
} from "./admin-notices";
import type { Mailer, OutgoingEmail } from "./smtp";

const siteUrl = "https://prytz.nz";
const erik = { id: "e", name: "Erik", email: "erik@gmail.com" };
const karin = { id: "row-k", name: "Karin", email: "karin@example.se" };

let db: Db;
let postId: string;

beforeEach(async () => {
  db = await createTestDb();
  [{ id: postId }] = await db
    .insert(posts)
    .values({ title: "Milford Sound", status: "published" })
    .returning({ id: posts.id });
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
  const d: NoticeDeps = { mailer, siteUrl, from: "prytz.nz <noreply@prytz.nz>", adminEmail: "admin@example.com", log };
  return { deps: d, log };
}

test("reaction notice: subject and text, exactly", () => {
  const notice = buildReactionNotice({ siteUrl, reactor: erik, emoji: "❤️", post: { id: "p1", title: "Milford Sound" } });
  expect(notice.subject).toBe("Erik reacted ❤️ to Milford Sound");
  expect(notice.text).toBe("Erik (erik@gmail.com) reacted ❤️ to Milford Sound.\n\nSee the post: https://prytz.nz/?post=p1\n");
  expect(notice.html).toContain('lang="en"');
  expect(notice.html).toContain('href="https://prytz.nz/?post=p1"');
});

test("reaction notice with no name uses the address", () => {
  const notice = buildReactionNotice({
    siteUrl,
    reactor: { name: "  ", email: "erik@gmail.com" },
    emoji: "❤️",
    post: { id: "p1", title: "Milford Sound" },
  });
  expect(notice.subject).toBe("erik@gmail.com reacted ❤️ to Milford Sound");
  expect(notice.text.split("\n")[0]).toBe("erik@gmail.com reacted ❤️ to Milford Sound.");
});

test("unsubscribe notice: subject and text, exactly", () => {
  const notice = buildUnsubscribeNotice({ siteUrl: "https://prytz.nz/", person: karin });
  expect(notice.subject).toBe("Karin unsubscribed from new-post emails");
  expect(notice.text).toBe(
    "Karin (karin@example.se) unsubscribed from new-post emails.\n\nSubscribers: https://prytz.nz/admin/subscribers\n",
  );
  expect(notice.html).toContain('href="https://prytz.nz/admin/subscribers"');
});

test("unsubscribe notice with no name uses the address", () => {
  const notice = buildUnsubscribeNotice({ siteUrl, person: { name: "", email: "karin@example.se" } });
  expect(notice.subject).toBe("karin@example.se unsubscribed from new-post emails");
  expect(notice.text.split("\n")[0]).toBe("karin@example.se unsubscribed from new-post emails.");
});

test("html escapes names and titles", () => {
  const reaction = buildReactionNotice({
    siteUrl,
    reactor: { name: "<b>Erik</b>", email: "erik@gmail.com" },
    emoji: "❤️",
    post: { id: "p1", title: "A & B" },
  });
  expect(reaction.html).toContain("&lt;b&gt;Erik&lt;/b&gt;");
  expect(reaction.html).toContain("A &amp; B");
  expect(reaction.html).not.toContain("<b>Erik");
  const unsubscribe = buildUnsubscribeNotice({ siteUrl, person: { name: "<i>K</i>", email: "k@example.se" } });
  expect(unsubscribe.html).toContain("&lt;i&gt;K&lt;/i&gt;");
  expect(unsubscribe.html).not.toContain("<i>K");
});

test("sendReactionNotice sends one email to the admin, reply-to the reactor, and closes", async () => {
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);
  await sendReactionNotice({ ...d, db }, { postId, emoji: "❤️", reactor: erik });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    from: "prytz.nz <noreply@prytz.nz>",
    to: { name: "", address: "admin@example.com" },
    replyTo: "erik@gmail.com",
    subject: "Erik reacted ❤️ to Milford Sound",
    headers: {},
  });
  expect(sent[0].text).toContain(`https://prytz.nz/?post=${postId}`);
  expect(close).toHaveBeenCalledTimes(1);
  expect(log.info).toHaveBeenCalledWith("[notify] reaction email sent (post %s, user %s)", postId, "e");
});

test("sendReactionNotice for a deleted post sends nothing and logs", async () => {
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);
  const gone = "00000000-0000-0000-0000-000000000000";
  await sendReactionNotice({ ...d, db }, { postId: gone, emoji: "❤️", reactor: erik });
  expect(sent).toEqual([]);
  expect(log.info).toHaveBeenCalledWith("[notify] reaction email not sent: post %s not found", gone);
  expect(close).toHaveBeenCalledTimes(1);
});

test("sendUnsubscribeNotice sends one email to the admin, reply-to the person, and closes", async () => {
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);
  await sendUnsubscribeNotice(d, karin);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: { name: "", address: "admin@example.com" },
    replyTo: "karin@example.se",
    subject: "Karin unsubscribed from new-post emails",
  });
  expect(close).toHaveBeenCalledTimes(1);
  expect(log.info).toHaveBeenCalledWith("[notify] unsubscribe email sent (subscriber %s)", "row-k");
});

test("sendUnsubscribeNotice skips the admin's own address", async () => {
  const { mailer, sent } = fakeMailer();
  const { deps: d } = deps(mailer);
  await sendUnsubscribeNotice(d, { id: "row-a", name: "Vilhelm", email: "ADMIN@example.com" });
  expect(sent).toEqual([]);
});

test("a failed send is logged without addresses and doesn't throw", async () => {
  const reactionMailer = fakeMailer(new Error("550 <admin@example.com> rejected mail from <Erik@Gmail.com>"));
  const unsubscribeMailer = fakeMailer(new Error("550 <admin@example.com> rejected mail from <karin@example.se>"));
  const { deps: d, log } = deps(null);
  await expect(
    sendReactionNotice({ ...d, mailer: reactionMailer.mailer, db }, { postId, emoji: "❤️", reactor: erik }),
  ).resolves.toBeUndefined();
  await expect(sendUnsubscribeNotice({ ...d, mailer: unsubscribeMailer.mailer }, karin)).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalledWith(
    "[notify] reaction email failed (post %s, user %s)",
    postId,
    "e",
    expect.stringContaining("rejected mail"),
  );
  expect(log.error).toHaveBeenCalledWith(
    "[notify] unsubscribe email failed (subscriber %s)",
    "row-k",
    expect.stringContaining("rejected mail"),
  );
  const logged = JSON.stringify(log.error.mock.calls).toLowerCase();
  expect(logged).not.toContain("admin@example.com");
  expect(logged).not.toContain("erik@gmail.com");
  expect(logged).not.toContain("karin@example.se");
  expect(reactionMailer.close).toHaveBeenCalledTimes(1);
  expect(unsubscribeMailer.close).toHaveBeenCalledTimes(1);
});

test("no SMTP → nothing sent, an info log", async () => {
  const { deps: d, log } = deps(null);
  await sendReactionNotice({ ...d, db }, { postId, emoji: "❤️", reactor: erik });
  await sendUnsubscribeNotice(d, karin);
  expect(log.info).toHaveBeenCalledWith("[notify] %s email not sent: SMTP not configured", "reaction");
  expect(log.info).toHaveBeenCalledWith("[notify] %s email not sent: SMTP not configured", "unsubscribe");
});

const commenter = { id: "e", name: "Erik Prytz", email: "erik@gmail.com" };
const commentBody = "Vilken utsikt!\nVar det kallt?";

test("comment notice: subject and text, exactly", () => {
  const notice = buildCommentNotice({
    siteUrl,
    commenter,
    body: commentBody,
    post: { id: "p1", title: "Milford Sound" },
  });
  expect(notice.subject).toBe("Erik Prytz commented on Milford Sound");
  expect(notice.text).toBe(
    "Erik Prytz (erik@gmail.com) commented on Milford Sound:\n\nVilken utsikt!\nVar det kallt?\n\nSee the post: https://prytz.nz/?post=p1\n",
  );
  expect(notice.html).toContain('lang="en"');
  expect(notice.html).toContain('href="https://prytz.nz/?post=p1"');
});

test("comment notice html: body escaped, line breaks kept; the subject has no body", () => {
  const notice = buildCommentNotice({
    siteUrl,
    commenter: { name: "<b>Erik</b>", email: "erik@gmail.com" },
    body: "<b>hej</b>\nrad två",
    post: { id: "p1", title: "A & B" },
  });
  expect(notice.html).toContain("&lt;b&gt;hej&lt;/b&gt;<br>rad två");
  expect(notice.html).toContain("&lt;b&gt;Erik&lt;/b&gt;");
  expect(notice.html).toContain("A &amp; B");
  expect(notice.html).not.toContain("<b>hej");
  expect(notice.html).not.toContain("<b>Erik");
  expect(notice.subject).not.toContain("hej");
});

test("comment notice with no name uses the address", () => {
  const notice = buildCommentNotice({
    siteUrl,
    commenter: { name: " ", email: "erik@gmail.com" },
    body: "Hej",
    post: { id: "p1", title: "Milford Sound" },
  });
  expect(notice.subject).toBe("erik@gmail.com commented on Milford Sound");
  expect(notice.text.split("\n")[0]).toBe("erik@gmail.com commented on Milford Sound:");
});

test("sendCommentNotice: one email to the admin, reply-to the commenter, closes the mailer, logs ids only", async () => {
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);
  await sendCommentNotice({ ...d, db }, { postId, body: commentBody, commenter });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    from: "prytz.nz <noreply@prytz.nz>",
    to: { name: "", address: "admin@example.com" },
    replyTo: "erik@gmail.com",
    subject: "Erik Prytz commented on Milford Sound",
    headers: {},
  });
  expect(sent[0].text).toContain(commentBody);
  expect(sent[0].text).toContain(`https://prytz.nz/?post=${postId}`);
  expect(close).toHaveBeenCalledTimes(1);
  expect(log.info).toHaveBeenCalledWith("[notify] comment email sent (post %s, user %s)", postId, "e");
  const logged = JSON.stringify([...log.info.mock.calls, ...log.error.mock.calls]);
  expect(logged).not.toContain("Vilken utsikt");
  expect(logged).not.toContain("erik@gmail.com");
  expect(logged).not.toContain("admin@example.com");
});

test("sendCommentNotice for a deleted post sends nothing; no SMTP sends nothing; a failure doesn't throw", async () => {
  const gone = "00000000-0000-0000-0000-000000000000";
  const missing = fakeMailer();
  const { deps: d, log } = deps(missing.mailer);
  await sendCommentNotice({ ...d, db }, { postId: gone, body: "Hej", commenter });
  expect(missing.sent).toEqual([]);
  expect(log.info).toHaveBeenCalledWith("[notify] comment email not sent: post %s not found", gone);

  await sendCommentNotice({ ...d, mailer: null, db }, { postId, body: "Hej", commenter });
  expect(log.info).toHaveBeenCalledWith("[notify] %s email not sent: SMTP not configured", "comment");

  const failing = fakeMailer(new Error("550 <admin@example.com> rejected mail from <erik@gmail.com>"));
  await expect(
    sendCommentNotice({ ...d, mailer: failing.mailer, db }, { postId, body: "Hej", commenter }),
  ).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalledWith(
    "[notify] comment email failed (post %s, user %s)",
    postId,
    "e",
    expect.stringContaining("rejected mail"),
  );
  const logged = JSON.stringify(log.error.mock.calls).toLowerCase();
  expect(logged).not.toContain("erik@gmail.com");
  expect(logged).not.toContain("admin@example.com");
  expect(failing.close).toHaveBeenCalledTimes(1);
});

test("comment notice for a reply: 'replied to Anna Lind on …', exactly", () => {
  const notice = buildCommentNotice({
    siteUrl,
    commenter,
    body: "Iskallt.",
    post: { id: "p1", title: "Milford Sound" },
    replyTo: "Anna Lind",
  });
  expect(notice.subject).toBe("Erik Prytz replied to Anna Lind on Milford Sound");
  expect(notice.text).toBe(
    "Erik Prytz (erik@gmail.com) replied to Anna Lind on Milford Sound:\n\nIskallt.\n\nSee the post: https://prytz.nz/?post=p1\n",
  );
});

test("sendCommentNotice for a reply to the admin says 'replied to you'; to a nameless reader, their address; to a deleted user, 'commented'", async () => {
  await db.insert(user).values([
    { id: "admin", name: "Vilhelm Prytz", email: "Admin@Example.com", emailVerified: true },
    { id: "nameless", name: "", email: "anna@example.com", emailVerified: true },
  ]);
  const { mailer, sent } = fakeMailer();
  const { deps: d } = deps(mailer);
  const send = (replyToUserId: string | null) =>
    sendCommentNotice({ ...d, db }, { postId, body: "Tack!", commenter, replyToUserId });
  await send("admin");
  await send("nameless");
  await send("gone");
  await send(null);
  expect(sent.map((e) => e.subject)).toEqual([
    "Erik Prytz replied to you on Milford Sound",
    "Erik Prytz replied to anna@example.com on Milford Sound",
    "Erik Prytz commented on Milford Sound",
    "Erik Prytz commented on Milford Sound",
  ]);
  expect(sent[0].text.split("\n")[0]).toBe("Erik Prytz (erik@gmail.com) replied to you on Milford Sound:");
});

const milford = { id: "p1", title: "Milford Sound" };

test("comment reaction notice: subject and text, exactly", () => {
  const notice = buildCommentReactionNotice({
    siteUrl,
    reactor: commenter,
    emoji: "😂",
    comment: { body: commentBody, author: "Anna Lind" },
    post: milford,
  });
  expect(notice.subject).toBe("Erik Prytz reacted 😂 to Anna Lind's comment on Milford Sound");
  expect(notice.text).toBe(
    "Erik Prytz (erik@gmail.com) reacted 😂 to Anna Lind's comment on Milford Sound:\n\nVilken utsikt!\nVar det kallt?\n\nSee the post: https://prytz.nz/?post=p1\n",
  );
  expect(notice.html).toContain('href="https://prytz.nz/?post=p1"');
});

test("comment reaction notice on the admin's own comment says 'your comment'", () => {
  const notice = buildCommentReactionNotice({
    siteUrl,
    reactor: commenter,
    emoji: "😂",
    comment: { body: "Hej", author: null },
    post: milford,
  });
  expect(notice.subject).toBe("Erik Prytz reacted 😂 to your comment on Milford Sound");
  expect(notice.text.split("\n")[0]).toBe("Erik Prytz (erik@gmail.com) reacted 😂 to your comment on Milford Sound:");
});

test("comment reaction notice html: body and author escaped, line breaks kept; the subject has no body", () => {
  const notice = buildCommentReactionNotice({
    siteUrl,
    reactor: commenter,
    emoji: "😂",
    comment: { body: "<b>hej</b>\nrad två", author: "<i>Anna</i>" },
    post: milford,
  });
  expect(notice.html).toContain("&lt;b&gt;hej&lt;/b&gt;<br>rad två");
  expect(notice.html).toContain("&lt;i&gt;Anna&lt;/i&gt;");
  expect(notice.html).not.toContain("<b>hej");
  expect(notice.html).not.toContain("<i>Anna");
  expect(notice.subject).not.toContain("hej");
});

async function seedComments(): Promise<{ annas: string; admins: string }> {
  await db.insert(user).values([
    { id: "anna", name: "Anna Lind", email: "anna@example.com", emailVerified: true },
    { id: "admin", name: "Vilhelm Prytz", email: "Admin@Example.com", emailVerified: true },
  ]);
  const [annas, admins] = await db
    .insert(comments)
    .values([
      { postId, userId: "anna", body: commentBody },
      { postId, userId: "admin", body: "Iskallt." },
    ])
    .returning({ id: comments.id });
  return { annas: annas.id, admins: admins.id };
}

test("sendCommentReactionNotice: one email to the admin, reply-to the reactor, closes the mailer, logs ids only", async () => {
  const { annas, admins } = await seedComments();
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);

  await sendCommentReactionNotice({ ...d, db }, { commentId: annas, emoji: "😂", reactor: commenter });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    from: "prytz.nz <noreply@prytz.nz>",
    to: { name: "", address: "admin@example.com" },
    replyTo: "erik@gmail.com",
    subject: "Erik Prytz reacted 😂 to Anna Lind's comment on Milford Sound",
    headers: {},
  });
  expect(sent[0].text).toContain(commentBody);
  expect(sent[0].text).toContain(`https://prytz.nz/?post=${postId}`);
  expect(close).toHaveBeenCalledTimes(1);
  expect(log.info).toHaveBeenCalledWith("[notify] comment reaction email sent (comment %s, user %s)", annas, "e");

  await sendCommentReactionNotice({ ...d, db }, { commentId: admins, emoji: "❤️", reactor: commenter });
  expect(sent[1].subject).toBe("Erik Prytz reacted ❤️ to your comment on Milford Sound");

  const logged = JSON.stringify([...log.info.mock.calls, ...log.error.mock.calls]);
  expect(logged).not.toContain("Vilken utsikt");
  expect(logged).not.toContain("Iskallt");
  expect(logged).not.toContain("erik@gmail.com");
  expect(logged.toLowerCase()).not.toContain("admin@example.com");
});

test("sendCommentReactionNotice for a deleted comment sends nothing; a failure doesn't throw", async () => {
  const { annas } = await seedComments();
  const gone = "00000000-0000-0000-0000-000000000000";
  const missing = fakeMailer();
  const { deps: d, log } = deps(missing.mailer);
  await sendCommentReactionNotice({ ...d, db }, { commentId: gone, emoji: "😂", reactor: commenter });
  expect(missing.sent).toEqual([]);
  expect(log.info).toHaveBeenCalledWith("[notify] comment reaction email not sent: comment %s not found", gone);
  expect(missing.close).toHaveBeenCalledTimes(1);

  const failing = fakeMailer(new Error("550 <admin@example.com> rejected mail from <erik@gmail.com>"));
  await expect(
    sendCommentReactionNotice({ ...d, mailer: failing.mailer, db }, { commentId: annas, emoji: "😂", reactor: commenter }),
  ).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalledWith(
    "[notify] comment reaction email failed (comment %s, user %s)",
    annas,
    "e",
    expect.stringContaining("rejected mail"),
  );
  const logged = JSON.stringify(log.error.mock.calls).toLowerCase();
  expect(logged).not.toContain("erik@gmail.com");
  expect(logged).not.toContain("admin@example.com");
  expect(failing.close).toHaveBeenCalledTimes(1);
});
