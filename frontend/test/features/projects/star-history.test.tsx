import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TZ = "America/New_York";
});

import {
  getProjectStar,
  getPublicProjectStarHistory,
  starProject,
  unstarProject,
} from "~/features/projects/api/project-service";
import StarButton, {
  useProjectStarState,
} from "~/features/projects/components/star-button";
import StarHistorySection from "~/features/projects/components/star-history";
import type { StarHistoryDTO } from "~/features/projects/model/StarHistoryDTO";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/projects/api/project-service");

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function LoginEcho() {
  const { search } = useLocation();
  return <p>Login {new URLSearchParams(search).get("redirectTo")}</p>;
}

function renderWithRouter(element: React.ReactElement) {
  const router = createMemoryRouter(
    [
      { path: "/discover/7", element },
      { path: "/login", Component: LoginEcho },
    ],
    { initialEntries: ["/discover/7"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

const weeklyHistory: StarHistoryDTO = {
  grouping: "WEEK",
  recentStars: 11,
  firstStarDate: "2026-03-06",
  points: [
    { from: "2026-03-05", to: "2026-03-05", added: 0, total: 0 },
    { from: "2026-03-02", to: "2026-03-08", added: 3, total: 3 },
    { from: "2026-03-09", to: "2026-03-15", added: 0, total: 3 },
    { from: "2026-12-21", to: "2026-12-27", added: 10, total: 41 },
    { from: "2026-12-28", to: "2026-12-30", added: 1, total: 42 },
  ],
};

const singleStarHistory: StarHistoryDTO = {
  grouping: "DAY",
  recentStars: 1,
  firstStarDate: "2026-12-30",
  points: [
    { from: "2026-12-29", to: "2026-12-29", added: 0, total: 0 },
    { from: "2026-12-30", to: "2026-12-30", added: 1, total: 1 },
  ],
};

const emptyHistory: StarHistoryDTO = {
  grouping: "DAY",
  recentStars: 0,
  firstStarDate: null,
  points: [],
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("StarHistorySection", () => {
  it("renders cumulative weekly history, keyboard slider, disclaimer, sr-only summary and screen-reader table of non-zero periods", async () => {
    vi.mocked(getPublicProjectStarHistory).mockResolvedValue(weeklyHistory);
    renderWithRouter(<StarHistorySection projectId={7} />);

    expect(
      await screen.findByRole("heading", { level: 2, name: "Star history" }),
    ).toBeInTheDocument();
    expect(screen.getByText("11 new in the last 30 days")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Counts current stars only. Removing a star also removes it from the past.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("42 stars since 6 March 2026, 11 in the last 30 days."),
    ).toBeInTheDocument();

    const slider = await screen.findByRole("slider", { name: "Stars by week" });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      "This week: 42 stars, 1 new",
    );

    fireEvent.change(slider, { target: { value: "0" } });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      "5 Mar, before the first star: 0 stars",
    );
    fireEvent.change(slider, { target: { value: "1" } });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      "Week of 2 Mar: 3 stars, 3 new",
    );

    // No visible table toggle; semantic screen-reader table lists only periods with added > 0, latest first.
    expect(
      screen.queryByRole("button", { name: "Show as table" }),
    ).not.toBeInTheDocument();

    const table = screen.getByRole("table", {
      name: "New and total stars by week, in UTC, latest first",
    });
    expect(table).toHaveClass("sr-only");
    const rows = within(table).getAllByRole("row");
    // 1 header row + 3 data rows (zero-added week 9 Mar is omitted).
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent("This week142");
    expect(rows[2]).toHaveTextContent("21 Dec1041");
    expect(rows[3]).toHaveTextContent("2 Mar33");
  });

  it("renders a 1-star project cleanly and derives Today and UTC labels from the server series instead of browser clock", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Browser clock is a completely different year/day than the server series (2026-12-30).
    vi.setSystemTime(new Date("2025-01-15T03:00:00Z"));
    vi.mocked(getPublicProjectStarHistory).mockResolvedValue(singleStarHistory);

    renderWithRouter(<StarHistorySection projectId={7} />);

    const slider = await screen.findByRole("slider", { name: "Stars by day" });
    expect(slider).toHaveAttribute("aria-valuetext", "Today: 1 star, 1 new");
    expect(
      screen.getByText("1 star since 30 December 2026, 1 in the last 30 days."),
    ).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: "0" } });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      "29 Dec, before the first star: 0 stars",
    );
  });

  it("renders monthly grouping with None in the last 30 days when recentStars is zero", async () => {
    vi.mocked(getPublicProjectStarHistory).mockResolvedValue({
      grouping: "MONTH",
      recentStars: 0,
      firstStarDate: "2024-06-12",
      points: [
        { from: "2024-06-11", to: "2024-06-11", added: 0, total: 0 },
        { from: "2024-06-01", to: "2024-06-30", added: 5, total: 5 },
        { from: "2026-12-01", to: "2026-12-30", added: 0, total: 5 },
      ],
    });
    renderWithRouter(<StarHistorySection projectId={7} />);

    expect(await screen.findByText("None in the last 30 days")).toBeInTheDocument();
    const slider = await screen.findByRole("slider", { name: "Stars by month" });
    expect(slider).toHaveAttribute("aria-valuetext", "This month: 5 stars");
    fireEvent.change(slider, { target: { value: "1" } });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      "June 2024: 5 stars, 5 new",
    );
  });

  it("shows sign-in link in empty state for anonymous visitors", async () => {
    vi.mocked(getPublicProjectStarHistory).mockResolvedValue(emptyHistory);
    renderWithRouter(<StarHistorySection projectId={7} signedIn={false} />);

    expect(await screen.findByText("No stars yet")).toBeInTheDocument();
    expect(
      screen.getByText("Be the first, and its history starts today."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Sign in to star" }),
    ).toHaveAttribute("href", "/login?redirectTo=%2Fdiscover%2F7");
  });

  it("shows Copy public link in owner empty state and reports both clipboard success and failure", async () => {
    vi.mocked(getPublicProjectStarHistory).mockResolvedValue(emptyHistory);
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderWithRouter(<StarHistorySection projectId={7} owner />);

    const copyBtn = await screen.findByRole("button", {
      name: "Copy public link",
    });
    fireEvent.click(copyBtn);
    expect(await screen.findByText("Link copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(
      expect.stringMatching(/\/discover\/7$/),
    );

    fireEvent.click(copyBtn);
    expect(
      await screen.findByText("Could not copy the link"),
    ).toBeInTheDocument();
  });

  it("blocks empty-state Star before getProjectStar resolves, never sends DELETE on double click, and moves focus on transition", async () => {
    let resolveInitialStar!: (value: { starCount: number; starred: boolean }) => void;
    let resolveHistoryAfterStar!: (value: StarHistoryDTO) => void;
    vi.mocked(getProjectStar).mockImplementation(
      () => new Promise((resolve) => (resolveInitialStar = resolve)),
    );
    vi.mocked(starProject).mockResolvedValue({ starCount: 1, starred: true });
    vi.mocked(getPublicProjectStarHistory)
      .mockResolvedValueOnce(emptyHistory)
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveHistoryAfterStar = resolve)),
      );

    function Harness() {
      const starState = useProjectStarState({
        projectId: 7,
        initialCount: 0,
        enabled: true,
      });
      return (
        <StarHistorySection
          projectId={7}
          signedIn
          starState={starState}
        />
      );
    }

    renderWithRouter(<Harness />);
    const emptyStarBtn = await screen.findByRole("button", { name: "Star" });
    expect(emptyStarBtn).toHaveAttribute("aria-disabled", "true");

    // Click before getProjectStar resolves -> must NOT call starProject.
    fireEvent.click(emptyStarBtn);
    expect(starProject).not.toHaveBeenCalled();

    // Resolve initial star state -> button becomes ready.
    await act(async () => resolveInitialStar({ starCount: 0, starred: false }));
    await waitFor(() =>
      expect(emptyStarBtn).toHaveAttribute("aria-disabled", "false"),
    );

    // Click Star, then click again while history GET is still pending -> must NEVER call unstarProject.
    emptyStarBtn.focus();
    fireEvent.click(emptyStarBtn);
    await waitFor(() => expect(starProject).toHaveBeenCalledTimes(1));
    expect(emptyStarBtn).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(emptyStarBtn);
    expect(unstarProject).not.toHaveBeenCalled();

    // Resolve history -> chart appears and focus moves to section heading because emptyStarBtn unmounted while focused.
    await act(async () => resolveHistoryAfterStar(singleStarHistory));
    expect(
      await screen.findByRole("slider", { name: "Stars by day" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Star history" }),
    ).toHaveFocus();
  });

  it("shows a single inline error beside the empty-state Star button on failure and allows retrying", async () => {
    vi.mocked(getProjectStar).mockResolvedValue({ starCount: 0, starred: false });
    vi.mocked(starProject)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce({ starCount: 1, starred: true });
    vi.mocked(getPublicProjectStarHistory)
      .mockResolvedValueOnce(emptyHistory)
      .mockResolvedValueOnce(singleStarHistory);

    function SharedHarness() {
      const starState = useProjectStarState({
        projectId: 7,
        initialCount: 0,
        enabled: true,
      });
      return (
        <>
          <StarButton
            projectId={7}
            projectName="Cache lab"
            initialCount={0}
            signedIn
            canStar
            state={starState}
          />
          <StarHistorySection
            projectId={7}
            signedIn
            starState={starState}
          />
        </>
      );
    }

    renderWithRouter(<SharedHarness />);
    const section = await screen.findByRole("region", { name: "Star history" });
    const emptyStarBtn = await within(section).findByRole("button", {
      name: "Star",
    });
    await waitFor(() =>
      expect(emptyStarBtn).toHaveAttribute("aria-disabled", "false"),
    );

    fireEvent.click(emptyStarBtn);
    expect(await screen.findAllByText("Could not update star")).toHaveLength(1);
    expect(
      within(section).getByText("Could not update star"),
    ).toBeInTheDocument();
    expect(emptyStarBtn).toHaveAttribute("aria-disabled", "false");

    // Retrying succeeds and replaces the empty state with the chart.
    fireEvent.click(emptyStarBtn);
    expect(
      await screen.findByRole("slider", { name: "Stars by day" }),
    ).toBeInTheDocument();
  });

  it("ignores stale out-of-order refresh responses, replaces stale chart on failed refresh, handles 404 without retry, and preserves external focus", async () => {
    let resolveFirst!: (value: StarHistoryDTO) => void;
    let resolveSecond!: (value: StarHistoryDTO) => void;
    vi.mocked(getPublicProjectStarHistory)
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveFirst = resolve)),
      )
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveSecond = resolve)),
      )
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(singleStarHistory)
      .mockRejectedValueOnce(new HttpError(404, "Project not found"));

    const outsideButton = document.createElement("button");
    outsideButton.textContent = "Outside";
    document.body.appendChild(outsideButton);
    outsideButton.focus();

    const makeState = (syncVersion: number) => ({
      count: syncVersion,
      starred: syncVersion > 0,
      loaded: true,
      pending: false,
      error: null,
      errorSource: null as "header" | "empty" | null,
      syncVersion,
      toggle: vi.fn(),
      star: vi.fn(),
    });

    const router = createMemoryRouter(
      [
        {
          path: "/discover/7",
          element: (
            <StarHistorySection projectId={7} starState={makeState(0)} />
          ),
        },
      ],
      { initialEntries: ["/discover/7"] },
    );
    activeRouters.push(router);
    const { rerender } = render(
      <StarHistorySection projectId={7} starState={makeState(0)} />,
    );
    expect(screen.getByText("Loading star history…")).toBeInTheDocument();

    // Trigger second fetch before first resolves; resolve second first, then resolve stale first.
    rerender(<StarHistorySection projectId={7} starState={makeState(1)} />);
    await act(async () => resolveSecond(singleStarHistory));
    await act(async () => resolveFirst(emptyHistory));

    expect(
      screen.getByRole("slider", { name: "Stars by day" }),
    ).toBeInTheDocument();
    // External focus must NOT be stolen.
    expect(outsideButton).toHaveFocus();

    // Failed live refresh replaces the stale chart with Notice + Try again.
    rerender(<StarHistorySection projectId={7} starState={makeState(2)} />);
    expect(
      await screen.findByText("The chart could not be loaded"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("slider", { name: "Stars by day" }),
    ).not.toBeInTheDocument();

    // Clicking Try again recovers and moves focus to heading when Try again unmounts.
    const retryBtn = screen.getByRole("button", { name: "Try again" });
    retryBtn.focus();
    fireEvent.click(retryBtn);
    expect(
      await screen.findByRole("slider", { name: "Stars by day" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Star history" }),
    ).toHaveFocus();

    // 404 shows unpublished notice without Try again.
    rerender(<StarHistorySection projectId={7} starState={makeState(3)} />);
    expect(
      await screen.findByText("This project is no longer public."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();

    outsideButton.remove();
  });
});
