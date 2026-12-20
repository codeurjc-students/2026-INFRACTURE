// Runs one animated component: its own clock, tweens and scripts that a fault can interrupt halfway.

const SVG = "http://www.w3.org/2000/svg";
const ABORT = Symbol("abort");

export const EASE = {
  inOut: (t: number) =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  in: (t: number) => t * t * t,
  linear: (t: number) => t,
};

export type MachineState = "healthy" | "degraded" | "failed" | "recovering";
type Script = (stage: MachineStage) => Promise<void>;

// What each component draws and how it works, breaks and comes back.
export interface Machine {
  // The drawn parts that go down with it.
  parts: string[];
  markup: string;
  loops: Script[];
  fail: Script;
  recover: Script;
  reset: (stage: MachineStage) => void;
  setup?: (stage: MachineStage) => void;
  frame?: (seconds: number) => void;
  // Returns true when the click broke one part instead of the whole component.
  click?: (stage: MachineStage, target: Element) => boolean;
  autoBreak?: (stage: MachineStage) => void;
}

interface TravelOptions {
  from?: number;
  to?: number;
  kind?: "" | "res" | "err" | "warn";
  ease?: (t: number) => number;
}

interface Wait {
  at: number;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

interface Tween extends Omit<Wait, "at"> {
  start: number;
  ms: number;
  step: (eased: number) => void;
  ease: (t: number) => number;
}

export function svgElement<K extends keyof SVGElementTagNameMap>(
  name: K,
  attributes: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  return element;
}

export class MachineStage {
  mode: "healthy" | "failed" | "recovering" = "healthy";
  visible = false;
  // When the whole drawing came into view, for the faults that start on their own.
  seenAt = 0;
  lastBreak = 0;
  private readonly effects = svgElement("g");
  private clock = 0;
  private waits: Wait[] = [];
  private tweens: Tween[] = [];
  private readonly temporary = new Set<Element>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    readonly card: HTMLElement,
    private readonly svg: SVGSVGElement,
    private readonly machine: Machine,
    private readonly onState: (state: MachineState) => void,
    private readonly reduceMotion: boolean,
  ) {
    svg.innerHTML = machine.markup;
    svg.append(this.effects);
    machine.setup?.(this);
    if (!reduceMotion) this.startLoops();
  }

  part(key: string) {
    return this.svg.querySelector(`[data-k="${key}"]`) as SVGGraphicsElement;
  }

  wait(ms: number) {
    return new Promise<void>((resolve, reject) =>
      this.waits.push({ at: this.clock + ms, resolve, reject }),
    );
  }

  tween(ms: number, step: (eased: number) => void, ease = EASE.inOut) {
    step(ease(0));
    return new Promise<void>((resolve, reject) =>
      this.tweens.push({ start: this.clock, ms, step, ease, resolve, reject }),
    );
  }

  run(script: Script) {
    script(this).catch((error) => {
      if (error !== ABORT) console.error(error);
    });
  }

  tick(seconds: number) {
    this.clock += seconds * 1000;
    const tweens = this.tweens;
    this.tweens = [];
    for (const tween of tweens) {
      const progress = Math.min(1, (this.clock - tween.start) / tween.ms);
      tween.step(tween.ease(progress));
      if (progress >= 1) tween.resolve();
      else this.tweens.push(tween);
    }
    const waits = this.waits;
    this.waits = [];
    for (const wait of waits) {
      if (this.clock >= wait.at) wait.resolve();
      else this.waits.push(wait);
    }
    this.machine.frame?.(seconds);
  }

