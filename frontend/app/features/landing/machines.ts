import {
  EASE,
  svgElement,
  type Machine,
  type MachineStage,
} from "./machine-stage";

// The six catalogue components drawn as small machines: what each one does at rest, how it breaks and how it
// comes back. All markup here is constant; nothing from a user reaches it.

interface ShapeOptions {
  // Depth of the box.
  d?: number;
  // Name the stage uses to find the part.
  k?: string;
  attrs?: string;
  // Soft light around the shape; false removes it.
  amb?: boolean;
  bands?: number[];
  inner?: string;
}

interface Card {
  g: SVGGElement;
  x: number;
  x0: number;
  row: number;
}

// An object in oblique projection: front face, depth to the right and down, light from the top left.
function box(x: number, y: number, w: number, h: number, o: ShapeOptions = {}) {
  const d = o.d ?? 14,
    k = o.k ? ` data-k="${o.k}"` : "",
    extra = o.attrs || "";
  return `<g class="obj"${k}${extra}>
    ${o.amb === false ? "" : `<ellipse class="amb" cx="${x + w / 2 + d / 2}" cy="${y + h + d * 0.6}" rx="${w * 0.85 + 20}" ry="${Math.max(14, h * 0.28)}"/>`}
    <path class="side" d="M${x} ${y}H${x + w}L${x + w + d} ${y + d}V${y + h + d}H${x + d}L${x} ${y + h}Z"/>
    <rect class="face" x="${x}" y="${y}" width="${w}" height="${h}" rx="2"/>
    <rect class="tint" x="${x}" y="${y}" width="${w}" height="${h}" rx="2"/>
    <path class="edge" d="M${x} ${y + h}V${y}H${x + w}"/>
    <path class="hi" d="M${x + 1.5} ${y + 1.5}H${x + w - 1.5}"/>
    <path class="fold" d="M${x + w} ${y}L${x + w + d} ${y + d}"/>
    ${o.inner || ""}
  </g>`;
}
const wire = (k: string, d: string, cls = "") =>
  `<path class="wire ${cls}" data-k="${k}" d="${d}"/>`;
const port = (x: number, y: number) =>
  `<circle class="port" cx="${x}" cy="${y}" r="3"/>`;
const led = (k: string, x: number, y: number) =>
  `<rect class="led" data-k="${k}" x="${x}" y="${y}" width="4" height="4" rx="1"/>`;
const lbl = (x: number, y: number, t: string) =>
  `<text class="lbl" x="${x}" y="${y}">${t}</text>`;
const tag = (x: number, y: number) =>
  `<g class="tag" data-k="tag" transform="translate(${x} ${y})"><rect x="-20" y="-10" width="40" height="20" rx="4"/><text x="0" y="0.5"></text></g>`;
const marks = (x: number, y: number) =>
  `<g class="mark ok" data-k="ok" transform="translate(${x} ${y})"><circle r="9"/><path d="m-4 0 3 3 5-6"/></g><g class="mark err" data-k="err" transform="translate(${x} ${y})"><circle r="9"/><path d="m-3.5-3.5 7 7m0-7-7 7"/></g>`;
const chev = (d: string) => `<path class="chev" d="${d}"/>`;
// A cylinder seen slightly from above: round body, lit top, bands where the platters meet.
function cyl(
  cx: number,
  y: number,
  rx: number,
  ry: number,
  h: number,
  o: ShapeOptions = {},
) {
  const k = o.k ? ` data-k="${o.k}"` : "",
    L = cx - rx,
    R = cx + rx,
    B = y + h;
  const body = `M${L} ${y}V${B}A${rx} ${ry} 0 0 0 ${R} ${B}V${y}Z`;
  const hull = `M${L} ${y}A${rx} ${ry} 0 0 1 ${R} ${y}V${B}A${rx} ${ry} 0 0 1 ${L} ${B}Z`;
  const arc = (yy: number) => `M${L} ${yy}A${rx} ${ry} 0 0 0 ${R} ${yy}`;
  const sx = cx - rx * 0.45,
    sb = B + ry * Math.sqrt(1 - 0.45 * 0.45);
  return `<g class="obj cyl"${k}${o.attrs || ""}>
    ${o.amb === false ? "" : `<ellipse class="amb" cx="${cx + 4}" cy="${B + ry + 6}" rx="${rx * 1.5 + 18}" ry="${Math.max(12, ry * 1.8)}"/>`}
    <path class="face cbody" d="${body}"/>
    <path class="spec" d="M${sx} ${y + ry}V${sb - 3}"/>
    ${(o.bands || []).map((b) => `<path class="band" d="${arc(y + b)}"/><path class="band-hi" d="${arc(y + b + 1.4)}"/>`).join("")}
    <path class="rim" d="${arc(B)}"/>
    <ellipse class="ctop" cx="${cx}" cy="${y}" rx="${rx}" ry="${ry}"/>
    <path class="tint" d="${hull}"/>
    <ellipse class="edge" cx="${cx}" cy="${y}" rx="${rx}" ry="${ry}"/>
    ${o.inner || ""}
  </g>`;
}
// A line drawn on the round surface of a cylinder, at height yc.
const surf = (
  cx: number,
  rx: number,
  ry: number,
  yc: number,
  x0: number,
  x1: number,
) =>
  Array.from({ length: 9 }, (_, i) => {
    const x = x0 + ((x1 - x0) * i) / 8;
    return `${i ? "L" : "M"}${x.toFixed(1)} ${(yc + ry * Math.sqrt(Math.max(0, 1 - ((x - cx) / rx) ** 2))).toFixed(1)}`;
  }).join("");
