import { expect, test } from "@playwright/test";

const credibilityNavigation = [
  ["Client work", "/#client-work"],
  ["Process", "/#process"],
  ["Demos", "/demos"],
  ["FAQ", "/#faq"],
] as const;

const illustrativeSystems = {
  network: {
    title: "System / lead triage map",
    caption: ["Signals", "qualified next steps"],
    labels: ["Call", "Form", "Email", "Qualify the lead", "Urgent", "Book", "Follow-up"],
  },
  routing: {
    title: "System / after-hours routing desk",
    caption: ["Your note", "a route your team can review"],
    labels: ["New input", "Read context", "Shape route", "Human review", "Awaiting review"],
  },
  mindmap: {
    title: "System / handoff mind map",
    caption: ["One request", "owners, rules, and handoffs"],
    labels: ["The repetitive work", "Context", "Rules", "Owner", "Timing", "Human gate"],
  },
} as const;

const systemSequence = ["network", "routing", "mindmap"] as const;

test("credibility-first homepage keeps supported navigation and section order", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", {
    level: 1,
    name: "AI workflow systems for service businesses.",
  })).toBeVisible();
  for (const heading of [
    "Ajani integrates with",
    "Client proof library. See the work move.",
    "You know the route before the build begins.",
    "The practical questions, answered plainly.",
  ]) {
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }

  const header = page.getByRole("banner");
  for (const [name, href] of credibilityNavigation) {
    await expect(header.getByRole("link", { name })).toHaveAttribute("href", href);
  }
  await expect(header.getByRole("link", { name: "Discuss a workflow" })).toHaveAttribute("href", /^mailto:/);

  const orderedSections = page.locator([
    "#client-work",
    "#process",
    "#faq",
  ].join(", "));
  expect(await orderedSections.evaluateAll((elements) => elements.map((element) => element.id))).toEqual([
    "client-work",
    "process",
    "faq",
  ]);

  const hero = page.getByRole("heading", {
    level: 1,
    name: "AI workflow systems for service businesses.",
  }).locator("xpath=ancestor::section[1]");
  await expect(hero.locator('[data-hero-carousel="true"]')).toHaveCount(1);
  expect(await hero.evaluate((section) => section.nextElementSibling?.getAttribute("aria-labelledby")))
    .toBe("integration-marquee-title");

  const clientWork = page.locator("#client-work");
  await expect(clientWork.getByRole("button", { name: "Play Karol's client testimonial video" }))
    .toHaveCount(1);

  expect(await clientWork.evaluate((element) => element.nextElementSibling?.id)).toBe("process");
  expect(await page.locator("#process").evaluate((element) => element.nextElementSibling?.firstElementChild?.id))
    .toBe("faq");
});