  // Sends a packet along a wire, with a short lit stretch behind it like current through a cable.
  async travel(
    wire: string,
    ms: number,
    { from = 0, to = 1, kind = "", ease }: TravelOptions = {},
  ) {
    const path = this.part(wire) as SVGPathElement;
    const length = path.getTotalLength();
    const tail = Math.min(46, length * 0.45);
    const trail = this.effect("path", {
      d: path.getAttribute("d") ?? "",
      class: `trail ${kind}`,
    });
    trail.style.strokeDasharray = `${tail} ${length + tail * 2}`;
    const packet = this.effect("rect", {
      class: `pkt ${kind}`,
      x: -8,
      y: -3,
      width: 16,
      height: 6,
      rx: 3,
    });
    try {
      await this.tween(
        ms,
        (eased) => {
          const at = (from + (to - from) * eased) * length;
          const a = path.getPointAtLength(Math.max(0, at - 0.5));
          const b = path.getPointAtLength(Math.min(length, at + 0.5));
          const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
          packet.setAttribute(
            "transform",
            `translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2}) rotate(${angle})`,
          );
          trail.style.strokeDashoffset = String(to >= from ? tail - at : -at);
        },
        ease,
      );
    } finally {
      this.drop(packet);
      this.fadeAway(trail, [{ opacity: 1 }, { opacity: 0 }], 260);
    }
    const end = path.getPointAtLength(to * length);
    this.fadeAway(
      this.effect("circle", {
        cx: end.x,
        cy: end.y,
        r: 4,
        class: `ripple ${kind}`,
      }),
      [
        { transform: "scale(0.6)", opacity: 0.8 },
        { transform: "scale(2.6)", opacity: 0 },
      ],
      520,
    );
  }

  // Adds a class for a while. It uses page timers, so it settles even if the component breaks meanwhile.
  flash(keys: string[], className: string, ms: number, delay = 0) {
    const parts = keys.map((key) => this.part(key));
    this.later(delay, () => {
      parts.forEach((part) => part.classList.add(className));
      this.later(ms, () =>
        parts.forEach((part) => part.classList.remove(className)),
      );
    });
  }

  tag(text = "", kind = "") {
    const tag = this.part("tag");
    if (!text) {
      tag.classList.remove("show");
      return;
    }
    const [box, label] = tag.children;
    label.textContent = text;
    const narrow = window.matchMedia("(max-width: 640px)").matches;
    const width = text.length * (narrow ? 8.2 : 6.9) + 18;
    box.setAttribute("width", String(width));
    box.setAttribute("x", String(-width / 2));
    tag.setAttribute("class", `tag show ${kind}`);
  }

  metric(text: string) {
    if (this.mode === "healthy") this.tag(text, "idle");
  }

  setState(state: MachineState) {
    this.onState(state);
  }

  click(target: Element) {
    if (!this.machine.click?.(this, target)) this.fail();
  }

  autoBreak() {
    if (this.machine.autoBreak) this.machine.autoBreak(this);
    else this.fail();
  }

  fail() {
    if (this.mode !== "healthy") return;
    this.enter("failed");
    if (this.reduceMotion) {
      this.failWithoutMotion();
      return;
    }
    this.card.classList.add("is-hit");
    this.later(400, () => this.card.classList.remove("is-hit"));
    this.abort();
    this.shock();
    this.run(async () => {
      await this.machine.fail(this);
      this.enter("recovering");
      this.sweep();
      await this.machine.recover(this);
      this.machine.reset(this);
      this.enter("healthy");
      this.startLoops();
    });
  }

  destroy() {
    this.abort();
    this.timers.forEach(clearTimeout);
    this.svg.replaceChildren();
  }

  private enter(mode: MachineStage["mode"]) {
    this.mode = mode;
    this.setState(mode);
  }

  private failWithoutMotion() {
    const parts = this.machine.parts.map((key) => this.part(key));
    parts.forEach((part) => part.classList.add("is-down"));
    this.later(2400, () => {
      parts.forEach((part) => part.classList.replace("is-down", "is-boot"));
      this.enter("recovering");
    });
    this.later(3800, () => {
      parts.forEach((part) => part.classList.remove("is-boot"));
      this.enter("healthy");
    });
  }

  private startLoops() {
    this.machine.loops.forEach((loop) => this.run(loop));
  }

  private abort() {
    [...this.waits, ...this.tweens].forEach(({ reject }) => reject(ABORT));
    this.waits = [];
    this.tweens = [];
    this.temporary.forEach((element) => element.remove());
    this.temporary.clear();
  }

