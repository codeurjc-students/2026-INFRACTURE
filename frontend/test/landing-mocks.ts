import { vi } from "vitest";

// jsdom has no layout, media queries or drawing. These stand-ins let a test decide what is on screen.
export const reducedMotion = { matches: true };

export class IntersectionObserverMock {
  static active: IntersectionObserverMock[] = [];
  private targets: Element[] = [];

  constructor(private readonly callback: IntersectionObserverCallback) {
    IntersectionObserverMock.active.push(this);
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  unobserve(target: Element) {
    this.targets = this.targets.filter((element) => element !== target);
  }
  disconnect() {
    IntersectionObserverMock.active = IntersectionObserverMock.active.filter(
      (observer) => observer !== this,
    );
  }

  static show(target: Element, isIntersecting = true) {
    for (const observer of [...IntersectionObserverMock.active]) {
      if (!observer.targets.includes(target)) continue;
      observer.callback(
        [
          { target, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 },
        ] as never,
        observer as never,
      );
    }
  }
}

export function installLandingMocks() {
  reducedMotion.matches = true;
  IntersectionObserverMock.active = [];
  vi.stubGlobal("IntersectionObserver", IntersectionObserverMock);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches:
      query === "(prefers-reduced-motion: reduce)" && reducedMotion.matches,
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
}

// A canvas context that accepts every call and counts the frames and the dots copied to it.
export function fakeContext() {
  const calls = { drawImage: 0, clearRect: 0 };
  const context = new Proxy({} as Record<string, unknown>, {
    get(target, name: string) {
      if (name in target) return target[name];
      if (name === "measureText") return () => ({ width: 40 });
      if (name === "createImageData" || name === "getImageData") {
        return (...sizes: number[]) => {
          const [width, height] = sizes.slice(-2);
          return { data: new Uint8ClampedArray(width * height * 4) };
        };
      }
      return () => {
        if (name in calls) calls[name as keyof typeof calls] += 1;
      };
    },
  });
  return { context: context as unknown as CanvasRenderingContext2D, calls };
}

// The SVG measures and animations the component drawings rely on.
export function installSvgMocks() {
  Object.assign(SVGElement.prototype, {
    getTotalLength: () => 100,
    getPointAtLength: (at: number) => ({ x: at, y: 0 }),
    getBBox: () => ({ x: 0, y: 0, width: 80, height: 60 }),
  });
  Element.prototype.getAnimations = () => [];
  Element.prototype.animate = () => {
    const animation = { onfinish: null as (() => void) | null };
    queueMicrotask(() => animation.onfinish?.());
    return animation as unknown as Animation;
  };
}
