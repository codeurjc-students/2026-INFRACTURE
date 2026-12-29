import "../react-flow-mocks";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getComponentContracts,
  getComponentTemplates,
} from "~/features/component-catalogue/api/component-template-service";
import { getPublicProject } from "~/features/projects/api/project-service";
import { getPublicScenario } from "~/features/projects/api/scenario-service";
import type { ProjectDTO } from "~/features/projects/model/ProjectDTO";
import type { ScenarioDTO } from "~/features/projects/model/ScenarioDTO";
import { getPublicGraph } from "~/features/scenario-canvas/api/graph-service";
import type { PublicScenarioGraphDTO } from "~/features/scenario-canvas/model/PublicScenarioGraphDTO";
import PublicScenarioRoute, {
  clientLoader,
  ErrorBoundary,
} from "~/routes/public-scenario";
import { HttpError } from "~/shared/api/api-fetch";
import {
  componentContracts,
  httpService,
  postgresql,
  redis,
} from "../fixtures/component-templates";

function templatePage() {
  const content = [httpService, redis, postgresql];
  return {
    content,
    page: { size: 100, totalElements: content.length, totalPages: 1, number: 0 },
  };
}

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");
vi.mock("~/features/scenario-canvas/api/graph-service");
vi.mock("~/features/component-catalogue/api/component-template-service");

const publicProject: ProjectDTO = {
  id: 7,
  name: "Cache lab",
  description: "Redis in front of PostgreSQL.",
  visibility: "PUBLIC",
  publishedAt: "2026-10-21T10:00:00Z",
  coverScenarioId: 11,
  coverUrl: null,
  author: {
    username: "alice",
    displayName: "Alice",
  },
  starCount: 0,
  createdAt: "2026-10-18T10:00:00Z",
  updatedAt: "2026-10-21T10:00:00Z",
};

const publicScenario: ScenarioDTO = {
  id: 11,
  name: "Cold cache",
  description: "Redis starts empty under repeated reads.",
  revision: 3,
  createdAt: "2026-10-20T10:00:00Z",
  updatedAt: "2026-10-21T10:00:00Z",
};

const apiKey = "11111111-1111-4111-8111-111111111111";
const cacheKey = "22222222-2222-4222-8222-222222222222";

const populatedGraph: PublicScenarioGraphDTO = {
  revision: 3,
  components: [
    {
      key: apiKey,
      templateKey: "http-service",
      type: "HTTP_SERVICE",
      name: "orders-api",
      position: { x: 100, y: 120 },
      profile: "CACHE_ASIDE",
      parameters: { responseDelayMs: 45, extendedParam: 7 },
    },
    {
      key: cacheKey,
      templateKey: "redis",
      type: "REDIS",
      name: "orders-cache",
      position: { x: 420, y: 120 },
      profile: "DEFAULT",
      parameters: {},
    },
  ],
  connections: [{ sourceKey: apiKey, port: "cache", targetKey: cacheKey }],
  workload: {
    targetKey: apiKey,
    profile: "REPEATED_READ",
    parameters: {
      requestsPerSecond: 15,
      virtualUsers: 3,
      durationSeconds: 90,
      datasetSize: 20,
    },
    seed: 42,
  },
};

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function PublicScenarioTestRoute() {
  const loaderData = useLoaderData() as Awaited<
    ReturnType<typeof clientLoader>
  >;
  return <PublicScenarioRoute loaderData={loaderData} />;
}

