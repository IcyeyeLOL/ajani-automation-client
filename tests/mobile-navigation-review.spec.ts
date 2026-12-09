import { expect, test, type Locator, type Page } from "@playwright/test";
import { waitForRouteEntrance } from "./helpers/route-entrance";

async function readBackdropFilters(element: Locator) {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      standard: style.backdropFilter,
      webkit: style.getPropertyValue("-webkit-backdrop-filter")
        || (style as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter,
      webkitSupported: CSS.supports("(-webkit-backdrop-filter: blur(1px))"),
    };
  });
}

async function expectBackdropFilter(element: Locator, expected: string) {
  const filters = await readBackdropFilters(element);
  expect(filters.standard).toBe(expected);
  if (filters.webkitSupported) expect(filters.webkit).toBe(expected);
}

async function expectPinnedHomeHeader(header: Locator) {
  await expect(header).toHaveCSS("position", "fixed");
  await expectBackdropFilter(header, "none");
  expect(await header.evaluate((node) => {
    const { top, left, right } = node.getBoundingClientRect();
    return {
      spansViewport: top === 0 && left === 0 && right === document.documentElement.clientWidth,
      coversStatusArea: node.contains(document.elementFromPoint(window.innerWidth / 2, 3)),
    };
  })).toEqual({ spansViewport: true, coversStatusArea: true });
}

async function expectSolidTopPaint(page: Page, safeAreaTop: number, path?: string) {
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  const xs = [2, Math.floor(width / 2), width - 3];
  const ys = [2, Math.max(2, safeAreaTop - 2), safeAreaTop + 4];
  const points = [...new Set(ys)].flatMap((y) => xs.map((x) => ({ x, y })));
  const screenshot = await page.screenshot({ scale: "css", path });
  const colors = await page.evaluate(async ({ screenshot, points }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${screenshot}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return points.map(({ x, y }) => Array.from(context.getImageData(x, y, 1, 1).data));
  }, { screenshot: screenshot.toString("base64"), points });
  expect(colors).toEqual(points.map(() => [251, 250, 247, 255]));
}

