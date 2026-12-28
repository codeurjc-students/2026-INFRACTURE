import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  requestEmailVerificationCode,
  verifyEmailCode,
} from "~/features/auth/api/auth-service";
import VerificationCodePanel from "~/features/auth/components/verification-code-panel";
import type { EmailVerificationStatusDTO } from "~/features/auth/model/EmailVerificationStatusDTO";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/auth/api/auth-service");

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function LoginPage() {
  const { search } = useLocation();
  return <p>Login {new URLSearchParams(search).get("redirectTo")}</p>;
}

const pendingStatus: EmailVerificationStatusDTO = {
  emailVerified: false,
  codePending: true,
  resendAvailableAt: null,
  lockedUntil: null,
  resendAfterSeconds: 0,
  lockedForSeconds: 0,
};

function renderPanel(
  overrides: Partial<React.ComponentProps<typeof VerificationCodePanel>> = {},
) {
  const onVerified = overrides.onVerified ?? vi.fn();
  const onFailureChange = overrides.onFailureChange ?? vi.fn();
  const onPendingChange = overrides.onPendingChange ?? vi.fn();

  const router = createMemoryRouter(
    [
      {
        path: "/account/verify-email",
        Component: () => (
          <VerificationCodePanel
            email="alice@example.com"
            initialStatus={pendingStatus}
            variant="valley"
            onVerified={onVerified}
            onFailureChange={onFailureChange}
            onPendingChange={onPendingChange}
            {...overrides}
          />
        ),
      },
      { path: "/login", Component: LoginPage },
    ],
    { initialEntries: ["/account/verify-email"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
  return { onVerified, onFailureChange, onPendingChange };
}

afterEach(() => {
  vi.useRealTimers();
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("VerificationCodePanel", () => {
  it("supports one-time-code autofill and strips hyphens on paste without extra change events", async () => {
    vi.mocked(verifyEmailCode).mockResolvedValue({
      emailVerified: true,
    } as UserDTO);
    const { onVerified } = renderPanel();

    const input = screen.getByLabelText("Verification code") as HTMLInputElement;
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
    expect(input).toHaveAttribute("inputmode", "numeric");

    input.focus();
    fireEvent.paste(input, {
      clipboardData: { getData: () => "123-456" },
    });

    expect(await screen.findByText("Email verified")).toBeInTheDocument();
    expect(verifyEmailCode).toHaveBeenCalledWith("123456");
    await waitFor(() => expect(onVerified).toHaveBeenCalledOnce(), {
      timeout: 1500,
    });
  });

  it("clears the code, restores keyboard focus and emits a fresh failure object on two consecutive invalid attempts", async () => {
    vi.mocked(verifyEmailCode).mockRejectedValue(
      new HttpError(400, "The code is invalid or has expired."),
    );
    const failures: Array<object | undefined> = [];
    renderPanel({ onFailureChange: (f) => failures.push(f) });

    const input = screen.getByLabelText("Verification code");
    fireEvent.change(input, { target: { value: "111111" } });
    expect(
      await screen.findByText("The code is invalid or has expired."),
    ).toBeInTheDocument();
    expect(input).toHaveValue("");
    await waitFor(() => expect(input).toHaveFocus());

    fireEvent.change(input, { target: { value: "222222" } });
    await waitFor(() => expect(verifyEmailCode).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(input).toHaveFocus());

    const definedFailures = failures.filter(Boolean);
    expect(definedFailures).toHaveLength(2);
    expect(definedFailures[0]).not.toBe(definedFailures[1]);
  });

  it("handles 429 lockout countdown without updating the alert node, and 500 retry", async () => {
    vi.mocked(verifyEmailCode)
      .mockRejectedValueOnce(new HttpError(500, "Internal Server Error"))
      .mockRejectedValueOnce(
        new HttpError(429, "Too many failed attempts. Try again later.", 900),
      );
    renderPanel();

    const input = screen.getByLabelText("Verification code");
    fireEvent.change(input, { target: { value: "111111" } });

    expect(
      await screen.findByText("Something went wrong. Try again in a moment."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Too many failed attempts");
    expect(alert).not.toHaveTextContent("15m 00s");
    expect(alert.parentElement).toHaveTextContent("15m 00s");
    expect(input).toBeDisabled();
  });

  it("treats 409 as verified and redirects on 401", async () => {
    vi.mocked(verifyEmailCode).mockRejectedValueOnce(
      new HttpError(409, "Email is already verified"),
    );
    const { onVerified } = renderPanel();

    fireEvent.change(screen.getByLabelText("Verification code"), {
      target: { value: "123456" },
    });
    await waitFor(() => expect(onVerified).toHaveBeenCalledOnce(), {
      timeout: 1500,
    });

    vi.mocked(verifyEmailCode).mockRejectedValueOnce(
      new HttpError(401, "Authentication is required."),
    );
    renderPanel();
    const inputs = screen.getAllByLabelText("Verification code");
    fireEvent.change(inputs[inputs.length - 1], { target: { value: "123456" } });
    expect(await screen.findByText("Login /account/verify-email")).toBeInTheDocument();
  });

  it("shows Send verification code first when no code is pending and ticks down resend cooldown", async () => {
    vi.useFakeTimers();
    vi.mocked(requestEmailVerificationCode).mockResolvedValue({
      ...pendingStatus,
      codePending: true,
      resendAfterSeconds: 3,
    });
    renderPanel({
      initialStatus: { ...pendingStatus, codePending: false },
    });

    expect(screen.queryByLabelText("Verification code")).not.toBeInTheDocument();
    const sendBtn = screen.getByRole("button", {
      name: "Send verification code",
    });

    await act(async () => {
      fireEvent.click(sendBtn);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByLabelText("Verification code")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Send a new code in 0:03/ }),
    ).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(
      screen.getByRole("button", { name: "Send a new code" }),
    ).toBeEnabled();
  });

  it("focuses Send verification code when opened inline without a pending code and clears stale lockout error on expiry", async () => {
    vi.useFakeTimers();
    const failures: Array<object | undefined> = [];
    renderPanel({
      variant: "inline",
      initialStatus: { ...pendingStatus, codePending: false },
    });
    expect(
      screen.getByRole("button", { name: "Send verification code" }),
    ).toHaveFocus();

    renderPanel({
      initialStatus: {
        ...pendingStatus,
        codePending: false,
        lockedForSeconds: 2,
        resendAfterSeconds: 2,
      },
      onFailureChange: (f) => failures.push(f),
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Too many failed attempts",
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(failures[failures.length - 1]).toBeUndefined();
  });
});
