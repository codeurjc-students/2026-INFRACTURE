import {
  BELT,
  BELT_FRONT,
  balancerMarkup,
  CABINET,
  connectorMarkup,
  DISKS,
  DRAWINGS,
  KEYS,
  KEYS_IN_USE,
  LETTER,
} from "~/features/scenario-canvas/piece-drawings";
import "~/features/scenario-canvas/components/piece.css";
import {
  EASE,
  svgElement,
  type Machine,
  type MachineStage,
} from "./machine-stage";

// The six catalogue components at work, with the drawings of the canvas: what each one does at rest, how it
// breaks and how it comes back. All markup here is constant; nothing from a user reaches it.

// The height where the cables of a scene run.
const AXIS = 124;

interface Place {
  x: number;
  y?: number;
  scale: number;
  // Name the stage uses to find the part.
  k: string;
  markup?: string;
  attrs?: string;
}

// A machine with its cable axis at (x, y). Lines keep their width at any size.
export function machine(
  type: string,
  { x, y = AXIS, scale, k, markup, attrs = "" }: Place,
) {
  return `<g class="obj piece piece-live" data-k="${k}"${attrs}><g transform="translate(${x - 90 * scale} ${y - 75 * scale}) scale(${scale})" stroke-width="${(1 / scale).toFixed(2)}">${markup ?? DRAWINGS[type].markup}</g></g>`;
}
// Where the cables of that machine meet it.
export function sides(type: string, x: number, scale: number) {
  const { left, right } = DRAWINGS[type];
  return { left: x + (left - 90) * scale, right: x + (right - 90) * scale };
}
export const wire = (k: string, d: string, cls = "") =>
  `<g class="piece wire ${cls}"><path class="cable" d="${d}"/><path class="core" data-k="${k}" d="${d}"/></g>`;
// The connector at the end of a cable, next to the machine on its left or on its right.
export const plug = (way: "in" | "out", x: number, y = AXIS) =>
  `<g class="piece" transform="translate(${way === "in" ? x - 15 : x + 5} ${y - 5}) scale(.72)" stroke-width="1.4">${connectorMarkup(way)}</g>`;
export const tag = (x: number, y: number) =>
  `<g class="tag" data-k="tag" transform="translate(${x} ${y})"><rect x="-20" y="-10" width="40" height="20" rx="4"/><text x="0" y="0.5"></text></g>`;
export const marks = (x: number, y: number) =>
  `<g class="mark ok" data-k="ok" transform="translate(${x} ${y})"><circle r="9"/><path d="m-4 0 3 3 5-6"/></g><g class="mark err" data-k="err" transform="translate(${x} ${y})"><circle r="9"/><path d="m-3.5-3.5 7 7m0-7-7 7"/></g>`;

// A straight cable between two machines, plugged at both ends.
function link(k: string, from: number, to: number) {
  return {
    wire: wire(k, `M${from} ${AXIS}H${to}`),
    plugs: plug("out", from) + plug("in", to),
  };
}

function down(s: MachineStage, keys: string[]) {
  keys.forEach((key) => s.part(key).classList.add("is-down"));
}
function boot(s: MachineStage, keys: string[]) {
  keys.forEach((key) => s.part(key).classList.replace("is-down", "is-boot"));
}
function rest(s: MachineStage, keys: string[]) {
  keys.forEach((key) =>
    s.part(key).classList.remove("is-down", "is-boot", "is-warn"),
  );
}

// Requests that leave and come back because nobody answers.
async function refused(s: MachineStage, key: string, times: number) {
  for (let n = 0; n < times; n++) {
    await s.travel(key, 480, { to: 0.88, ease: EASE.in });
    await s.travel(key, 440, {
      from: 0.88,
      to: 0,
      kind: "err",
      ease: EASE.out,
    });
    await s.wait(150);
  }
}

