import { expect, test, type Page } from "@playwright/test";

const SETTLED = "0xc0ffee0000000000000000000000000000000000000000000000000000000000";
const DRAFT = "0x" + "d4".repeat(32);

/** Fails the test on any console error or uncaught exception. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  return errors;
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test("landing page: hero, showcase from a verified draw, footer", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("nobody can rig");
  await expect(page.locator(".bento")).toBeVisible();
  await expect(page.locator(".console")).toBeVisible();
  await expect(page.locator("footer")).toBeVisible();
  await noSidewaysScroll(page);
  expect(errors).toEqual([]);
});

test("app pages use the shell and have no footer", async ({ page }) => {
  const errors = watchErrors(page);
  for (const path of ["/app", "/giveaways", "/create", "/mine", `/g/${SETTLED}`, `/g/${DRAFT}/post`]) {
    await page.goto(path);
    await expect(page.locator(".app-top")).toBeVisible();
    await expect(page.locator("footer")).toHaveCount(0);
    await noSidewaysScroll(page);
  }
  expect(errors).toEqual([]);
});

test("verify page: every check passes on the sample draw", async ({ page }) => {
  await page.goto(`/g/${SETTLED}?tab=checks`);
  await expect(page.locator(".checks li")).toHaveCount(12);
  await expect(page.locator(".checks li.pass")).toHaveCount(12);
  await expect(page.locator(".checks li.fail")).toHaveCount(0);
});

test("entrants tab lists counted and excluded replies with reasons", async ({ page }) => {
  await page.goto(`/g/${SETTLED}?tab=entrants`);
  await expect(page.locator(".et-row:not(.gt-head)")).toHaveCount(2);
  await expect(page.getByText("winner #1")).toBeVisible();
  await page.getByRole("tab", { name: /Not counted/ }).click();
  await expect(page.locator(".et-row.out:not(.gt-head)")).toHaveCount(3);
  await expect(page.getByText("The SuiNS name did not resolve to an address.")).toBeVisible();
});

test("'Was I counted?' explains an excluded reply", async ({ page }) => {
  await page.goto(`/g/${SETTLED}`);
  await page.getByLabel("Find an entry").fill("https://x.com/a/status/1994000000000000002");
  await expect(page.getByText("That reply was not counted")).toBeVisible();
  await page.getByLabel("Find an entry").fill("@user23");
  await expect(page.getByText("Winner #1")).toBeVisible();
});

test("giveaways list filters by status", async ({ page }) => {
  await page.goto("/giveaways");
  await expect(page.locator("a.gt-row")).toHaveCount(2);
  await page.getByRole("tab", { name: /Paid out/ }).click();
  await expect(page.locator("a.gt-row")).toHaveCount(1);
  await page.getByRole("tab", { name: /Refunded/ }).click();
  await expect(page.locator(".empty")).toBeVisible();
});

test("go-to box opens a giveaway from a pasted link", async ({ page, isMobile }) => {
  test.skip(isMobile, "the go-to box is desktop-only");
  await page.goto("/app");
  await page.getByLabel("Go to giveaway by ID or link").fill(`https://chek.app/g/${SETTLED}`);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/g/${SETTLED}$`));
});

test("mobile menu opens, navigates and closes", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout only");
  await page.goto("/app");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.locator(".side-nav").getByRole("link", { name: /Giveaways/ }).click();
  await expect(page).toHaveURL(/\/giveaways$/);
  await expect(page.locator(".app.nav-open")).toHaveCount(0);
});

test("create form validates and stays off in demo mode", async ({ page }) => {
  await page.goto("/create");
  await page.getByRole("radio", { name: /Judged Draw/ }).click();
  await expect(page.locator(".problems")).toContainText(/rubric/i);
  await expect(page.getByText("Creating is off in demo mode.")).toBeVisible();
});

test("brand assets are served", async ({ request }) => {
  for (const f of ["/favicon.svg", "/favicon-32.png", "/apple-touch-icon.png", "/og-image.png", "/brand/chek-mark.svg"]) {
    expect((await request.get(f)).status(), f).toBe(200);
  }
});
