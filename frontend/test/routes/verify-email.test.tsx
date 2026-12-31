import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLoaderData } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getCurrentUser,
  getEmailVerificationStatus,
  verifyEmailCode,
} from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import PrivateLayout, { clientLoader as privateLoader } from "~/routes/private-layout";
import VerifyEmailRoute, { clientLoader } from "~/routes/verify-email";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/auth/api/auth-service");

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function VerifyTestRoute() {
  return <VerifyEmailRoute loaderData={useLoaderData<typeof clientLoader>()} />;
}

function renderVerifyEmail() {
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: ({ request }) =>
          privateLoader({ request } as Parameters<typeof privateLoader>[0]),
        Component: PrivateLayout,
        children: [
          {
            path: "/account/verify-email",
            loader: clientLoader,
            Component: VerifyTestRoute,
          },
        ],
      },
      { path: "/", Component: () => <p>Home page</p> },
    ],
    { initialEntries: ["/account/verify-email"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

const unverifiedUser: UserDTO = {
  id: 7,
  username: "alice",
  displayName: "Alice",
  bio: null,
  email: "alice@example.com",
  emailVerified: false,
  followListsPublic: false,
  role: "USER",
  active: true,
  avatarUrl: null,
  createdAt: "2026-12-27T10:00:00Z",
  updatedAt: "2026-12-27T10:00:00Z",
};

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("verify email route", () => {
  it("redirects immediately to home when the account is already verified", async () => {
    vi.mocked(getEmailVerificationStatus).mockResolvedValue({
      emailVerified: true,
      codePending: false,
      resendAvailableAt: null,
      lockedUntil: null,
      resendAfterSeconds: 0,
      lockedForSeconds: 0,
    });

    await expect(clientLoader()).rejects.toHaveProperty("status", 302);
  });

  it("fractures the valley layout on two consecutive failures, allows Verify later and navigates home on success", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(unverifiedUser);
    vi.mocked(getEmailVerificationStatus).mockResolvedValue({
      emailVerified: false,
      codePending: true,
      resendAvailableAt: null,
      lockedUntil: null,
      resendAfterSeconds: 40,
      lockedForSeconds: 0,
    });
    vi.mocked(verifyEmailCode)
      .mockRejectedValueOnce(new HttpError(400, "The code is invalid or has expired."))
      .mockRejectedValueOnce(new HttpError(400, "The code is invalid or has expired."))
      .mockResolvedValueOnce({ ...unverifiedUser, emailVerified: true });

    renderVerifyEmail();

    const input = await screen.findByLabelText("Verification code");
    const authWrapper = input.closest(".auth")!;
    expect(screen.getByRole("link", { name: "Verify later" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(
      screen.getByText(
        "Until you verify it, you can't reset a forgotten password.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Send a new code in 0:40/ }),
    ).toBeDisabled();

    // First wrong attempt opens the fracture.
    fireEvent.change(input, { target: { value: "111111" } });
    await waitFor(() =>
      expect(authWrapper).toHaveAttribute("data-broken", "true"),
    );

    // Typing resets broken, and a second wrong attempt fractures again.
    fireEvent.change(input, { target: { value: "2" } });
    expect(authWrapper).toHaveAttribute("data-broken", "false");
    fireEvent.change(input, { target: { value: "222222" } });
    await waitFor(() =>
      expect(authWrapper).toHaveAttribute("data-broken", "true"),
    );

    // Valid code verifies and navigates home.
    fireEvent.change(input, { target: { value: "123456" } });
    expect(await screen.findByText("Home page", {}, { timeout: 2000 })).toBeInTheDocument();
  });
});
