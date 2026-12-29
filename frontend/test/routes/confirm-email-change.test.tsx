import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLoaderData, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cancelEmailChange,
  confirmEmailChange,
  getCurrentUser,
  getEmailChangeStatus,
  resendEmailChangeCode,
} from "~/features/auth/api/auth-service";
import type { EmailChangeStatusDTO } from "~/features/auth/model/EmailChangeStatusDTO";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import ConfirmEmailChangeRoute, { clientLoader } from "~/routes/confirm-email-change";
import PrivateLayout, {
  clientLoader as privateLoader,
  shouldRevalidate as privateShouldRevalidate,
} from "~/routes/private-layout";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/auth/api/auth-service");

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function ConfirmTestRoute() {
  return <ConfirmEmailChangeRoute loaderData={useLoaderData<typeof clientLoader>()} />;
}

function SettingsProbe() {
  const location = useLocation();
  const state = location.state as { emailChanged?: boolean; emailChangeCancelled?: boolean } | null;
  return (
    <div>
      <h1>Settings probe</h1>
      {state?.emailChanged && <p>State: changed</p>}
      {state?.emailChangeCancelled && <p>State: cancelled</p>}
    </div>
  );
}

function LoginProbe() {
  const { search } = useLocation();
  return <p>Login {new URLSearchParams(search).get("redirectTo")}</p>;
}

const currentUser: UserDTO = {
  id: 7,
  username: "alice",
  displayName: "Alice",
  bio: null,
  email: "alice@example.com",
  emailVerified: true,
  followListsPublic: false,
  role: "USER",
  active: true,
  avatarUrl: null,
  createdAt: "2026-12-27T10:00:00Z",
  updatedAt: "2026-12-27T10:00:00Z",
};

const pendingStatus: EmailChangeStatusDTO = {
  pendingEmail: "alice.new@example.com",
  codePending: true,
  resendAvailableAt: null,
  lockedUntil: null,
  resendAfterSeconds: 0,
  lockedForSeconds: 0,
};

