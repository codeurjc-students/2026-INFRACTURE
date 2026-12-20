const SUMMARIES: Record<string, string> = {
  HTTP_SERVICE:
    "An API that answers requests and calls whatever it depends on. You set its latency and error rate.",
  WORKER:
    "Takes jobs from a queue and writes the result. Concurrency decides how fast a backlog drains.",
  POSTGRESQL:
    "A real database, seeded with rows Infracture controls, so every run starts from the same data.",
  REDIS:
    "A cache with no persistence. Lose it and find out who was quietly relying on it.",
  RABBITMQ:
    "A broker with one controlled queue. Queue depth on the canvas comes straight from it.",
  LOAD_BALANCER:
    "Spreads traffic across replicas and stops sending to the ones that fail their health check.",
};

// What a component type does, in a sentence. Undefined for types the app does not know yet.
export function summariseComponent(type: string): string | undefined {
  return SUMMARIES[type];
}
