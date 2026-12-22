import { MaximizeIcon, MinimizeIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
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

// The figures of the load, beside the title of the run.
export function Headline({
  figures,
}: {
  figures: [label: string, value: string, failed?: boolean][];
}) {
  return (
    <dl className="run-headline">
      {figures.map(([label, value, failed]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className={failed ? "is-failed" : undefined}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