function renderConfirmRoute() {
  const router = createMemoryRouter(
    [
      {
        id: "routes/private-layout",
        loader: ({ request }) =>
          privateLoader({ request } as Parameters<typeof privateLoader>[0]),
        shouldRevalidate: privateShouldRevalidate,
        Component: PrivateLayout,
        children: [
          {
            path: "/account/confirm-email-change",
            loader: clientLoader,
            Component: ConfirmTestRoute,
          },
          {
            path: "/account/settings",
            Component: SettingsProbe,
          },
        ],
      },
      { path: "/login", Component: LoginProbe },
    ],
    { initialEntries: ["/account/confirm-email-change"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
  return router;
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("confirm email change route", () => {
  it("redirects immediately to settings when there is no pending email change", async () => {
    vi.mocked(getEmailChangeStatus).mockResolvedValue({
      pendingEmail: null,
      codePending: false,
      resendAvailableAt: null,
      lockedUntil: null,
      resendAfterSeconds: 0,
      lockedForSeconds: 0,
    });

    const redirect = await clientLoader().catch((thrown) => thrown);
    expect(redirect).toBeInstanceOf(Response);
    expect((redirect as Response).status).toBe(302);
    expect((redirect as Response).headers.get("Location")).toBe("/account/settings");
  });

  it("disables Cancel change during confirmation and redirect delay, revalidates the user and returns to settings", async () => {
    const updatedUser = { ...currentUser, email: "alice.new@example.com", emailVerified: true };
    vi.mocked(getCurrentUser)
      .mockResolvedValueOnce(currentUser)
      .mockResolvedValueOnce(updatedUser);
    vi.mocked(getEmailChangeStatus).mockResolvedValue(pendingStatus);

    let resolveConfirm!: (value: UserDTO) => void;
    vi.mocked(confirmEmailChange).mockImplementation(
      () =>
        new Promise<UserDTO>((resolve) => {
          resolveConfirm = resolve;
        }),
    );

    renderConfirmRoute();

    const input = await screen.findByLabelText("Confirmation code");
    const cancelBtn = screen.getByRole("button", { name: "Cancel change" });
    expect(cancelBtn).toBeEnabled();
    expect(screen.queryByRole("link", { name: "Back to settings" })).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "123456" } });
    // Cancel must stay disabled while in flight.
    await waitFor(() => expect(cancelBtn).toBeDisabled());

    resolveConfirm(updatedUser);
    expect(await screen.findByText("Email changed")).toBeInTheDocument();
    // Cancel must remain disabled during the 650 ms post-success redirect window.
    expect(cancelBtn).toBeDisabled();

    expect(await screen.findByText("Settings probe", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getByText("State: changed")).toBeInTheDocument();
    // private-layout revalidated on leaving /account/confirm-email-change.
    expect(getCurrentUser).toHaveBeenCalledTimes(2);
    expect(cancelEmailChange).not.toHaveBeenCalled();
  });

  it("shows terminal conflict with keyboard focus on 409 from confirm without treating it as success", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(currentUser);
    vi.mocked(getEmailChangeStatus).mockResolvedValue(pendingStatus);
    vi.mocked(confirmEmailChange).mockRejectedValueOnce(
      new HttpError(409, "Email is already in use"),
    );

    renderConfirmRoute();

    const input = await screen.findByLabelText("Confirmation code");
    fireEvent.change(input, { target: { value: "123456" } });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Email is already in use");
    expect(alert).toHaveFocus();
    expect(screen.queryByLabelText("Confirmation code")).not.toBeInTheDocument();
    expect(screen.queryByText("Email changed")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to settings" })).toHaveAttribute(
      "href",
      "/account/settings",
    );
  });

  it("shows terminal conflict with keyboard focus on 409 from resend", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(currentUser);
    vi.mocked(getEmailChangeStatus).mockResolvedValue(pendingStatus);
    vi.mocked(resendEmailChangeCode).mockRejectedValueOnce(
      new HttpError(409, "Email is already in use"),
    );

    renderConfirmRoute();

    const resendBtn = await screen.findByRole("button", { name: "Send a new code" });
    fireEvent.click(resendBtn);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Email is already in use");
    expect(alert).toHaveFocus();
    expect(screen.queryByText("Email changed")).not.toBeInTheDocument();
  });

  it("transitions immediately to the terminal message when a 400 closes the pending change (3rd failure or expiry)", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(currentUser);
    vi.mocked(getEmailChangeStatus)
      .mockResolvedValueOnce(pendingStatus)
      .mockResolvedValueOnce({
        pendingEmail: null,
        codePending: false,
        resendAvailableAt: null,
        lockedUntil: null,
        resendAfterSeconds: 0,
        lockedForSeconds: 0,
      });
    vi.mocked(confirmEmailChange).mockRejectedValueOnce(
      new HttpError(400, "The code is invalid or has expired."),
    );

    renderConfirmRoute();

    const input = await screen.findByLabelText("Confirmation code");
    fireEvent.change(input, { target: { value: "000000" } });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This email change has ended");
    expect(alert).toHaveFocus();
    expect(screen.queryByLabelText("Confirmation code")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send a new code" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to settings" })).toHaveAttribute(
      "href",
      "/account/settings",
    );
  });

  it("handles cancel errors (5xx and 401) and navigates to settings after a successful cancel", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(currentUser);
    vi.mocked(getEmailChangeStatus).mockResolvedValue(pendingStatus);
    vi.mocked(cancelEmailChange)
      .mockRejectedValueOnce(new HttpError(500, "Server down"))
      .mockResolvedValueOnce(undefined);

    renderConfirmRoute();

    const cancelBtn = await screen.findByRole("button", { name: "Cancel change" });
    fireEvent.click(cancelBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not cancel the email change",
    );

    fireEvent.click(cancelBtn);
    expect(await screen.findByText("Settings probe")).toBeInTheDocument();
    expect(screen.getByText("State: cancelled")).toBeInTheDocument();

    vi.mocked(getCurrentUser).mockResolvedValue(currentUser);
    vi.mocked(getEmailChangeStatus).mockResolvedValue(pendingStatus);
    vi.mocked(cancelEmailChange).mockRejectedValueOnce(
      new HttpError(401, "Authentication is required."),
    );
    renderConfirmRoute();
    const cancelBtns = await screen.findAllByRole("button", { name: "Cancel change" });
    fireEvent.click(cancelBtns[cancelBtns.length - 1]);
    expect(
      await screen.findByText("Login /account/confirm-email-change"),
    ).toBeInTheDocument();
  });
});
