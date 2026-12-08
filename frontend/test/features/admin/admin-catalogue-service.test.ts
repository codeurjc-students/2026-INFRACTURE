import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getAdminComponentTemplates,
  updateAdminComponentTemplate,
} from "~/features/admin/api/admin-catalogue-service";
import { apiFetch } from "~/shared/api/api-fetch";

vi.mock("~/shared/api/api-fetch");

afterEach(() => {
  vi.clearAllMocks();
});

describe("admin catalogue service", () => {
  it("loads all fixed system templates from the admin endpoint", async () => {
    vi.mocked(apiFetch).mockResolvedValue([]);

    await getAdminComponentTemplates();

    expect(apiFetch).toHaveBeenCalledExactlyOnceWith(
      "/api/v1/admin/component-templates",
    );
  });

  it("patches template name, availability, or both by encoded key", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ key: "http-service" });

    await updateAdminComponentTemplate("http-service", { name: "Edge API" });
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/component-templates/http-service",
      {
        method: "PATCH",
        body: JSON.stringify({ name: "Edge API" }),
      },
    );

    await updateAdminComponentTemplate("http-service", { enabled: false });
    expect(apiFetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/component-templates/http-service",
      {
        method: "PATCH",
        body: JSON.stringify({ enabled: false }),
      },
    );
  });
});