/* HTTP Service: a request crosses to the service, the service asks what it depends on, the answer comes back. */
const http = (): Machine => {
  const people = { x: 72, scale: 0.62 };
  const service = { x: 262, scale: 1.12 };
  const store = { x: 446, scale: 0.62 };
  const [from, main, to] = [
    sides("LOAD", people.x, people.scale),
    sides("HTTP_SERVICE", service.x, service.scale),
    sides("POSTGRESQL", store.x, store.scale),
  ];
  const request = link("w-req", from.right, main.left);
  const call = link("w-call", main.right, to.left);
  return {
    parts: ["srv"],
    markup:
      request.wire +
      call.wire +
      machine("LOAD", { ...people, k: "client" }) +
      machine("HTTP_SERVICE", { ...service, k: "srv" }) +
      machine("POSTGRESQL", { ...store, k: "dep" }) +
      request.plugs +
      call.plugs +
      marks(74, 62) +
      tag(262, 34),
    loops: [
      async (s) => {
        for (;;) {
          await s.travel("w-req", 700);
          s.flash(["srv"], "is-hot", 260);
          await s.wait(240);
          await s.travel("w-call", 480);
          s.flash(["dep"], "is-hot", 260);
          await s.wait(160);
          await s.travel("w-call", 480, { from: 1, to: 0, kind: "res" });
          await s.travel("w-req", 700, { from: 1, to: 0, kind: "res" });
          s.flash(["ok"], "show", 700);
          s.metric(`p99 ${38 + ((Math.random() * 14) | 0)} ms`);
          await s.wait(700);
        }
      },
    ],
    async fail(s) {
      down(s, ["srv"]);
      await s.wait(360);
      s.tag("503", "err");
      s.flash(["err"], "show", 520, 900);
      await refused(s, "w-req", 2);
    },
    async recover(s) {
      boot(s, ["srv"]);
      s.tag("booting", "rec");
      await s.wait(1300);
    },
    reset(s) {
      rest(s, ["srv"]);
      s.tag();
    },
  };
};

