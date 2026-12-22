import { CircleXIcon, TriangleAlertIcon } from "lucide-react";
import { cn } from "cn";

// "1 error", "2 warnings", or nothing for zero.
function count(value: number, noun: string) {
  if (value === 0) return "";
  return value === 1 ? `1 ${noun}` : `${value} ${noun}s`;
}

// The contract issues of a piece, under its name.
export default function IssueCount({
  errors,
  warnings,
}: Readonly<{ errors: number; warnings: number }>) {
  if (errors + warnings === 0) return null;
  return (
    <p
      className={cn(
        "mt-1 flex items-center gap-1.5 type-small font-[520]",
        errors > 0 ? "text-destructive" : "text-degraded-text",
      )}
    >
      {errors > 0 ? (
        <CircleXIcon className="size-3.5" aria-hidden />
      ) : (
        <TriangleAlertIcon className="size-3.5" aria-hidden />
      )}
      {[count(errors, "error"), count(warnings, "warning")]
        .filter(Boolean)
        .join(", ")}
    </p>
  );
}
