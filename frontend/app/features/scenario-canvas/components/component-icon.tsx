import {
  BoxIcon,
  CpuIcon,
  DatabaseIcon,
  LayersIcon,
  Rows3Icon,
  ServerIcon,
  SplitIcon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "cn";

// Each component type is recognised by its icon and name, never by a colour (DESIGN.md).
const ICONS: Record<string, LucideIcon> = {
  HTTP_SERVICE: ServerIcon,
  WORKER: CpuIcon,
  POSTGRESQL: DatabaseIcon,
  REDIS: LayersIcon,
  RABBITMQ: Rows3Icon,
  LOAD_BALANCER: SplitIcon,
};

const TYPE_LABELS: Record<string, string> = {
  HTTP_SERVICE: "HTTP Service",
  WORKER: "Worker",
  POSTGRESQL: "PostgreSQL",
  REDIS: "Redis",
  RABBITMQ: "RabbitMQ",
  LOAD_BALANCER: "Load Balancer",
};

export function formatComponentType(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

// The backend's constants in words: CACHE_ASIDE reads as "Cache aside".
export function formatProfile(profile: string): string {
  const words = profile
    .toLowerCase()
    .split("_")
    .map((word) =>
      ["http", "crud"].includes(word) ? word.toUpperCase() : word,
    )
    .join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// The type icon in a neutral square. Unknown types get a generic box.
export default function ComponentIcon({
  type,
  className,
}: Readonly<{
  type: string;
  className?: string;
}>) {
  const Icon = ICONS[type] ?? BoxIcon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-foreground",
        className,
      )}
    >
      <Icon className="size-4" strokeWidth={1.6} />
    </span>
  );
}