// A browser window: tab bar, a heading, two lines of text and the pointer.
const browser = (
  x: number,
  y: number,
  w: number,
  h: number,
  s = 1,
) => `<path class="fine" d="M${x} ${y + 10 * s}H${x + w}"/>${[0, 1, 2].map((i) => `<circle class="dotc" cx="${x + 7 * s + i * 5 * s}" cy="${y + 5 * s}" r="${1.5 * s}"/>`).join("")}
  <path class="txt" d="M${x + 9 * s} ${y + 20 * s}H${x + w * 0.58}M${x + 9 * s} ${y + 28 * s}H${x + w * 0.46}M${x + 9 * s} ${y + 35 * s}H${x + w * 0.52}"/>
  <path class="cursor" d="M${x + w * 0.64} ${y + h * 0.5}v${12 * s}l${3 * s} ${-2.8 * s} ${2.3 * s} ${4.8 * s} ${2.2 * s} ${-1} ${-2.3 * s} ${-4.7 * s}h${4.3 * s}z"/>`;
// A small service: two rack units, each with a vent and a light.
const svc = (cx: number, cy: number) =>
  [-12, 2]
    .map(
      (dy) =>
        `<rect class="unit" x="${cx - 16}" y="${cy + dy}" width="32" height="10" rx="1.5"/><path class="vent" d="M${cx - 11} ${cy + dy + 5}H${cx}"/><rect class="unit-led" x="${cx + 8}" y="${cy + dy + 3.5}" width="3" height="3" rx="0.8"/>`,
    )
    .join("");

