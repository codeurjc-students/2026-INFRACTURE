import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import AppHeader from "~/components/app-header";

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function renderHeader(props?: { floatOnScroll?: boolean }) {
  const router = createMemoryRouter([
    {
      path: "/",
      Component: () => <AppHeader {...props} />,
    },
  ]);
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

function scrollTo(position: number) {
  vi.stubGlobal("scrollY", position);
  fireEvent.scroll(window);
}

afterEach(() => {
  vi.unstubAllGlobals();
  activeRouters.splice(0).forEach((router) => router.dispose());
});

describe("app header", () => {
  it("stays static across app pages regardless of scroll position", async () => {
    renderHeader();
    const header = await screen.findByRole("banner");

    expect(header).not.toHaveClass("is-floating");
    scrollTo(200);
    expect(header).not.toHaveClass("is-floating");
    scrollTo(2000);
    expect(header).not.toHaveClass("is-floating");
  });

  it("floats only when floatOnScroll is enabled and the page scrolls past the threshold", async () => {
    renderHeader({ floatOnScroll: true });
    const header = await screen.findByRole("banner");

    expect(header).not.toHaveClass("is-floating");
    scrollTo(48);
    expect(header).not.toHaveClass("is-floating");
    scrollTo(49);
    expect(header).toHaveClass("is-floating");
    scrollTo(0);
    expect(header).not.toHaveClass("is-floating");
  });
});
