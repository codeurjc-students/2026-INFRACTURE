import { describe, expect, it } from "vitest";
import { counterLabel } from "~/features/scenario-canvas/execution-counters";

describe("counterLabel", () => {
  it("names the counters it knows and puts the others in words", () => {
    expect(counterLabel("messages_ready")).toBe("Messages waiting");
    expect(counterLabel("queue_depth")).toBe("Queue depth");
  });
});
