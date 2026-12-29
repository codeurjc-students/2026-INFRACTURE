import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CloneScenarioDialog from "~/features/projects/components/clone-scenario-dialog";
import CloneScenarioTrigger from "~/features/projects/components/clone-scenario-trigger";
import { HttpError } from "~/shared/api/api-fetch";

const getAllProjectsMock = vi.fn();
const getAllScenariosMock = vi.fn();
const cloneScenarioMock = vi.fn();
const getGraphMock = vi.fn();

vi.mock("~/features/projects/api/project-service", () => ({
  getAllProjects: (...args: unknown[]) => getAllProjectsMock(...args),
}));

vi.mock("~/features/projects/api/scenario-service", () => ({
  getAllScenarios: (...args: unknown[]) => getAllScenariosMock(...args),
  cloneScenario: (...args: unknown[]) => cloneScenarioMock(...args),
}));

vi.mock("~/features/scenario-canvas/api/graph-service", () => ({
  getGraph: (...args: unknown[]) => getGraphMock(...args),
}));

const PRIVATE_PROJECT = {
  id: 10,
  name: "Private Sandbox",
  description: null,
  visibility: "PRIVATE" as const,
  publishedAt: null,
  coverScenarioId: null,
  coverUrl: null,
  author: { username: "bob", displayName: "Bob", avatarUrl: null },
  starCount: 0,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

const PUBLIC_PROJECT = {
  ...PRIVATE_PROJECT,
  id: 20,
  name: "Shared Demos",
  visibility: "PUBLIC" as const,
  publishedAt: "2026-12-02T10:00:00Z",
};

const SOURCE_PROJECT = { id: 30, name: "Cache-Aside Workshop" };
const SOURCE_SCENARIO = {
  id: 101,
  name: "Baseline Read",
  description: "Reads through Redis",
};

function LocationDisplay() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname}
      {location.search}
    </output>
  );
}

