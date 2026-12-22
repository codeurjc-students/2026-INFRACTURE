import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPublicProfile } from "~/features/auth/api/public-profile-service";
import { getPublicProjects } from "~/features/projects/api/project-service";
import { getPublicScenarios } from "~/features/projects/api/scenario-service";
import { getPublicGraph } from "~/features/scenario-canvas/api/graph-service";
import DiscoverRoute, { clientLoader } from "~/routes/discover";

const nodeFetch = globalThis.fetch;

beforeAll(() => {
  // Node does not resolve relative URLs against the page, as a browser does.
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    nodeFetch(new URL(String(input), window.location.origin), init),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterAll(() => vi.unstubAllGlobals());

describe("examples served by the real API", () => {
  it("lists ten public examples with their designs, adds the rest with More results and filters by block", async () => {
    const Stub = createRoutesStub([
      {
        path: "/discover",
        Component: DiscoverRoute as never,
        loader: clientLoader as never,
        HydrateFallback: () => null,
      },
    ]);
    render(<Stub initialEntries={["/discover?view=search"]} />);

    expect(await screen.findByText("Hello HTTP")).toBeInTheDocument();
    expect(screen.getByText("Showing 10 of 12")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/^Uses /)).toHaveLength(10));

    fireEvent.click(screen.getByRole("button", { name: "More results" }));

    expect(await screen.findByText("Showing 12 of 12")).toBeInTheDocument();
    expect(screen.getByText("Hello HTTP")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add Load Balancer" }));

    await waitFor(() =>
      expect(screen.queryByText("Hello HTTP")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Complete platform")).toBeInTheDocument();
  });

  it("reads an example author and a graph with the six component types", async () => {
    const marta = await getPublicProfile("marta");
    expect(marta.displayName).toBe("Marta");
    expect(marta.avatarUrl).toContain("/api/v1/public/users/marta/avatar");

    const found = await getPublicProjects({ q: "Complete platform" });
    const projectId = String(found.content[0].id);
    const scenarios = await getPublicScenarios(projectId);
    const graph = await getPublicGraph(
      projectId,
      String(scenarios.content[0].id),
    );

    expect(new Set(graph.components.map(({ type }) => type))).toEqual(
      new Set([
        "HTTP_SERVICE",
        "WORKER",
        "POSTGRESQL",
        "REDIS",
        "RABBITMQ",
        "LOAD_BALANCER",
      ]),
    );
    expect(graph.workload?.profile).toBe("TASK_PRODUCER");
  });
});
