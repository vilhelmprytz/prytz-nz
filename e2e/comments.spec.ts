import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { ADMIN_STATE, E2E_ENV, READER_STATE } from "./env";
import { seedIds } from "./seed";

let sql: postgres.Sql;

test.beforeAll(async () => {
  sql = postgres(E2E_ENV.DATABASE_URL, { max: 1 });
  await sql`delete from comments`;
});

test.afterAll(async () => {
  await sql`delete from comments`;
  await sql.end();
});

async function userId(email: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`select id from "user" where email = ${email}`;
  return row.id;
}

async function seedComment(postId: string, email: string, body: string, createdAt = new Date()) {
  await sql`insert into comments (post_id, user_id, body, created_at) values (${postId}, ${await userId(email)}, ${body}, ${createdAt})`;
}

const commentsOf = (page: Page, postId: string) => page.locator(`#post-${postId}`).getByTestId("comments");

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