function renderWithRouter(ui: React.ReactNode, initialEntry = "/discover/30/scenarios/101") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              {ui}
              <LocationDisplay />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("CloneScenarioDialog", () => {
  beforeEach(() => {
    getAllProjectsMock.mockReset();
    getAllScenariosMock.mockReset();
    cloneScenarioMock.mockReset();
    getGraphMock.mockReset();

    getAllProjectsMock.mockResolvedValue([PRIVATE_PROJECT, PUBLIC_PROJECT]);
    getAllScenariosMock.mockResolvedValue([]);
    getGraphMock.mockResolvedValue({ components: [], connections: [], workload: null, revision: 1, issues: [] });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows public visibility warning only when a public project is chosen and clones into a new private project", async () => {
    cloneScenarioMock.mockResolvedValue({
      projectId: 77,
      scenario: {
        id: 505,
        name: "My Baseline",
        description: "Reads through Redis",
        revision: 2,
        createdAt: "2026-12-10T10:00:00Z",
        updatedAt: "2026-12-10T10:00:00Z",
      },
    });
    const onOpenChange = vi.fn();

    renderWithRouter(
      <CloneScenarioDialog
        open
        onOpenChange={onOpenChange}
        mode="clone"
        sourceProject={SOURCE_PROJECT}
        sourceScenario={SOURCE_SCENARIO}
        sourceComponentCount={3}
        returnTo="/discover/30/scenarios/101"
      />,
    );

    // Defaults to "New private project" with no public warning.
    expect(screen.queryByText(/Public · visible on Discover/i)).toBeNull();
    const publicRadio = await screen.findByRole("radio", {
      name: /Shared Demos, public/i,
    });
    fireEvent.click(publicRadio);
    expect(screen.getByText(/Public · visible on Discover/i)).toBeTruthy();

    // Switching to private removes the warning.
    fireEvent.click(screen.getByRole("radio", { name: /Private Sandbox, private/i }));
    expect(screen.queryByText(/Public · visible on Discover/i)).toBeNull();

    // Switch back to new private project, edit names, and submit.
    fireEvent.click(screen.getByRole("radio", { name: /New private project/i }));
    fireEvent.change(screen.getByLabelText("Project name"), {
      target: { value: "My Cache Lab" },
    });
    fireEvent.change(screen.getByLabelText("Scenario name"), {
      target: { value: "My Baseline" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Clone" }));

    await waitFor(() => {
      expect(cloneScenarioMock).toHaveBeenCalledWith("30", "101", {
        newProjectName: "My Cache Lab",
        newProjectDescription: null,
        name: "My Baseline",
        description: "Reads through Redis",
      });
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getByTestId("location").textContent).toBe("/projects/77/scenarios/505");
  });

  it("auto-updates default (copy) name when switching destinations until user edits it, and shows unsaved cue", async () => {
    getAllProjectsMock.mockResolvedValue([
      { ...PRIVATE_PROJECT, id: 30, name: "Cache-Aside Workshop" },
      PUBLIC_PROJECT,
    ]);

    renderWithRouter(
      <CloneScenarioDialog
        open
        onOpenChange={vi.fn()}
        mode="duplicate"
        sourceProject={SOURCE_PROJECT}
        sourceScenario={SOURCE_SCENARIO}
        sourceComponentCount={2}
        returnTo="/projects/30/scenarios/101"
        hasUnsavedChanges
      />,
      "/projects/30/scenarios/101",
    );

    const nameInput = screen.getByLabelText<HTMLInputElement>("Scenario name");
    expect(nameInput.value).toBe("Baseline Read (copy)");
    expect(screen.getByText("Saved revision only")).toBeTruthy();

    // Moving to another project removes the "(copy)" suffix automatically.
    const otherRadio = await screen.findByRole("radio", {
      name: /Shared Demos, public/i,
    });
    fireEvent.click(otherRadio);
    expect(nameInput.value).toBe("Baseline Read");

    // Once user types, switching back never overwrites their custom name.
    fireEvent.change(nameInput, { target: { value: "Custom experiment" } });
    fireEvent.click(screen.getByRole("radio", { name: /Cache-Aside Workshop, private/i }));
    expect(nameInput.value).toBe("Custom experiment");
  });

  it("prevents duplicate requests on rapid double-click before React re-renders and blocks closing while submitting", async () => {
    let resolveClone!: (value: unknown) => void;
    cloneScenarioMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveClone = resolve;
        }),
    );
    const onOpenChange = vi.fn();

    renderWithRouter(
      <CloneScenarioDialog
        open
        onOpenChange={onOpenChange}
        mode="clone"
        sourceProject={SOURCE_PROJECT}
        sourceScenario={SOURCE_SCENARIO}
        sourceComponentCount={2}
        returnTo="/discover/30/scenarios/101"
      />,
    );

    await screen.findByRole("radio", { name: /Private Sandbox/i });
    const submitButton = screen.getByRole("button", { name: "Clone" });

    // Fire two synchronous clicks inside one act before React re-renders the disabled state.
    act(() => {
      fireEvent.click(submitButton);
      fireEvent.click(submitButton);
    });

    expect(cloneScenarioMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    // Escape while in-flight must not close the dialog.
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    await act(async () => {
      resolveClone({
        projectId: 77,
        scenario: {
          id: 505,
          name: "Baseline Read",
          description: null,
          revision: 2,
          createdAt: "2026-12-10T10:00:00Z",
          updatedAt: "2026-12-10T10:00:00Z",
        },
      });
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows inline error notice on 409 disabled template and redirects to returnTo on 401", async () => {
    cloneScenarioMock.mockRejectedValueOnce(
      new HttpError(409, "Cannot copy this scenario because component template Redis is disabled"),
    );
    const onOpenChange = vi.fn();

    renderWithRouter(
      <CloneScenarioDialog
        open
        onOpenChange={onOpenChange}
        mode="duplicate"
        sourceProject={SOURCE_PROJECT}
        sourceScenario={SOURCE_SCENARIO}
        sourceComponentCount={2}
        returnTo="/projects/30/scenarios/101"
      />,
      "/projects/30/scenarios/101",
    );

    await screen.findByRole("radio", { name: /Private Sandbox/i });
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

    expect(
      await screen.findByText(/component template Redis is disabled/i),
    ).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    // Expired session redirects to the caller's exact returnTo path (private route, not /discover).
    cloneScenarioMock.mockRejectedValueOnce(new HttpError(404, "Scenario or destination project not found"));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(
      await screen.findByText(/scenario or destination project is no longer available/i),
    ).toBeTruthy();

    cloneScenarioMock.mockRejectedValueOnce(new HttpError(401, "Unauthorized"));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

    await waitFor(() => {
      expect(screen.getByTestId("location").textContent).toBe(
        "/login?redirectTo=%2Fprojects%2F30%2Fscenarios%2F101",
      );
    });
  });

  it("still shows the public target warning when duplicating inside a public project even if loading own projects fails", async () => {
    getAllProjectsMock.mockRejectedValueOnce(new Error("Network error"));

    renderWithRouter(
      <CloneScenarioDialog
        open
        onOpenChange={vi.fn()}
        mode="duplicate"
        sourceProject={{ ...SOURCE_PROJECT, visibility: "PUBLIC" }}
        sourceScenario={SOURCE_SCENARIO}
        sourceComponentCount={2}
        returnTo="/projects/30/scenarios/101"
      />,
      "/projects/30/scenarios/101",
    );

    expect(screen.getByText(/Public · visible on Discover/i)).toBeTruthy();
    expect(await screen.findByText(/Could not load your projects/i)).toBeTruthy();
    expect(screen.getByText(/Public · visible on Discover/i)).toBeTruthy();
  });
});

describe("CloneScenarioTrigger", () => {
  it("disables trigger directly with accessible reason when a component template is disabled and never opens modal", () => {
    renderWithRouter(
      <CloneScenarioTrigger
        mode="clone"
        sourceProject={SOURCE_PROJECT}
        sourceScenario={SOURCE_SCENARIO}
        sourceComponentCount={2}
        disabledTemplates={["Redis"]}
        signedIn
        returnTo="/discover/30/scenarios/101"
      />,
    );

    const button = screen.getByRole("button", {
      name: "Clone Baseline Read unavailable",
    });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("Disabled: Redis");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Disabled: Redis");

    fireEvent.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("links visitors to login with the exact returnTo path", () => {
    renderWithRouter(
      <CloneScenarioTrigger
        mode="clone"
        sourceProject={SOURCE_PROJECT}
        sourceScenario={SOURCE_SCENARIO}
        sourceComponentCount={2}
        disabledTemplates={[]}
        signedIn={false}
        returnTo="/discover/30"
      />,
      "/discover/30",
    );

    const link = screen.getByRole("link", {
      name: /Sign in to clone Baseline Read/i,
    });
    expect(link).toHaveAttribute("href", "/login?redirectTo=%2Fdiscover%2F30");
  });
});
