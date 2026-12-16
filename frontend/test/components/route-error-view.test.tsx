import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Link } from "react-router";
import { describe, expect, it, vi } from "vitest";

import RouteErrorView, {
  SessionExpiredView,
} from "~/components/route-error-view";

describe("RouteErrorView", () => {
  it("renders a 404 state without alert role and shows recovery actions", () => {
    render(
      <MemoryRouter>
        <RouteErrorView
          status="404"
          title="Page not found"
          description="The requested page could not be found."
          actions={<Link to="/discover">Discover projects</Link>}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Page not found" }),
    ).toBeInTheDocument();
    expect(screen.getByText("404")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Discover projects" }),
    ).toHaveAttribute("href", "/discover");
  });

  it("renders a recoverable server error with alert role, heading level and retry button", () => {
    const onRetry = vi.fn();
    render(
      <RouteErrorView
        status="500"
        title="Projects unavailable"
        description="Your projects could not be loaded. Try again in a moment."
        alert
        headingLevel="h2"
        onRetry={onRetry}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "Projects unavailable" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your projects could not be loaded. Try again in a moment.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("renders SessionExpiredView with a Sign in link preserving redirectTo", () => {
    render(
      <MemoryRouter initialEntries={["/history?result=FAILED"]}>
        <SessionExpiredView headingLevel="h2" />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "Session expired" }),
    ).toBeInTheDocument();
    expect(screen.getByText("401")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your session has expired. Sign in again to continue.",
    );
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?redirectTo=%2Fhistory%3Fresult%3DFAILED",
    );
  });
});
