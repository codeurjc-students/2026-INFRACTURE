import { fireEvent, render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { expect, it, vi } from "vitest";

import RouteErrorView from "~/components/route-error-view";

it("says which list did not load and loads the page again", async () => {
  const loader = vi
    .fn()
    .mockRejectedValueOnce(new Error("Down"))
    .mockResolvedValueOnce(null);
  const Stub = createRoutesStub([
    {
      path: "/",
      loader,
      Component: () => <p>The list</p>,
      ErrorBoundary: () => (
        <RouteErrorView title="Your projects could not be loaded" />
      ),
      HydrateFallback: () => null,
    },
  ]);
  render(<Stub />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Your projects could not be loaded",
  );
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText("The list")).toBeInTheDocument();
  expect(loader).toHaveBeenCalledTimes(2);
});
