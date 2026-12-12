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
  await expect(page.locator("a.gt-row")).toHaveCount(4);
  await page.getByRole("tab", { name: /Paid out/ }).click();
  await expect(page.locator("a.gt-row")).toHaveCount(2);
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

// ── Participant side ──
const OPEN = "0x" + "be".repeat(32);

test("open giveaway: rules checklist and a reply the enclave will accept", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/g/${OPEN}`);
  const card = page.getByRole("region", { name: "How to enter" });
  await expect(card).toBeVisible();
  await expect(card.getByText("Include “#Yeti”")).toBeVisible();
  await expect(card.getByText("Meet the judge's rubric")).toBeVisible();
  const input = card.getByLabel("Your Sui address or SuiNS name");
  await input.fill("0x2");
  await expect(card.locator(".hint.bad")).toContainText("64 hex digits after 0x; this one has 1");
  await expect(card.getByRole("button", { name: /Reply on X/ })).toBeDisabled();
  await input.fill("Yeti.sui");
  await expect(card.locator(".reply-preview")).toHaveText("yeti.sui #Yeti");
  const href = await card.getByRole("link", { name: /Reply on X/ }).getAttribute("href");
  expect(href).toContain("https://x.com/intent/post?in_reply_to=1994000000000000000");
  expect(decodeURIComponent(href!)).toContain("yeti.sui #Yeti");
  await noSidewaysScroll(page);
  expect(errors).toEqual([]);
});

test("my entries: a winner sees the win and the payout", async ({ page }) => {
  await page.goto("/entries");
  await page.getByLabel("Your Sui address or X @handle").fill("@user23");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/\/entries\?q=%40user23$/);
  await expect(page.getByText("won #1")).toBeVisible();
  await expect(page.getByText(/Paid 150 SUI to/)).toBeVisible();
  await expect(page.getByRole("link", { name: "tx ↗" })).toBeVisible();
  await expect(page.getByText("Open now: you can still enter")).toBeVisible();
  await noSidewaysScroll(page);
});

test("my entries: someone with no entries gets pointed to open giveaways", async ({ page }) => {
  await page.goto("/entries?q=@nobody_here");
  await expect(page.getByText("No entries found yet")).toBeVisible();
  await expect(page.getByRole("link", { name: /How to enter/ }).first()).toBeVisible();
});

test("enter a giveaway: the open filter and the participant nav", async ({ page, isMobile }) => {
  await page.goto("/giveaways?f=open");
  await expect(page.getByRole("heading", { name: "Enter a giveaway" })).toBeVisible();
  await expect(page.locator("a.gt-row")).toHaveCount(2);
  if (!isMobile) {
    await expect(page.locator(".side-nav a.active")).toHaveText(/Enter a giveaway/);
    await page.locator(".side-nav").getByRole("link", { name: /My entries/ }).click();
    await expect(page).toHaveURL(/\/entries$/);
  }
});

test("landing page invites entrants too", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Entering takes one transaction." })).toBeVisible();
  await page.getByRole("link", { name: /Find a giveaway to enter/ }).click();
  await expect(page).toHaveURL(/\/giveaways\?f=open$/);
});

// ── On-chain entry (no X) ──
const ONCHAIN_OPEN = "0x" + "0c".repeat(32);
const ONCHAIN_SETTLED = "0x" + "0d".repeat(32);

test("on-chain giveaway: requirements, enter card and live entries", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/g/${ONCHAIN_OPEN}`);
  const card = page.getByRole("region", { name: "How to enter" });
  await expect(card).toBeVisible();
  await expect(card.getByText(/SuiNS name/).first()).toBeVisible();
  await expect(card.getByText(/0\.1 SUI/).first()).toBeVisible();
  await expect(card.getByText(/Reply on X/)).toHaveCount(0);
  await page.goto(`/g/${ONCHAIN_OPEN}?tab=entrants`);
  const rows = page.getByRole("table", { name: "Entrants" }).locator(".et-row:not(.gt-head)");
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await expect.poll(async () => rows.count(), { timeout: 20_000, intervals: [1000] }).toBeGreaterThan(before);
  await noSidewaysScroll(page);
  expect(errors).toEqual([]);
});

test("on-chain giveaway: settled draw verifies in the browser", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/g/${ONCHAIN_SETTLED}?tab=checks`);
  await expect(page.locator(".checks li.pass").first()).toBeVisible();
  await expect(page.locator(".checks li.fail")).toHaveCount(0);
  await page.goto(`/g/${ONCHAIN_SETTLED}`);
  await expect(page.getByText(/Entry #\d+/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

// ── Live activity and winner selection ──
test("live entries: replies arrive while the giveaway is open", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/g/${OPEN}?tab=entrants`);
  await expect(page.getByText(/Provisional: replies checked against the rules/)).toBeVisible();
  const rows = page.locator(".live-table .live-row");
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await expect.poll(async () => rows.count(), { timeout: 20_000, intervals: [1000] }).toBeGreaterThan(before);
  await expect(page.getByText("awaiting judge").first()).toBeVisible();
  await page.getByRole("tab", { name: "Not counted" }).click();
  await expect(page.locator(".live-row").first()).toContainText(/missing_text|too_young|dup_account|no_address|dup_address/);
  expect(errors).toEqual([]);
});

test("summary shows a live ticker that opens the full list", async ({ page }) => {
  await page.goto(`/g/${OPEN}`);
  const ticker = page.getByRole("region", { name: "Latest entries" });
  await expect(ticker).toBeVisible();
  await ticker.getByRole("button", { name: /See all live entries/ }).click();
  await expect(page).toHaveURL(/tab=entrants/);
});

test("how winners are picked is explained to hosts and entrants", async ({ page }) => {
  await page.goto("/create");
  const how = page.getByRole("region", { name: "How winners are picked" });
  await expect(how).toContainText("Sui picks at random");
  await expect(how).not.toContainText("AI judge");
  await page.getByRole("radio", { name: /Judged Draw/ }).click();
  await expect(how).toContainText("AI judge: pass or fail");
  await page.goto(`/g/${OPEN}`);
  await expect(page.getByRole("region", { name: "How winners are picked" })).toContainText("draws 3 winners");
});

test("admin page explains it needs a live network in demo mode", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByText("Admin tools work on a live network")).toBeVisible();
});

test("proof, judges, break-it and try pages render with no errors", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/proof");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Proof");
  await expect(page.locator(".lg-row:not(.lg-head)").first()).toBeVisible();
  await page.getByRole("tab", { name: /Sponsors/ }).click();
  await expect(page.locator(".lg-row:not(.lg-head)")).toHaveCount(2);
  await noSidewaysScroll(page);

  await page.goto("/judges");
  await expect(page.locator(".tour > li")).toHaveCount(4);
  await noSidewaysScroll(page);

  await page.goto("/break-it");
  await expect(page.locator(".attack")).toHaveCount(11);
  await noSidewaysScroll(page);

  await page.goto("/try");
  await expect(page.getByRole("heading", { name: "Live on Testnet only" })).toBeVisible();
  await noSidewaysScroll(page);
  expect(errors).toEqual([]);
});

test("sponsors and the prize badge show on a sponsored giveaway", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/g/${"0x" + "0c".repeat(32)}`);
  await expect(page.locator(".sponsor-list li")).toHaveCount(2);
  await page.goto(`/g/${"0x" + "0c".repeat(32)}?tab=details`);
  await expect(page.locator(".badge-card")).toBeVisible();
  expect(errors).toEqual([]);
});
