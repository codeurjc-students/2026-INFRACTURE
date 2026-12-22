import { Panel, useReactFlow, useStore } from "@xyflow/react";
import { MinusIcon, PlusIcon } from "lucide-react";
import { Button } from "~/components/ui/button";

const STEP = "text-muted-foreground pointer-fine:hover:text-foreground";

// How close the canvas is seen, and the way back to the whole scenario.
export default function CanvasZoom({ onFit }: Readonly<{ onFit: () => void }>) {
  const { zoomIn, zoomOut } = useReactFlow();
  const zoom = useStore(({ transform }) => transform[2]);
  const atMin = useStore((store) => store.transform[2] <= store.minZoom);
  const atMax = useStore((store) => store.transform[2] >= store.maxZoom);
  return (
    <Panel
      position="bottom-left"
      className="m-2! flex items-center gap-0.5 rounded-xl border bg-card p-1 shadow-lg shadow-black/25 lg:m-3!"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Zoom out"
        title="Zoom out"
        disabled={atMin}
        onClick={() => void zoomOut()}
        className={STEP}
      >
        <MinusIcon />
      </Button>
      <span className="w-10 text-center font-mono text-xs text-muted-foreground tabular-nums">
        {`${Math.round(zoom * 100)}%`}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Zoom in"
        title="Zoom in"
        disabled={atMax}
        onClick={() => void zoomIn()}
        className={STEP}
      >
        <PlusIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Fit view"
        title="See the whole scenario"
        onClick={onFit}
        className={STEP}
      >
        Fit
      </Button>
    </Panel>
  );
}
