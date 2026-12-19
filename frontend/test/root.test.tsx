import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ErrorBoundary, Layout } from "~/root";
import { HttpError } from "~/shared/api/api-fetch";

function renderError(error: unknown) {
  render(
    ErrorBoundary({
      error,
    } as Parameters<typeof ErrorBoundary>[0]),
  );
}

describe("application root", () => {
  it("always uses the dark theme", () => {
    expect(Layout({ children: null }).props).toMatchObject({
      className: "theme-dark",
    });
  });

  it("renders a not-found message for a 404 route response with recovery links", () => {
    renderError({
      status: 404,
      statusText: "Not Found",
      internal: true,
      data: "",
    });

    expect(
      screen.getByRole("heading", { name: "Page not found" }),
    ).toBeInTheDocument();
    expect(screen.getByText("404")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to home" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(
      screen.getByRole("link", { name: "Discover projects" }),
    ).toHaveAttribute("href", "/discover");
    expect(
      screen.getByRole("link", { name: "Component catalogue" }),
    ).toHaveAttribute("href", "/catalogue");
    expect(
      screen.getByText("The requested page could not be found."),
    ).toBeInTheDocument();
  });

  it("renders an access-denied message for a 403 error", () => {
    renderError(new HttpError(403, "Forbidden"));

    expect(
      screen.getByRole("heading", { name: "Access denied" }),
    ).toBeInTheDocument();
    expect(screen.getByText("403")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "You do not have permission to view this page.",
    );
    expect(screen.getByRole("link", { name: "Go to home" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("renders the diagnostic details and retry button for an unexpected error", () => {
    renderError(new Error("Unexpected catalogue failure"));

    expect(
      screen.getByRole("heading", { name: "Something broke" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Unexpected catalogue failure"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });
});
