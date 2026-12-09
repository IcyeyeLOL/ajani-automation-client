import { expect, type Locator } from "@playwright/test";

/** Wait for the route entrance to settle before measuring visual bounds. */
export async function waitForRouteEntrance(element: Locator) {
  await expect(element).toBeVisible();
  await expect.poll(() => element.evaluate((node) => (
    !node.closest(".route-transition")?.getAnimations({ subtree: true }).some((animation) => (
      animation instanceof CSSAnimation
      && ["route-enter", "route-fade"].includes(animation.animationName)
      && animation.playState !== "finished"
      && animation.playState !== "idle"
    ))
  ))).toBe(true);
}
