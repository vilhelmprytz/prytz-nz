import type { SubscriberSource } from "./subscribers";

/** What a new-post email says about the post. Every published post has a title and a date. */
export type AnnouncedPost = { id: string; title: string; placeName: string; takenAtLocal: string };

export type NewPostEmailInput = {
  siteUrl: string;
  post: AnnouncedPost;
  recipientName: string;
  /** How they got on the list; decides the footer's "why". */
  source: SubscriberSource;
  unsubscribeToken: string;
};

/** An email to a reader (in Swedish), with the links the sender needs for its headers. */
export type ReaderEmail = {
  subject: string;
  text: string;
  html: string;
  postUrl: string;
  unsubscribeUrl: string;
  oneClickUrl: string;
};

export type NewPostEmail = ReaderEmail;

export type CommentReactionEmailInput = {
  siteUrl: string;
  post: { id: string; title: string };
  /** The comment's author, who gets the email. */
  recipientName: string;
  /** The account name only: readers never see each other's addresses. */
  reactorName: string;
  emoji: string;
  /** The whole comment, as stored. */
  comment: string;
  unsubscribeToken: string;
};

export type CommentReplyEmailInput = {
  siteUrl: string;
  post: { id: string; title: string };
  /** The author of the comment replied to, who gets the email. */
  recipientName: string;
  /** The account name only: readers never see each other's addresses. */
  replierName: string;
  reply: { id: string; body: string };
  /** The comment replied to, as stored; null once it's deleted. */
  original: string | null;
  unsubscribeToken: string;
};

const SITE_NAME = "prytz.nz";

const COMMENTED = `Du får det här mejlet eftersom du har kommenterat ett inlägg på ${SITE_NAME}.`;