/* Worker: letters reach the arm one by one, the arm works on each and the result goes to the database. */
const worker = (): Machine => {
  interface Card {
    g: SVGGElement;
    // Its place in the pile: the first four wait in a row and the rest on top of them.
    at: number;
  }
  const arm = { x: 306, scale: 1.12 };
  const store = { x: 452, scale: 0.6 };
  const out = link(
    "w-out",
    sides("WORKER", arm.x, arm.scale).right,
    sides("POSTGRESQL", store.x, store.scale).left,
  );
  const HAND = 273;
  let cards: Card[] = [];
  let done = 128;
  function put(card: Card, x: number, level: number) {
    card.g.setAttribute(
      "transform",
      `translate(${x - 74} ${105 - level * 8}) scale(.8)`,
    );
  }
  const slot = (at: number): [number, number] => [
    206 - (at % 4) * 46,
    Math.floor(at / 4),
  ];
  function add(s: MachineStage) {
    const g = svgElement("g");
    g.innerHTML = LETTER;
    s.part("queue").append(g);
    const card = { g, at: cards.length };
    put(card, ...slot(card.at));
    cards.push(card);
    return g;
  }
  function arrive(s: MachineStage) {
    add(s).animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 300,
      easing: "ease-out",
    });
  }
  const turn = (s: MachineStage, degrees: number) =>
    s.part("reach").setAttribute("transform", `rotate(${degrees})`);
  // The first letter goes to the hand and the others take its place.
  async function take(s: MachineStage, ms: number) {
    const [first] = cards;
    await s.tween(ms, (e) => {
      cards.forEach((card) => {
        const [x, level] = slot(card.at);
        const [nextX, nextLevel] =
          card.at === 0 ? [HAND, 0] : slot(card.at - 1);
        put(card, x + (nextX - x) * e, level + (nextLevel - level) * e);
      });
      first.g.style.opacity = String(1 - Math.max(0, e - 0.6) / 0.4);
    });
    first.g.remove();
    cards.shift();
    cards.forEach((card) => (card.at -= 1));
  }
  function refill(s: MachineStage) {
    while (cards.length < 4) add(s);
  }
  return {
    parts: ["arm"],
    markup:
      out.wire +
      '<g class="piece" data-k="queue"></g>' +
      machine("WORKER", {
        ...arm,
        k: "arm",
        // The stage moves the arm itself.
        markup: DRAWINGS.WORKER.markup.replace(
          'class="reach"',
          'data-k="reach"',
        ),
      }) +
      machine("POSTGRESQL", { ...store, k: "dep" }) +
      out.plugs +
      tag(146, 66),
    setup: refill,
    loops: [
      async (s) => {
        for (;;) {
          await Promise.all([
            take(s, 560),
            s.tween(560, (e) => turn(s, 5 - 14 * e)),
          ]);
          arrive(s);
          await s.tween(700, (e) => turn(s, -9 + 14 * e));
          await s.travel("w-out", 420);
          s.flash(["dep"], "is-hot", 260);
          done += 1;
          s.metric(`${done} jobs done`);
          await s.wait(160);
        }
      },
    ],
    async fail(s) {
      down(s, ["arm"]);
      // Jobs keep arriving and pile up in front of the stopped arm.
      cards.forEach((card) => {
        put(card, ...slot(card.at));
        card.g.style.opacity = "1";
      });
      await s.tween(320, (e) => turn(s, -12 * e), EASE.out);
      for (let n = 0; n < 8; n++) {
        arrive(s);
        s.tag(`${cards.length} waiting`, "err");
        await s.wait(260);
      }
      await s.wait(500);
    },
    async recover(s) {
      boot(s, ["arm"]);
      s.tag("draining", "rec");
      while (cards.length > 4) {
        await take(s, 170);
        done += 1;
      }
      await s.wait(300);
    },
    reset(s) {
      rest(s, ["arm"]);
      turn(s, 0);
      s.tag();
      cards.forEach((card) => card.g.remove());
      cards = [];
      refill(s);
    },
  };
};

/* PostgreSQL: a query scans the disks, and a worker writes its results. Break it and the disks come apart. */
const pg = (): Machine => {
  const service = { x: 66, scale: 0.6 };
  const store = { x: 262, scale: 1.15 };
  const writer = { x: 452, scale: 0.6 };
  const main = sides("POSTGRESQL", store.x, store.scale);
  const query = link(
    "w-q",
    sides("HTTP_SERVICE", service.x, service.scale).right,
    main.left,
  );
  // The writer sends its rows from the right to the left.
  const { left: writerLeft } = sides("WORKER", writer.x, writer.scale);
  const disks = ["disk0", "disk1", "disk2"];
  const drift = [
    [14, 15],
    [-12, 0],
    [8, -5],
  ];
  const spread = (s: MachineStage, amount: number) =>
    disks.forEach((key, i) =>
      s
        .part(key)
        .setAttribute(
          "transform",
          `translate(${drift[i][0] * amount} ${drift[i][1] * amount})`,
        ),
    );
  return {
    parts: disks,
    markup:
      query.wire +
      wire("w-write", `M${writerLeft} ${AXIS}H${main.right}`) +
      machine("HTTP_SERVICE", { ...service, k: "api" }) +
      DISKS.map((markup, i) =>
        machine("POSTGRESQL", { ...store, k: disks[i], markup }),
      ).join("") +
      machine("WORKER", { ...writer, k: "writer" }) +
      query.plugs +
      tag(262, 28),
    loops: [
      async (s) => {
        for (let n = 0; ; n++) {
          await s.travel("w-q", 620);
          for (const key of [...disks].reverse()) {
            s.flash([key], "is-hot", 220);
            await s.wait(110);
          }
          await s.travel("w-q", 620, { from: 1, to: 0, kind: "res" });
          s.metric(`query ${2 + ((Math.random() * 4) | 0)} ms`);
          if (n % 2 === 0) {
            await s.travel("w-write", 700, { ease: EASE.linear });
            s.flash(["disk2"], "is-hot", 420);
          }
          await s.wait(380);
        }
      },
    ],
    async fail(s) {
      s.tag("connection refused", "err");
      down(s, disks);
      await s.tween(620, (e) => spread(s, e), EASE.out);
      await refused(s, "w-q", 2);
    },
    async recover(s) {
      s.tag("restoring rows", "rec");
      boot(s, disks);
      await s.tween(560, (e) => spread(s, 1 - e));
      await s.wait(900);
    },
    reset(s) {
      rest(s, disks);
      spread(s, 0);
      s.tag();
    },
  };
};

