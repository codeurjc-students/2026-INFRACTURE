import { cn } from "cn";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import { LOAD_PIECE } from "../canvas-pieces";
import { LOAD_ID } from "../canvas-view";
import { MAX_COMPONENTS } from "../graph-reducer";
import Piece from "./piece";

// Drag data type: the canvas only accepts drops that carry a template key with this type.
export const TEMPLATE_MIME = "application/x-infracture-template";

// From what receives a request to what keeps its data. A type not listed here goes last.
const ORDER = [
  "LOAD_BALANCER",
  "HTTP_SERVICE",
  "WORKER",
  "RABBITMQ",
  "REDIS",
  "POSTGRESQL",
];
const placeOf = ({ type }: ComponentTemplateDTO) =>
  ORDER.includes(type) ? ORDER.indexOf(type) : ORDER.length;

const TILE =
  "flex min-w-[4.5rem] flex-col sm:min-w-[5.25rem] items-center gap-0.5 rounded-lg px-1.5 pt-1 pb-1.5 type-caption text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 enabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:bg-accent aria-pressed:text-foreground pointer-fine:enabled:hover:bg-accent pointer-fine:enabled:hover:text-foreground motion-safe:transition-[background-color,color,scale] motion-safe:duration-150";

// What a scenario is made of, floating over the canvas: click (or Enter) adds a component, dragging drops it
// where you want. The load stands apart because there is only one: once added, its piece opens it.
export default function ComponentPalette({
  templates,
  count,
  readOnly = false,
  loadAdded,
  loadOpen,
  onAdd,
  onLoad,
  className,
}: Readonly<{
  templates: ComponentTemplateDTO[];
  count: number;
  // An experiment holds the scenario, so nothing can be added.
  readOnly?: boolean;
  loadAdded: boolean;
  loadOpen: boolean;
  onAdd: (template: ComponentTemplateDTO) => void;
  onLoad: (trigger: HTMLElement) => void;
  className?: string;
}>) {
  const full = count >= MAX_COMPONENTS;
  const locked = full || readOnly;

  return (
    <section
      aria-label="Components"
      className={cn(
        "pointer-events-none absolute inset-x-2 top-2 flex flex-col items-center gap-2 lg:top-3",
        className,
      )}
    >
      <div className="pointer-events-auto flex max-w-full rounded-xl border bg-card p-1 shadow-lg shadow-black/25">
        <ul className="flex min-w-0 overflow-x-auto">
          {[...templates]
            .sort((a, b) => placeOf(a) - placeOf(b))
            .map((template) => (
              <li key={template.key} className="shrink-0">
                <button
                  type="button"
                  draggable={!locked}
                  disabled={locked}
                  aria-label={`Add ${template.name}`}
                  title={
                    readOnly
                      ? "Stop the experiment to add components"
                      : `Click to add ${template.name}, or drag it onto the canvas`
                  }
                  onClick={() => onAdd(template)}
                  // The canvas reads this key when the template is dropped.
                  onDragStart={(event) => {
                    event.dataTransfer.setData(TEMPLATE_MIME, template.key);
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                  className={cn(
                    TILE,
                    "enabled:cursor-grab enabled:active:cursor-grabbing",
                  )}
                >
                  <Piece type={template.type} className="h-10 w-12" />
                  <span className="whitespace-nowrap">{template.name}</span>
                </button>
              </li>
            ))}
        </ul>
        <span
          aria-hidden="true"
          className="mx-1 my-2 w-px shrink-0 bg-border"
        />
        <button
          type="button"
          aria-label="Load"
          aria-pressed={loadOpen}
          draggable={!loadAdded && !readOnly}
          title={
            loadAdded || readOnly
              ? "Show the requests the scenario receives"
              : "Click to add the load, or drag it onto the canvas"
          }
          onDragStart={(event) => {
            event.dataTransfer.setData(TEMPLATE_MIME, LOAD_ID);
            event.dataTransfer.effectAllowed = "copy";
          }}
          onClick={(event) => onLoad(event.currentTarget)}
          className={cn(TILE, "shrink-0")}
        >
          <Piece type="LOAD" markup={LOAD_PIECE.markup} className="h-10 w-12" />
          <span className="whitespace-nowrap">Load</span>
        </button>
      </div>
      {full && !readOnly && (
        <p className="rounded-md border bg-card px-2.5 py-1 type-small text-muted-foreground">
          {`This scenario has reached its limit of ${MAX_COMPONENTS} components.`}
        </p>
      )}
    </section>
  );
}
