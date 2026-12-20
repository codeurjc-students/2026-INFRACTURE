import { useEffect, type RefObject } from "react";

export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Marks each [data-reveal] block the first time it enters the screen; landing.css moves it into place.
export function useReveal(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-in");
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.05 },
    );
    root.current
      ?.querySelectorAll("[data-reveal], .state-list, .parts, .board")
      .forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [root]);
}