/* HTTP Service: a request crosses to the service, the service asks what it depends on, the answer comes back. */
const http = (): Machine => ({
  parts: ["srv"],
  markup: `
    ${box(36, 95, 76, 58, { d: 8, k: "client", inner: browser(36, 95, 76, 58) })}
    ${box(222, 60, 88, 128, {
      k: "srv",
      inner: [0, 1, 2]
        .map((i) => {
          const y = 72 + i * 38;
          return `<rect class="bay" data-k="bay${i}" x="232" y="${y}" width="68" height="28" rx="1"/><rect class="bay-hot" data-k="hot${i}" x="232" y="${y}" width="68" height="28" rx="1"/>
        <path class="vent" d="M242 ${y + 10}H266M242 ${y + 17}H258"/>${led(`led${i}`, 286, y + 10)}`;
        })
        .join(""),
    })}
    ${cyl(445, 104, 26, 7, 40, { k: "dep", bands: [11, 24], inner: led("ledd", 455, 124) })}
    ${wire("w-req", "M112 112H222")}${wire("w-res", "M222 136H112")}${wire("w-call", "M310 112H419")}${wire("w-back", "M419 136H310")}
    ${port(112, 112)}${port(222, 112)}${port(112, 136)}${port(222, 136)}${port(310, 112)}${port(419, 112)}${port(310, 136)}${port(419, 136)}
    ${chev("m163 108 4 4-4 4")}${chev("m171 132-4 4 4 4")}${chev("m358 108 4 4-4 4")}${chev("m364 132-4 4 4 4")}
    ${lbl(78, 238, "client")}${lbl(270, 238, "api")}${lbl(447, 238, "orders")}
    ${marks(74, 75)}${tag(266, 40)}`,
  loops: [
    async (s) => {
      for (;;) {
        await s.travel("w-req", 760);
        [0, 1, 2].forEach((i) =>
          s.flash([`hot${i}`, `led${i}`], "on", 260, 90 * i),
        );
        await s.wait(260);
        await s.travel("w-call", 480);
        s.flash(["ledd"], "on", 300);
        await s.wait(160);
        await s.travel("w-back", 480, { kind: "res" });
        await s.travel("w-res", 760, { kind: "res" });
        s.flash(["ok"], "show", 700);
        s.metric(`p99 ${38 + ((Math.random() * 14) | 0)} ms`);
        await s.wait(700);
      }
    },
  ],
  async fail(s) {
    s.part("srv").classList.add("is-down");
    for (let i = 2; i >= 0; i--) {
      s.part(`bay${i}`).classList.add("off");
      s.part(`led${i}`).classList.add("err");
      await s.wait(130);
    }
    s.tag("503", "err");
    for (let n = 0; n < 2; n++) {
      await s.travel("w-req", 560, { to: 0.9, ease: EASE.in });
      await s.travel("w-req", 520, {
        from: 0.9,
        to: 0,
        kind: "err",
        ease: EASE.out,
      });
      s.flash(["err"], "show", 520);
      await s.wait(160);
    }
  },
  async recover(s) {
    const srv = s.part("srv");
    srv.classList.remove("is-down");
    srv.classList.add("is-boot");
    s.tag("booting", "rec");
    for (let i = 0; i < 3; i++) {
      s.part(`bay${i}`).classList.remove("off");
      const l = s.part(`led${i}`);
      l.classList.remove("err");
      l.classList.add("rec");
      await s.wait(260);
    }
    await s.wait(500);
  },
  reset(s) {
    s.part("srv").classList.remove("is-down", "is-boot");
    [0, 1, 2].forEach((i) => {
      s.part(`bay${i}`).classList.remove("off");
      s.part(`led${i}`).classList.remove("err", "rec");
    });
    s.tag();
  },
});

