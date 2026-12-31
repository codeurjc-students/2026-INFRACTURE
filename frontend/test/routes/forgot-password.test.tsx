import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getCurrentUser,
  requestPasswordRecoveryCode,
  resetPasswordWithCode,
} from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import ForgotPasswordRoute, { clientLoader } from "~/routes/forgot-password";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/auth/api/auth-service");

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];
const VALID_PASSWORD = "A strong new password 2027!";

const signedInUser: UserDTO = {
  id: 1,
  username: "alice",
  displayName: "Alice",
  bio: null,
  email: "alice@example.com",
  emailVerified: true,
  followListsPublic: false,
  role: "USER",
  active: true,
  avatarUrl: null,
  createdAt: "2026-12-30T10:00:00Z",
  updatedAt: "2026-12-30T10:00:00Z",
};

function renderForgotPassword() {
  const router = createMemoryRouter(
    [
      { path: "/forgot-password", Component: ForgotPasswordRoute },
      { path: "/login", Component: () => <p>Login page</p> },
    ],
    { initialEntries: ["/forgot-password"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("forgot password route", () => {
  it("redirects signed-in users to home and allows anonymous visitors", async () => {
    vi.mocked(getCurrentUser).mockResolvedValueOnce(signedInUser);
    await expect(clientLoader()).rejects.toHaveProperty("status", 302);

    vi.mocked(getCurrentUser).mockRejectedValueOnce(
      new HttpError(401, "Unauthorized"),
    );
    await expect(clientLoader()).resolves.toBeNull();
  });

  it("walks through one task per screen, bounces wrong codes while keeping the password and finishes cleanly", async () => {
    vi.mocked(requestPasswordRecoveryCode).mockResolvedValue({
      resendAfterSeconds: 60,
    });
    vi.mocked(resetPasswordWithCode)
      .mockRejectedValueOnce(
        new HttpError(400, "The code is invalid or has expired."),
      )
      .mockResolvedValueOnce(undefined);

    renderForgotPassword();

    // Step 1: email only.
    expect(
      screen.getByRole("heading", { level: 1, name: "Reset password" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("6-digit code")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "If your account has a verified email, we'll send it a 6-digit code.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "alice@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));

    // Step 2: code only (no password input on screen).
    const codeInput = await screen.findByLabelText("6-digit code");
    expect(
      screen.getByRole("heading", { level: 1, name: "Enter the code" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(
      screen.getByText(/If a verified account matches/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /New code in 1m 0[01]s/ }),
    ).toBeDisabled();

    // Entering the 6th digit moves cleanly to step 3 (password only).
    fireEvent.change(codeInput, { target: { value: "000000" } });
    const passwordInput = await screen.findByLabelText("Password");
    expect(
      screen.getByRole("heading", { level: 1, name: "New password" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("6-digit code")).not.toBeInTheDocument();

    // Back to code shows explicit Continue instead of snapping back immediately.
    fireEvent.change(passwordInput, { target: { value: VALID_PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Back to code" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Enter the code" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 3 mounts with the kept password prefilled and all checklist rules met.
    const keptPasswordInput = await screen.findByLabelText("Password");
    expect(keptPasswordInput).toHaveValue(VALID_PASSWORD);
    const checklistItems = screen.getAllByRole("listitem");
    expect(checklistItems.every((item) => item.dataset.met === "true")).toBe(
      true,
    );

    // Wrong code bounces back to step 2, fractures the layout, clears the code and keeps the password.
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    const bouncedCodeInput = await screen.findByLabelText("6-digit code");
    expect(bouncedCodeInput).toHaveValue("");
    expect(bouncedCodeInput.closest(".auth")).toHaveAttribute(
      "data-broken",
      "true",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The code is invalid or has expired. We kept your new password.",
    );

    // Entering the real code moves to step 3 with the password still intact and succeeds.
    fireEvent.change(bouncedCodeInput, { target: { value: "482913" } });
    const finalPasswordInput = await screen.findByLabelText("Password");
    expect(finalPasswordInput).toHaveValue(VALID_PASSWORD);
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Password updated",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your password has been updated. All active sessions have been signed out.",
      ),
    ).toBeInTheDocument();
    expect(
      screen
        .getByRole("heading", { level: 1, name: "Password updated" })
        .closest(".auth"),
    ).toHaveAttribute("data-broken", "false");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(resetPasswordWithCode).toHaveBeenLastCalledWith({
      email: "alice@example.com",
      code: "482913",
      newPassword: VALID_PASSWORD,
    });
  });

  it("stays on step 3 when the server rejects the password policy and keeps the code intact", async () => {
    vi.mocked(requestPasswordRecoveryCode).mockResolvedValue({
      resendAfterSeconds: 0,
    });
    vi.mocked(resetPasswordWithCode)
      .mockRejectedValueOnce(
        new HttpError(
          400,
          "Choose a password that is not common or based on your account details",
        ),
      )
      .mockResolvedValueOnce(undefined);

    renderForgotPassword();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "alice@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));

    const codeInput = await screen.findByLabelText("6-digit code");
    fireEvent.change(codeInput, { target: { value: "482913" } });

    const passwordInput = await screen.findByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "Recover_User2026!" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    expect(
      await screen.findByText(
        "Choose a password that is not common or based on your account details.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "New password" }),
    ).toBeInTheDocument();
    expect(passwordInput.closest(".auth")).toHaveAttribute(
      "data-broken",
      "true",
    );

    fireEvent.change(passwordInput, { target: { value: VALID_PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Password updated",
      }),
    ).toBeInTheDocument();
    expect(resetPasswordWithCode).toHaveBeenLastCalledWith({
      email: "alice@example.com",
      code: "482913",
      newPassword: VALID_PASSWORD,
    });
  });

  it("handles server email validation errors, neutral resend, Change email without blocking and 5xx retries", async () => {
    vi.mocked(requestPasswordRecoveryCode)
      .mockRejectedValueOnce(
        new HttpError(400, "Email must be a valid email address"),
      )
      .mockResolvedValueOnce({ resendAfterSeconds: 0 })
      .mockResolvedValueOnce({ resendAfterSeconds: 60 })
      .mockResolvedValueOnce({ resendAfterSeconds: 0 });
    vi.mocked(resetPasswordWithCode)
      .mockRejectedValueOnce(new HttpError(500, "Server error"))
      .mockResolvedValueOnce(undefined);

    renderForgotPassword();

    // Server 400 on malformed email that passed browser regex maps to email field.
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "a@b..com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    expect(
      await screen.findByText("Email must be a valid email address."),
    ).toBeInTheDocument();

    // Valid email advances to step 2.
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "typo@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByLabelText("6-digit code");

    // Resend shows neutral notice (never claims the account exists).
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    expect(
      await screen.findByText(
        "If a verified account matches, we sent a new code.",
      ),
    ).toBeInTheDocument();

    // Change email returns to step 1 and lets the user immediately submit the corrected email.
    fireEvent.click(screen.getByRole("button", { name: "Change email" }));
    const emailInput = await screen.findByLabelText("Email");
    expect(emailInput).toHaveValue("typo@example.com");
    fireEvent.change(emailInput, { target: { value: "alice@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));

    const codeInput = await screen.findByLabelText("6-digit code");
    fireEvent.change(codeInput, { target: { value: "654321" } });
    const passwordInput = await screen.findByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: VALID_PASSWORD } });

    // 5xx shows generic error; retrying without typing clears fracture on success.
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(
      await screen.findByText("Something went wrong. Try again in a moment."),
    ).toBeInTheDocument();
    expect(passwordInput.closest(".auth")).toHaveAttribute(
      "data-broken",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "Password updated" }),
      ).toBeInTheDocument(),
    );
    expect(
      screen
        .getByRole("heading", { level: 1, name: "Password updated" })
        .closest(".auth"),
    ).toHaveAttribute("data-broken", "false");
  });
});
