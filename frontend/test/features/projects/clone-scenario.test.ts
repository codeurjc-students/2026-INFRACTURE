import { describe, expect, it } from "vitest";
import {
  codePointLength,
  defaultCopyName,
  disabledCopyReason,
  disabledTemplateNames,
  loginRedirectPath,
} from "~/features/projects/clone-scenario";

describe("clone-scenario helpers", () => {
  it("builds default copy names within 30 code points", () => {
    expect(defaultCopyName("Cold cache", true)).toBe("Cold cache (copy)");
    expect(defaultCopyName("Cold cache", false)).toBe("Cold cache");

    const trimmed = defaultCopyName("Very long scenario name 123456", true);
    expect(trimmed).toBe("Very long scenario name (copy)");
    expect(codePointLength(trimmed)).toBe(30);

    const emojiCopy = defaultCopyName("🚀".repeat(28), true);
    expect(emojiCopy.endsWith(" (copy)")).toBe(true);
    expect(codePointLength(emojiCopy)).toBe(30);
  });

  it("detects disabled templates only when both graph and enabled catalogue are loaded", () => {
    const graph = {
      components: [
        {
          key: "a",
          templateKey: "http-service",
          type: "HTTP_SERVICE" as const,
          name: "api",
          position: { x: 0, y: 0 },
          profile: "STATELESS",
          parameters: {},
        },
        {
          key: "b",
          templateKey: "redis",
          type: "REDIS" as const,
          name: "cache",
          position: { x: 100, y: 0 },
          profile: "DEFAULT",
          parameters: {},
        },
      ],
    };

    expect(disabledTemplateNames(graph, [{ key: "http-service" }])).toEqual([
      "Redis",
    ]);
    expect(
      disabledTemplateNames(graph, [
        { key: "http-service" },
        { key: "redis" },
      ]),
    ).toEqual([]);
    expect(disabledTemplateNames(graph, null)).toEqual([]);
    expect(disabledTemplateNames(null, [{ key: "http-service" }])).toEqual([]);
    expect(disabledCopyReason([])).toBeNull();
    expect(disabledCopyReason(["PostgreSQL", "Redis"])).toBe(
      "Disabled: PostgreSQL, Redis",
    );
  });

  it("encodes return paths into login redirect URLs", () => {
    expect(loginRedirectPath("/discover/7/scenarios/12")).toBe(
      "/login?redirectTo=%2Fdiscover%2F7%2Fscenarios%2F12",
    );
    expect(loginRedirectPath("/discover/7")).toBe(
      "/login?redirectTo=%2Fdiscover%2F7",
    );
  });
});