/* Worker: jobs ride a conveyor into the worker, a ring fills while it works, the result lands on the tray. */
const worker = (): Machine => {
  let cards: Card[] = [];
  let done = 128;
  function placeCard(card: Card, x: number, row: number) {
    card.x = x;
    card.row = row;
    card.g.setAttribute("transform", `translate(${x} ${109 - row * 38})`);
  }
  function addCard(s: MachineStage, x: number, row: number, fade = false) {
    const g = svgElement("g");
    g.innerHTML = box(0, 0, 20, 30, {
      d: 6,
      amb: false,
      inner: '<path class="fine" d="M5 8H15M5 13H12"/>',
    });
    s.part("queue").append(g);
    const card = { g, x, x0: x, row };
    placeCard(card, x, row);
    cards.push(card);
    if (fade)
      g.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 300,
        easing: "ease-out",
      });
    return card;
  }
  function refill(s: MachineStage) {
    for (let i = 0; i < 4; i++) addCard(s, 180 - i * 30, 0);
  }
  return {
    parts: ["cpu"],
    markup: `
    <path class="rail" d="M20 145H214"/>
    <g data-k="queue"></g>
    ${box(220, 76, 96, 96, {
      k: "cpu",
      inner: `
      ${[236, 252, 268, 284, 300].map((x) => `<path class="pin" d="M${x} 76V66"/>`).join("")}
      ${[92, 108, 124, 140, 156].map((y) => `<path class="pin" d="M220 ${y}H210"/>`).join("")}
      <rect class="die" x="242" y="98" width="52" height="52" rx="3"/>
      <circle class="ring-track" cx="268" cy="124" r="15"/>
      <circle class="ring" data-k="ring" cx="268" cy="124" r="15" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
      ${led("led", 302, 84)}`,
    })}
    ${wire("w-out", "M316 124H404")}${port(316, 124)}${port(404, 124)}${chev("m357 120 4 4-4 4")}
    ${box(404, 109, 84, 30, { d: 8, k: "tray", inner: `<text class="count" data-k="done" x="446" y="128">128</text>` })}
    <g data-k="stack"></g>
    ${lbl(117, 238, "queue")}${lbl(268, 238, "worker")}${lbl(446, 238, "results")}
    ${tag(117, 50)}`,
    setup: refill,
    loops: [
      async (s) => {
        for (;;) {
          // The conveyor advances one place; the first job slides into the worker.
          const first = cards[0];
          await s.tween(560, (e) => {
            cards.forEach((c, i) =>
              placeCard(c, c.x0 + (i === 0 ? 64 * e : 30 * e), c.row),
            );
            first.g.style.opacity = String(1 - Math.max(0, e - 0.55) / 0.45);
          });
          first.g.remove();
          cards.shift();
          cards.forEach((c) => {
            c.x0 = c.x;
          });
          addCard(
            s,
            cards.length ? cards[cards.length - 1].x0 - 30 : 180,
            0,
            true,
          );
          const ring = s.part("ring");
          s.part("led").classList.add("on");
          await s.tween(
            900,
            (e) =>
              ring.setAttribute("stroke-dashoffset", String(100 - 100 * e)),
            EASE.inOut,
          );
          s.part("led").classList.remove("on");
          ring.setAttribute("stroke-dashoffset", "100");
          await s.travel("w-out", 440);
          done += 1;
          s.part("done").textContent = String(done);
          s.flash(["tray"], "is-lit", 300);
          s.metric(
            `${cards.length} queued · ${11 + ((Math.random() * 3) | 0)} jobs/s`,
          );
        }
      },
    ],
    async fail(s) {
      s.part("cpu").classList.add("is-down");
      s.part("ring").classList.add("err");
      s.part("led").classList.add("err");
      s.part("ring").setAttribute("stroke-dashoffset", "62");
      // Jobs keep arriving and pile up against the stopped worker.
      const slot = (i: number) => [184 - (i % 6) * 28, i < 6 ? 0 : 1];
      const from = cards.map((c) => c.x);
      await s.tween(260, (e) =>
        cards.forEach((c, i) =>
          placeCard(c, from[i] + (slot(i)[0] - from[i]) * e, 0),
        ),
      );
      for (let n = 0; n < 8; n++) {
        const [x, row] = slot(cards.length);
        const c = addCard(s, 10, row, true);
        await s.tween(230, (e) =>
          placeCard(c, 10 + (x - 10) * EASE.out(e), row),
        );
        s.tag(`+${(n + 1) * 4} backlog`, "err");
        await s.wait(40);
      }
      await s.wait(500);
    },
    async recover(s) {
      const cpu = s.part("cpu");
      cpu.classList.remove("is-down");
      cpu.classList.add("is-boot");
      s.part("ring").classList.replace("err", "rec");
      s.part("led").classList.replace("err", "rec");
      s.tag("draining", "rec");
      while (cards.length > 4) {
        const c = cards[0],
          x0 = c.x;
        cards.shift();
        await s.tween(150, (e) => {
          placeCard(c, x0 + (244 - x0) * e, c.row);
          c.g.style.opacity = String(1 - e);
          s.part("ring").setAttribute(
            "stroke-dashoffset",
            String(100 - 100 * e),
          );
        });
        c.g.remove();
        done += 1;
        s.part("done").textContent = String(done);
      }
      await s.wait(300);
    },
    reset(s) {
      s.part("cpu").classList.remove("is-down", "is-boot");
      s.part("ring").classList.remove("err", "rec");
      s.part("led").classList.remove("err", "rec", "on");
      s.part("ring").setAttribute("stroke-dashoffset", "100");
      s.tag();
      cards.forEach((c) => c.g.remove());
      cards = [];
      refill(s);
    },
  };
};

