import { GaugeIcon, MaximizeIcon, MinimizeIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "~/components/ui/button";

// The browser may refuse the full screen. The run still fills the window.
export function useFullScreen() {
  const stage = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    if (!full) return;
    const onChange = () => !document.fullscreenElement && setFull(false);
    const onKey = (event: KeyboardEvent) =>
      event.key === "Escape" && setFull(false);
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("keydown", onKey);
    };
  }, [full]);

  function toggle() {
    setFull(!full);
    if (!full) void stage.current?.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) void document.exitFullscreen();
  }
  return { stage, full, toggle };
}

interface Size {
  width: number;
  height: number;
}

// The room an element has, before it is painted and whenever it changes.
export function useSize(ref: RefObject<HTMLElement | null>, first: Size) {
  const [size, setSize] = useState(first);
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width > 0 && height > 0)
        setSize((before) =>
          before.width === width && before.height === height
            ? before
            : { width, height },
        );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

export function IconButton({
  label,
  children,
  ...props
}: { label: string; children: ReactNode } & Omit<
  React.ComponentProps<typeof Button>,
  "children"
>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </Button>
  );
}

export function FullScreenButton({
  full,
  onToggle,
}: {
  full: boolean;
  onToggle: () => void;
}) {
  return (
    <IconButton
      label={full ? "Leave full screen" : "Full screen"}
      onClick={onToggle}
    >
      {full ? <MinimizeIcon /> : <MaximizeIcon />}
    </IconButton>
  );
}

export const LoadIcon = () => (
  <span
    aria-hidden="true"
    className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent"
  >
    <GaugeIcon className="size-4" strokeWidth={1.6} />
  </span>
);