/* Redis: keys in use answer in a blink. Lose them and every read takes the long way to the database. */
const redis = (): Machine => {
  const service = { x: 66, scale: 0.6 };
  const cache = { x: 262, scale: 1.15 };
  const store = { x: 452, scale: 0.6 };
  const main = sides("REDIS", cache.x, cache.scale);
  const hit = link(
    "w-hit",
    sides("HTTP_SERVICE", service.x, service.scale).right,
    main.left,
  );
  const miss = link(
    "w-miss",
    main.right,
    sides("POSTGRESQL", store.x, store.scale).left,
  );
  const keys = KEYS.map((_, n) => `key${n}`);
  return {
    parts: ["cache"],
    markup:
      hit.wire +
      miss.wire +
      wire(
        "w-bypass",
        "M66 150V196Q66 212 82 212H436Q452 212 452 196V150",
        "bypass",
      ) +
      machine("HTTP_SERVICE", { ...service, k: "api" }) +
      machine("REDIS", {
        ...cache,
        k: "cache",
        markup:
          CABINET +
          KEYS.map(
            (key, n) =>
              `<g class="lit key ${KEYS_IN_USE.includes(n) ? "used" : ""}" data-k="key${n}">${key}</g>`,
          ).join(""),
      }) +
      machine("POSTGRESQL", { ...store, k: "db" }) +
      hit.plugs +
      miss.plugs +
      tag(262, 28),
    loops: [
      async (s) => {
        for (let n = 0; ; n++) {
          await s.travel("w-hit", 320, { ease: EASE.out });
          const key = `key${(Math.random() * 12) | 0}`;
          if (n % 5 === 4) {
            await s.travel("w-miss", 520);
            s.flash(["db"], "is-hot", 260);
            await s.travel("w-miss", 520, { from: 1, to: 0, kind: "res" });
          }
          s.flash([key], "hit", 420);
          await s.travel("w-hit", 320, {
            from: 1,
            to: 0,
            kind: "res",
            ease: EASE.out,
          });
          if (n % 3 === 0)
            s.metric(`hit rate ${96 + ((Math.random() * 4) | 0)}%`);
          await s.wait(160);
        }
      },
    ],
    async fail(s) {
      down(s, ["cache"]);
      s.tag("hit rate 0%", "err");
      for (const key of keys) {
        s.part(key).classList.add("lost");
        await s.wait(40);
      }
      s.part("w-bypass").classList.add("show");
      s.part("db").classList.add("is-warn");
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
      boot(s, ["cache"]);
      s.tag("warming up", "rec");
      for (const key of keys) {
        s.part(key).classList.remove("lost");
        await s.wait(90);
      }
      s.part("w-bypass").classList.remove("show");
      s.part("db").classList.remove("is-warn");
      await s.wait(300);
    },
    reset(s) {
      rest(s, ["cache", "db"]);
      s.part("w-bypass").classList.remove("show");
      keys.forEach((key) => s.part(key).classList.remove("lost", "hit"));
      s.tag();
    },
  };
};