const swedishDate = new Intl.DateTimeFormat("sv-SE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** `2026-11-14T23:30:00` → `14 november 2026`. The value is a wall clock, so format it as UTC to avoid any shift. */
function formatSwedishDate(takenAtLocal: string): string {
  return swedishDate.format(new Date(`${takenAtLocal.slice(0, 19)}Z`));
}

function greeting(name: string): string {
  const first = name.trim().split(/\s+/)[0];
  return first ? `Hej ${first}!` : "Hej!";
}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const STOP = "Sluta få de här mejlen";

/** `showCommentId`: the post link also opens the post's comments at that one. */
function readerUrls(siteUrl: string, postId: string, unsubscribeToken: string, showCommentId?: string) {
  const unsubscribeQuery = new URLSearchParams({ t: unsubscribeToken });
  const postQuery = new URLSearchParams({ post: postId });
  if (showCommentId) postQuery.set("show", showCommentId);
  return {
    postUrl: new URL(`/?${postQuery}`, siteUrl).toString(),
    unsubscribeUrl: new URL(`/unsubscribe?${unsubscribeQuery}`, siteUrl).toString(),
    oneClickUrl: new URL(`/unsubscribe/one-click?${unsubscribeQuery}`, siteUrl).toString(),
  };
}

/**
 * Every reader email: greeting, `lines`, a link to the post, then why they get it and how to stop. `middleHtml` is
 * `lines` as HTML, already escaped.
 */
function readerEmail(input: {
  subject: string;
  title: string;
  hello: string;
  lines: string[];
  middleHtml: string;
  why: string;
  urls: ReturnType<typeof readerUrls>;
}): ReaderEmail {
  const { subject, title, hello, lines, middleHtml, why, urls } = input;
  const text = [
    hello,
    "",
    ...lines,
    "",
    `Se inlägget: ${urls.postUrl}`,
    "",
    why,
    `${STOP}: ${urls.unsubscribeUrl}`,
    "",
  ].join("\n");

  const e = escapeHtml;
  const html = `<!doctype html>
<html lang="sv">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(title)}</title></head>
<body style="margin:0;padding:24px 16px;background:#f6f3ee;color:#1f1d1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;">
<div style="max-width:480px;margin:0 auto;">
<p style="margin:0 0 16px;">${e(hello)}</p>
${middleHtml}
<p style="margin:0 0 32px;"><a href="${e(urls.postUrl)}" style="display:inline-block;padding:12px 20px;border-radius:6px;background:#1f1d1a;color:#ffffff;text-decoration:none;font-weight:500;">Se inlägget</a></p>
<p style="margin:0;color:#6b665e;font-size:13px;">${e(why)}<br><a href="${e(urls.unsubscribeUrl)}" style="color:#6b665e;">${e(STOP)}</a></p>
</div>
</body>
</html>
`;

  return { subject, text, html, ...urls };
}

/** The short Swedish "new post, come look" email. No photos: they stay behind the family password. */
export function buildNewPostEmail({
  siteUrl,
  post,
  recipientName,
  source,
  unsubscribeToken,
}: NewPostEmailInput): NewPostEmail {
  const date = formatSwedishDate(post.takenAtLocal);
  const place = post.placeName.trim();
  const where = place ? `${place} · ${date}` : date;
  const intro = `Det finns ett nytt inlägg på ${SITE_NAME}:`;
  const why = {
    admin: `Du får det här mejlet eftersom du har bett om att få mejl om nya inlägg på ${SITE_NAME}.`,
    comment: COMMENTED,
    reaction: `Du får det här mejlet eftersom du har reagerat på ett inlägg på ${SITE_NAME}.`,
  }[source];

  const e = escapeHtml;
  return readerEmail({
    subject: `Nytt inlägg: ${post.title}`,
    title: post.title,
    hello: greeting(recipientName),
    lines: [intro, "", post.title, where],
    middleHtml: `<p style="margin:0 0 20px;">${e(intro)}</p>
<p style="margin:0;font-size:22px;font-weight:600;line-height:1.3;">${e(post.title)}</p>
<p style="margin:4px 0 24px;color:#6b665e;font-size:14px;">${e(where)}</p>`,
    why,
    urls: readerUrls(siteUrl, post.id, unsubscribeToken),
  });
}

/** Someone reacted to the recipient's comment. The whole comment is quoted: the emoji alone wouldn't say which one. */
export function buildCommentReactionEmail({
  siteUrl,
  post,
  recipientName,
  reactorName,
  emoji,
  comment,
  unsubscribeToken,
}: CommentReactionEmailInput): ReaderEmail {
  const who = reactorName.trim() || "Någon";
  const subject = `${who} reagerade ${emoji} på din kommentar om ${post.title}`;
  const sentence = `${subject}:`;

  const e = escapeHtml;
  return readerEmail({
    subject,
    title: subject,
    hello: greeting(recipientName),
    lines: [sentence, "", comment],
    middleHtml: `<p style="margin:0 0 12px;">${e(sentence)}</p>
<p style="margin:0 0 24px;padding-left:12px;border-left:3px solid #d8d2c8;color:#4a463f;">${e(comment).replace(/\n/g, "<br>")}</p>`,
    // They get it because they commented, whatever got them on the list first.
    why: COMMENTED,
    urls: readerUrls(siteUrl, post.id, unsubscribeToken),
  });
}

const QUOTE_STYLE = "margin:0 0 24px;padding-left:12px;border-left:3px solid #d8d2c8;color:#4a463f;";

/** Someone replied to the recipient's comment: their reply, then the comment it answers, so they know which one. */
export function buildCommentReplyEmail({
  siteUrl,
  post,
  recipientName,
  replierName,
  reply,
  original,
  unsubscribeToken,
}: CommentReplyEmailInput): ReaderEmail {
  const who = replierName.trim() || "Någon";
  const subject = `${who} svarade på din kommentar om ${post.title}`;
  const sentence = `${subject}:`;
  const yours = "Din kommentar:";

  const e = escapeHtml;
  const quote = (body: string) => `<p style="${QUOTE_STYLE}">${e(body).replace(/\n/g, "<br>")}</p>`;
  return readerEmail({
    subject,
    title: subject,
    hello: greeting(recipientName),
    lines: [sentence, "", reply.body, ...(original === null ? [] : ["", yours, original])],
    middleHtml: [
      `<p style="margin:0 0 12px;">${e(sentence)}</p>`,
      quote(reply.body),
      ...(original === null
        ? []
        : [`<p style="margin:0 0 4px;color:#6b665e;font-size:14px;">${e(yours)}</p>`, quote(original)]),
    ].join("\n"),
    why: COMMENTED,
    urls: readerUrls(siteUrl, post.id, unsubscribeToken, reply.id),
  });
}