  private later(ms: number, run: () => void) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, ms);
    this.timers.add(timer);
  }

  private effect<K extends keyof SVGElementTagNameMap>(
    name: K,
    attributes: Record<string, string | number>,
  ) {
    const element = svgElement(name, attributes);
    this.effects.append(element);
    this.temporary.add(element);
    return element;
  }

  private drop(element: Element) {
    element.remove();
    this.temporary.delete(element);
  }

  private fadeAway(element: Element, keyframes: Keyframe[], duration: number) {
    element.animate(keyframes, {
      duration,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    }).onfinish = () => this.drop(element);
  }

  private bounds() {
    const boxes = this.machine.parts.flatMap((key) =>
      [...this.part(key).querySelectorAll<SVGGraphicsElement>(OUTLINE)].map(
        (shape) => shape.getBBox(),
      ),
    );
    const x = Math.min(...boxes.map((box) => box.x));
    const y = Math.min(...boxes.map((box) => box.y));
    return {
      x,
      y,
      width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
      height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
    };
  }

  // A ring that leaves the broken component.
  private shock() {
    const round = this.part(this.machine.parts[0]).classList.contains("cyl");
    this.fadeAway(
      this.effect("rect", {
        ...this.bounds(),
        rx: round ? 14 : 4,
        class: "shock",
      }),
      [
        { transform: "scale(1)", opacity: 0.9 },
        { transform: "scale(1.45)", opacity: 0 },
      ],
      700,
    );
  }

  // One band of light crosses the component while it boots, clipped to the outline of each part.
  private sweep() {
    const box = this.bounds();
    for (const key of this.machine.parts) {
      const part = this.part(key);
      const id = `sweep-${crypto.randomUUID()}`;
      const clip = svgElement("clipPath", { id });
      clip.append(
        ...[...part.querySelectorAll(OUTLINE)].map((shape) =>
          shape.cloneNode(),
        ),
      );
      const light = svgElement("rect", {
        class: "sweep",
        x: box.x - 40,
        y: box.y,
        width: 40,
        height: box.height,
      });
      const clipped = svgElement("g", { "clip-path": `url(#${id})` });
      clipped.append(light);
      const group = svgElement("g");
      group.append(clip, clipped);
      part.append(group);
      this.temporary.add(group);
      light.animate(
        [
          { transform: "translateX(0)" },
          { transform: `translateX(${box.width + 40}px)` },
        ],
        { duration: 900, easing: "cubic-bezier(0.65, 0, 0.35, 1)" },
      ).onfinish = () => this.drop(group);
    }
  }
}

const OUTLINE = ":scope > .face, :scope > .ctop";
const AUTO_BREAK_CHECK_MS = 400;

// Moves the stages on screen and, when nobody has clicked for a while, breaks one of them.
export function runStages(stages: MachineStage[]): () => void {
  let frame = 0;
  let last = 0;
  let lastClick = -Infinity;
  let lastAutomatic = -Infinity;
  let calmSince = performance.now();

  function tick(now: number) {
    const seconds = Math.min(0.05, (now - last) / 1000);
    last = now;
    const visible = stages.filter((stage) => stage.visible);
    visible.forEach((stage) => stage.tick(seconds));
    frame = visible.length > 0 ? requestAnimationFrame(tick) : 0;
  }

  const near = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const stage = stages.find(({ card }) => card === entry.target);
        if (stage) stage.visible = entry.isIntersecting;
      }
      if (!frame && stages.some((stage) => stage.visible)) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    },
    { rootMargin: "80px 0px" },
  );
  const inView = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const stage = stages.find(({ card }) => card === entry.target);
        if (!stage) continue;
        stage.seenAt =
          entry.intersectionRatio >= 0.6
            ? stage.seenAt || performance.now()
            : 0;
      }
    },
    { threshold: [0, 0.6, 1] },
  );
  const listeners = new AbortController();
  for (const stage of stages) {
    near.observe(stage.card);
    inView.observe(stage.card);
    stage.card.addEventListener(
      "click",
      () => {
        lastClick = performance.now();
      },
      listeners,
    );
  }

  const timer = setInterval(() => {
    const now = performance.now();
    if (stages.some((stage) => stage.card.dataset.state !== "healthy")) {
      calmSince = now;
      return;
    }
    const busy =
      now - lastClick < 12_000 ||
      now - lastAutomatic < 8_000 ||
      now - calmSince < 3_000;
    if (document.hidden || busy) return;
    const [stage] = stages
      .filter(({ seenAt }) => seenAt && now - seenAt > 2_200)
      .sort((a, b) => a.lastBreak - b.lastBreak);
    if (!stage) return;
    stage.lastBreak = now;
    lastAutomatic = now;
    stage.autoBreak();
  }, AUTO_BREAK_CHECK_MS);

  return () => {
    clearInterval(timer);
    cancelAnimationFrame(frame);
    near.disconnect();
    inView.disconnect();
    listeners.abort();
  };
}
