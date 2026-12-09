"use client";

import { useEffect } from "react";

const scrollPositionKey = "ajaniHomeScrollTop";

export function getHomeScrollport(element: ParentNode = document): HTMLElement | null {
  const scrollport = element instanceof HTMLElement
    ? element.closest<HTMLElement>("[data-home-scroll]")
    : element.querySelector<HTMLElement>("[data-home-scroll]");

  return scrollport && getComputedStyle(scrollport).overflowY === "auto" ? scrollport : null;
}

export function rememberHomeScrollPosition(scrollport: HTMLElement) {
  const state = window.history.state;
  const scrollTop = scrollport.scrollTop;
  if (state?.[scrollPositionKey] !== scrollTop) {
    window.history.replaceState({ ...state, [scrollPositionKey]: scrollTop }, "");
  }
}

export function HomeScrollRestoration() {
  useEffect(() => {
    let restoreFrame = 0;

    const scheduleRestore = () => {
      cancelAnimationFrame(restoreFrame);
      restoreFrame = requestAnimationFrame(() => {
        if (window.location.pathname !== "/") return;
        const scrollport = getHomeScrollport();
        if (!scrollport) return;

        const savedPosition = window.history.state?.[scrollPositionKey];
        if (typeof savedPosition === "number") {
          scrollport.scrollTo({ top: savedPosition, behavior: "instant" });
          return;
        }

        const target = document.getElementById(window.location.hash.slice(1));
        if (target && scrollport.contains(target)) {
          target.scrollIntoView({ block: "start", behavior: "instant" });
        }
      });
    };

    const remember = () => {
      const scrollport = getHomeScrollport();
      if (scrollport) rememberHomeScrollPosition(scrollport);
    };

    const rememberBeforeNavigation = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      if ((link.protocol === "http:" || link.protocol === "https:") && link.href !== window.location.href) {
        remember();
      }
    };

    scheduleRestore();
    window.addEventListener("popstate", scheduleRestore);
    window.addEventListener("pagehide", remember);
    document.addEventListener("click", rememberBeforeNavigation, true);

    return () => {
      cancelAnimationFrame(restoreFrame);
      window.removeEventListener("popstate", scheduleRestore);
      window.removeEventListener("pagehide", remember);
      document.removeEventListener("click", rememberBeforeNavigation, true);
    };
  }, []);

  return null;
}
