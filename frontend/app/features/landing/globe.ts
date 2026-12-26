import { CITIES, LAND, NODES, WATER, type Point } from "./globe-geography";

// The dotted globe of the hero. Requests travel between cities until one of them goes down: then heat spreads
// over the land around it, and cools once it is brought back.

type Vec3 = [number, number, number];
// Screen x and y, whether the point is in front of the globe, and its depth.
type Projected = [number, number, boolean, number];
type Project = (point: Vec3) => Projected;
type Cell = (x: number, y: number) => [number, number];
interface CityDot {
  idx: number;
  x: number;
  y: number;
  f: number;
  lab: boolean;
  name: string;
  down: boolean;
  hot: boolean;
}

export interface GlobeParts {
  hero: HTMLElement;
  canvas: HTMLCanvasElement;
  // The dots fade out behind the text and the app bar.
  copy: HTMLElement;
  header: HTMLElement;
  reduceMotion: boolean;
  // The city that is down, or null when every city answers.
  onFault: (city: string | null) => void;
}

const FIRST_CITY = "Frankfurt";
// How far the heat reaches, as an angle on the globe, and how long it takes to spread and to cool.
const HEAT_REACH = 0.56;
const SPREAD_MS = 3400;
const COOL_MS = 1500;
// Rows of PALETTE, from cold to white hot.
const HEAT = [24, 25, 26, 27, 15, 16, 28, 17, 11, 19];