/* RabbitMQ: messages wait in one queue and leave in order. Break the broker and the queue freezes. */
const rabbit = (): Machine => {
  // Places along the belt, in its own units.
  const [START, END, GAP, ROOM] = [-46, 26, 24, 4];
  const service = { x: 62, scale: 0.55 };
  const queue = { x: 258, scale: 1.2 };
  const arm = { x: 450, scale: 0.6 };
  const main = sides("RABBITMQ", queue.x, queue.scale);
  const enter = link(
    "w-in",
    sides("HTTP_SERVICE", service.x, service.scale).right,
    main.left,
  );
  const leave = link(
    "w-out",
    main.right,
    sides("WORKER", arm.x, arm.scale).left,
  );
  const messages: { g: SVGGElement; x: number }[] = [];
  const CALM = 26;
  let speed = CALM;
  const place = ({ g, x }: { g: SVGGElement; x: number }) =>
    g.setAttribute("transform", `translate(${x} ${x / 2})`);
  function addMessage(s: MachineStage, x = START) {
    const g = svgElement("g");
    g.innerHTML = LETTER;
    s.part("msgs").append(g);
    const message = { g, x };
    place(message);
    messages.push(message);
    return g;
  }
  return {
    parts: ["belt"],
    markup:
      enter.wire +
      leave.wire +
      machine("HTTP_SERVICE", { ...service, k: "prod" }) +
      machine("RABBITMQ", {
        ...queue,
        k: "belt",
        markup: `${BELT}<g data-k="msgs"></g>${BELT_FRONT}`,
      }) +
      machine("WORKER", { ...arm, k: "cons" }) +
      enter.plugs +
      leave.plugs +
      tag(258, 36),
    setup(s) {
      [END, END - GAP].forEach((x) => addMessage(s, x));
    },
    frame(dt) {
      // Messages move at the speed of the belt but never overlap the one ahead.
      messages.forEach((message, i) => {
        const limit = i === 0 ? END : messages[i - 1].x - GAP;
        message.x = Math.min(limit, message.x + speed * dt);
        place(message);
      });
    },
    loops: [
      async (s) => {
        for (;;) {
          await s.travel("w-in", 460, { ease: EASE.out });
          const last = messages.at(-1);
          if (messages.length < ROOM && (!last || last.x >= START + GAP))
            addMessage(s).animate([{ opacity: 0 }, { opacity: 1 }], {
              duration: 240,
            });
          await s.wait(900);
        }
      },
      async (s) => {
        for (;;) {
          await s.wait(40);
          const message = messages[0];
          if (message && message.x >= END) {
            messages.shift();
            await s.tween(200, (e) => {
              message.g.style.opacity = String(1 - e);
            });
            message.g.remove();
            await s.travel("w-out", 420, { ease: EASE.out });
            s.flash(["cons"], "is-hot", 260);
            s.metric(`${messages.length} waiting`);
            await s.wait(800);
          }
        }
      },
    ],
    async fail(s) {
      speed = 0;
      down(s, ["belt"]);
      s.tag("connection refused", "err");
      await refused(s, "w-in", 3);
    },
    async recover(s) {
      boot(s, ["belt"]);
      s.tag("draining", "rec");
      speed = 150;
      while (messages.length) {
        const [message] = messages;
        if (message.x >= END) {
          messages.shift();
          message.g.remove();
          s.flash(["cons"], "is-hot", 120);
        }
        await s.wait(30);
      }
      await s.wait(200);
    },
    reset(s) {
      speed = CALM;
      rest(s, ["belt"]);
      s.tag();
    },
  };
};