function renderPublicScenario(projectId = "7", scenarioId = "11") {
  const router = createMemoryRouter(
    [
      {
        id: "routes/public-layout",
        loader: () => ({ user: null }),
        Component: Outlet,
        children: [
          {
            path: "/discover/:projectId/scenarios/:scenarioId",
            loader: clientLoader as never,
            Component: PublicScenarioTestRoute,
            ErrorBoundary,
          },
          { path: "/discover", Component: () => <p>Discover page</p> },
          {
            path: "/discover/:projectId",
            Component: () => <p>Public project page</p>,
          },
        ],
      },
    ],
    { initialEntries: [`/discover/${projectId}/scenarios/${scenarioId}`] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

function mockPopulatedGraph(graph: PublicScenarioGraphDTO = populatedGraph) {
  vi.mocked(getPublicProject).mockResolvedValue(publicProject);
  vi.mocked(getPublicScenario).mockResolvedValue(publicScenario);
  vi.mocked(getPublicGraph).mockResolvedValue(graph);
  vi.mocked(getComponentTemplates).mockResolvedValue(templatePage());
  vi.mocked(getComponentContracts).mockResolvedValue(componentContracts);
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("public scenario route", () => {
  it("renders the complete read-only graph and inspector without editing, run or history controls", async () => {
    mockPopulatedGraph();
    renderPublicScenario();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cold cache" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("orders-api")).toBeInTheDocument();
    expect(await screen.findByText("orders-cache")).toBeInTheDocument();
    expect(screen.getByText("Read-only")).toBeInTheDocument();

    // No editing, save, Run, Stop or history controls exist anywhere in the DOM.
    expect(
      screen.queryByRole("button", { name: /Save|Run|Stop|Activity|Delete/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Add load|Remove load/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    // Open the keyboard-accessible Components directory and inspect a node.
    fireEvent.click(screen.getByRole("button", { name: "Components (2)" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    fireEvent.click(
      within(inspector).getByRole("button", { name: /orders-api/ }),
    );

    expect(
      within(inspector).getByRole("heading", { level: 2, name: "orders-api" }),
    ).toBeInTheDocument();
    const config = within(inspector).getByLabelText("Component configuration");
    expect(config).toHaveTextContent("CACHE_ASIDE");
    expect(config).toHaveTextContent("responseDelayMs");
    expect(config).toHaveTextContent("45");
    expect(config).toHaveTextContent("extendedParam");
    expect(config).toHaveTextContent("7");
    expect(
      within(inspector).queryByRole("button", {
        name: /Remove connection|Delete component/i,
      }),
    ).not.toBeInTheDocument();

    // Follow a connection from the inspector to jump to the connected component.
    fireEvent.click(
      within(inspector).getByRole("button", { name: /Cache → orders-cache/ }),
    );
    expect(
      within(inspector).getByRole("heading", {
        level: 2,
        name: "orders-cache",
      }),
    ).toBeInTheDocument();
    expect(
      within(inspector).getByRole("button", { name: /orders-api → Cache/ }),
    ).toBeInTheDocument();

    // Inspect Load configuration read-only.
    fireEvent.click(screen.getByRole("button", { name: "Load" }));
    const loadConfig = within(inspector).getByLabelText("Load configuration");
    expect(loadConfig).toHaveTextContent("REPEATED_READ");
    expect(loadConfig).toHaveTextContent("15");
    expect(loadConfig).toHaveTextContent("42");

    // Jump from Load target back to orders-api, then inspect Details.
    fireEvent.click(
      within(inspector).getByRole("button", { name: "orders-api" }),
    );
    expect(
      within(inspector).getByRole("heading", { level: 2, name: "orders-api" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(
      within(inspector).getByText("Redis starts empty under repeated reads."),
    ).toBeInTheDocument();
    expect(
      within(inspector).getByRole("link", { name: "Alice (@alice)" }),
    ).toHaveAttribute("href", "/users/alice");
    expect(
      within(inspector).getByRole("link", { name: "Cache lab" }),
    ).toHaveAttribute("href", "/discover/7");
  });

  it("supports keyboard pan/zoom/escape on a focusable canvas and renders an empty read-only state", async () => {
    mockPopulatedGraph({
      revision: 1,
      components: [],
      connections: [],
      workload: null,
    });
    renderPublicScenario();

    expect(
      await screen.findByRole("heading", { name: "No components yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("This public scenario does not contain any components."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load" }));
    expect(
      screen.getByText("This scenario has no load configured."),
    ).toBeInTheDocument();

    const canvas = screen.getByLabelText("Read-only scenario canvas");
    expect(canvas).toHaveAttribute("tabindex", "0");
    canvas.focus();

    const viewport = document.querySelector<HTMLElement>(
      ".react-flow__viewport",
    )!;
    expect(viewport).toBeInTheDocument();
    const initialTransform = viewport.style.transform;

    // Zoom in and pan with keyboard, verifying real viewport transform updates.
    fireEvent.keyDown(canvas, { key: "+" });
    await waitFor(() =>
      expect(viewport.style.transform).not.toBe(initialTransform),
    );
    const zoomedTransform = viewport.style.transform;

    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    await waitFor(() =>
      expect(viewport.style.transform).not.toBe(zoomedTransform),
    );

    fireEvent.keyDown(canvas, { key: "-" });
    fireEvent.keyDown(canvas, { key: "0" });
    fireEvent.keyDown(canvas, { key: "Escape" });

    expect(
      screen.queryByRole("complementary", { name: "Inspector" }),
    ).not.toBeInTheDocument();
  });

  it("scrolls the inspector into view when selecting a component on mobile", async () => {
    const originalMatchMedia = window.matchMedia;
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      media: "(max-width: 1023px)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as never;
    try {
      mockPopulatedGraph();
      renderPublicScenario();

      expect(
        await screen.findByRole("heading", { level: 1, name: "Cold cache" }),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Components (2)" }));
      expect(scrollIntoView).toHaveBeenCalled();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("shows not found for private, withdrawn, missing or malformed public scenario URLs", async () => {
    vi.mocked(getPublicProject).mockRejectedValue(
      new HttpError(404, "Project not found"),
    );
    vi.mocked(getPublicScenario).mockRejectedValue(
      new HttpError(404, "Project not found"),
    );
    vi.mocked(getPublicGraph).mockRejectedValue(
      new HttpError(404, "Project not found"),
    );
    vi.mocked(getComponentTemplates).mockResolvedValue(templatePage());
    vi.mocked(getComponentContracts).mockResolvedValue(componentContracts);
    renderPublicScenario("99", "11");

    expect(
      await screen.findByRole("heading", { name: "Scenario not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Discover" }),
    ).toHaveAttribute("href", "/discover");
  });

  it("recovers cleanly when loading fails with a transient server error", async () => {
    vi.mocked(getPublicProject)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(publicProject);
    vi.mocked(getPublicScenario)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(publicScenario);
    vi.mocked(getPublicGraph)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(populatedGraph);
    vi.mocked(getComponentTemplates).mockResolvedValue(templatePage());
    vi.mocked(getComponentContracts).mockResolvedValue(componentContracts);
    renderPublicScenario();

    expect(
      await screen.findByRole("heading", { name: "Scenario unavailable" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cold cache" }),
    ).toBeInTheDocument();
  });

  it("renders disabled-template nodes with contract port labels and friendly type fallback", async () => {
    mockPopulatedGraph();
    vi.mocked(getComponentTemplates).mockResolvedValue({
      content: [redis, postgresql],
      page: { size: 100, totalElements: 2, totalPages: 1, number: 0 },
    });
    renderPublicScenario();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Cold cache" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Components (2)" }));
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    fireEvent.click(
      within(inspector).getByRole("button", { name: /orders-api/ }),
    );

    expect(within(inspector).getByText("HTTP Service")).toBeInTheDocument();
    expect(inspector).toHaveTextContent("Cache → orders-cache");
  });

  it("returns focus to a button pressed as soon as the page shows", async () => {
    mockPopulatedGraph();
    // The observer runs right after the first paint, before React has run its effects.
    const pressed = new Promise<HTMLElement>((resolve) => {
      new MutationObserver((_, observer) => {
        const button = document.querySelector<HTMLElement>('button[aria-label="Details"]');
        if (!button) return;
        observer.disconnect();
        button.focus();
        button.click();
        resolve(button);
      }).observe(document.body, { childList: true, subtree: true });
    });
    renderPublicScenario();

    const detailsButton = await pressed;
    const inspector = await screen.findByRole("complementary", { name: "Inspector" });
    await waitFor(() => expect(inspector).toHaveFocus());
    fireEvent.keyDown(inspector, { key: "Escape" });

    await waitFor(() => expect(detailsButton).toHaveFocus());
  });

  it("restores keyboard focus when closing the read-only inspector with Close or Escape", async () => {
    mockPopulatedGraph();
    renderPublicScenario();

    const detailsButton = await screen.findByRole("button", {
      name: "Details",
    });
    detailsButton.focus();
    fireEvent.click(detailsButton);

    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    await waitFor(() => expect(inspector).toHaveFocus());

    fireEvent.keyDown(inspector, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Inspector" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(detailsButton).toHaveFocus());

    fireEvent.click(detailsButton);
    const reopened = screen.getByRole("complementary", { name: "Inspector" });
    fireEvent.click(
      within(reopened).getByRole("button", { name: "Close details" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Inspector" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(detailsButton).toHaveFocus());

    // Selecting a node directly after opening Details and closing it returns focus to that node, not Details.
    fireEvent.click(detailsButton);
    const apiNode = document.querySelector<HTMLElement>(
      '.react-flow__node[data-id="11111111-1111-4111-8111-111111111111"]',
    )!;
    fireEvent.click(apiNode);
    const nodeInspector = screen.getByRole("complementary", {
      name: "Inspector",
    });
    fireEvent.click(
      within(nodeInspector).getByRole("button", { name: "Close inspector" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", { name: "Inspector" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(apiNode).toHaveFocus());
    expect(detailsButton).not.toHaveFocus();
  });

  it("links visitors to sign in returning to the scenario and disables Clone when a component template is disabled", async () => {
    vi.mocked(getPublicProject).mockResolvedValue(publicProject);
    vi.mocked(getPublicScenario).mockResolvedValue(publicScenario);
    vi.mocked(getPublicGraph).mockResolvedValue(populatedGraph);
    vi.mocked(getComponentTemplates).mockResolvedValue(templatePage());
    vi.mocked(getComponentContracts).mockResolvedValue(componentContracts);

    renderPublicScenario();

    const visitorClone = await screen.findByRole("link", {
      name: "Sign in to clone Cold cache",
    });
    expect(visitorClone).toHaveAttribute(
      "href",
      "/login?redirectTo=%2Fdiscover%2F7%2Fscenarios%2F11",
    );

    // When Redis is missing from the enabled catalogue, Clone is disabled directly with its reason.
    vi.mocked(getComponentTemplates).mockResolvedValue({
      content: [httpService, postgresql],
      page: { size: 100, totalElements: 2, totalPages: 1, number: 0 },
    });
    renderPublicScenario();

    const disabledClone = await screen.findByRole("button", {
      name: "Clone Cold cache unavailable",
    });
    expect(disabledClone).toHaveAttribute("aria-disabled", "true");
    expect(disabledClone).toHaveAccessibleDescription("Disabled: Redis");
  });
});
