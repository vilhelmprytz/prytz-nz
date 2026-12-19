import { expect, test } from "vitest";
import { buildCommentReactionEmail, buildCommentReplyEmail, buildNewPostEmail } from "./email";

const token = "a".repeat(64);
const base = {
  siteUrl: "https://prytz.nz",
  post: { id: "p1", title: "Milford Sound", placeName: "Fiordland, New Zealand", takenAtLocal: "2026-11-14T10:00:00" },
  recipientName: "Anna Svensson",
  source: "reaction" as const,
  unsubscribeToken: token,
};

test("subject and plain text, exactly", () => {
  const email = buildNewPostEmail(base);
  expect(email.subject).toBe("Nytt inlägg: Milford Sound");
  expect(email.text).toBe(
    [
      "Hej Anna!",
      "",
      "Det finns ett nytt inlägg på prytz.nz:",
      "",
      "Milford Sound",
      "Fiordland, New Zealand · 14 november 2026",
      "",
      "Se inlägget: https://prytz.nz/?post=p1",
      "",
      "Du får det här mejlet eftersom du har reagerat på ett inlägg på prytz.nz.",
      `Sluta få de här mejlen: https://prytz.nz/unsubscribe?t=${token}`,
      "",
    ].join("\n"),
  );
  expect(email.postUrl).toBe("https://prytz.nz/?post=p1");
  expect(email.unsubscribeUrl).toBe(`https://prytz.nz/unsubscribe?t=${token}`);
  expect(email.oneClickUrl).toBe(`https://prytz.nz/unsubscribe/one-click?t=${token}`);
});

test("no place name → the line is only the date", () => {
  const email = buildNewPostEmail({ ...base, post: { ...base.post, placeName: "  " } });
  expect(email.text.split("\n")).toContain("14 november 2026");
  expect(email.text).not.toContain("·");
  expect(email.html).not.toContain("·");
});

test.each([
  ["", "Hej!"],
  ["   ", "Hej!"],
  ["  Åsa  Prytz ", "Hej Åsa!"],
])("greeting for %j", (name, greeting) => {
  const email = buildNewPostEmail({ ...base, recipientName: name });
  expect(email.text.split("\n")[0]).toBe(greeting);
  expect(email.html).toContain(greeting);
});

test("late evening stays on the same day", () => {
  const email = buildNewPostEmail({ ...base, post: { ...base.post, takenAtLocal: "2026-11-14T23:30:00" } });
  expect(email.text).toContain("Fiordland, New Zealand · 14 november 2026");
});

test("trailing slash on siteUrl", () => {
  const email = buildNewPostEmail({ ...base, siteUrl: "https://prytz.nz/" });
  expect(email.postUrl).toBe("https://prytz.nz/?post=p1");
  expect(email.unsubscribeUrl).toBe(`https://prytz.nz/unsubscribe?t=${token}`);
});

test("html escapes title, place and name and links both URLs", () => {
  const email = buildNewPostEmail({
    ...base,
    post: { ...base.post, title: `<b>Tom & "Jerry"</b>`, placeName: "<i>x</i>" },
    recipientName: "<script>",
  });
  expect(email.html).toContain("&lt;b&gt;Tom &amp; &quot;Jerry&quot;&lt;/b&gt;");
  expect(email.html).toContain("&lt;i&gt;x&lt;/i&gt;");
  expect(email.html).not.toContain("<b>Tom");
  expect(email.html).not.toContain("<i>x");
  expect(email.html).not.toContain("<script>");
  expect(email.html).toContain(`href="https://prytz.nz/?post=p1"`);
  expect(email.html).toContain(`href="https://prytz.nz/unsubscribe?t=${token}"`);
  expect(email.html).toContain("Se inlägget");
  expect(email.html).toContain("Sluta få de här mejlen");
  expect(email.html).toContain('lang="sv"');
  expect(email.subject).toBe(`Nytt inlägg: <b>Tom & "Jerry"</b>`);
});

test("a person the admin added gets the 'bett om' footer", () => {
  const email = buildNewPostEmail({ ...base, source: "admin" });
  const why = "Du får det här mejlet eftersom du har bett om att få mejl om nya inlägg på prytz.nz.";
  expect(email.text.split("\n")).toContain(why);
  expect(email.text).not.toContain("reagerat");
  expect(email.html).toContain(why);
  expect(email.html).not.toContain("reagerat");
});

test("a commenter gets the 'kommenterat' footer", () => {
  const email = buildNewPostEmail({ ...base, source: "comment" });
  const why = "Du får det här mejlet eftersom du har kommenterat ett inlägg på prytz.nz.";
  expect(email.text.split("\n")).toContain(why);
  expect(email.text).not.toContain("reagerat");
  expect(email.html).toContain(why);
});

const reactionBase = {
  siteUrl: "https://prytz.nz",
  post: { id: "p1", title: "Milford Sound" },
  recipientName: "Anna Lind",
  reactorName: "Erik Prytz",
  emoji: "😂",
  comment: "Vilken utsikt!\nVar det kallt?",
  unsubscribeToken: token,
};

