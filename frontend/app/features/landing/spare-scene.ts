import {
  balancerMarkup,
  PERSON,
} from "~/features/scenario-canvas/piece-drawings";
import { EASE, type Machine, type MachineStage } from "./machine-stage";
import { machine, marks, sides, tag, wire } from "./machines";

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

const CATALOG = { x: 476, scale: 0.62 };
const { left: CATALOG_LEFT } = sides("HTTP_SERVICE", CATALOG.x, CATALOG.scale);
const BALANCER = { x: 264, scale: 0.72 };
const balancer = sides("LOAD_BALANCER", BALANCER.x, BALANCER.scale);
const VISITOR_RIGHT = 86;

const catalog = (y: number, key: string, name: string) => `
  ${machine("HTTP_SERVICE", { ...CATALOG, y, k: key })}
  <text class="name" data-k="${key}-name" x="${CATALOG.x}" y="${y + 66}">${name}</text>`;

const visitor = `
  ${machine("LOAD", { x: 66, y: 111, scale: 1, k: "client", markup: PERSON })}
  <text class="name" x="66" y="177">visitor</text>${marks(66, 22)}`;

const ONE = `
  ${wire("in", `M${VISITOR_RIGHT} 101H${CATALOG_LEFT}`)}${wire("out", `M${CATALOG_LEFT} 121H${VISITOR_RIGHT}`)}
  ${visitor}${catalog(111, "a", "catalog")}`;

const TWO = `
  ${wire("in", `M${VISITOR_RIGHT} 101H${balancer.left + 4}`)}${wire("out", `M${balancer.left + 4} 121H${VISITOR_RIGHT}`)}
  ${wire("to-a", `M${balancer.right} 73C368 73 384 36 ${CATALOG_LEFT} 36`)}${wire("from-a", `M${CATALOG_LEFT} 54C392 54 376 87 ${balancer.right} 87`)}
  ${wire("to-b", `M${balancer.right} 135C376 135 392 160 ${CATALOG_LEFT} 160`)}${wire("from-b", `M${CATALOG_LEFT} 178C384 178 368 149 ${balancer.right} 149`)}
  ${visitor}
  ${machine("LOAD_BALANCER", { ...BALANCER, y: 111, k: "lb", markup: `<g data-k="ways">${balancerMarkup(0)}</g>` })}
  <text class="name" x="264" y="177">load balancer</text>
  ${catalog(45, "a", "catalog")}${catalog(169, "b", "catalog 2")}
  ${tag(264, 48)}`;

export function spareScene({ spare, still, onAnswer }: Options): Machine {
  let down = false;
  let noticed = false;
  let lost = 0;
  let turn = 0;
  let lastWay: "a" | "b" = "a";

  function breakCatalog(s: MachineStage) {
    down = true;
    s.part("a").classList.add("is-down");
    s.part("a-name").classList.add("err");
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
      if (spare) {
        if (lastWay !== target) {
          lastWay = target;
          s.part("ways").innerHTML = balancerMarkup(target === "a" ? 0 : 2);
        }
        await go(`to-${target}`);
      }
      if (answered) s.flash([target], "is-hot", 90);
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
