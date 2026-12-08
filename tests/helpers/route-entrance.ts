import { expect, type Locator } from "@playwright/test";

/** Let the page-wide entry scale settle before measuring an element's visual bounds. */
export async function waitForRouteEntrance(element: Locator) {
  await expect(element).toBeVisible();
  await expect.poll(() => element.evaluate((node) => (
    !node.closest(".route-transition")?.getAnimations().some((animation) => (
      animation instanceof CSSAnimation
      && animation.animationName === "route-enter"
      && animation.playState !== "finished"
      && animation.playState !== "idle"
    ))
  ))).toBe(true);
}
