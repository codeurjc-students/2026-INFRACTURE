// The planet of the hero seen from closer: it dawns behind the name at the end of the page.
// Same grid, dot sizes and thermal colours as globe.ts. Decorative.

const CELL = 6;
const LEVELS = 6;
const COVER = [0, 0.14, 0.27, 0.42, 0.6, 0.8, 1];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
  (value) => value / 16 - 0.47,
);
// Coldest first.
const COLOURS = [
  "#1F3E7A",
  "#3F6FC4",
  "#7DB4FF",
  "#B20D8F",
  "#E01757",
  "#F9B73F",
];
const FRAME_MS = 80;

export function mountHorizon(
  canvas: HTMLCanvasElement,
  reduceMotion: boolean,
): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const ctx = context;
  let width = 0;
  let height = 0;
  let frame = 0;
  let drawnAt = 0;

  function draw(now: number) {
    const time = reduceMotion ? 0 : now / 1000;
    const radius = Math.max(width * 0.85, 520);
    const top = height - Math.min(370, Math.max(118, width * 0.185));
    const dots = COLOURS.map(() => new Path2D());
    const columns = Math.ceil(width / CELL);
    const rows = Math.ceil(height / CELL);

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const x = (column + 0.5) * CELL;
        const y = (row + 0.5) * CELL;
        const across = (x - width / 2) / radius;
        const altitude =
          (Math.hypot(x - width / 2, y - top - radius) - radius) / radius;
        // Thin bright air at the edge with a faint glow above it, and heat that sinks into the ground inside.
        const falloff =
          altitude > 0
            ? 0.75 * Math.exp(-altitude / 0.03) +
              0.25 * Math.exp(-altitude / 0.1)
            : Math.exp(altitude / 0.12);
        const drift =
          0.06 * Math.sin(across * 9 + time * 0.35) +
          0.04 * Math.sin(across * 23 - time * 0.5);
        // Without the last term the dither would still draw a dot everywhere.
        const heat = falloff * (1 - 1.35 * across * across + drift) - 0.012;
        const dither = BAYER[(row & 3) * 4 + (column & 3)];
        const level = Math.min(LEVELS, Math.round(heat * 6.5 + dither * 1.1));
        if (level <= 0) continue;
        const tone = Math.max(
          0,
          Math.min(
            COLOURS.length - 1,
            Math.floor(heat * 5.7 + dither * 1.2 - 0.1),
          ),
        );
        // The bright blues belong to the air. Below the edge it cools straight to dark, so the name stays clear.
        const dot = dots[altitude < 0 && tone < 3 ? 0 : tone];
        const size = CELL * 0.47 * Math.sqrt(COVER[level]);
        dot.moveTo(x + size, y);
        dot.arc(x, y, size, 0, Math.PI * 2);
      }
    }
    ctx.clearRect(0, 0, width, height);
    dots.forEach((dot, tone) => {
      ctx.fillStyle = COLOURS[tone];
      ctx.fill(dot);
    });
  }

  function tick(now: number) {
    if (now - drawnAt > FRAME_MS) {
      drawnAt = now;
      draw(now);
    }
    frame = requestAnimationFrame(tick);
  }

  function resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(performance.now());
  }

  resize();
  const resized = new ResizeObserver(resize);
  resized.observe(canvas);
  const seen = new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame);
    if (entry.isIntersecting) frame = requestAnimationFrame(tick);
  });
  if (!reduceMotion) seen.observe(canvas);

  return () => {
    resized.disconnect();
    seen.disconnect();
    cancelAnimationFrame(frame);
  };
}
