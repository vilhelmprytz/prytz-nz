import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import type { Db } from "@/db/client";
import { comments, postEmailSubscribers, posts, user } from "@/db/schema";
import { createTestDb } from "@/db/test-db";
import type { NoticeDeps } from "./admin-notices";
import { sendCommentAuthorEmail } from "./comment-author";
import type { Mailer, OutgoingEmail } from "./smtp";
import { addSubscriber } from "./subscribers";

const erik = { id: "erik", name: "Erik Prytz", email: "erik@gmail.com" };
const body = "Vilken utsikt!\nVar det kallt?";

let db: Db;
let postId: string;
let annas: string;
let admins: string;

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
  [{ id: annas }, { id: admins }] = await db
    .insert(comments)
    .values([
      { postId, userId: "anna", body },
      { postId, userId: "admin", body: "Iskallt." },
    ])
    .returning({ id: comments.id });
  // Commenting puts the author on the list, as the comment repo does.
  await addSubscriber(db, "anna", "comment");
  await addSubscriber(db, "admin", "comment");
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

async function annasToken(): Promise<string> {
  const [row] = await db
    .select({ token: postEmailSubscribers.unsubscribeToken })
    .from(postEmailSubscribers)
    .where(eq(postEmailSubscribers.userId, "anna"));
  return row.token;
}

test("one Swedish email to the comment's author, reply-to the admin, with one-click unsubscribe; logs ids only", async () => {
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);

  await sendCommentAuthorEmail(d, { commentId: annas, emoji: "😂", reactor: erik });

  const token = await annasToken();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    from: "prytz.nz <noreply@prytz.nz>",
    to: { name: "Anna Lind", address: "anna@example.com" },
    replyTo: "admin@example.com",
    subject: "Erik Prytz reagerade 😂 på din kommentar om Milford Sound",
    headers: {
      "List-Unsubscribe": `<https://prytz.nz/unsubscribe/one-click?t=${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
  expect(sent[0].text).toContain("Hej Anna!");
  expect(sent[0].text).toContain(body);
  expect(sent[0].text).toContain(`https://prytz.nz/?post=${postId}`);
  expect(sent[0].text).toContain(`https://prytz.nz/unsubscribe?t=${token}`);
  // Readers never see each other's addresses.
  expect(JSON.stringify(sent[0])).not.toContain("erik@gmail.com");
  expect(close).toHaveBeenCalledTimes(1);
  expect(log.info).toHaveBeenCalledWith("[notify] comment author email sent (comment %s, user %s)", annas, "erik");

  const logged = JSON.stringify([...log.info.mock.calls, ...log.error.mock.calls]);
  expect(logged).not.toContain("Vilken utsikt");
  expect(logged).not.toContain("anna@example.com");
  expect(logged).not.toContain("erik@gmail.com");
});

test("a name the admin typed on the list wins for the greeting", async () => {
  await db.update(postEmailSubscribers).set({ name: "Mormor" }).where(eq(postEmailSubscribers.userId, "anna"));
  const { mailer, sent } = fakeMailer();
  await sendCommentAuthorEmail(deps(mailer).deps, { commentId: annas, emoji: "😂", reactor: erik });
  expect(sent[0].to).toEqual({ name: "Mormor", address: "anna@example.com" });
  expect(sent[0].text.split("\n")[0]).toBe("Hej Mormor!");
});

test("the admin reacting to a reader's comment emails the reader", async () => {
  const { mailer, sent } = fakeMailer();
  const vilhelm = { id: "admin", name: "Vilhelm Prytz", email: "Admin@Example.com" };
  await sendCommentAuthorEmail(deps(mailer).deps, { commentId: annas, emoji: "❤️", reactor: vilhelm });
  expect(sent).toHaveLength(1);
  expect(sent[0].subject).toBe("Vilhelm Prytz reagerade ❤️ på din kommentar om Milford Sound");
});

test("nothing for your own comment, nor for the admin's comment (the admin gets the admin email instead)", async () => {
  const { mailer, sent, close } = fakeMailer();
  const { deps: d, log } = deps(mailer);
  await sendCommentAuthorEmail(d, { commentId: annas, emoji: "😂", reactor: { id: "anna", name: "Anna Lind" } });
  await sendCommentAuthorEmail(d, { commentId: admins, emoji: "😂", reactor: erik });
  expect(sent).toEqual([]);
  expect(log.info).not.toHaveBeenCalled();
  expect(log.error).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(2);
});

test("an author who unsubscribed, was never on the list, or has an unverified address gets nothing", async () => {
  const { mailer, sent } = fakeMailer();
  const { deps: d, log } = deps(mailer);

  await db
    .update(postEmailSubscribers)
    .set({ unsubscribedAt: new Date(), unsubscribedBy: "self" })
    .where(eq(postEmailSubscribers.userId, "anna"));
  await sendCommentAuthorEmail(d, { commentId: annas, emoji: "😂", reactor: erik });

  await db.delete(postEmailSubscribers).where(eq(postEmailSubscribers.userId, "anna"));
  await sendCommentAuthorEmail(d, { commentId: annas, emoji: "😂", reactor: erik });

  await addSubscriber(db, "anna", "comment");
  await db.update(user).set({ emailVerified: false }).where(eq(user.id, "anna"));
  await sendCommentAuthorEmail(d, { commentId: annas, emoji: "😂", reactor: erik });

  expect(sent).toEqual([]);
  expect(log.info).toHaveBeenCalledTimes(3);
  expect(log.info).toHaveBeenCalledWith("[notify] comment author email not sent: author of comment %s is off the list", annas);
});

test("a deleted comment sends nothing; no SMTP sends nothing; a failure is logged without addresses and doesn't throw", async () => {
  const gone = "00000000-0000-0000-0000-000000000000";
  const missing = fakeMailer();
  const { deps: d, log } = deps(missing.mailer);
  await sendCommentAuthorEmail(d, { commentId: gone, emoji: "😂", reactor: erik });
  expect(missing.sent).toEqual([]);
  expect(log.info).toHaveBeenCalledWith("[notify] comment author email not sent: comment %s not found", gone);
  expect(missing.close).toHaveBeenCalledTimes(1);

  const off = deps(null);
  await sendCommentAuthorEmail(off.deps, { commentId: annas, emoji: "😂", reactor: erik });
  expect(off.log.info).toHaveBeenCalledWith("[notify] %s email not sent: SMTP not configured", "comment author");

  const failing = fakeMailer(new Error("550 <anna@example.com> rejected mail; reply-to <admin@example.com>"));
  await expect(
    sendCommentAuthorEmail({ ...d, mailer: failing.mailer }, { commentId: annas, emoji: "😂", reactor: erik }),
  ).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalledWith(
    "[notify] comment author email failed (comment %s, user %s)",
    annas,
    "erik",
    expect.stringContaining("rejected mail"),
  );
  const logged = JSON.stringify(log.error.mock.calls).toLowerCase();
  expect(logged).not.toContain("anna@example.com");
  expect(logged).not.toContain("admin@example.com");
  expect(failing.close).toHaveBeenCalledTimes(1);
});
