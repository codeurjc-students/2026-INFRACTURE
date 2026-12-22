import { fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import Home from "~/routes/home";
import PublicLayout, { clientLoader } from "~/routes/public-layout";
import { HttpError } from "~/shared/api/api-fetch";
import { installLandingMocks } from "../landing-mocks";

vi.mock("~/features/auth/api/auth-service");

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function renderHome() {
  const router = createMemoryRouter([
    {
      id: "routes/public-layout",
      loader: clientLoader,
      Component: PublicLayout,
      children: [{ path: "/", Component: Home }],
    },
  ]);
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

const bar = async () =>
  within(await screen.findByRole("navigation", { name: "Main" }));

beforeEach(installLandingMocks);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("home route", () => {
  it("shows visitors the public pages and how to get an account", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(
      new HttpError(401, "Unauthorized"),
    );
    renderHome();

    const links = (await bar()).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/discover",
    ]);
    for (const [name, href] of [
      ["Infracture home", "/"],
      ["Sign in", "/login"],
      ["Start a project", "/register"],
      ["Discover projects", "/discover"],
    ]) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    expect(screen.getByText("0.1.0 in development")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Open your projects" }),
    ).not.toBeInTheDocument();
  });

  it("takes signed-in users to their own pages", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({
      displayName: "Alice",
      role: "USER",
    } as UserDTO);
    renderHome();

    const links = (await bar()).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/discover",
      "/projects",
      "/history",
    ]);
    for (const [name, href] of [
      ["Your account", "/account"],
      ["Open your projects", "/projects"],
      ["Execution history", "/history"],
    ]) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    expect(
      screen.queryByRole("link", { name: "Start a project" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the main navigation the same for administrators", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({
      displayName: "Admin",
      role: "ADMIN",
    } as UserDTO);
    renderHome();

    const nav = await bar();
    expect(
      nav.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual(["/discover", "/projects", "/history"]);
    expect(nav.queryByRole("link", { name: /admin/i })).not.toBeInTheDocument();
  });

  it("closes the bar into a floating panel while the page is scrolled", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(
      new HttpError(401, "Unauthorized"),
    );
    renderHome();
    await bar();
    const header = screen.getByRole("banner");
    const scrollTo = (position: number) => {
      vi.stubGlobal("scrollY", position);
      fireEvent.scroll(window);
    };

    expect(header).not.toHaveClass("is-floating");
    scrollTo(24);
    expect(header).not.toHaveClass("is-floating");
    scrollTo(100);
    expect(header).toHaveClass("is-floating");
    scrollTo(2000);
    expect(header).toHaveClass("is-floating");
    scrollTo(0);
    expect(header).not.toHaveClass("is-floating");
  });
});
