import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getProjectDeletions } from "~/features/projects/api/project-service";
import { getScenarioDeletions } from "~/features/projects/api/scenario-service";
import PendingDeletions from "~/features/projects/components/pending-deletions";
import type { PendingDeletionDTO } from "~/features/projects/model/PendingDeletionDTO";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/projects/api/project-service");
vi.mock("~/features/projects/api/scenario-service");

const advancing: PendingDeletionDTO = { id: 3, name: "Old lab", error: null };
const stuck: PendingDeletionDTO = { ...advancing, error: "volume is in use" };
const action = vi.fn();
const loader = vi.fn();

async function renderDeletions(
  deletions: PendingDeletionDTO[],
  projectId?: number,
) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        loader: () => loader() ?? null,
        Component: () => (
          <PendingDeletions deletions={deletions} projectId={projectId} />
        ),
      },
      {
        path: "/projects/:projectId",
        action: async ({ request, params }) => {
          action(
            params.projectId,
            Object.fromEntries(await request.formData()),
          );
          return action.mock.results.at(-1)?.value ?? null;
        },
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  return router;
}

const poll = () => act(() => vi.advanceTimersByTimeAsync(2000));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("pending deletions", () => {
  it("follows a deletion through a backend restart until it finishes", async () => {
    vi.mocked(getProjectDeletions)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new HttpError(502, "Bad gateway"))
      .mockResolvedValueOnce([advancing])
      .mockResolvedValueOnce([]);
    await renderDeletions([advancing]);

    for (let attempt = 0; attempt < 3; attempt++) {
      await poll();
      expect(screen.getByText("Deleting Old lab…")).toBeInTheDocument();
      expect(screen.queryByText(/^Deleted/)).not.toBeInTheDocument();
    }
    await poll();

    expect(screen.queryByText("Deleting Old lab…")).not.toBeInTheDocument();
    expect(screen.getByText("Deleted Old lab.")).toBeInTheDocument();
    await poll();
    expect(getProjectDeletions).toHaveBeenCalledTimes(4);
  });

  it("shows why a scenario is not deleted yet and retries it", async () => {
    await renderDeletions([stuck], 7);

    expect(
      screen.getByText("Old lab is not deleted yet: volume is in use"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry deleting Old lab" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(action).toHaveBeenCalledWith("7", {
      intent: "delete-scenario",
      scenarioId: "3",
    });
    vi.mocked(getScenarioDeletions).mockResolvedValue([advancing]);
    await poll();
    expect(getScenarioDeletions).toHaveBeenCalledWith("7");
    expect(screen.queryByText(/not deleted yet/)).not.toBeInTheDocument();
  });

  it("retries a project through its own page action and says when that fails", async () => {
    action.mockReturnValue({ deletionError: "Try again in a moment." });
    await renderDeletions([stuck]);

    fireEvent.click(
      screen.getByRole("button", { name: "Retry deleting Old lab" }),
    );
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(action).toHaveBeenCalledWith("3", { intent: "delete-project" });
    expect(screen.getByText("Try again in a moment.")).toBeInTheDocument();
  });

  it("lets the route react when the session ended or the project is gone", async () => {
    vi.mocked(getScenarioDeletions).mockRejectedValue(
      new HttpError(404, "Project not found"),
    );
    await renderDeletions([advancing], 7);
    expect(loader).toHaveBeenCalledTimes(1);

    await poll();

    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("supports custom admin loader, retry target and formatted label", async () => {
    const customLoad = vi
      .fn()
      .mockResolvedValueOnce([
        { id: 9, name: "Shared Lab", ownerUsername: "alice", error: null },
      ])
      .mockResolvedValueOnce([]);
    const adminAction = vi.fn();
    const router = createMemoryRouter(
      [
        {
          path: "/",
          Component: () => (
            <PendingDeletions
              deletions={[
                {
                  id: 9,
                  name: "Shared Lab",
                  ownerUsername: "alice",
                  error: "volume in use",
                },
              ]}
              loadDeletions={customLoad}
              formatName={(item) => `${item.name} (@${item.ownerUsername})`}
              retryTarget={(item) => ({
                action: "/admin/projects",
                fields: { intent: "delete-project", projectId: String(item.id) },
              })}
            />
          ),
        },
        {
          path: "/admin/projects",
          action: async ({ request }) => {
            adminAction(Object.fromEntries(await request.formData()));
            return null;
          },
        },
      ],
      { initialEntries: ["/"] },
    );
    render(<RouterProvider router={router} />);
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(
      screen.getByText(
        "Shared Lab (@alice) is not deleted yet: volume in use",
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Retry deleting Shared Lab (@alice)",
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(adminAction).toHaveBeenCalledWith({
      intent: "delete-project",
      projectId: "9",
    });

    await poll();
    expect(customLoad).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Deleting Shared Lab (@alice)…"),
    ).toBeInTheDocument();
    await poll();
    expect(
      screen.getByText("Deleted Shared Lab (@alice)."),
    ).toBeInTheDocument();
  });
});