/* PostgreSQL: a query scans the stacked storage, and a worker writes its results. Break it and the layers come apart. */
const pg = (): Machine => {
  const drift = [
    [-10, -14],
    [6, 2],
    [16, 14],
  ];
  return {
    parts: ["slab0", "slab1", "slab2"],
    markup: `
    ${box(30, 99, 70, 50, { d: 8, k: "api", inner: svc(65, 124) })}
    <g data-k="db" class="obj-group">
      <ellipse class="amb" cx="264" cy="194" rx="108" ry="20"/>
      ${[2, 1, 0]
        .map((i) => {
          const y = 73 + i * 36;
          return cyl(258, y, 58, 12, 30, {
            k: `slab${i}`,
            amb: false,
            inner: `
        <g class="rows" data-k="rows${i}">${[0, 1, 2].map((r) => `<path class="row" data-k="row${i}${r}" d="${surf(258, 58, 12, y + 7 + r * 5, 214, 238 + (((i * 3 + r) * 17) % 40))}"/>`).join("")}</g>
        ${led(`led${i}`, 294, y + 18)}`,
          });
        })
        .join("")}
    </g>
    ${box(422, 100, 50, 48, { d: 8, k: "writer", inner: `<rect class="glyph" x="437" y="114" width="20" height="20" rx="2"/><path class="glyph" d="M442 114v-4m10 4v-4m-10 28v-4m10 4v-4M437 119h-4m4 10h-4m28-10h-4m4 10h-4"/>` })}
    ${wire("w-q", "M100 124H200")}${port(100, 124)}${port(200, 124)}
    ${wire("w-write", "M422 124H316", "dash")}${port(316, 124)}${port(422, 124)}
    ${lbl(66, 238, "api")}${lbl(260, 238, "postgres")}${lbl(447, 238, "worker")}
    ${tag(260, 32)}`,
    loops: [
      async (s) => {
        let n = 0;
        for (;;) {
          await s.travel("w-q", 620);
          for (let i = 0; i < 3; i++) {
            s.flash([`row${i}${n % 3}`, `led${i}`], "on", 260);
            await s.wait(110);
          }
          await s.travel("w-q", 620, { from: 1, to: 0, kind: "res" });
          s.metric(`query ${2 + ((Math.random() * 4) | 0)} ms`);
          if (n % 2 === 0) {
            s.flash(["writer"], "is-lit", 360);
            await s.travel("w-write", 900, { ease: EASE.linear });
            s.flash(["row00", "row01", "row02"], "on", 420);
          }
          n++;
          await s.wait(380);
        }
      },
    ],
    async fail(s) {
      s.tag("connection refused", "err");
      [0, 1, 2].forEach((i) => {
        s.part(`slab${i}`).classList.add("is-down");
        s.part(`rows${i}`).classList.add("off");
        s.part(`led${i}`).classList.add("err");
      });
      await s.tween(
        620,
        (e) =>
          [0, 1, 2].forEach((i) =>
            s
              .part(`slab${i}`)
              .setAttribute(
                "transform",
                `translate(${drift[i][0] * e} ${drift[i][1] * e})`,
              ),
          ),
        EASE.out,
      );
      for (let n = 0; n < 2; n++) {
        await s.travel("w-q", 520, { to: 0.88, ease: EASE.in });
        await s.travel("w-q", 480, {
          from: 0.88,
          to: 0,
          kind: "err",
          ease: EASE.out,
        });
        await s.wait(120);
      }
    },
    async recover(s) {
      s.tag("restoring rows", "rec");
      [0, 1, 2].forEach((i) => {
        const sl = s.part(`slab${i}`);
        sl.classList.remove("is-down");
        sl.classList.add("is-boot");
        s.part(`led${i}`).classList.replace("err", "rec");
      });
      await s.tween(
        560,
        (e) =>
          [0, 1, 2].forEach((i) =>
            s
              .part(`slab${i}`)
              .setAttribute(
                "transform",
                `translate(${drift[i][0] * (1 - e)} ${drift[i][1] * (1 - e)})`,
              ),
          ),
        EASE.inOut,
      );
      for (let i = 2; i >= 0; i--) {
        s.part(`rows${i}`).classList.remove("off");
        await s.wait(220);
      }
      await s.wait(300);
    },
    reset(s) {
      [0, 1, 2].forEach((i) => {
        const sl = s.part(`slab${i}`);
        sl.classList.remove("is-down", "is-boot");
        sl.removeAttribute("transform");
        s.part(`rows${i}`).classList.remove("off");
        s.part(`led${i}`).classList.remove("err", "rec");
      });
      s.tag();
    },
  };
};

