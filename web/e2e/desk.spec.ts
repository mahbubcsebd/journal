import { expect, test, type Locator, type Page } from "@playwright/test";

async function readBox(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected element to have a bounding box");
  return box;
}

async function openReadyChart(page: Page) {
  await page.goto("/");
  await expect(page.getByText("SMC Desk")).toBeVisible();
  await expect(page.locator("main canvas").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Trend by timeframe" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reaction zones" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Untouched order blocks" })).toBeVisible();
}

test("chart, Brief and split view render cleanly without horizontal overflow", async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  await page.route("**/api/explain", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        configured: true,
        lang: "en",
        model: "gemini-2.5-flash",
        text: "• Higher timeframe trend and structure checked.\n• Wait for zone reaction.",
        generatedAt: Date.now(),
      }),
    }),
  );

  await openReadyChart(page);
  await page.evaluate(() => window.scrollTo(0, 0));

  const mainCanvases = page.locator("main canvas");
  const primaryBox = await readBox(mainCanvases.first());
  expect(primaryBox.width).toBeGreaterThan(220);
  expect(primaryBox.height).toBeGreaterThan(180);

  const aside = page.locator("aside");
  const asideBox = await readBox(aside);
  expect(asideBox.width).toBeGreaterThan(260);
  expect(asideBox.height).toBeGreaterThan(200);

  const headerNav = page.locator("header nav");
  const mobileNav = page.locator("nav.fixed");
  await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(1);
  if (testInfo.project.name === "desktop") {
    expect(asideBox.x).toBeGreaterThanOrEqual(primaryBox.x);
    await expect(headerNav).toBeVisible();
    await expect(mobileNav).toBeHidden();
    const docMetrics = await page.evaluate(() => ({
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
    }));
    expect(docMetrics.scrollH).toBeLessThanOrEqual(docMetrics.innerH);
    await page.mouse.move(200, 30);
    await page.mouse.wheel(0, 400);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  } else {
    expect(asideBox.y).toBeGreaterThanOrEqual(primaryBox.y);
    await expect(headerNav).toBeHidden();
    await expect(mobileNav).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }

  // Exercise AI explain button gracefully (handles live AI output, unconfigured hint, or free-tier quota notice)
  const explainBtn = page.getByRole("button", { name: "Explain setup" });
  await explainBtn.scrollIntoViewIfNeeded();
  await explainBtn.click();
  await expect(aside.getByText(/Add GEMINI_API_KEY|AI breakdown|exceeded|quota|retry/i).first()).toBeVisible();

  if (testInfo.project.name === "desktop") {
    await page.mouse.move(asideBox.x + 80, asideBox.y + 80);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => aside.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }

  // Exercise Split view toggle and confirm both HTF and main canvases mount with valid geometry
  const splitBtn = page.getByRole("button", { name: "Split view" });
  await splitBtn.scrollIntoViewIfNeeded();
  await expect(splitBtn).toHaveAttribute("aria-pressed", "false");
  await splitBtn.click();
  await expect(splitBtn).toHaveAttribute("aria-pressed", "true");

  await expect
    .poll(async () => {
      const boxes = await Promise.all(
        Array.from({ length: await mainCanvases.count() }, (_, i) => mainCanvases.nth(i).boundingBox()),
      );
      return boxes.filter((b) => b && b.width > 160 && b.height > 120).length;
    })
    .toBeGreaterThanOrEqual(2);

  if (testInfo.project.name === "mobile") {
    const splitOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(splitOverflow).toBeLessThanOrEqual(1);
  } else {
    const splitMetrics = await page.evaluate(() => ({
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
    }));
    expect(splitMetrics.scrollH).toBeLessThanOrEqual(splitMetrics.innerH);
  }

  await splitBtn.click();
  await expect(splitBtn).toHaveAttribute("aria-pressed", "false");

  // Exercise drawing toolbar state transition
  const lineTool = page.getByRole("button", { name: "Line", exact: true });
  await lineTool.click();
  await expect(lineTool).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Click chart to place horizontal line")).toBeVisible();
  await page.getByRole("button", { name: "Cursor", exact: true }).click();

  // Exercise Scanner + Multi-chart Watchlist Grid navigation
  const collapseDev = page.getByRole("button", { name: "Collapse Cache disabled badge" });
  if (await collapseDev.isVisible().catch(() => false)) await collapseDev.click();
  const scannerTab = (testInfo.project.name === "mobile" ? mobileNav : headerNav).getByRole("button", {
    name: "Scanner",
  });
  await scannerTab.click();
  await expect(page.getByRole("heading", { name: "Scanner" })).toBeVisible();
  await page.getByRole("button", { name: "Chart grid" }).click();
  await expect(page.getByRole("button", { name: "Open" }).first()).toBeVisible();
  if (testInfo.project.name === "desktop") {
    const gridMetrics = await page.evaluate(() => ({
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
    }));
    expect(gridMetrics.scrollH).toBeLessThanOrEqual(gridMetrics.innerH);
  }

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