export function mountGlobe({
  hero,
  canvas: cv,
  copy,
  header,
  reduceMotion: reduce,
  onFault,
}: GlobeParts): () => void {
  const context = cv.getContext("2d");
  if (!context) return () => {};
  const ctx = context;
  const listeners = new AbortController();

  const clamp = (x: number, a: number, b: number) =>
    Math.max(a, Math.min(b, x));
  const sstep = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const ease = (value: number) => {
    const x = clamp(value, 0, 1);
    return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  };
  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
    (v) => v / 16 - 0.47,
  );
  const LEVELS = 6,
    COVER = [0, 0.14, 0.27, 0.42, 0.6, 0.8, 1],
    CELL = 6;
  // H is the height of the hero. Below it the canvas goes on and the globe falls in columns.
  let W = 0,
    H = 0,
    fall = 0,
    fallRow = 0,
    dpr = 1,
    cs = CELL,
    cols = 0,
    rows = 0,
    ox = 0,
    oy = 0,
    horizon = 0;
  // Dot size and palette row of every cell.
  let lBuf = new Uint8Array(0),
    cBuf = new Uint8Array(0),
    fade = new Float32Array(0),
    edge = new Float32Array(0),
    ga = 1;
  const atlas = document.createElement("canvas");
  const styles = getComputedStyle(hero);
  const ink = styles.color;
  const inkMuted = "#a6a7b0";
  const labelFont = `500 11px ${styles.fontFamily}`;
  const put = (i: number, j: number, lv: number, c: number) => {
    if (i < 0 || j < 0 || i >= cols || j >= fallRow || lv <= 0) return;
    const k = j * cols + i;
    if (lv >= lBuf[k]) {
      lBuf[k] = Math.min(LEVELS, lv);
      cBuf[k] = c;
    }
  };
  const putF = (i: number, j: number, lv: number, c: number) => {
    if (i < 0 || j < 0 || i >= cols || j >= fallRow || lv <= 0) return;
    const k = j * cols + i;
    lBuf[k] = Math.min(LEVELS, Math.max(lv, c === cBuf[k] ? lBuf[k] : 0));
    cBuf[k] = c;
  };
  const fk = (i: number, j: number) =>
    i >= 0 && j >= 0 && i < cols && j < rows ? fade[j * cols + i] : 1;
  const PALETTE = [
    "#1B1D2E",
    "#9497AD",
    "#151C33",
    "#1E2A4E",
    "#33467A",
    "#2C3149",
    "#3B4262",
    "#50587C",
    "#A3ACCD",
    "#9A6A22",
    "#F9B73F",
    "#FFE7B0",
    "#1F3E7A",
    "#3F6FC4",
    "#7DB4FF",
    "#B20D8F",
    "#E01757",
    "#F9B73F",
    "#7DB4FF",
    "#FFFFFF",
    "#F9B73F",
    "#E4E7F5",
    "#F9B73F",
    "#7DB4FF",
    "#2B2552",
    "#402470",
    "#5A2C97",
    "#8A1C96",
    "#F4623A",
  ];
  function buildAtlas() {
    ga = Math.ceil(cs * dpr);
    atlas.width = ga * (LEVELS + 1);
    atlas.height = ga * PALETTE.length;
    const a = atlas.getContext("2d");
    if (!a) return;
    PALETTE.forEach((col, r) => {
      a.fillStyle = col;
      for (let l = 1; l <= LEVELS; l++) {
        const rr = ga * 0.47 * Math.sqrt(COVER[l]);
        a.beginPath();
        a.arc(l * ga + ga / 2, r * ga + ga / 2, rr, 0, Math.PI * 2);
        a.fill();
      }
    });
  }
  function buildFade() {
    fade = new Float32Array(cols * rows).fill(1);
    const hr = cv.getBoundingClientRect();
    const textRects = (el: Element) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return [...r.getClientRects()];
    };
    const lines = [...copy.querySelectorAll("h1 [data-line], p")].flatMap(
      textRects,
    );
    lines.push(
      ...[...copy.querySelectorAll(".ctas > *")].map((e) =>
        e.getBoundingClientRect(),
      ),
    );
    const box = lines.reduce(
      (b, r) => ({
        l: Math.min(b.l, r.left),
        t: Math.min(b.t, r.top),
        r: Math.max(b.r, r.right),
        b: Math.max(b.b, r.bottom),
      }),
      { l: 1e9, t: 1e9, r: -1e9, b: -1e9 },
    );
    const nav = [...header.querySelectorAll("a")]
      .map((e) => e.getBoundingClientRect())
      .filter((r) => r.width);
    horizon = Math.max(box.b - hr.top + 30, H * 0.36);
    const reach = clamp(W * 0.06, 40, 90);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const px = ox + (i + 0.5) * cs + hr.left,
          py = oy + (j + 0.5) * cs + hr.top;
        const dx = Math.max(box.l - px, 0, px - box.r),
          dy = Math.max(box.t - py, 0, py - box.b);
        let f = 0.1 + 0.9 * sstep(0, reach, Math.hypot(dx, dy));
        for (const r of nav) {
          const ex = Math.max(r.left - px, 0, px - r.right),
            ey = Math.max(r.top - py, 0, py - r.bottom);
          f = Math.min(f, 0.05 + 0.95 * sstep(0, 120, Math.hypot(ex, ey)));
        }
        fade[j * cols + i] = f;
      }
  }
  function layout() {
    const r = cv.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width;
    H = Math.min(r.height, hero.getBoundingClientRect().height);
    fall = r.height - H;
    cv.width = Math.max(1, Math.round(W * dpr));
    cv.height = Math.max(1, Math.round(r.height * dpr));
    cs = CELL;
    cols = Math.floor(W / cs);
    rows = Math.floor(r.height / cs);
    ox = (W - cols * cs) / 2;
    oy = (r.height - rows * cs) / 2;
    fallRow = Math.ceil((H - oy) / cs);
    edge = new Float32Array(cols);
    lBuf = new Uint8Array(cols * rows);
    cBuf = new Uint8Array(cols * rows);
    buildFade();
    buildAtlas();
  }
  let pointer: { x: number; y: number } | null = null;
  const ps = { x: 0, y: 0 };
  const RW = 720,
    RH = 360;
  const landR = new Uint8Array(RW * RH),
    lightR = new Float32Array(RW * RH),
    coastR = new Uint8Array(RW * RH);
  function fillPoly(poly: Point[], val: number) {
    for (let y = 0; y < RH; y++) {
      const lat = 90 - (y + 0.5) / 2,
        xs: number[] = [];
      for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
        const [x1, y1] = poly[a],
          [x2, y2] = poly[b];
        if (y1 > lat !== y2 > lat)
          xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const x0 = Math.max(0, Math.round((xs[k] + 180) * 2)),
          x1 = Math.min(RW - 1, Math.round((xs[k + 1] + 180) * 2));
        for (let x = x0; x <= x1; x++) landR[y * RW + x] = val;
      }
    }
  }
  function buildRasters() {
    Object.values(LAND).forEach((p) => fillPoly(p, 1));
    Object.values(WATER).forEach((p) => fillPoly(p, 0));
    for (const [, lat, lon, w] of CITIES) {
      const cy = (90 - lat) * 2,
        cx = (lon + 180) * 2;
      for (let y = Math.floor(cy - 7); y <= cy + 7; y++)
        for (let x = Math.floor(cx - 9); x <= cx + 9; x++) {
          if (y < 0 || y >= RH) continue;
          const xx = (x + RW) % RW;
          const d2 =
            ((x - cx) * Math.cos((lat * Math.PI) / 180)) ** 2 + (y - cy) ** 2;
          lightR[y * RW + xx] +=
            w * (0.9 * Math.exp(-d2 / 1.6) + 0.3 * Math.exp(-d2 / 9));
        }
    }
    for (let k = 0; k < RW * RH; k++)
      if (landR[k] && hash(k % RW, Math.floor(k / RW)) > 0.985)
        lightR[k] += 0.22 + hash(k, 3) * 0.25;
    for (let y = 1; y < RH - 1; y++)
      for (let x = 0; x < RW; x++) {
        const k = y * RW + x;
        if (!landR[k]) continue;
        if (
          !landR[y * RW + ((x + 1) % RW)] ||
          !landR[y * RW + ((x + RW - 1) % RW)] ||
          !landR[k + RW] ||
          !landR[k - RW]
        )
          coastR[k] = 1;
      }
  }
  const vec = (lat: number, lon: number): Vec3 => {
    const p = (lat * Math.PI) / 180,
      l = (lon * Math.PI) / 180;
    return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
  };
  let hover = -1,
    dots: CityDot[] = [],
    onFace: number[] = [];
  let target = NODES.findIndex((n) => n.name === FIRST_CITY),
    down = false,
    heat = 0,
    heatAt = 0;
  const origin = (): Vec3 =>
    vec(CITIES[NODES[target].k][1], CITIES[NODES[target].k][2]);
  const angle = (a: Vec3, b: Vec3) =>
    Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
  function setFault(next: boolean) {
    down = next;
    onFault(down ? NODES[target].name : null);
    if (reduce) heat = down ? 1 : 0;
    wake();
  }
  function draw(now: number) {
    const t = reduce ? 0 : now / 1000,
      mobile = W < 700;
    // The top of the globe is a horizon right under the headline.
    const top = horizon;
    const R = Math.max(mobile ? W * 1.1 : W * 0.62, (H - top) * 1.45);
    const cx = W * (mobile ? 0.5 : 0.53) + ps.x * 14,
      cy = top + R - ps.y * 8;
    const lon0 = 11 + 7 * Math.sin((t * Math.PI * 2) / 240) + ps.x * 8,
      lat0 = (mobile ? 8 : 1) + ps.y * 4;
    const l0 = (lon0 * Math.PI) / 180,
      p0 = (lat0 * Math.PI) / 180;
    const cl = Math.cos(l0),
      sl = Math.sin(l0),
      cp = Math.cos(p0),
      sp = Math.sin(p0);
    const toView = (w: Vec3): Vec3 => {
      const x = w[0] * cl - w[2] * sl,
        z = w[0] * sl + w[2] * cl;
      return [x, w[1] * cp - z * sp, w[1] * sp + z * cp];
    };
    let Lx = 0.42,
      Ly = 0.55,
      Lz = 0.72;
    const ln = Math.hypot(Lx, Ly, Lz);
    Lx /= ln;
    Ly /= ln;
    Lz /= ln;
    const from = origin(),
      reach = HEAT_REACH * heat,
      // Uneven edges, as heat never spreads in a perfect circle.
      warp = (x: number, y: number, z: number) =>
        0.09 * Math.sin(x * 9 + t * 0.22) * Math.cos(z * 8 - t * 0.17) +
        0.05 * Math.sin(y * 19 + x * 13 + t * 0.3) +
        0.03 * Math.cos(z * 31 - y * 17);
    const GR = 15,
      GW = 0.3;
    const air = toView(from)[0] * 0.9;
    // The columns grow as the visitor scrolls towards them.
    const grown = reduce ? 1 : 0.3 + 0.7 * sstep(0, 0.75, -heroTop / H);
    const drop = (i: number, j: number) => {
      const size =
        (0.16 + 0.34 * hash(i, 3.3) + 0.5 * Math.min(1, edge[i] * 1.5)) *
        // Every other column stops early, so the ground opens into separate lines.
        (i & 1 ? 0.3 + 0.2 * hash(i, 8.1) : 1) *
        (1 + 0.05 * Math.sin(t * 0.8 + i * 1.7));
      return ((j - fallRow) * cs) / (fall * size * grown);
    };
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i,
          bj = BAYER[(j & 3) * 4 + (i & 3)];
        const px = ox + (i + 0.5) * cs,
          py = oy + (j + 0.5) * cs;
        const dx = (px - cx) / R,
          dy = -(py - cy) / R,
          r2 = dx * dx + dy * dy;
        let b = 0,
          c = 0,
          lv = -1;
        const fallen = j < fallRow ? 0 : drop(i, j);
        if (fallen >= 1) continue;
        // The columns brighten little by little, so no line shows where they start.
        const lit = sstep(0, 0.35, fallen);
        if (r2 < 1) {
          const vz = Math.sqrt(1 - r2);
          const y1 = dy * cp + vz * sp,
            z1 = -dy * sp + vz * cp;
          const wx = dx * cl + z1 * sl,
            wz = -dx * sl + z1 * cl;
          const lat = (Math.asin(clamp(y1, -1, 1)) * 180) / Math.PI,
            lon = (Math.atan2(wx, wz) * 180) / Math.PI;
          const ri =
            clamp(Math.floor((90 - lat) * 2), 0, RH - 1) * RW +
            clamp(Math.floor((lon + 180) * 2), 0, RW - 1);
          const shade = 0.3 + 0.7 * clamp(dx * Lx + dy * Ly + vz * Lz, 0, 1);
          const body = 0.55 + 0.45 * Math.min(1, vz * 2.2);
          if (landR[ri]) {
            if (coastR[ri]) {
              b = (0.5 + 0.32 * shade) * Math.max(body, 0.88);
              c = 8;
            } else {
              b =
                (0.2 +
                  0.26 * shade +
                  hash(Math.floor(lon * 4), Math.floor(lat * 4)) * 0.08) *
                body;
              c = 5 + clamp(Math.floor(shade * 2.6 + bj * 0.9), 0, 2);
            }
            const li = lightR[ri];
            if (li > 0.2) {
              b = Math.max(
                b,
                (0.4 + 0.6 * Math.min(1, li)) * (0.6 + 0.4 * body),
              );
              c = li > 0.9 ? 11 : li > 0.45 ? 10 : 9;
            }
          } else {
            const gLat = Math.abs(lat / GR - Math.round(lat / GR)) * GR;
            const gLon =
              Math.abs(lon / GR - Math.round(lon / GR)) *
              GR *
              Math.cos((lat * Math.PI) / 180);
            if (Math.min(gLat, gLon) < GW * (1 + bj * 0.5)) {
              b = (0.3 + 0.16 * shade) * body;
              c = 4;
            } else {
              b = (0.08 + 0.12 * shade) * body;
              c = 2 + (shade + bj * 0.4 > 0.72 ? 1 : 0);
            }
          }
          if (vz < 0.16) {
            b = Math.max(b, 0.24 + 0.4 * (1 - vz / 0.16));
            c = 12 + (vz < 0.09 + bj * 0.05 ? 1 : 0);
          }
          const near = wx * from[0] + y1 * from[1] + wz * from[2];
          let warm = 0;
          if (fallen) warm = edge[i] * (1 + 0.25 * lit) * (1 - fallen * fallen);
          else if (reach > 0.01 && near > 0.6) {
            const h = 1 - Math.acos(Math.min(1, near)) / reach;
            warm = Math.max(0, h + warp(wx, y1, wz) * (1.15 - h));
          }
          if (j === fallRow - 1) edge[i] = warm;
          if (fallen) {
            b = Math.max(b, 0.3 * lit) * (1 - 0.5 * fallen);
          }
          if (warm > 0) {
            const step = clamp(
              Math.floor(Math.pow(warm, 0.82) * 9.4 + bj * 1.1),
              0,
              9,
            );
            const ground = landR[ri] ? (coastR[ri] ? 1 : 0.74) : 0.4;
            const solid = ground + (1.05 - 0.35 * fallen - ground) * lit;
            b = Math.max(b * 0.6, solid * (0.62 + 0.5 * Math.min(1, warm)));
            c = HEAT[step];
          }
        } else {
          const rr = Math.sqrt(r2),
            ra = rr - 1;
          // The air warms above the fault.
          const side = Math.abs(Math.atan2(dx - air, Math.max(0.01, dy)));
          const warm = heat * Math.exp(-((side / 0.42) ** 2));
          const glow =
            Math.exp(-ra / (0.008 + 0.034 * warm)) * (0.5 + 0.5 * warm);
          if (glow > 0.1) {
            b = 0.04 + glow * 0.72;
            c =
              warm * glow > 0.16
                ? HEAT[clamp(Math.floor(warm * glow * 6.2 + bj * 1.6), 0, 5)]
                : 12 + (glow > 0.4 + bj * 0.3 ? 1 : 0);
          } else if (hash(i * 1.7, j * 2.3) > 0.995) {
            b = 0.18 + hash(j, i) * 0.3;
            c = 1;
          } else if ((i & 1) === 0 && (j & 1) === 0) {
            lv = fade[k] > 0.6 ? 1 : 0;
            c = 0;
          }
        }
        if (lv < 0) lv = Math.round((b * LEVELS + bj * 1.1) * fade[k]);
        lBuf[k] = clamp(lv, 0, LEVELS);
        cBuf[k] = c;
      }
    const proj: Project = (w) => {
      const v = toView(w);
      return [
        cx + v[0] * R,
        cy - v[1] * R,
        v[2] > 0 || v[0] * v[0] + v[1] * v[1] > 1,
        v[2],
      ];
    };
    const cell: Cell = (x, y) => [
      Math.floor((x - ox) / cs),
      Math.floor((y - oy) / cs),
    ];
    const SLOTS = 11,
      PD = 7;
    if (!reduce)
      for (let s = 0; s < SLOTS; s++) {
        const tt = t + (s * PD) / SLOTS,
          cyc = Math.floor(tt / PD),
          ph = (tt % PD) / PD;
        const pool =
          onFace.length > 3 && hash(s, cyc * 5.7) > 0.12
            ? onFace
            : NODES.map((n, i) => i);
        const a =
          hash(cyc, s) < 0.4
            ? target
            : pool[Math.floor(hash(cyc * 3.1, s) * pool.length)];
        let b2 = pool[Math.floor(hash(s * 7.3, cyc * 1.9) * pool.length)];
        if (b2 === a) b2 = pool[(pool.indexOf(b2) + 2) % pool.length];
        if (b2 === a) continue;
        // Nothing reaches a city that is down, and it sends nothing.
        if (down && (a === target || b2 === target)) continue;
        arc(NODES[a].k, NODES[b2].k, ph, proj, cell, R, 18, 19);
      }
    const pts: CityDot[] = [];
    NODES.forEach((n, idx) => {
      const [x, y, vis, vz] = proj(vec(CITIES[n.k][1], CITIES[n.k][2]));
      if (!vis || vz < 0.04 || y > H) return;
      const [i, j] = cell(x, y),
        f = fk(i, j),
        face = clamp((vz - 0.02) / 0.1, 0, 1);
      const broken = down && idx === target,
        hot = idx === hover,
        c = 19;
      const big = Math.round((broken || hot ? 6 : 5) * f * face),
        arm = Math.round((broken || hot ? 4 : 3) * f * face);
      put(i, j, big, c);
      put(i - 1, j, arm, c);
      put(i + 1, j, arm, c);
      put(i, j - 1, arm, c);
      put(i, j + 1, arm, c);
      if (broken || hot) {
        put(i - 2, j, arm - 1, c);
        put(i + 2, j, arm - 1, c);
        put(i, j - 2, arm - 1, c);
        put(i, j + 2, arm - 1, c);
      }
      if (broken && !reduce)
        for (const lag of [0, 0.5])
          ring(from, (t * 0.28 + lag) % 1, proj, cell, 19, 0.012, 0.15);
      pts.push({
        idx,
        x,
        y,
        f: f * face,
        lab: n.lab === 1 || hot || broken,
        name: broken ? `${n.name} is down` : n.name,
        down: broken,
        hot,
      });
    });
    dots = pts;
    // The cities that feel the fault stop answering the others.
    onFace = pts
      .filter(
        (p) =>
          p.f > 0.4 &&
          angle(
            vec(CITIES[NODES[p.idx].k][1], CITIES[NODES[p.idx].k][2]),
            from,
          ) >
            reach * 0.7,
      )
      .map((p) => p.idx);
    return pts;
  }
  function ring(
    B: Vec3,
    age: number,
    proj: Project,
    cell: Cell,
    col: number,
    r0: number,
    r1: number,
  ) {
    const up = Math.abs(B[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const e1 = [
        up[1] * B[2] - up[2] * B[1],
        up[2] * B[0] - up[0] * B[2],
        up[0] * B[1] - up[1] * B[0],
      ],
      n1 = Math.hypot(...e1);
    const u = e1.map((v) => v / n1),
      w = [
        B[1] * u[2] - B[2] * u[1],
        B[2] * u[0] - B[0] * u[2],
        B[0] * u[1] - B[1] * u[0],
      ];
    const rr = r0 + age * (r1 - r0),
      lv0 = 4 - age * 3.4;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 20) {
      const p = [0, 1, 2].map(
        (i) => B[i] + (u[i] * Math.cos(a) + w[i] * Math.sin(a)) * rr,
      ) as Vec3;
      const [x, y, vis] = proj(p);
      if (!vis) continue;
      const [i, j] = cell(x, y);
      putF(i, j, Math.round(lv0 * fk(i, j)), col);
    }
  }
  function arc(
    from: number,
    to: number,
    ph: number,
    proj: Project,
    cell: Cell,
    R: number,
    cPath: number,
    cHead: number,
  ) {
    if (ph < 0 || ph >= 1) return;
    const A = vec(CITIES[from][1], CITIES[from][2]),
      B = vec(CITIES[to][1], CITIES[to][2]);
    const d = clamp(A[0] * B[0] + A[1] * B[1] + A[2] * B[2], -1, 1),
      Om = Math.acos(d),
      so = Math.sin(Om) || 1;
    const at = (s: number) => {
      const h = 1 + 0.3 * Om * Math.sin(Math.PI * s);
      return [0, 1, 2].map(
        (i) =>
          ((Math.sin((1 - s) * Om) * A[i] + Math.sin(s * Om) * B[i]) / so) * h,
      ) as Vec3;
    };
    const head = ease(ph / 0.5),
      tail = ph < 0.5 ? 0 : ease((ph - 0.5) / 0.32);
    const n = Math.max(8, Math.ceil((Om * R * 1.3) / (cs * 0.7)));
    for (let q = Math.floor(tail * n); q <= head * n; q++) {
      const s = q / n,
        [x, y, vis] = proj(at(s));
      if (!vis) continue;
      const [i, j] = cell(x, y),
        near = (head - s) * n;
      const lv = near < 1 ? 6 : near < 4 ? 5 : 4;
      putF(i, j, Math.round(lv * fk(i, j)), near < 4 ? cHead : cPath);
    }
    if (ph > 0.48 && ph < 0.95)
      ring(B, (ph - 0.48) / 0.47, proj, cell, 23, 0.004, 0.028);
  }
  function blit(pts: CityDot[]) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = labelFont;
    ctx.letterSpacing = "0.02em";
    const labs: { p: CityDot; x0: number; wTxt: number }[] = [];
    const order = [...pts].sort(
      (a, b) => Number(b.down || b.hot) - Number(a.down || a.hot),
    );
    for (const p of order) {
      if (!p.lab || p.f < 0.35 || p.x < 8 || p.x > W - 8) continue;
      const wTxt = ctx.measureText(p.name).width,
        left = p.x + 12 + wTxt > W - 12;
      const x0 = left ? p.x - 12 - wTxt : p.x + 12;
      if (
        labs.some(
          (o) =>
            x0 < o.x0 + o.wTxt + 8 &&
            o.x0 < x0 + wTxt + 8 &&
            Math.abs(o.p.y - p.y) < 16,
        )
      )
        continue;
      labs.push({ p, x0, wTxt });
      const i0 = Math.floor((x0 - 4 - ox) / cs),
        i1 = Math.ceil((x0 + wTxt + 4 - ox) / cs),
        j0 = Math.floor((p.y - 9 - oy) / cs),
        j1 = Math.ceil((p.y + 7 - oy) / cs);
      for (let j = Math.max(0, j0); j < Math.min(rows, j1); j++)
        for (let i = Math.max(0, i0); i < Math.min(cols, i1); i++)
          lBuf[j * cols + i] = 0;
    }
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i,
          l = lBuf[k];
        if (!l) continue;
        ctx.drawImage(
          atlas,
          l * ga,
          cBuf[k] * ga,
          ga,
          ga,
          Math.round((ox + (i + 0.5) * cs) * dpr - ga / 2),
          Math.round((oy + (j + 0.5) * cs) * dpr - ga / 2),
          ga,
          ga,
        );
      }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = labelFont;
    ctx.letterSpacing = "0.02em";
    ctx.textBaseline = "middle";
    for (const { p, x0 } of labs) {
      ctx.globalAlpha =
        clamp((p.f - 0.35) / 0.4, 0, 1) * (p.down || p.hot ? 1 : 0.85);
      ctx.fillStyle = p.down || p.hot ? ink : inkMuted;
      ctx.textAlign = "left";
      ctx.fillText(p.name, x0, p.y - 1);
    }
    ctx.globalAlpha = 1;
  }
  let raf = 0,
    last = 0,
    visible = true,
    heroTop = 0;
  function measureHeroTop() {
    heroTop = hero.getBoundingClientRect().top;
  }
  function frame(now: number) {
    raf = 0;
    if (document.hidden) return;
    if (!reduce && last && now - last < 36) {
      raf = requestAnimationFrame(frame);
      return;
    }
    const elapsed = last ? Math.min(80, now - last) : 0;
    last = now;
    if (!reduce && now > heatAt)
      heat = down
        ? Math.min(1, heat + (elapsed / SPREAD_MS) * (0.25 + 2 * (1 - heat)))
        : Math.max(0, heat - elapsed / COOL_MS);
    const tx = pointer ? pointer.x / W - 0.5 : 0,
      ty = pointer ? pointer.y / H - 0.5 : 0;
    ps.x += (tx - ps.x) * 0.05;
    ps.y += (ty - ps.y) * 0.05;
    if (visible && W) {
      lBuf.fill(0);
      cBuf.fill(0);
      const pts = draw(now);
      hover = -1;
      if (pointer) {
        let bd = 34;
        for (const p of pts) {
          const d = Math.hypot(p.x - pointer.x, p.y - pointer.y);
          if (d < bd && p.f > 0.35) {
            bd = d;
            hover = p.idx;
          }
        }
      }
      blit(pts);
      cv.classList.add("ready");
    }
    if (!reduce && visible && !document.hidden)
      raf = requestAnimationFrame(frame);
  }
  function wake() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(frame);
  }
  window.addEventListener("scroll", measureHeroTop, {
    ...listeners,
    passive: true,
  });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden && visible) {
        last = 0;
        wake();
      }
    },
    listeners,
  );
  hero.addEventListener(
    "pointermove",
    (e) => {
      const r = cv.getBoundingClientRect();
      pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
      wake();
    },
    listeners,
  );
  hero.addEventListener(
    "pointerleave",
    () => {
      pointer = null;
      wake();
    },
    listeners,
  );
  hero.addEventListener(
    "click",
    (e) => {
      const clicked = e.target as Element;
      if (clicked.closest("a, button, .hero-copy .inner > *")) return;
      const r = cv.getBoundingClientRect(),
        x = e.clientX - r.left,
        y = e.clientY - r.top;
      let best: CityDot | null = null,
        bd = 1e9;
      for (const p of dots) {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      if (!best) return;
      const { idx } = best as CityDot;
      if (down && idx === target) return setFault(false);
      if (idx !== target) heat = 0;
      target = idx;
      setFault(true);
    },
    listeners,
  );

  const resized = new ResizeObserver(() => {
    layout();
    measureHeroTop();
    wake();
  });
  resized.observe(cv);
  const seen = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) wake();
  });
  seen.observe(cv);
  // The headline slides in after the fonts load; measure the text again once it rests.
  let settled: ReturnType<typeof setTimeout> | undefined;
  void document.fonts.ready.then(() => {
    if (listeners.signal.aborted) return;
    settled = setTimeout(() => {
      buildFade();
      wake();
    }, 1300);
  });
  buildRasters();
  layout();
  measureHeroTop();
  // The first fault starts once the headline has arrived.
  heatAt = performance.now() + 900;
  setFault(true);

  return () => {
    listeners.abort();
    resized.disconnect();
    seen.disconnect();
    clearTimeout(settled);
    cancelAnimationFrame(raf);
  };
}