test("comment reaction email: subject and plain text, exactly", () => {
  const email = buildCommentReactionEmail(reactionBase);
  expect(email.subject).toBe("Erik Prytz reagerade 😂 på din kommentar om Milford Sound");
  expect(email.text).toBe(
    [
      "Hej Anna!",
      "",
      "Erik Prytz reagerade 😂 på din kommentar om Milford Sound:",
      "",
      "Vilken utsikt!",
      "Var det kallt?",
      "",
      "Se inlägget: https://prytz.nz/?post=p1",
      "",
      "Du får det här mejlet eftersom du har kommenterat ett inlägg på prytz.nz.",
      `Sluta få de här mejlen: https://prytz.nz/unsubscribe?t=${token}`,
      "",
    ].join("\n"),
  );
  expect(email.postUrl).toBe("https://prytz.nz/?post=p1");
  expect(email.unsubscribeUrl).toBe(`https://prytz.nz/unsubscribe?t=${token}`);
  expect(email.oneClickUrl).toBe(`https://prytz.nz/unsubscribe/one-click?t=${token}`);
});

test("comment reaction email from someone with no name says Någon", () => {
  const email = buildCommentReactionEmail({ ...reactionBase, reactorName: "  " });
  expect(email.subject).toBe("Någon reagerade 😂 på din kommentar om Milford Sound");
  expect(email.text.split("\n")[2]).toBe("Någon reagerade 😂 på din kommentar om Milford Sound:");
});

test("comment reaction email html: everything escaped, line breaks kept, both URLs linked", () => {
  const email = buildCommentReactionEmail({
    ...reactionBase,
    post: { id: "p1", title: "<b>Milford</b>" },
    reactorName: "<i>Erik</i>",
    recipientName: "<script>",
    comment: "<u>hej</u> & hå\nrad två",
  });
  expect(email.html).toContain("&lt;u&gt;hej&lt;/u&gt; &amp; hå<br>rad två");
  expect(email.html).toContain("&lt;i&gt;Erik&lt;/i&gt;");
  expect(email.html).toContain("&lt;b&gt;Milford&lt;/b&gt;");
  expect(email.html).not.toContain("<u>hej");
  expect(email.html).not.toContain("<i>Erik");
  expect(email.html).not.toContain("<b>Milford");
  expect(email.html).not.toContain("<script>");
  expect(email.html).toContain(`href="https://prytz.nz/?post=p1"`);
  expect(email.html).toContain(`href="https://prytz.nz/unsubscribe?t=${token}"`);
  expect(email.html).toContain("Du får det här mejlet eftersom du har kommenterat ett inlägg på prytz.nz.");
  expect(email.html).toContain('lang="sv"');
  expect(email.subject).not.toContain("hej");
});

const replyBase = {
  siteUrl: "https://prytz.nz",
  post: { id: "p1", title: "Milford Sound" },
  recipientName: "Erik Prytz",
  replierName: "Vilhelm Prytz",
  reply: { id: "r1", body: "Iskallt.\nMen värt det." },
  original: "Vilken utsikt! Var det kallt?",
  unsubscribeToken: token,
};

test("comment reply email: subject and plain text, exactly", () => {
  const email = buildCommentReplyEmail(replyBase);
  expect(email.subject).toBe("Vilhelm Prytz svarade på din kommentar om Milford Sound");
  expect(email.text).toBe(
    [
      "Hej Erik!",
      "",
      "Vilhelm Prytz svarade på din kommentar om Milford Sound:",
      "",
      "Iskallt.",
      "Men värt det.",
      "",
      "Din kommentar:",
      "Vilken utsikt! Var det kallt?",
      "",
      "Se inlägget: https://prytz.nz/?post=p1&show=r1",
      "",
      "Du får det här mejlet eftersom du har kommenterat ett inlägg på prytz.nz.",
      `Sluta få de här mejlen: https://prytz.nz/unsubscribe?t=${token}`,
      "",
    ].join("\n"),
  );
  expect(email.postUrl).toBe("https://prytz.nz/?post=p1&show=r1");
  expect(email.oneClickUrl).toBe(`https://prytz.nz/unsubscribe/one-click?t=${token}`);
});

test("comment reply email without the original leaves 'Din kommentar' out", () => {
  const email = buildCommentReplyEmail({ ...replyBase, original: null });
  expect(email.text).not.toContain("Din kommentar");
  expect(email.html).not.toContain("Din kommentar");
  expect(email.text).toContain("Men värt det.\n\nSe inlägget: https://prytz.nz/?post=p1&show=r1");
});

test("comment reply email from someone with no name says Någon", () => {
  const email = buildCommentReplyEmail({ ...replyBase, replierName: " " });
  expect(email.subject).toBe("Någon svarade på din kommentar om Milford Sound");
  expect(email.text.split("\n")[2]).toBe("Någon svarade på din kommentar om Milford Sound:");
});

test("comment reply email html: both bodies escaped, line breaks kept, the post link carries show=", () => {
  const email = buildCommentReplyEmail({
    ...replyBase,
    post: { id: "p1", title: "<b>Milford</b>" },
    replierName: "<i>Vilhelm</i>",
    reply: { id: "r1", body: "<u>svar</u> & så\nrad två" },
    original: "<s>original</s>\nrad två",
  });
  expect(email.html).toContain("&lt;u&gt;svar&lt;/u&gt; &amp; så<br>rad två");
  expect(email.html).toContain("&lt;s&gt;original&lt;/s&gt;<br>rad två");
  expect(email.html).toContain("Din kommentar:");
  expect(email.html).toContain("&lt;i&gt;Vilhelm&lt;/i&gt;");
  expect(email.html).not.toContain("<u>svar");
  expect(email.html).not.toContain("<s>original");
  expect(email.html).not.toContain("<i>Vilhelm");
  expect(email.html).not.toContain("<b>Milford");
  expect(email.html).toContain(`href="https://prytz.nz/?post=p1&amp;show=r1"`);
  expect(email.subject).not.toContain("svar<");
});
