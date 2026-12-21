import { EASE, type Machine, type MachineStage } from "./machine-stage";
import { box, browser, led, marks, port, tag, wire } from "./machines";

// The same visitor and the same fault, with one catalog or with two behind a load balancer. It plays once: a few
// requests at rest, the catalog goes down, twenty more, and the outcome stays. All markup is constant.

export const REQUESTS = 20;
const AT_REST = 5;
const EVERY_MS = 200;
// Pixels of the drawing per millisecond, the same in both systems.
const SPEED = 0.39;
// Requests that still go to the broken catalog before the load balancer leaves it out.
const UNNOTICED = 2;

interface Options {
  spare: boolean;
  // Draws the outcome instead of playing it.
  still: boolean;
  onAnswer: (answered: boolean) => void;
}

const catalog = (y: number, key: string, name: string) => `
  ${box(430, y, 88, 70, {
    d: 12,
    k: key,
    inner: [0, 1]
      .map((row) => {
        const top = y + 8 + row * 29;
        return `<rect class="bay" x="438" y="${top}" width="72" height="25" rx="1"/><path class="vent" d="M447 ${top + 9}H470M447 ${top + 16}H463"/>${led(`${key}-led${row}`, 498, top + 10)}`;
      })
      .join(""),
  })}
  <text class="name" data-k="${key}-name" x="480" y="${y + 100}">${name}</text>`;

const visitor = `
  ${box(20, 76, 92, 70, { d: 10, k: "client", inner: browser(20, 76, 92, 70, 1.15) })}
  <text class="name" x="71" y="176">visitor</text>${marks(66, 56)}`;

const ONE = `${visitor}${catalog(76, "a", "catalog")}
  ${wire("in", "M112 101H430")}${wire("out", "M430 121H112")}
  ${port(112, 101)}${port(112, 121)}${port(430, 101)}${port(430, 121)}`;

const TWO = `${visitor}
  ${box(226, 78, 74, 66, { d: 12, k: "lb", inner: `<path class="glyph" d="M240 111h12"/><circle class="glyph" cx="256" cy="111" r="4"/><path class="glyph" d="M260 111c12 0 10-15 22-15h4M260 111c12 0 10 15 22 15h4"/>` })}
  <text class="name" x="269" y="176">load balancer</text>
  ${catalog(8, "a", "catalog")}${catalog(134, "b", "catalog 2")}
  ${wire("in", "M112 101H226")}${wire("out", "M226 121H112")}
  ${wire("to-a", "M300 92C362 92 368 34 430 34")}${wire("from-a", "M430 54C372 54 362 106 300 106")}
  ${wire("to-b", "M300 118C362 118 372 160 430 160")}${wire("from-b", "M430 180C368 180 362 132 300 132")}
  ${port(112, 101)}${port(112, 121)}${port(226, 101)}${port(226, 121)}
  ${[92, 106, 118, 132].map((y) => port(300, y)).join("")}${[34, 54, 160, 180].map((y) => port(430, y)).join("")}
  ${tag(268, 58)}`;

export function spareScene({ spare, still, onAnswer }: Options): Machine {
  let down = false;
  let noticed = false;
  let lost = 0;
  let turn = 0;

  function breakCatalog(s: MachineStage) {
    down = true;
    s.part("a").classList.add("is-down");
    s.part("a-name").classList.add("err");
    ["a-led0", "a-led1"].forEach((key) => s.part(key).classList.add("err"));
  }

  function notice(s: MachineStage) {
    noticed = true;
    ["to-a", "from-a"].forEach((key) => s.part(key).classList.add("off"));
    s.tag("1 of 2 healthy", "warn");
  }

  // What the visitor sees.
  function screen(s: MachineStage, answered: boolean) {
    s.part("client").classList.toggle("is-down", !answered);
    s.part("ok").classList.toggle("show", answered);
    s.part("err").classList.toggle("show", !answered);
  }

  function request(s: MachineStage, counted: boolean) {
    s.run(async () => {
      const go = (key: string, kind?: "res" | "err") => {
        const cable = s.part(key) as SVGPathElement;
        return s.travel(key, cable.getTotalLength() / SPEED, {
          kind,
          ease: EASE.linear,
          plain: true,
        });
      };
      await go("in");
      if (spare && !noticed && lost === UNNOTICED) notice(s);
      const target = spare && (noticed || turn++ % 2 === 1) ? "b" : "a";
      const answered = target === "b" || !down;
      if (!answered) lost += 1;
      if (spare) await go(`to-${target}`);
      if (answered) s.flash([`${target}-led0`], "on", 90);
      const kind = answered ? "res" : "err";
      if (spare) await go(`from-${target}`, kind);
      await go("out", kind);
      screen(s, answered);
      if (counted) onAnswer(answered);
    });
  }

  async function send(s: MachineStage, count: number, counted = false) {
    for (let sent = 0; sent < count; sent += 1) {
      request(s, counted);
      await s.wait(EVERY_MS);
    }
  }

  return {
    parts: ["a"],
    markup: spare ? TWO : ONE,
    setup(s) {
      screen(s, true);
      if (!still) return;
      breakCatalog(s);
      if (spare) notice(s);
      screen(s, spare);
      for (let sent = 0; sent < REQUESTS; sent += 1) {
        onAnswer(spare && ![0, 2].includes(sent));
      }
    },
    loops: [
      async (s) => {
        await send(s, AT_REST);
        s.fail();
      },
    ],
    async fail(s) {
      breakCatalog(s);
      turn = 0;
      await send(s, REQUESTS, true);
      // It never comes back, so the outcome is what stays on the page.
      await s.wait(Infinity);
    },
    recover: async () => {},
    reset() {},
  };
}
