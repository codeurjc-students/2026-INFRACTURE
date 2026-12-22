import { cn } from "cn";

// The outline of a machine that is not there yet.
export default function EmptyCanvas({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 180 154"
      aria-hidden="true"
      fill="none"
      stroke="var(--connection)"
      strokeWidth={2}
      strokeDasharray="6 6"
      strokeLinejoin="round"
      className={cn("shrink-0", className)}
    >
      <path d="M90 26l56 28v58l-56 28-56-28V54z" />
      <path d="M34 54l56 28 56-28M90 82v58" strokeOpacity={0.6} />
    </svg>
  );
}
