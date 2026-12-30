import { describe, expect, it } from "vitest";
import { cleanLine } from "~/features/execution-history/components/run-events";

const names = new Map([["5b588715-7ee0-4688-9a87-66f1f51496d0", "orders-api"]]);

describe("log lines", () => {
  it("leave out the colours and the date, which are for a terminal", () => {
    expect(
      cleanLine(
        "\u001b[38;5;87m2026-12-30 10:30:58.799690+00:00 [info] <0.9.0> Ready\u001b[0m",
        names,
      ),
    ).toBe("[info] <0.9.0> Ready");
    expect(cleanLine("2026-12-30T10:30:58.799Z  INFO Started", names)).toBe(
      "INFO Started",
    );
  });

  it("call a component by its name", () => {
    expect(
      cleanLine("servers/c-5b588715-7ee0-4688-9a87-66f1f51496d0 is UP", names),
    ).toBe("servers/orders-api is UP");
    const stranger = "c-00000000-7ee0-4688-9a87-66f1f51496d0";
    expect(cleanLine(stranger, names)).toBe(stranger);
  });
});
