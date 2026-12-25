import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { E2E_BASE_URL, E2E_ENV, READER_STATE } from "./env";
import { seedIds } from "./seed";

test("every response refuses framing and content sniffing", async ({ request }) => {
  for (const path of ["/unlock", "/unsubscribe", "/admin/login", "/api/feed"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["strict-transport-security"], path).toMatch(/max-age=\d{8}/);
  }
});

test("a signed-in account can't rename itself, so it can't pose as someone else", async ({ playwright }) => {
  const api = await playwright.request.newContext({
    baseURL: E2E_BASE_URL,
    extraHTTPHeaders: { origin: E2E_BASE_URL, "x-forwarded-for": "203.0.113.30" },
  });
  const signUp = await api.post("/api/auth/sign-up/email", {
    data: { email: "renamer@e2e.test", password: "renamer-password-123", name: "Renamer" },
  });
  expect(signUp.ok()).toBeTruthy();
  for (const path of ["/api/auth/update-user", "/api/auth/update-user/", "/api/auth//update-user"]) {
    const res = await api.post(path, { data: { name: "Vilhelm Prytz" } });
    expect(res.ok(), path).toBe(false);
  }
  const session = (await (await api.get("/api/auth/get-session")).json()) as { user: { name: string } };
  expect(session.user.name).toBe("Renamer");
  await api.dispose();
});

test.describe("reader", () => {
  test.use({ storageState: READER_STATE });

  test("a post title is text on the map label, never HTML", async ({ page }) => {
    const id = seedIds().auckland;
    const title = 'Fish <b id="injected">& chips</b>';
    const sql = postgres(E2E_ENV.DATABASE_URL, { max: 1 });
    const [{ title: original }] = await sql`select title from posts where id = ${id}`;
    try {
      await sql`update posts set title = ${title} where id = ${id}`;
      await page.goto("/");
      // The newest post's label is open from the start.
      await expect(page.locator(".leaflet-tooltip")).toContainText(title);
      await expect(page.locator("#injected")).toHaveCount(0);
    } finally {
      await sql`update posts set title = ${original} where id = ${id}`;
      await sql.end();
    }
  });
});
