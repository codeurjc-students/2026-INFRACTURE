import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";

import LoginForm from "~/features/auth/components/login-form";
import RegisterForm from "~/features/auth/components/register-form";

function renderInRouter(form: ReactElement) {
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element: form }])} />);
}

describe("auth forms while submitting", () => {
  it.each([
    { name: "login", form: <LoginForm pending />, idle: "Sign in", busy: "Signing in…" },
    { name: "register", form: <RegisterForm pending />, idle: "Create account", busy: "Creating account…" },
  ])("disables the $name button so it cannot be sent twice", ({ form, idle, busy }) => {
    renderInRouter(form);

    expect(screen.getByRole("button", { name: new RegExp(busy) })).toBeDisabled();
    expect(screen.queryByRole("button", { name: idle })).not.toBeInTheDocument();
  });
});

describe("email confirmation state", () => {
  it("does not mark the email field valid on sign in", () => {
    renderInRouter(<LoginForm />);

    const email = screen.getByLabelText("Email");
    fireEvent.change(email, { target: { value: "alice@example.com" } });
    fireEvent.blur(email);

    expect(email.closest('[data-slot="field"]')).toHaveAttribute("data-state", "idle");
  });

  it("marks the email field valid on register", () => {
    renderInRouter(<RegisterForm />);

    const email = screen.getByLabelText("Email");
    fireEvent.change(email, { target: { value: "alice@example.com" } });
    fireEvent.blur(email);

    expect(email.closest('[data-slot="field"]')).toHaveAttribute("data-state", "valid");
  });

  it("links to /forgot-password from the login form", () => {
    renderInRouter(<LoginForm />);

    expect(
      screen.getByRole("link", { name: "Forgot password?" }),
    ).toHaveAttribute("href", "/forgot-password");
  });
});