/* Redis: hot keys answer in a blink. Lose them and every read takes the long way to the database. */
const redis = (): Machine => ({
  parts: ["cache"],
  markup: `
    ${box(28, 100, 64, 48, { d: 8, k: "api", inner: svc(60, 124) })}
    ${box(174, 68, 170, 112, { k: "cache", inner: Array.from({ length: 12 }, (_, n) => `<rect class="key" data-k="key${n}" x="${188 + (n % 4) * 38}" y="${83 + Math.floor(n / 4) * 30}" width="30" height="22" rx="2"/>`).join("") })}
    ${cyl(457, 102, 30, 8, 44, { k: "db", bands: [12, 26], inner: led("ledd", 468, 125) })}
    ${wire("w-hit", "M92 117H174")}${wire("w-ret", "M174 131H92")}${port(92, 117)}${port(174, 117)}${port(92, 131)}${port(174, 131)}
    ${wire("w-miss", "M344 124H427", "dash")}${port(344, 124)}${port(427, 124)}
    ${wire("w-bypass", "M60 100V34H457V94", "dash bypass")}
    ${lbl(60, 238, "api")}${lbl(265, 238, "cache")}${lbl(457, 238, "database")}
    ${tag(265, 52)}`,
  loops: [
    async (s) => {
      let n = 0;
      for (;;) {
        await s.travel("w-hit", 300, { ease: EASE.out });
        const k = (Math.random() * 12) | 0;
        if (n % 5 === 4) {
          s.flash([`key${k}`], "miss", 900);
          await s.travel("w-miss", 520);
          s.flash(["ledd"], "on", 260);
          await s.travel("w-miss", 520, { from: 1, to: 0, kind: "res" });
        } else {
          s.flash([`key${k}`], "hit", 240);
          await s.wait(60);
        }
        await s.travel("w-ret", 300, { kind: "res", ease: EASE.out });
        if (n % 3 === 0)
          s.metric(`hit rate ${96 + ((Math.random() * 4) | 0)}%`);
        n++;
        await s.wait(120);
      }
    },
  ],
  async fail(s) {
    s.part("cache").classList.add("is-down");
    const keys = Array.from({ length: 12 }, (_, n) => s.part(`key${n}`)).sort(
      () => Math.random() - 0.5,
    );
    keys.forEach((k, i) =>
      k.animate(
        [
          { opacity: 1, transform: "translateY(0)" },
          { opacity: 0, transform: "translateY(-16px)" },
        ],
        {
          duration: 420,
          delay: i * 35,
          easing: "cubic-bezier(0.55, 0.055, 0.675, 0.19)",
          fill: "forwards",
        },
      ),
    );
    s.tag("hit rate 0%", "err");
    await s.wait(500);
    s.part("w-bypass").classList.add("show");
    s.part("db").classList.add("is-warn");
    s.part("ledd").classList.add("warn");
    await s.travel("w-bypass", 1300, { kind: "warn", ease: EASE.linear });
    await s.wait(160);
    await s.travel("w-bypass", 1300, {
      from: 1,
      to: 0,
      kind: "warn",
      ease: EASE.linear,
    });
  },
  async recover(s) {
    const cache = s.part("cache");
    cache.classList.remove("is-down");
    cache.classList.add("is-boot");
    s.tag("warming up", "rec");
    for (let n = 0; n < 12; n++) {
      const k = s.part(`key${n}`);
      k.getAnimations().forEach((a) => a.cancel());
      k.classList.add("cold");
      k.animate(
        [
          { opacity: 0, transform: "scale(0.6)" },
          { opacity: 0.4, transform: "none" },
        ],
        { duration: 260, easing: "ease-out" },
      );
      await s.wait(60);
    }
    s.part("w-bypass").classList.remove("show");
    s.part("db").classList.remove("is-warn");
    s.part("ledd").classList.remove("warn");
    for (let n = 0; n < 12; n++) {
      s.part(`key${n}`).classList.remove("cold");
      await s.wait(40);
    }
    await s.wait(200);
  },
  reset(s) {
    s.part("cache").classList.remove("is-down", "is-boot");
    s.part("w-bypass").classList.remove("show");
    s.part("db").classList.remove("is-warn");
    s.part("ledd").classList.remove("warn");
    s.tag();
    for (let n = 0; n < 12; n++) {
      const k = s.part(`key${n}`);
      k.getAnimations().forEach((a) => a.cancel());
      k.classList.remove("cold", "hit", "miss");
    }
  },
});

