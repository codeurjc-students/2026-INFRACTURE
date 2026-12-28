import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useActionData } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser, login, register } from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import RegisterRoute, { clientAction, clientLoader } from "~/routes/register";
import { HttpError } from "~/shared/api/api-fetch";

vi.mock("~/features/auth/api/auth-service");

const registration = {
  username: "alice",
  displayName: "Alice",
  email: "alice@example.com",
  password: "A secure passphrase 2026!",
};

const routeAction = ({ request }: { request: Request }) =>
  clientAction({ request } as Parameters<typeof clientAction>[0]);

const activeRouters: ReturnType<typeof createMemoryRouter>[] = [];

function RegisterTestRoute() {
  const actionData = useActionData() as Awaited<ReturnType<typeof clientAction>>;

  return <RegisterRoute actionData={actionData instanceof Response ? undefined : actionData} />;
}

function renderRegister() {
  const router = createMemoryRouter(
    [
      { path: "/register", action: routeAction, Component: RegisterTestRoute },
      { path: "/account/verify-email", Component: () => <p>Verify email page</p> },
      { path: "/", Component: () => <p>Home</p> },
      { path: "/login", Component: () => <p>Login page</p> },
    ],
    { initialEntries: ["/register"] },
  );
  activeRouters.push(router);
  render(<RouterProvider router={router} />);
}

function createAccount() {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: registration.displayName } });
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: registration.username } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: registration.email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: registration.password } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
}

afterEach(() => {
  activeRouters.splice(0).forEach((router) => router.dispose());
  vi.resetAllMocks();
});

describe("register route", () => {
  it("creates the account, signs in and opens the email verification page", async () => {
    vi.mocked(register).mockResolvedValue({ username: "alice", emailVerified: false } as UserDTO);
    vi.mocked(login).mockResolvedValue();
    renderRegister();

    createAccount();

    expect(await screen.findByText("Verify email page")).toBeInTheDocument();
    expect(register).toHaveBeenCalledWith(registration);
    expect(login).toHaveBeenCalledWith(registration.email, registration.password);
  });

  it("shows the backend message under the field it is about", async () => {
    vi.mocked(register).mockRejectedValue(new HttpError(409, "Username is already in use"));
    renderRegister();

    createAccount();

    await waitFor(() =>
      expect(screen.getByLabelText("Username")).toHaveAccessibleDescription(/Error: Username is already in use\.$/),
    );
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "false");
    expect(login).not.toHaveBeenCalled();
  });

  it("places each of several backend messages under its own field", async () => {
    vi.mocked(register).mockRejectedValue(
      new HttpError(
        400,
        "Display name may contain only letters, spaces, hyphens and apostrophes, Email is already in use",
      ),
    );
    renderRegister();

    createAccount();

    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
        "Error: Display name may contain only letters, spaces, hyphens and apostrophes.",
      ),
    );
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Error: Email is already in use.");
  });

  it("keeps a weak password from the server and lists what it still needs", async () => {
    renderRegister();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: registration.displayName },
    });
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: registration.username },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: registration.email },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "short2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    const password = screen.getByLabelText("Password");
    await waitFor(() => expect(password).toHaveAttribute("aria-invalid", "true"));
    expect(password).toHaveFocus();
    expect(password).toHaveAccessibleDescription(/Error: Add 6 more characters, an uppercase letter and a symbol\.$/);
    expect(screen.getAllByRole("listitem").map((rule) => rule.dataset.met)).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);
    expect(register).not.toHaveBeenCalled();
  });

  it("shows a general message when the backend cannot answer", async () => {
    vi.mocked(register).mockRejectedValue(new HttpError(500, "Internal Server Error"));
    renderRegister();

    createAccount();

    expect(await screen.findByText("Something went wrong. Try again in a moment."))
      .toBeInTheDocument();
  });

  it("opens the sign-in page when the new account cannot sign in automatically", async () => {
    vi.mocked(register).mockResolvedValue({ username: "alice" } as UserDTO);
    vi.mocked(login).mockRejectedValue(new TypeError("Failed to fetch"));
    renderRegister();

    createAccount();

    expect(await screen.findByText("Login page")).toBeInTheDocument();
  });

  it("sends a signed-in user to the home page", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({ username: "alice" } as UserDTO);

    await expect(clientLoader()).rejects.toHaveProperty("status", 302);
  });
});