test("homepage carousel cycles through all three systems and honors pause state", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "AI workflow systems for service businesses." })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full");

  const carousel = page.locator('[data-hero-carousel="true"]');
  const sceneViewport = carousel.locator('[data-scene-viewport="true"]');
  const mountedScenes = carousel.locator("[data-scene]");
  const heroVisual = carousel.locator("xpath=ancestor::aside[1]");
  const systemTitle = page.locator('[data-system-preview-title="true"]:visible');

  await expect(heroVisual).toHaveCount(1);
  await carousel.scrollIntoViewIfNeeded();
  await expect(carousel).toHaveAttribute("data-paused", "false");
  await page.getByRole("button", { name: "Pause illustrative systems" }).click();
  await expect(page.getByRole("button", { name: "Play illustrative systems" })).toBeVisible();
  // Increase playback speed without changing duration or seeking the timeline:
  // either can emit queued iteration events even while paused and skip a scene.
  const accelerated = await sceneViewport.evaluate((element) => {
    const animations = element.getAnimations();
    for (const animation of animations) {
      const duration = Number(animation.effect?.getTiming().duration);
      if (Number.isFinite(duration) && duration > 0) animation.updatePlaybackRate(duration / 1_500);
    }
    return animations.length;
  });
  expect(accelerated).toBeGreaterThan(0);

  const expectScene = async (scene: "network" | "routing" | "mindmap") => {
    await expect.poll(
      () => carousel.getAttribute("data-active-scene"),
      { timeout: 6_000 },
    ).toBe(scene);
    await expect(mountedScenes).toHaveCount(1);
    await expect(sceneViewport).toHaveAttribute("data-scene", scene);
    await expect(systemTitle).toHaveText(illustrativeSystems[scene].title);
  };

  const initialScene = await carousel.getAttribute("data-active-scene");
  const initialIndex = systemSequence.findIndex((scene) => scene === initialScene);
  expect(initialIndex).toBeGreaterThanOrEqual(0);
  await expectScene(systemSequence[initialIndex]);
  await page.getByRole("button", { name: "Play illustrative systems" }).click();
  await expect(carousel).toHaveAttribute("data-paused", "false");
  for (let step = 1; step <= systemSequence.length; step += 1) {
    await expectScene(systemSequence[(initialIndex + step) % systemSequence.length]);
  }

  await page.getByRole("button", { name: "Pause illustrative systems" }).click();
  await expect(carousel).toHaveAttribute("data-paused", "true");
  await expect(sceneViewport).toHaveCSS("animation-play-state", "paused");

  const manuallyPausedScene = await carousel.getAttribute("data-active-scene");
  await page.waitForTimeout(1_800);
  await expect(carousel).toHaveAttribute("data-active-scene", manuallyPausedScene ?? "");
  await expect(mountedScenes).toHaveCount(1);

  await page.getByRole("button", { name: "Play illustrative systems" }).click();
  await expect(carousel).toHaveAttribute("data-paused", "false");
  await expect(sceneViewport).toHaveCSS("animation-play-state", "running");
  const sceneAfterManualResume = manuallyPausedScene === "network"
    ? "routing"
    : manuallyPausedScene === "routing"
      ? "mindmap"
      : "network";
  await expectScene(sceneAfterManualResume);

  const faqHeading = page.getByRole("heading", { name: "The practical questions, answered plainly." });
  await faqHeading.scrollIntoViewIfNeeded();
  await expect(faqHeading).toBeVisible();
  await expect(carousel).toHaveAttribute("data-paused", "true");

  const offscreenPausedScene = await carousel.getAttribute("data-active-scene");
  await page.waitForTimeout(1_800);
  await expect(carousel).toHaveAttribute("data-active-scene", offscreenPausedScene ?? "");
  await expect(mountedScenes).toHaveCount(1);

  await carousel.scrollIntoViewIfNeeded();
  await expect(carousel).toHaveAttribute("data-paused", "false");
  const sceneAfterViewportResume = offscreenPausedScene === "network"
    ? "routing"
    : offscreenPausedScene === "routing"
      ? "mindmap"
      : "network";
  await expectScene(sceneAfterViewportResume);
});

