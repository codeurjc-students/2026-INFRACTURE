import { cn } from "cn";
import { MACHINE_SHAPES } from "./machine-shapes";

// The drawing of a component type. Decorative: the name is always next to it. The markup is constant.
export default function Machine({
  type,
  className,
}: Readonly<{ type: string; className?: string }>) {
  return (
    <svg
      viewBox="0 0 180 154"
      aria-hidden="true"
      className={cn("machine shrink-0", className)}
      dangerouslySetInnerHTML={{
        __html: MACHINE_SHAPES[type] ?? MACHINE_SHAPES.OTHER,
      }}
    />
  );
}