/* RabbitMQ: messages wait in one queue and leave in order. Break the broker and the queue freezes. */
const rabbit = (): Machine => {
  const messages: { g: SVGGElement; x: number }[] = [];
  let speed = 70;
  function addMessage(s: MachineStage) {
    const g = svgElement("g", { transform: "translate(152 115)" });
    g.innerHTML =
      '<rect class="env" width="22" height="18" rx="2"/><path class="flap" d="M2 3l9 7 9-7"/>';
    s.part("msgs").append(g);
    messages.push({ g, x: 152 });
    g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240 });
  }
  return {
    parts: ["tube"],
    markup: `
    ${box(24, 100, 60, 48, { d: 8, k: "prod", inner: `<rect class="glyph" x="47" y="117" width="22" height="15" rx="2"/><path class="glyph" d="m48 119 10 7 10-7M35 121h7M38 128h5"/>` })}
    ${box(140, 96, 244, 56, { k: "tube", inner: `<rect class="well" x="150" y="110" width="224" height="28" rx="3"/><g data-k="msgs"></g>` })}
    ${box(438, 100, 58, 48, { d: 8, k: "cons", inner: `<path class="glyph" d="M467 110v10m-4-4 4 4 4-4M454 125h6l2 3.5h10l2-3.5h6v8.5a1.5 1.5 0 0 1-1.5 1.5h-23a1.5 1.5 0 0 1-1.5-1.5z"/>${led("ledc", 484, 108)}` })}
    ${wire("w-in", "M84 124H140")}${wire("w-out", "M384 124H438")}${port(84, 124)}${port(140, 124)}${port(384, 124)}${port(438, 124)}
    ${lbl(58, 238, "producer")}${lbl(269, 238, "orders queue")}${lbl(471, 238, "consumer")}
    ${tag(269, 78)}`,
    frame(dt) {
      // Messages move at the queue's speed but never overlap the one ahead.
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i],
          ahead = messages[i - 1],
          limit = ahead ? ahead.x - 30 : 352;
        m.x = Math.min(limit, m.x + speed * dt);
        m.g.setAttribute("transform", `translate(${m.x} 115)`);
      }
    },
    loops: [
      async (s) => {
        for (;;) {
          await s.travel("w-in", 420, { ease: EASE.out });
          if (
            messages.length < 7 &&
            (!messages.length || messages[messages.length - 1].x > 182)
          )
            addMessage(s);
          await s.wait(900);
        }
      },
      async (s) => {
        for (;;) {
          await s.wait(40);
          const m = messages[0];
          if (m && m.x >= 351) {
            messages.shift();
            await s.tween(200, (e) => {
              m.g.style.opacity = String(1 - e);
            });
            m.g.remove();
            await s.travel("w-out", 380, { ease: EASE.out });
            s.flash(["ledc"], "on", 260);
            s.metric(`depth ${messages.length}`);
            await s.wait(700);
          }
        }
      },
    ],
    async fail(s) {
      speed = 0;
      s.part("tube").classList.add("is-down");
      s.part("msgs").classList.add("frozen");
      s.tag("connection refused", "err");
      for (let n = 0; n < 3; n++) {
        await s.travel("w-in", 380, { to: 0.86, ease: EASE.in });
        await s.travel("w-in", 360, {
          from: 0.86,
          to: 0,
          kind: "err",
          ease: EASE.out,
        });
        await s.wait(180);
      }
    },
    async recover(s) {
      const t = s.part("tube");
      t.classList.remove("is-down");
      t.classList.add("is-boot");
      s.part("msgs").classList.remove("frozen");
      s.part("msgs").classList.add("thaw");
      s.tag("draining", "rec");
      speed = 420;
      while (messages.length) {
        const m = messages[0];
        if (m.x >= 351) {
          messages.shift();
          m.g.remove();
          s.flash(["ledc"], "on", 120);
        }
        await s.wait(30);
      }
      await s.wait(200);
    },
    reset(s) {
      speed = 70;
      const t = s.part("tube");
      t.classList.remove("is-down", "is-boot");
      s.part("msgs").classList.remove("frozen", "thaw");
      s.tag();
    },
  };
};

