// The latency chart of the app at the size of the screen: columns of dots, cold at the bottom and hot at the
// top, tall at both sides and low in the middle, where the form is. Decorative.

const CELL = 12;
const DOT = CELL * 0.37;
const FRAME_MS = 80;
const PULSE_MS = 1100;
const HEAT_MS = 700;
// How far above its resting height a column goes as a pulse passes, in dots.
const PULSE_DOTS = 5;
const COLOURS = [
  "#1d1933",
  "#33285a",
  "#452a78",
  "#5a2c97",
  "#861d93",
  "#b20d8f",
  "#e01757",
  "#f2683f",
  "#f9b73f",
];
// The last two are for a failure.
const CALM_TONES = 6;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
  (value) => value / 16 - 0.47,
);

const noise = (seed: number) => {
  const value = Math.sin(seed * 127.1) * 43758.5453;
  return value - Math.floor(value);
};

export interface HeatValley {
  // Sends a wave from the form to both sides.
  pulse: () => void;
  setBroken: (broken: boolean) => void;
  unmount: () => void;
}

export function mountHeatValley(
  canvas: HTMLCanvasElement,
  // What has to stay readable: no column rises behind it.
  content: HTMLElement,
): HeatValley {
  const context = canvas.getContext("2d");
  if (!context) return { pulse() {}, setBroken() {}, unmount() {} };
  const ctx = context;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let width = 0;
  let height = 0;
  let halfContent = 0;
  let contentEnd = 0;
  let frame = 0;
  let drawnAt = 0;
  let pulses: number[] = [];
  let broken = false;
  let heat = 0;
  const startedAt = performance.now();

  function draw(now: number) {
    const time = still ? 0 : (now - startedAt) / 1000;
    const rise = still ? 1 : 1 - Math.pow(1 - Math.min(1, time / 1.1), 4);
    const rows = Math.ceil(height / CELL);
    const half = Math.ceil(width / 2 / CELL);
    const room = Math.max(2, (height - contentEnd) / CELL - 3);
    // Beside the content the columns are free, and under it they stop before touching it.
    const limit = (distance: number) => {
      const free = Math.min(
        1,
        Math.max(0, (distance - halfContent - 24) / 150),
      );
      return room + (rows - room) * free * free;
    };
    // On a phone nothing is free, so the whole chart fits below the form.
    const reach = Math.min(rows * 0.82, limit(width / 2));
    const dots = COLOURS.map(() => new Path2D());

    for (let column = -half; column < half; column += 1) {
      const x = width / 2 + (column + 0.5) * CELL;
      const distance = Math.abs(x - width / 2);
      const side = Math.min(1, distance / (width / 2));
      const wobble =
        (noise(column) - 0.5) * 0.16 +
        0.03 * Math.sin(column * 0.7 + time * 0.9) +
        0.02 * Math.sin(column * 1.9 - time * 1.3);
      let dotsHigh =
        reach *
        (0.1 +
          (0.8 + 0.14 * heat) * Math.pow(side, 1.7) +
          wobble * (0.25 + side)) *
        rise;
      for (const pulsedAt of pulses) {
        const front = ((now - pulsedAt) / PULSE_MS) * (width / 2 + 120);
        const gap = (distance - front) / 70;
        dotsHigh += PULSE_DOTS * (1 - side * 0.5) * Math.exp(-gap * gap);
      }
      const top = limit(distance) * (1 - 0.22 * noise(column * 3.7));
      dotsHigh = Math.max(1, Math.min(dotsHigh, top));

      for (let dot = 0; dot < dotsHigh; dot += 1) {
        const row = rows - 1 - dot;
        const dither = BAYER[(row & 3) * 4 + (column & 3)];
        const level = dot / (reach * 0.95);
        const tone = Math.round(
          level * (CALM_TONES + 2.4 * heat) + heat * 0.6 + dither,
        );
        const path =
          dots[Math.max(0, Math.min(CALM_TONES + Math.round(2 * heat), tone))];
        const y = height - (dot + 0.5) * CELL;
        path.moveTo(x + DOT, y);
        path.arc(x, y, DOT, 0, Math.PI * 2);
      }
    }
    ctx.clearRect(0, 0, width, height);
    dots.forEach((path, tone) => {
      ctx.fillStyle = COLOURS[tone];
      ctx.fill(path);
    });
  }

  function tick(now: number) {
    const target = Number(broken);
    const busy = pulses.length > 0 || heat !== target || now - startedAt < 1200;
    if (busy || now - drawnAt > FRAME_MS) {
      const step = Math.min(0.1, (now - drawnAt) / HEAT_MS);
      heat =
        target > heat ? Math.min(1, heat + step) : Math.max(0, heat - step);
      pulses = pulses.filter((pulsedAt) => now - pulsedAt < PULSE_MS);
      drawnAt = now;
      draw(now);
    }
    frame = requestAnimationFrame(tick);
  }

  function resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const origin = canvas.getBoundingClientRect();
    const box = content.getBoundingClientRect();
    width = origin.width;
    height = origin.height;
    halfContent = box.width / 2;
    contentEnd = box.bottom - origin.top;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(performance.now());
  }

  resize();
  const resized = new ResizeObserver(resize);
  resized.observe(canvas);
  resized.observe(content);
  if (!still) frame = requestAnimationFrame(tick);

  return {
    pulse() {
      if (!still) pulses = [...pulses.slice(-5), performance.now()];
    },
    setBroken(next) {
      broken = next;
      if (!still) return;
      heat = Number(next);
      draw(0);
    },
    unmount() {
      resized.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
