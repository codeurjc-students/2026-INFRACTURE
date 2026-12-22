import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ErrorPage from "~/features/error-page/error-page";

function renderPage() {
  render(
    <ErrorPage
      status="404"
      title="Page not found"
      description="The requested page could not be found."
      exit={{ label: "Go home", href: "/" }}
    />,
  );
}

describe("ErrorPage", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the status, what happened and the way out", () => {
    renderPage();

    expect(screen.getByText("404")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Page not found" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("opens in the dark, turns the ceiling light on and lets the visitor switch it", async () => {
    renderPage();
    const lamp = screen.getByRole("button", { name: "Ceiling light" });
    expect(lamp).toHaveAttribute("aria-pressed", "false");

    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(lamp).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(lamp);
    expect(lamp).toHaveAttribute("aria-pressed", "false");
  });

  it("presses its only key with Enter from anywhere in the page", () => {
    const onClick = vi.fn();
    render(
      <ErrorPage
        status="500"
        title="Something broke"
        description="Try again."
        exit={{ label: "Try again", onClick }}
      />,
    );

    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onClick).toHaveBeenCalledOnce();

    screen.getByRole("button", { name: "Ceiling light" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(onClick).toHaveBeenCalledOnce();
  });
});
