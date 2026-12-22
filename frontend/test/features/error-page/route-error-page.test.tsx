import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, data, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";

import RouteErrorPage from "~/features/error-page/route-error-page";
import { HttpError } from "~/shared/api/api-fetch";

function renderFailing(loader: () => unknown) {
  const router = createMemoryRouter(
    [
      {
        path: "/history",
        loader,
        Component: () => <h1>Loaded</h1>,
        ErrorBoundary: () => (
          <RouteErrorPage
            title="History unavailable"
            description="It could not be loaded."
            notFound={{
              title: "Execution not found",
              description: "It belongs to another account.",
              exit: { label: "Back", href: "/" },
            }}
          />
        ),
      },
    ],
    { initialEntries: ["/history?result=FAILED"] },
  );
  render(<RouterProvider router={router} />);
}

it("sends an expired session to sign in and back to the same page", async () => {
  renderFailing(() => {
    throw new HttpError(401, "Authentication is required.");
  });

  expect(
    await screen.findByRole("heading", { name: "Session expired" }),
  ).toBeInTheDocument();
  expect(screen.getByText("401")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/login?redirectTo=%2Fhistory%3Fresult%3DFAILED",
  );
});

it("shows what is missing on a 404", async () => {
  renderFailing(() => {
    throw data(null, { status: 404 });
  });

  expect(
    await screen.findByRole("heading", { name: "Execution not found" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute(
    "href",
    "/",
  );
});

it("shows the code of a failure, stays down while it retries and recovers", async () => {
  let finish: (value: null) => void = () => {};
  const loader = vi
    .fn()
    .mockRejectedValueOnce(new HttpError(503, "Unavailable"))
    .mockReturnValueOnce(
      new Promise<null>((resolve) => {
        finish = resolve;
      }),
    );
  renderFailing(loader);

  expect(await screen.findByText("503")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "It could not be loaded.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(
    await screen.findByRole("button", { name: "Loading…" }),
  ).toBeDisabled();

  finish(null);
  expect(
    await screen.findByRole("heading", { name: "Loaded" }),
  ).toBeInTheDocument();
});