/* Load balancer: requests take turns across three replicas. Click a replica to fail only that one. */
const lb = (): Machine => {
  const people = { x: 58, scale: 0.56 };
  const balancer = { x: 210, scale: 0.92 };
  const replica = { x: 446, scale: 0.44 };
  const main = sides("LOAD_BALANCER", balancer.x, balancer.scale);
  const { left: replicaLeft } = sides("HTTP_SERVICE", replica.x, replica.scale);
  const enter = link(
    "w-in",
    sides("LOAD", people.x, people.scale).right,
    main.left,
  );
  const exitY = (i: number) => AXIS + (i - 1) * 45 * balancer.scale;
  const replicaY = (i: number) => AXIS + (i - 1) * 70;
  const REPLICAS = [0, 1, 2];
  let isDown = [false, false, false];
  let turn = 0;
  const healthy = () => `${isDown.filter((each) => !each).length} of 3 healthy`;
  function failReplica(s: MachineStage, i: number) {
    if (isDown[i]) return;
    isDown[i] = true;
    down(s, [`rep${i}`]);
    s.part(`w-r${i}`).classList.add("err");
    s.setState("degraded");
    s.tag(healthy(), "warn");
    s.run(async () => {
      await s.wait(2600);
      boot(s, [`rep${i}`]);
      s.part(`w-r${i}`).classList.remove("err");
      await s.wait(900);
      rest(s, [`rep${i}`]);
      isDown[i] = false;
      if (isDown.includes(true)) {
        s.tag(healthy(), "warn");
        return;
      }
      s.tag();
      s.setState("healthy");
    });
  }
  function reset(s: MachineStage) {
    isDown = [false, false, false];
    rest(s, ["lb"]);
    REPLICAS.forEach((i) => {
      rest(s, [`rep${i}`]);
      s.part(`w-r${i}`).classList.remove("err", "off");
    });
    s.tag();
  }
  return {
    parts: ["lb"],
    markup:
      enter.wire +
      REPLICAS.map((i) =>
        wire(
          `w-r${i}`,
          `M${main.right} ${exitY(i)}C${main.right + 70} ${exitY(i)} ${replicaLeft - 70} ${replicaY(i)} ${replicaLeft} ${replicaY(i)}`,
        ),
      ).join("") +
      machine("LOAD", { ...people, k: "client" }) +
      machine("LOAD_BALANCER", {
        ...balancer,
        k: "lb",
        markup: `<g data-k="ways">${balancerMarkup()}</g>`,
      }) +
      REPLICAS.map((i) =>
        machine("HTTP_SERVICE", {
          ...replica,
          y: replicaY(i),
          k: `rep${i}`,
          attrs: ` data-replica="${i}"`,
        }),
      ).join("") +
      enter.plugs +
      REPLICAS.map((i) => plug("in", replicaLeft, replicaY(i))).join("") +
      tag(210, 50),
    loops: [
      async (s) => {
        for (;;) {
          await s.travel("w-in", 420, { ease: EASE.out });
          const alive = REPLICAS.filter((i) => !isDown[i]);
          const i = alive[turn++ % alive.length];
          s.part("ways").innerHTML = balancerMarkup(i);
          if (alive.length < 3) s.tag(healthy(), "warn");
          else s.metric("3 of 3 healthy");
          s.run(async (t) => {
            await t.travel(`w-r${i}`, 640);
            t.flash([`rep${i}`], "is-hot", 240);
          });
          await s.wait(360);
        }
      },
    ],
    click(s, target) {
      const clicked = target.closest<SVGElement>("[data-replica]");
      if (!clicked || s.mode !== "healthy") return false;
      failReplica(s, Number(clicked.dataset.replica));
      return true;
    },
    async fail(s) {
      reset(s);
      down(s, ["lb"]);
      REPLICAS.forEach((i) => s.part(`w-r${i}`).classList.add("off"));
      s.tag("502", "err");
      await refused(s, "w-in", 3);
    },
    async recover(s) {
      boot(s, ["lb"]);
      s.tag("checking replicas", "rec");
      for (const i of REPLICAS) {
        s.part(`w-r${i}`).classList.remove("off");
        s.flash([`rep${i}`], "is-hot", 300);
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
