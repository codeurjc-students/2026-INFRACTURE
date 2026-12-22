import { useEffect, useRef, useState } from "react";
import darkRoom from "./night-dark.webp";
import litRoom from "./night-lit.webp";

// Specks of dust in the light of the lamp: left and top in %, then seconds of drift and delay.
const DUST = [
  [44, 22, 19, 0],
  [55, 27, 23, 7],
  [49, 17, 17, 4],
  [58, 19, 26, 12],
  [41, 30, 22, 15],
  [52, 24, 20, 9],
  [46, 34, 25, 3],
  [61, 32, 21, 17],
  [38, 21, 24, 11],
];

// Lights of the racks that blink over the ones already in the picture, in its 1600 by 1000 space.
const BLINKS = [
  [118, 402],
  [262, 351],
  [344, 446],
  [452, 380],
  [1170, 392],
  [1238, 436],
  [1322, 344],
  [1452, 468],
];

// A data centre at night. Both pictures are renders of the same room, with the ceiling light off and on, so
// switching it only fades one over the other. The status is drawn on the screen of the monitor.
export default function NightShift({ status }: Readonly<{ status: string }>) {
  const [lit, setLit] = useState(false);
  const litRef = useRef<HTMLImageElement>(null);

  // The page opens in the dark, with only the screen on, and the lamp starts once its picture is ready.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let left = false;
    const start = () => {
      if (!left) timer = setTimeout(() => setLit(true), 900);
    };
    Promise.resolve(litRef.current?.decode?.()).then(start, start);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, []);

  return (
    <div className="night-shift" data-lit={lit}>
      <img src={darkRoom} alt="" />
      <img ref={litRef} src={litRoom} alt="" className="lit" />
      <div className="dust" aria-hidden="true">
        {DUST.map(([left, top, seconds, delay]) => (
          <i
            key={left}
            style={{
              left: `${left}%`,
              top: `${top}%`,
              animationDuration: `${seconds}s`,
              animationDelay: `-${delay}s`,
            }}
          />
        ))}
      </div>
      <svg viewBox="0 0 1600 1000" className="blinks" aria-hidden="true">
        {BLINKS.map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="1.5" />
        ))}
      </svg>
      <svg viewBox="0 0 1600 1000" className="screen">
        <defs>
          <linearGradient
            id="screen-heat"
            gradientUnits="userSpaceOnUse"
            x1="740"
            x2="848"
            y1="420"
            y2="462"
          >
            <stop stopColor="#ffd27a" />
            <stop offset=".34" stopColor="#ff7a45" />
            <stop offset=".68" stopColor="#ff3d74" />
            <stop offset="1" stopColor="#e04fd0" />
          </linearGradient>
          <pattern
            id="scanlines"
            width="4"
            height="3.4"
            patternUnits="userSpaceOnUse"
          >
            <rect width="4" height="2.35" fill="#fff" />
          </pattern>
          <mask id="screen-lines">
            <rect
              x="720"
              y="385"
              width="150"
              height="112"
              fill="url(#scanlines)"
            />
          </mask>
          <filter id="screen-glow" x="-40%" y="-60%" width="180%" height="220%">
            <feGaussianBlur stdDeviation="7" />
          </filter>
        </defs>
        <use href="#screen-status" filter="url(#screen-glow)" opacity=".75" />
        <g mask="url(#screen-lines)">
          <text
            id="screen-status"
            x="793.5"
            y={status.length > 3 ? 452 : 463}
            textAnchor="middle"
            className="font-display"
            fontSize={status.length > 3 ? 38 : 62}
            fontWeight="800"
            letterSpacing="-1"
            fill="url(#screen-heat)"
          >
            {status}
          </text>
        </g>
      </svg>
      <button
        type="button"
        className="lamp-switch"
        aria-label="Ceiling light"
        aria-pressed={lit}
        onClick={() => setLit(!lit)}
      />
    </div>
  );
}