async function openNavigation(page: Page) {
  const trigger = page.getByRole("button", { name: "Open navigation menu" });
  const dialog = page.getByRole("dialog").filter({
    has: page.getByRole("navigation", { name: "Mobile navigation" }),
  });
  await expect(async () => {
    await trigger.click();
    await expect(dialog).toBeVisible();
  }).toPass();
  return dialog;
}

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
  test(`mobile navigation stays reachable and closes cleanly at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const dialog = await openNavigation(page);
    await page.evaluate(() => document.fonts.ready);

    await expect.poll(() => dialog.evaluate((node) => {
      const bounds = node.getBoundingClientRect();
      return bounds.left >= -1 && bounds.right <= innerWidth + 1
        && bounds.top >= -1 && bounds.bottom <= innerHeight + 1
        && node.scrollWidth <= node.clientWidth + 1;
    })).toBe(true);

    for (const target of [
      dialog.getByRole("button", { name: "Close navigation menu" }),
      dialog.getByRole("link", { name: /Demos/ }),
      dialog.getByRole("link", { name: /Client work/ }),
      dialog.getByRole("link", { name: "Record a note" }),
    ]) {
      await target.scrollIntoViewIfNeeded();
      await expect(target).toBeInViewport();
      expect(await target.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeFocused();
    await expect(page.locator("body")).not.toHaveAttribute("data-scroll-locked");
  });
}

test("mobile navigation traps keyboard focus and supports repeated open and close", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  for (let cycle = 0; cycle < 2; cycle += 1) {
    const dialog = await openNavigation(page);
    for (const key of ["Shift+Tab", ...Array<string>(12).fill("Tab")]) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    }
    await dialog.getByRole("button", { name: "Close navigation menu" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveAttribute("data-scroll-locked");
  }
});

test("mobile home header stays opaque over the client proof section", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const header = page.locator('header[data-variant="marketing"][data-tone="light"]');
  await expect(header).toHaveCount(1);
  await waitForRouteEntrance(header);
  await expect(header).toHaveCSS("background-color", "rgb(251, 250, 247)");
  await expectBackdropFilter(header, "none");

  const initialBounds = await header.boundingBox();
  expect(initialBounds?.height).toBeCloseTo(63, 1);

  const proof = page.locator("#client-work");
  const homeScroll = page.locator("[data-home-scroll]");
  await proof.evaluate((section) => {
    const scroller = section.closest("[data-home-scroll]")!;
    scroller.scrollTo({
      top: scroller.scrollTop + section.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
      behavior: "instant",
    });
  });

  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBeGreaterThan(0);
  const scrollState = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    scrollY: window.scrollY,
  }));
  const scrolledHeaderBounds = await header.boundingBox();
  const proofBounds = await proof.boundingBox();

  expect(scrollState.scrollY).toBe(0);
  expect(scrollState.overflow).toBeLessThanOrEqual(1);
  expect(Math.abs(scrolledHeaderBounds?.y ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(1);
  expect(Math.abs((proofBounds?.y ?? Number.POSITIVE_INFINITY) - scrolledHeaderBounds!.height)).toBeLessThanOrEqual(1);
  expect((proofBounds?.y ?? 0) + (proofBounds?.height ?? 0)).toBeGreaterThan(0);
  await expect(header).toHaveCSS("background-color", "rgb(251, 250, 247)");
  await expectBackdropFilter(header, "none");
  expect(scrolledHeaderBounds?.height).toBeCloseTo(63, 1);
});

test("home header stays pinned and solid during the opening animation on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");

  // Hold the opening near its first frame long enough to inspect the chrome.
  await page.addStyleTag({
    content: `
      .route-transition, .route-transition::after, .route-transition main {
        animation-duration: 30s !important;
      }
    `,
  });

  const header = page.getByRole("banner");
  await expectPinnedHomeHeader(header);
  await expectSolidTopPaint(page, 0);
  const homeScroll = page.locator("[data-home-scroll]");
  await homeScroll.evaluate((scroller) => scroller.scrollTo({ top: 300, behavior: "instant" }));
  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expectPinnedHomeHeader(header);
  await expectSolidTopPaint(page, 0);
});

test("homepage fills iPhone safe areas in portrait and landscape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#fbfaf7");

  const header = page.locator('header[data-variant="marketing"][data-tone="light"]');
  await expect(header).toBeVisible();
  await expect(header).toHaveAttribute("data-safe-area", "cover");
  const headerInner = header.locator(":scope > div").first();
  const safeAreaOverride = await page.addStyleTag({
    content: `
      body div:has(> header[data-safe-area="cover"]) {
        --site-safe-area-top: 47px;
        --site-safe-area-right: 0px;
        --site-safe-area-bottom: 34px;
        --site-safe-area-left: 0px;
      }
      main > :first-child { background-color: #0063f7 !important; }
    `,
  });

  await expectPinnedHomeHeader(header);
  const initialHeader = await header.boundingBox();
  const initialInner = await headerInner.boundingBox();
  expect(initialHeader?.height).toBeCloseTo(110, 0);
  expect((initialInner?.y ?? 0) - (initialHeader?.y ?? 0)).toBeCloseTo(55, 0);

  await expectSolidTopPaint(page, 47);

  const footerInner = page.locator("footer > div").first();
  await expect(footerInner).toHaveCSS("padding-bottom", "58px");

  const homeScroll = page.locator("[data-home-scroll]");
  await homeScroll.evaluate((scroller) => scroller.scrollTo({ top: 160, behavior: "instant" }));
  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBe(160);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expectPinnedHomeHeader(header);
  const scrolledHeader = await header.boundingBox();
  expect(scrolledHeader?.height).toBeCloseTo(110, 0);
  await expectSolidTopPaint(page, 47);

  const skipLink = page.getByRole("link", { name: "Skip to main content" });
  const hiddenSkipLink = (await skipLink.boundingBox())!;
  expect(hiddenSkipLink.y + hiddenSkipLink.height).toBeLessThanOrEqual(0);
  await skipLink.focus();
  await expect.poll(async () => (await skipLink.boundingBox())?.y).toBeCloseTo(55, 0);
  await skipLink.press("Enter");
  await expect(page).toHaveURL(/\/#main-content$/);
  const main = page.getByRole("main");
  await expect(main).toBeFocused();
  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBe(0);
  await expect.poll(async () => (await main.boundingBox())?.y).toBeGreaterThanOrEqual(110);

  await page.setViewportSize({ width: 844, height: 390 });
  await safeAreaOverride.evaluate((node) => {
    node.textContent = `
      body div:has(> header[data-safe-area="cover"]) {
        --site-safe-area-top: 0px;
        --site-safe-area-right: 47px;
        --site-safe-area-bottom: 21px;
        --site-safe-area-left: 47px;
      }
      main > :first-child { background-color: #0063f7 !important; }
    `;
  });

  await expectPinnedHomeHeader(header);
  const landscapeHeader = await header.boundingBox();
  const landscapeInner = await headerInner.boundingBox();
  expect(landscapeHeader?.height).toBeCloseTo(63, 0);
  expect(landscapeInner?.x).toBeGreaterThanOrEqual(47);
  expect((landscapeInner?.x ?? 0) + (landscapeInner?.width ?? 0)).toBeLessThanOrEqual(844 - 47);
  await expectSolidTopPaint(page, 0);
});

test("the scrolling homepage cannot paint behind the status area", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const header = page.getByRole("banner");
  const homeScroll = page.locator("[data-home-scroll]");
  await waitForRouteEntrance(header);
  await page.addStyleTag({
    content: `
      body div:has(> header[data-safe-area="cover"]) { --site-safe-area-top: 47px; }
      main > :first-child { background: #0063f7 !important; }
    `,
  });
  await expectPinnedHomeHeader(header);
  await expect(homeScroll).toHaveCSS("overflow-y", /^(auto|scroll)$/);
  const headerBounds = (await header.boundingBox())!;
  expect((await homeScroll.boundingBox())!.y).toBeCloseTo(headerBounds.y + headerBounds.height, 0);
  await homeScroll.evaluate((scroller) => scroller.scrollTo({ top: 160, behavior: "instant" }));
  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBe(160);
  await page.evaluate(() => window.scrollTo({ top: 160, behavior: "instant" }));
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const visibleHeaderPath = testInfo.outputPath("opaque-mobile-header.png");
  await expectSolidTopPaint(page, 47, visibleHeaderPath);
  await testInfo.attach("opaque-mobile-header", { path: visibleHeaderPath });

  // Verify that the opaque header isn't just concealing content scrolling behind it.
  // Safari's native status bar is separate from a Playwright page screenshot.
  await header.evaluate((node) => { node.style.visibility = "hidden"; });
  const hero = page.locator("main > :first-child");
  expect((await hero.boundingBox())!.y).toBeLessThan(0);
  expect(await hero.evaluate((section, contentTop) =>
    section.contains(document.elementFromPoint(8, contentTop + 8)), headerBounds.height)).toBe(true);
  const clippedContentPath = testInfo.outputPath("scroll-clip-with-header-hidden.png");
  await expectSolidTopPaint(page, 47, clippedContentPath);
  await testInfo.attach("scroll-clip-with-header-hidden", { path: clippedContentPath });
});

test("keyboard and wheel input scroll the mobile content without moving the document", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const main = page.getByRole("main");
  const homeScroll = page.locator("[data-home-scroll]");
  await main.focus();
  await expect(main).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBeGreaterThan(100);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // Playwright does not provide wheel input in mobile WebKit contexts.
  if (!isMobile) {
    await homeScroll.evaluate((scroller) => scroller.scrollTo({ top: 0, behavior: "instant" }));
    await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBe(0);
    await page.mouse.move(100, 400);
    await page.mouse.wheel(0, 160);
    await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
});

test("homepage safe-area metadata and paint restore after mobile navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const homeHeader = page.locator('header[data-variant="marketing"][data-tone="light"]');
  await expect(homeHeader).toBeVisible();
  await expectPinnedHomeHeader(homeHeader);
  await expect(homeHeader).toHaveAttribute("data-safe-area", "cover");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);

  const navigation = await openNavigation(page);
  await navigation.getByRole("link", { name: /Demos/ }).click();
  await expect(page).toHaveURL(/\/demos$/);
  const demosHeader = page.locator('header[data-variant="marketing"][data-tone="light"]');
  await expect(demosHeader).toBeVisible();
  await expect(demosHeader).not.toHaveAttribute("data-safe-area", "cover");
  await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute("content", /viewport-fit=cover/);

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expectPinnedHomeHeader(homeHeader);
  await expectSolidTopPaint(page, 0);
  await expect(homeHeader).toHaveAttribute("data-safe-area", "cover");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#fbfaf7");
});

test("direct client work links land below the pinned home header", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#client-work");

  const header = page.getByRole("banner");
  const heading = page.getByRole("heading", { name: /Client proof library/ });
  await expectPinnedHomeHeader(header);
  await expect(heading).toBeInViewport();
  const headerBounds = (await header.boundingBox())!;
  const homeScroll = page.locator("[data-home-scroll]");
  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(async () => (await heading.boundingBox())?.y)
    .toBeGreaterThanOrEqual(headerBounds.y + headerBounds.height);
});

test("homepage header stays opaque through iPhone landscape widths", async ({ page }) => {
  const header = page.locator('header[data-variant="marketing"][data-tone="light"]');

  await page.setViewportSize({ width: 760, height: 844 });
  await page.goto("/");
  await expect(header).toHaveCSS("background-color", "rgb(251, 250, 247)");
  await expectBackdropFilter(header, "none");

  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(header).toHaveCSS("background-color", "rgb(251, 250, 247)");
  await expectBackdropFilter(header, "none");

  await page.setViewportSize({ width: 1121, height: 844 });
  await expect(header).toHaveCSS("background-color", "rgba(251, 250, 247, 0.76)");
  await expectBackdropFilter(header, "blur(18px) saturate(1.1)");
  await page.evaluate(() => window.scrollTo({ top: 160, behavior: "instant" }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
});

test("mobile menu dismisses on desktop resize without leaving an invisible modal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const dialog = await openNavigation(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-scroll-locked");
  await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeVisible();
  await openNavigation(page);
  await page.keyboard.press("Escape");
});

test("primary menu links navigate and release modal state", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  for (const destination of [{ name: /Demos/, path: "/demos" }, { name: /Client work/, path: "/#client-work" }]) {
    const dialog = await openNavigation(page);
    await dialog.getByRole("link", { name: destination.name }).click();
    await expect(page).toHaveURL(new RegExp(`${destination.path}$`));
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveAttribute("data-scroll-locked");
  }
});

test("mobile navigation remains operable when the device requests reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  const dialog = await openNavigation(page);
  await dialog.getByRole("link", { name: /Client work/ }).click();
  await expect(page).toHaveURL(/\/#client-work$/);
  const clientWork = page.locator("#client-work");
  await expect(clientWork).toBeInViewport();
  await expect.poll(() => page.locator("[data-home-scroll]").evaluate((scroller) => scroller.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(dialog).toHaveCount(0);
  await expect(clientWork).toBeFocused();
  await expect(page.locator("body")).not.toHaveAttribute("data-scroll-locked");
});

test("mobile history restores the scroll position before and after a section link", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const homeScroll = page.locator("[data-home-scroll]");
  await homeScroll.evaluate((scroller) => scroller.scrollTo({ top: 420, behavior: "instant" }));
  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBe(420);
  const navigation = await openNavigation(page);
  await navigation.getByRole("link", { name: /Client work/ }).click();
  await expect(page).toHaveURL(/\/#client-work$/);
  await expect(navigation).toHaveCount(0);
  await expect(page.locator("#client-work")).toBeFocused();
  const sectionOffset = await homeScroll.evaluate((scroller) => scroller.scrollTop);
  expect(sectionOffset).toBeGreaterThan(420);

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => homeScroll.evaluate((scroller) => scroller.scrollTop)).toBe(420);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.goForward();
  await expect(page).toHaveURL(/\/#client-work$/);
  await expect.poll(async () => Math.abs(await homeScroll.evaluate((scroller) => scroller.scrollTop) - sectionOffset))
    .toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: /Client proof library/ })).toBeInViewport();
  await expect.poll(async () => Math.abs(await homeScroll.evaluate((scroller) => scroller.scrollTop) - sectionOffset))
    .toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("record action hands off to account access without stacking navigation dialogs", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const navigation = await openNavigation(page);
  await navigation.getByRole("link", { name: "Record a note" }).click();
  const account = page.getByRole("dialog", { name: "Sign in to Ajani Automation" });
  await expect(account).toBeVisible();
  await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(1);
  await account.getByRole("button", { name: "Close account access" }).click();
  await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-scroll-locked");
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeVisible();
});

test("mobile menu keeps its three destinations without a pitch or settings section", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const navigation = await openNavigation(page);
  const destinations = navigation.getByRole("link").filter({ hasText: /Client work|Demos|Record a note/ });
  await expect(destinations).toHaveCount(3);
  const positions = await destinations.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
  expect(positions[0]).toBeLessThan(positions[1]);
  expect(positions[1]).toBeLessThan(positions[2]);
  await expect(navigation.getByText(/Your next step|Start with what|A voice note is enough/i)).toHaveCount(0);
  await expect(navigation.getByRole("navigation", { name: "Legal", exact: true })).toHaveCount(0);
  await expect(navigation.getByRole("link", { name: /^(Legal|Terms|Privacy)$/ })).toHaveCount(0);
  await expect(navigation.getByRole("button", { name: /Use device setting|Play animations|Keep animations on/i })).toHaveCount(0);
  await expect(navigation.getByText(/Animations enabled by you/i)).toHaveCount(0);
});
