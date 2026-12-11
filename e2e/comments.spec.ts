import { expect, test, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";
import { ADMIN_STATE, E2E_ENV, READER_STATE } from "./env";
import { seedIds } from "./seed";

let sql: postgres.Sql;

test.beforeAll(async () => {
  sql = postgres(E2E_ENV.DATABASE_URL, { max: 1 });
  await sql`delete from comments`;
  await sql`delete from comment_log`;
});

test.afterAll(async () => {
  await sql`delete from comments`;
  await sql`delete from comment_log`;
  await sql.end();
});

async function userId(email: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`select id from "user" where email = ${email}`;
  return row.id;
}

async function seedComment(postId: string, email: string, body: string, createdAt = new Date()): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into comments (post_id, user_id, body, created_at) values (${postId}, ${await userId(email)}, ${body}, ${createdAt}) returning id`;
  return row.id;
}

async function seedCommentReaction(commentId: string, email: string, emoji: string) {
  await sql`insert into comment_reactions (comment_id, user_id, emoji) values (${commentId}, ${await userId(email)}, ${emoji})`;
}

const commentsOf = (page: Page, postId: string) => page.locator(`#post-${postId}`).getByTestId("comments");
const reactionsOf = (comment: Locator) => comment.getByTestId("comment-reactions");
const serverAction = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST");

test.describe("signed-in reader", () => {
  test.use({ storageState: READER_STATE });

  test("write, see, reload, delete", async ({ page }) => {
    const ids = seedIds();
    await page.goto("/");
    const section = commentsOf(page, ids.museum);
    await section.getByRole("textbox", { name: "Skriv en kommentar" }).fill("Hej från e2e\n<b>hej</b>");
    await section.getByRole("button", { name: "Skicka" }).click();

    const comment = section.getByTestId("comment");
    await expect(comment).toHaveCount(1);
    await expect(comment).toContainText("Mum");
    await expect(comment).toContainText("<b>hej</b>");
    await expect(section.getByRole("textbox", { name: "Skriv en kommentar" })).toHaveValue("");

    await page.reload();
    await expect(comment).toHaveCount(1);
    await expect(comment).toContainText("Hej från e2e");

    page.once("dialog", (dialog) => {
      expect(dialog.message()).toBe("Ta bort kommentaren?");
      void dialog.accept();
    });
    await comment.getByRole("button", { name: "Ta bort" }).click();
    await expect(comment).toHaveCount(0);
    await page.reload();
    await expect(comment).toHaveCount(0);
  });

  test("a double tap sends once", async ({ page }) => {
    const ids = seedIds();
    await page.goto("/");
    const section = commentsOf(page, ids.museum);
    await section.getByRole("textbox", { name: "Skriv en kommentar" }).fill("Dubbel");
    await section.getByRole("button", { name: "Skicka" }).dblclick();
    await expect(section.getByTestId("comment")).toHaveCount(1);
    await page.reload();
    await expect(section.getByTestId("comment").filter({ hasText: "Dubbel" })).toHaveCount(1);
    await sql`delete from comments`;
  });

  test("over the limit: Vänta en stund, the text stays in the box, nothing is added", async ({ page }) => {
    const ids = seedIds();
    const reader = await userId("reader@e2e.test");
    await sql`delete from comment_log`;
    // Five comments in the last few minutes, as far as the limit knows.
    for (let i = 1; i <= 5; i++) {
      await sql`insert into comment_log (user_id, created_at) values (${reader}, now() - ${`${i} minutes`}::interval)`;
    }
    await page.goto("/");
    const section = commentsOf(page, ids.museum);
    const box = section.getByRole("textbox", { name: "Skriv en kommentar" });
    await box.fill("En till");
    await section.getByRole("button", { name: "Skicka" }).click();

    await expect(section.getByRole("alert")).toHaveText("Vänta en stund innan du kommenterar igen.");
    await expect(box).toHaveValue("En till");
    await expect(section.getByTestId("comment")).toHaveCount(0);
    await sql`delete from comment_log`;
  });

  test("no Ta bort on someone else's comment", async ({ page }) => {
    const ids = seedIds();
    await seedComment(ids.auckland, E2E_ENV.ADMIN_EMAIL, "Iskallt. Men värt det.");
    await page.goto("/");
    const comment = commentsOf(page, ids.auckland).getByTestId("comment");
    await expect(comment).toContainText("Vilhelm Prytz");
    await expect(comment).toContainText("Iskallt. Men värt det.");
    await expect(comment.getByRole("button", { name: "Ta bort" })).toHaveCount(0);
    await sql`delete from comments`;
  });

  test("back from Google sign-in, the post's comment box is focused and in view", async ({ page }) => {
    const ids = seedIds();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/?post=${ids.museum}&comment=1`);
    const box = commentsOf(page, ids.museum).getByRole("textbox", { name: "Skriv en kommentar" });
    await expect(box).toBeFocused();
    await expect(page).toHaveURL(`/?post=${ids.museum}`);
    await expect(box).toBeInViewport();
  });

  test("more than 3 comments fold to the newest 2", async ({ page }) => {
    const ids = seedIds();
    for (const [i, body] of ["Ett", "Två", "Tre", "Fyra"].entries()) {
      await seedComment(ids.stockholm, "reader@e2e.test", body, new Date(Date.UTC(2026, 10, 28, 12, i)));
    }
    await page.goto(`/?post=${ids.stockholm}`);
    const section = commentsOf(page, ids.stockholm);
    await expect(section.getByTestId("comment")).toHaveText([/Tre/, /Fyra/]);
    await section.getByRole("button", { name: "Visa alla 4 kommentarer" }).click();
    await expect(section.getByTestId("comment")).toHaveText([/Ett/, /Två/, /Tre/, /Fyra/]);
    await sql`delete from comments`;
  });

  test("react to a comment with ☺, see the chip, reload, take it back", async ({ page }) => {
    const ids = seedIds();
    await seedComment(ids.museum, E2E_ENV.ADMIN_EMAIL, "Titta här");
    await page.goto(`/?post=${ids.museum}`);
    const comment = commentsOf(page, ids.museum).getByTestId("comment");
    const bar = reactionsOf(comment);
    await bar.getByRole("button", { name: "Reagera" }).click();
    const picker = comment.getByTestId("reaction-picker");
    // The UI updates optimistically; wait for the server action before reloading.
    await Promise.all([serverAction(page), picker.getByRole("button", { name: "😂" }).click()]);
    const chip = bar.getByRole("button", { name: "😂 1" });
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(picker).toHaveCount(0);

    await page.reload();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await Promise.all([serverAction(page), chip.click()]);
    await expect(bar.getByRole("button", { name: /😂/ })).toHaveCount(0);
    await page.reload();
    await expect(bar.getByRole("button", { name: "Reagera" })).toBeVisible();
    await expect(bar.getByRole("button", { name: /😂/ })).toHaveCount(0);
    await sql`delete from comments`;
  });

  test("picking from the ☺ panel with the keyboard puts focus back on ☺", async ({ page }) => {
    const ids = seedIds();
    await seedComment(ids.museum, E2E_ENV.ADMIN_EMAIL, "Tangentbord");
    await page.goto(`/?post=${ids.museum}`);
    const comment = commentsOf(page, ids.museum).getByTestId("comment");
    const react = reactionsOf(comment).getByRole("button", { name: "Reagera" });
    await react.focus();
    await page.keyboard.press("Enter");
    await comment.getByTestId("reaction-picker").getByRole("button", { name: "😂" }).focus();
    await Promise.all([serverAction(page), page.keyboard.press("Enter")]);
    await expect(reactionsOf(comment).getByRole("button", { name: "😂 1" })).toBeVisible();
    await expect(react).toBeFocused();
    await sql`delete from comments`;
  });

  test("a double tap on a comment's chip toggles once", async ({ page }) => {
    const ids = seedIds();
    const id = await seedComment(ids.museum, E2E_ENV.ADMIN_EMAIL, "Dubbelt");
    await seedCommentReaction(id, E2E_ENV.ADMIN_EMAIL, "❤️");
    await page.goto(`/?post=${ids.museum}`);
    const bar = reactionsOf(commentsOf(page, ids.museum).getByTestId("comment"));
    await Promise.all([serverAction(page), bar.getByRole("button", { name: "❤️ 1" }).dblclick()]);
    await expect(bar.getByRole("button", { name: "❤️ 2" })).toBeVisible();
    await page.reload();
    await expect(bar.getByRole("button", { name: "❤️ 2" })).toHaveAttribute("aria-pressed", "true");
    await sql`delete from comments`;
  });

  test("back from Google sign-in, a folded comment opens and gets the reaction", async ({ page }) => {
    const ids = seedIds();
    const seeded: string[] = [];
    for (const [i, body] of ["Ett", "Två", "Tre", "Fyra"].entries()) {
      seeded.push(await seedComment(ids.stockholm, "reader@e2e.test", body, new Date(Date.UTC(2026, 10, 28, 12, i))));
    }
    const first = seeded[0];
    await page.goto(`/?post=${ids.stockholm}&commentReact=${first}.2`);
    const ett = commentsOf(page, ids.stockholm).getByTestId("comment").filter({ hasText: "Ett" });
    await expect(reactionsOf(ett).getByRole("button", { name: "😂 1" })).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(`/?post=${ids.stockholm}`);
    await sql`delete from comments`;
  });

  test("back from Google sign-in to a deleted comment: nothing breaks, the URL is cleaned", async ({ page }) => {
    const ids = seedIds();
    await page.goto(`/?post=${ids.museum}&commentReact=00000000-0000-0000-0000-000000000000.0`);
    await expect(page).toHaveURL(`/?post=${ids.museum}`);
    await expect(commentsOf(page, ids.museum).getByRole("textbox", { name: "Skriv en kommentar" })).toBeVisible();
  });
});

test.describe("admin", () => {
  test.use({ storageState: ADMIN_STATE });

  test("can delete a reader's comment", async ({ page }) => {
    const ids = seedIds();
    await seedComment(ids.landed, "reader@e2e.test", "Välkommen hem!");
    await page.goto(`/?post=${ids.landed}`);
    const comment = commentsOf(page, ids.landed).getByTestId("comment");
    await expect(comment).toContainText("Välkommen hem!");
    page.once("dialog", (dialog) => void dialog.accept());
    await comment.getByRole("button", { name: "Ta bort" }).click();
    await expect(comment).toHaveCount(0);
  });
});

test.describe("gated but signed out", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.31" } });

  test("the sign-in button starts Google sign-in", async ({ page }) => {
    const ids = seedIds();
    await page.goto("/unlock");
    await page.getByLabel("Lösenord").fill(E2E_ENV.FAMILY_PASSWORD);
    await page.getByRole("button", { name: "Öppna" }).click();
    await expect(page).toHaveURL("/");
    const section = commentsOf(page, ids.museum);
    await expect(section.getByRole("textbox")).toHaveCount(0);
    const signIn = page.waitForRequest(/\/api\/auth\/sign-in\/social/);
    await section.getByRole("button", { name: "Logga in med Google för att kommentera" }).click();
    const request = await signIn;
    expect(request.postDataJSON()).toMatchObject({ provider: "google", callbackURL: `/?post=${ids.museum}&comment=1` });
  });
});

test.describe("gated but signed out, reacting to a comment", () => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.32" } });

  test("the picker shows who reacted; tapping an emoji starts Google sign-in", async ({ page }) => {
    const ids = seedIds();
    const id = await seedComment(ids.museum, E2E_ENV.ADMIN_EMAIL, "Hej läsare");
    await seedCommentReaction(id, E2E_ENV.ADMIN_EMAIL, "❤️");
    await page.goto("/unlock");
    await page.getByLabel("Lösenord").fill(E2E_ENV.FAMILY_PASSWORD);
    await page.getByRole("button", { name: "Öppna" }).click();
    await expect(page).toHaveURL("/");
    const comment = commentsOf(page, ids.museum).getByTestId("comment");
    await reactionsOf(comment).getByRole("button", { name: "Reagera" }).click();
    const picker = comment.getByTestId("reaction-picker");
    await expect(picker).toContainText("❤️ Vilhelm");
    const signIn = page.waitForRequest(/\/api\/auth\/sign-in\/social/);
    await picker.getByRole("button", { name: "😂" }).click();
    expect((await signIn).postDataJSON()).toMatchObject({
      provider: "google",
      callbackURL: `/?post=${ids.museum}&commentReact=${id}.2`,
    });
    await sql`delete from comments`;
  });
});