/* Load balancer: requests take turns across three replicas. Click a replica to fail only that one. */
const lb = (): Machine => {
  let down = [false, false, false];
  let turn = 0;
  let automatic = 0;
  const healthy = () =>
    `${down.filter((isDown) => !isDown).length} of 3 healthy`;
  function failReplica(s: MachineStage, i: number) {
    if (down[i]) return;
    const replica = s.part(`rep${i}`),
      led = s.part(`led${i}`),
      route = s.part(`w-r${i}`);
    down[i] = true;
    replica.classList.add("is-down");
    route.classList.add("err");
    led.classList.add("err");
    s.part("lb").classList.add("is-warn");
    s.part("ledb").classList.add("warn");
    s.setState("degraded");
    s.tag(healthy(), "warn");
    s.run(async () => {
      await s.wait(2600);
      replica.classList.replace("is-down", "is-boot");
      led.classList.replace("err", "rec");
      route.classList.remove("err");
      await s.wait(900);
      replica.classList.remove("is-boot");
      led.classList.remove("rec");
      down[i] = false;
      if (down.includes(true)) {
        s.tag(healthy(), "warn");
        return;
      }
      s.part("lb").classList.remove("is-warn");
      s.part("ledb").classList.remove("warn");
      s.tag();
      s.setState("healthy");
    });
  }
  function reset(s: MachineStage) {
    down = [false, false, false];
    s.part("lb").classList.remove("is-down", "is-boot", "is-warn");
    s.part("ledb").classList.remove("err", "rec", "warn");
    [0, 1, 2].forEach((i) => {
      s.part(`rep${i}`).classList.remove("is-down", "is-boot");
      s.part(`led${i}`).classList.remove("err", "rec");
      s.part(`w-r${i}`).classList.remove("err", "off");
    });
    s.tag();
  }
  return {
    parts: ["lb"],
    markup: `
    ${box(22, 102, 58, 44, { d: 8, k: "client", inner: browser(22, 102, 58, 44, 0.78) })}
    ${box(168, 90, 80, 68, { k: "lb", inner: `<path class="glyph" d="M178 124h8.5"/><circle class="glyph" cx="190" cy="124" r="3.5"/><path class="glyph br" data-k="b0" d="M193.5 124c10 0 10-14 20-14h8"/><path class="glyph br" data-k="b1" d="M193.5 124h28"/><path class="glyph br" data-k="b2" d="M193.5 124c10 0 10 14 20 14h8"/><circle class="gdot" cx="224" cy="110" r="2"/><circle class="gdot" cx="224" cy="124" r="2"/><circle class="gdot" cx="224" cy="138" r="2"/>${led("ledb", 236, 98)}` })}
    ${[0, 1, 2].map((i) => box(400, 38 + i * 66, 72, 40, { d: 10, k: `rep${i}`, attrs: ` data-replica="${i}"`, inner: `<path class="vent" d="M410 ${52 + i * 66}H432M410 ${59 + i * 66}H426"/>${led(`led${i}`, 458, 44 + i * 66)}<rect class="hitbox" x="396" y="${34 + i * 66}" width="86" height="56"/>` })).join("")}
    ${wire("w-in", "M80 124H168")}${port(80, 124)}${port(168, 124)}
    ${[0, 1, 2].map((i) => wire(`w-r${i}`, `M248 124C318 124 330 ${58 + i * 66} 400 ${58 + i * 66}`)).join("")}
    ${port(248, 124)}${[0, 1, 2].map((i) => port(400, 58 + i * 66)).join("")}
    ${lbl(55, 238, "client")}${lbl(212, 238, "balancer")}${lbl(441, 238, "replicas")}
    ${tag(212, 70)}`,
    loops: [
      async (s) => {
        for (;;) {
          await s.travel("w-in", 420, { ease: EASE.out });
          s.flash(["ledb"], "on", 160);
          const alive = [0, 1, 2].filter((i) => !down[i]);
          const i = alive[turn++ % alive.length];
          s.flash([`b${i}`], "on", 420);
          if (alive.length < 3) s.tag(`${alive.length} of 3 healthy`, "warn");
          else s.metric("3 of 3 healthy");
          s.run(async (t) => {
            await t.travel(`w-r${i}`, 640);
            t.flash([`led${i}`], "on", 240);
          });
          await s.wait(260);
        }
      },
    ],
    // On its own it alternates: one replica drops, then the balancer itself.
    autoBreak(s) {
      automatic += 1;
      if (automatic % 2) failReplica(s, (Math.random() * 3) | 0);
      else s.fail();
    },
    click(s, target) {
      const replica = target.closest<SVGElement>("[data-replica]");
      if (!replica || s.mode !== "healthy") return false;
      failReplica(s, Number(replica.dataset.replica));
      return true;
    },
    async fail(s) {
      reset(s);
      s.part("lb").classList.add("is-down");
      s.part("ledb").classList.add("err");
      [0, 1, 2].forEach((i) => s.part(`w-r${i}`).classList.add("off"));
      s.tag("502", "err");
      for (let n = 0; n < 3; n++) {
        await s.travel("w-in", 420, { to: 0.88, ease: EASE.in });
        await s.travel("w-in", 400, {
          from: 0.88,
          to: 0,
          kind: "err",
          ease: EASE.out,
        });
        await s.wait(140);
      }
    },
    async recover(s) {
      const lb = s.part("lb");
      lb.classList.replace("is-down", "is-boot");
      s.part("ledb").classList.replace("err", "rec");
      s.tag("checking replicas", "rec");
      for (let i = 0; i < 3; i++) {
        s.part(`w-r${i}`).classList.remove("off");
        s.flash([`led${i}`], "rec", 300);
        await s.wait(280);
      }
      await s.wait(400);
    },
    reset,
  };
};

// By component type. Each call returns a machine with its own state.
export const MACHINES: Record<string, () => Machine> = {
  HTTP_SERVICE: http,
  WORKER: worker,
  POSTGRESQL: pg,
  REDIS: redis,
  RABBITMQ: rabbit,
  LOAD_BALANCER: lb,
};