for (const { width, height, maxCardHeight } of [
  { width: 320, height: 568, maxCardHeight: 365 },
  { width: 390, height: 844, maxCardHeight: 395 },
  { width: 430, height: 932, maxCardHeight: 410 },
  { width: 844, height: 390, maxCardHeight: 302 },
]) {
  test(`illustrative systems stay compact and readable at ${width}×${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);

    const carousel = page.locator('[data-hero-carousel="true"]');
    const card = carousel.locator("xpath=ancestor::aside[1]");
    const scene = carousel.locator('[data-scene-viewport="true"]');
    const caption = scene.locator('[data-scene-caption="true"]');
    const title = card.locator('[data-system-preview-title="true"]:visible');
    await card.scrollIntoViewIfNeeded();
    await card.getByRole("button", { name: "Pause illustrative systems" }).click();
    await expect(carousel).toHaveAttribute("data-paused", "true");
    await card.evaluate(async (element) => {
      await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
    });

    const initialScene = await carousel.getAttribute("data-active-scene");
    const firstSceneIndex = systemSequence.findIndex((name) => name === initialScene);
    expect(firstSceneIndex).toBeGreaterThanOrEqual(0);
    const cardHeights = [];

    for (let step = 0; step < systemSequence.length; step += 1) {
      const name = systemSequence[(firstSceneIndex + step) % systemSequence.length];
      const system = illustrativeSystems[name];
      if (step > 0) await scene.dispatchEvent("animationiteration");
      await expect(scene).toHaveAttribute("data-scene", name);
      await expect(title).toHaveText(system.title);
      for (const text of system.caption) await expect(caption).toContainText(text);

      // Inspect a frame where the scene, station names, and caption are visible.
      await scene.evaluate((element) => {
        for (const animation of element.getAnimations({ subtree: true })) {
          const duration = Number(animation.effect?.getTiming().duration);
          if (Number.isFinite(duration) && duration > 0) animation.currentTime = duration * 0.85;
        }
      });
      await title.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
      await expect(scene).toHaveCSS("opacity", "1");
      await expect(title).toHaveCSS("opacity", "1");
      await expect(caption).toHaveCSS("opacity", "1");

      const layout = await card.evaluate((element) => {
        const sceneViewport = element.querySelector('[data-scene-viewport="true"]')!;
        const diagram = Array.from(sceneViewport.querySelectorAll("svg")).find((svg) => svg.getBoundingClientRect().width > 0)!;
        const canvas = diagram.getBoundingClientRect();
        const caption = sceneViewport.querySelector('[data-scene-caption="true"]')!;
        const captionRect = caption.getBoundingClientRect();
        const title = Array.from(element.querySelectorAll('[data-system-preview-title="true"]'))
          .find((node) => node.getBoundingClientRect().width > 0)!;
        const titleRect = title.getBoundingClientRect();
        const pauseRect = element.querySelector('button[aria-label="Play illustrative systems"]')!.getBoundingClientRect();
        const cardRect = element.getBoundingClientRect();

        const contains = (outer: DOMRect, inner: DOMRect) => inner.width > 0 && inner.height > 0
          && inner.left >= outer.left - 1 && inner.right <= outer.right + 1
          && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
        const overlaps = (first: DOMRect, second: DOMRect) => Math.min(first.right, second.right) - Math.max(first.left, second.left) > 1
          && Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) > 1;

        const labels = Array.from(diagram.querySelectorAll("text")).map((label) => {
          const bounds = label.getBoundingClientRect();
          const matrix = label.getScreenCTM()!;
          return {
            text: label.textContent?.replace(/\s+/g, " ").trim() ?? "",
            bounds,
            fontSize: parseFloat(getComputedStyle(label).fontSize) * Math.hypot(matrix.c, matrix.d),
          };
        });
        const problems = [];
        for (const [index, label] of labels.entries()) {
          if (!contains(canvas, label.bounds)) problems.push(`${label.text} leaves the canvas`);
          for (const other of labels.slice(index + 1)) {
            if (overlaps(label.bounds, other.bounds)) problems.push(`${label.text} overlaps ${other.text}`);
          }
        }

        return {
          cardHeight: cardRect.height,
          cardWidth: cardRect.width,
          cardOnScreen: cardRect.left >= 0 && cardRect.right <= document.documentElement.clientWidth + 1,
          diagramOnCard: contains(cardRect, canvas),
          captionClear: contains(cardRect, captionRect) && !overlaps(captionRect, canvas),
          captionFontSize: parseFloat(getComputedStyle(caption).fontSize),
          titleClear: contains(cardRect, titleRect) && !overlaps(titleRect, pauseRect)
            && title.scrollWidth <= title.clientWidth + 1 && title.scrollHeight <= title.clientHeight + 1,
          titleFontSize: parseFloat(getComputedStyle(title).fontSize),
          pauseOnCard: contains(cardRect, pauseRect),
          pauseSize: Math.min(pauseRect.width, pauseRect.height),
          problems,
          labelSizes: labels.map(({ text, fontSize }) => ({ text, fontSize })),
        };
      });

      expect(layout.cardHeight, name).toBeLessThanOrEqual(maxCardHeight);
      if (width < height) expect(layout.cardWidth, name).toBeGreaterThanOrEqual(width - 48);
      expect(layout.cardOnScreen && layout.diagramOnCard, name).toBe(true);
      expect(layout.titleClear && layout.captionClear, name).toBe(true);
      expect(layout.titleFontSize, name).toBeGreaterThanOrEqual(10);
      expect(layout.captionFontSize, name).toBeGreaterThanOrEqual(9.5);
      expect(layout.pauseOnCard, name).toBe(true);
      expect(layout.pauseSize, name).toBeGreaterThanOrEqual(44);
      expect(layout.problems, name).toEqual([]);
      for (const text of system.labels) {
        const label = layout.labelSizes.find((entry) => entry.text === text);
        expect(Math.round(label?.fontSize ?? 0), `${name}: ${text}`).toBeGreaterThanOrEqual(8);
      }
      cardHeights.push(layout.cardHeight);

      if (width === 390) {
        const path = testInfo.outputPath(`${name}-compact-mobile.png`);
        await card.screenshot({ path, scale: "css" });
        await testInfo.attach(`${name}-compact-mobile`, { path });
      }
    }

    expect(Math.max(...cardHeights) - Math.min(...cardHeights)).toBeLessThanOrEqual(1);
  });
}

test("after-hours routing labels fit their stations without colliding with stage numbers", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });

  for (const width of [1440, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");

    const carousel = page.locator('[data-hero-carousel="true"]');
    const sceneViewport = carousel.locator('[data-scene-viewport="true"]');
    await carousel.scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Pause illustrative systems" }).click();
    await sceneViewport.dispatchEvent("animationiteration");
    await expect(carousel).toHaveAttribute("data-active-scene", "routing");

    const stations = sceneViewport.locator("svg:visible [data-stage]");
    await expect(stations).toHaveCount(4);

    const measurements = await stations.evaluateAll((elements) => elements.map((station) => {
      const face = station.querySelector<SVGGraphicsElement>('[data-node-surface="true"]')!;
      const label = station.querySelector<SVGGraphicsElement>('[data-station-label="true"]')!;
      const index = station.querySelector<SVGGraphicsElement>('[data-station-index="true"]')!;
      const faceBox = face.getBBox();
      const labelBox = label.getBBox();
      const indexBox = index.getBBox();

      return {
        indexInside: indexBox.x + indexBox.width <= faceBox.x + faceBox.width,
        label: label.textContent,
        labelInside: labelBox.x >= faceBox.x && labelBox.x + labelBox.width <= faceBox.x + faceBox.width,
        spaceBeforeIndex: indexBox.x - (labelBox.x + labelBox.width),
      };
    }));

    expect(measurements.map(({ label }) => label)).toEqual([
      "New input",
      "Read context",
      "Shape route",
      "Human review",
    ]);
    expect(measurements.every(({ indexInside, labelInside }) => indexInside && labelInside)).toBe(true);
    expect(measurements.every(({ spaceBeforeIndex }) => spaceBeforeIndex >= 5)).toBe(true);
  }
});

test("homepage keeps a useful static route when reduced motion is requested", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.locator("html").evaluate((element) => element.setAttribute("data-motion", "system"));

  const hero = page.locator('[data-hero-carousel="true"]');
  await expect(hero.locator('[data-static-fallback="true"]')).toBeVisible();
  await expect(hero.locator('[data-scene-viewport="true"]')).toBeHidden();

  const integrations = page.getByRole("heading", { name: "Ajani integrates with" })
    .locator("xpath=ancestor::section[1]");
  await expect(integrations.getByRole("button")).toHaveCount(0);
  expect(await integrations.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);

  const proofs = page.getByRole("group", { name: "Client proof carousel" });
  await proofs.scrollIntoViewIfNeeded();
  await expect(proofs).toHaveAttribute("data-pause-reason", "reduced-motion");
  await expect(proofs.getByRole("button", { name: /client proof scroll/i })).toHaveCount(0);
  expect(await proofs.getByRole("list", { name: "Five client proof slides" })
    .evaluate((rail) => rail.scrollWidth > rail.clientWidth)).toBe(true);

  const process = page.locator("#process");
  await process.scrollIntoViewIfNeeded();
  await expect(process.getByTestId("how-it-works-timeline").getByRole("listitem")).toHaveCount(4);
  await expect(page.locator("#faq button[aria-expanded]")).toHaveCount(8);
  await expect(page.locator("#contact")).toHaveCount(0);
});

test("homepage content remains visible if viewport observation is unavailable", async ({ page }) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, "IntersectionObserver"));
  await page.goto("/");

  for (const heading of [
    "AI workflow systems for service businesses.",
    "Ajani integrates with",
    "Client proof library. See the work move.",
    "You know the route before the build begins.",
    "The practical questions, answered plainly.",
  ]) {
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
});

test("homepage remains contained at narrow mobile widths", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto("/");
  await page.locator("#client-work").scrollIntoViewIfNeeded();
  await expect(page.getByRole("group", { name: "Client proof carousel" })).toHaveAttribute("data-carousel-state", "playing");

  await page.getByRole("button", { name: "Open navigation menu" }).click();
  const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
  for (const [name, href] of credibilityNavigation) {
    await expect(mobileNavigation.getByRole("link", { exact: true, name })).toHaveAttribute("href", href);
  }
  await page.getByRole("button", { name: "Close navigation menu" }).click();

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 760 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(1);
    for (const section of ["#client-work", "#process", "#faq"]) {
      await expect(page.locator(section)).toBeVisible();
    }
  }
});
