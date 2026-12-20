import { cn } from "cn";
import Machine from "~/components/machine";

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

// The drawing of the type at icon size. Each type is recognised by its shape and name, never by a colour.
export default function ComponentIcon({
  type,
  className,
}: Readonly<{
  type: string;
  className?: string;
}>) {
  return <Machine type={type} className={cn("h-8 w-9.5", className)} />;
}
