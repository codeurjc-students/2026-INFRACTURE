import { XIcon } from "lucide-react";
import { useRef, useState } from "react";
import ComponentIcon, {
  formatComponentType,
} from "~/features/scenario-canvas/components/component-icon";
import { HEAT } from "./architecture-sketch";
import { BLOCKS, MAX_BLOCKS } from "../discover-params";
import "./discover.css";

const count = new Intl.NumberFormat("en-GB");

function Dock({
  onAdd,
  full,
}: {
  onAdd: (type: string) => void;
  full: boolean;
}) {
  const [scales, setScales] = useState<number[]>(BLOCKS.map(() => 1));
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  return (
    <div
      role="group"
      aria-label="Blocks"
      className="flex items-end gap-1 rounded-xl border bg-card p-1"
      onPointerMove={(event) => {
        if (event.pointerType !== "mouse") return;
        setScales(
          refs.current.map((el) => {
            if (!el) return 1;
            const box = el.getBoundingClientRect();
            const distance = Math.abs(
              event.clientX - (box.left + box.width / 2),
            );
            return 1 + 0.28 * Math.max(0, 1 - distance / 90);
          }),
        );
      }}
      onPointerLeave={() => setScales(BLOCKS.map(() => 1))}
    >
      {BLOCKS.map((type, i) => (
        <button
          key={type}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          draggable={!full}
          disabled={full}
          title={`${formatComponentType(type)} · drag to the tray or click`}
          aria-label={`Add ${formatComponentType(type)}`}
          onDragStart={(event) => {
            event.dataTransfer.setData("text/plain", type);
            event.dataTransfer.effectAllowed = "copy";
          }}
          onClick={() => onAdd(type)}
          className="dock-block grid size-9 cursor-grab place-items-center rounded-lg pointer-fine:hover:bg-accent active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
          style={{ scale: scales[i] }}
        >
          <ComponentIcon
            type={type}
            className="size-7 rounded-md [&_svg]:size-4"
          />
        </button>
      ))}
    </div>
  );
}

// Find by building: the blocks left on the tray are the ones a design must have.
export default function BlockTray({
  blocks,
  onChange,
  matches,
}: {
  blocks: string[];
  onChange: (blocks: string[]) => void;
  // Null while the results of the last change load.
  matches: number | null;
}) {
  const [over, setOver] = useState(false);
  const full = blocks.length >= MAX_BLOCKS;
  const tray = useRef<HTMLDivElement>(null);
  // The button that was pressed goes away with its block, so the tray takes the focus.
  const take = (left: string[]) => {
    onChange(left);
    tray.current?.focus();
  };
  const add = (type: string) => !full && onChange([...blocks, type]);

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div
        ref={tray}
        role="group"
        aria-label="Chosen blocks"
        tabIndex={-1}
        onDragOver={(event) => {
          if (full) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const type = event.dataTransfer.getData("text/plain");
          if (BLOCKS.includes(type)) add(type);
        }}
        className={`flex min-h-11 min-w-0 flex-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 items-center gap-2 rounded-xl border border-dashed px-2 py-1 ${
          over
            ? "tray-target border-solid"
            : blocks.length
              ? "border-solid bg-card"
              : ""
        }`}
      >
        {blocks.length === 0 ? (
          <p className="px-1 type-body text-muted-foreground">
            Add blocks to see designs that use them
          </p>
        ) : (
          <>
            <ol className="flex min-w-0 flex-wrap items-center gap-y-1">
              {blocks.map((type, i) => (
                <li key={`${type}-${i}`} className="chip-in flex items-center">
                  {i > 0 && (
                    <span
                      aria-hidden="true"
                      className="h-0.5 w-4"
                      style={{
                        background: `linear-gradient(90deg, ${HEAT[1]}, ${HEAT[2]})`,
                      }}
                    />
                  )}
                  <span className="flex h-8 items-center gap-1.5 rounded-lg border bg-background pr-1 pl-1 type-small">
                    <ComponentIcon
                      type={type}
                      className="size-6 rounded-md [&_svg]:size-3.5"
                    />
                    {formatComponentType(type)}
                    <button
                      type="button"
                      aria-label={`Remove ${formatComponentType(type)}`}
                      onClick={() => take(blocks.filter((_, j) => j !== i))}
                      className="grid size-6 place-items-center rounded-md text-muted-foreground pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </span>
                </li>
              ))}
            </ol>
            <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
              <span
                className="type-small text-muted-foreground tabular-nums"
                aria-live="polite"
              >
                {matches !== null &&
                  `${count.format(matches)} ${matches === 1 ? "design" : "designs"}`}
              </span>
              <button
                type="button"
                onClick={() => take([])}
                className="rounded-md px-2 py-1 type-small font-semibold text-muted-foreground pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground"
              >
                Clear
              </button>
            </span>
          </>
        )}
      </div>
      <Dock onAdd={add} full={full} />
    </div>
  );
}
