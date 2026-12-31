import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cancelEmailChange,
  changePassword,
  confirmEmailChange,
  deleteOwnAccount,
  getCurrentUser,
  getEmailChangeStatus,
  getEmailVerificationStatus,
  login,
  logout,
  register,
  removeAvatar,
  requestEmailChange,
  requestEmailVerificationCode,
  requestPasswordRecoveryCode,
  resendEmailChangeCode,
  resetPasswordWithCode,
  updateProfile,
  uploadAvatar,
  verifyEmailCode,
} from "~/features/auth/api/auth-service";
import type { UserDTO } from "~/features/auth/model/UserDTO";

const user: UserDTO = {
  id: 1,
  username: "alice",
  displayName: "Alice",
  bio: null,
  email: "alice@example.com",
  emailVerified: false,
  followListsPublic: false,
  role: "USER",
  active: true,
  avatarUrl: null,
  createdAt: "2026-10-17T10:00:00Z",
  updatedAt: "2026-10-17T10:00:00Z",
};

function requestOf(fetch: ReturnType<typeof vi.fn>) {
  const [path, init] = fetch.mock.calls[0] as [string, RequestInit];
  return { path, method: init.method ?? "GET", body: init.body };
}

beforeEach(() => {
  document.cookie = "XSRF-TOKEN=token-123";
});

afterEach(() => {
  document.cookie = "XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  vi.unstubAllGlobals();
});

describe("auth service", () => {
  it("signs in with the email and password", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ status: "SUCCESS" }));
    vi.stubGlobal("fetch", fetch);

    await expect(
      login("alice@example.com", "A secure passphrase 2026!"),
    ).resolves.toBeUndefined();

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/auth/login",
      method: "POST",
      body: JSON.stringify({
        email: "alice@example.com",
        password: "A secure passphrase 2026!",
      }),
    });
  });

  it("registers the account and returns the created user", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json(user, { status: 201 }));
    vi.stubGlobal("fetch", fetch);
    const registration = {
      username: "alice",
      displayName: "Alice",
      bio: null,
      email: "alice@example.com",
      password: "A secure passphrase 2026!",
    };

    await expect(register(registration)).resolves.toEqual(user);

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/users",
      method: "POST",
      body: JSON.stringify(registration),
    });
  });

  it("signs out without a body", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    await expect(logout()).resolves.toBeUndefined();

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/auth/logout",
      method: "POST",
      body: undefined,
    });
  });

  it("returns the signed-in user", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(user));
    vi.stubGlobal("fetch", fetch);

    await expect(getCurrentUser()).resolves.toEqual(user);

    expect(requestOf(fetch)).toMatchObject({
      path: "/api/v1/users/me",
      method: "GET",
    });
  });

  it.each([
    ["PATCH", "/api/v1/users/me", () => updateProfile({ displayName: "Alice" }), { displayName: "Alice" }],
    [
      "PUT",
      "/api/v1/users/me/password",
      () => changePassword({ currentPassword: "secret", newPassword: "new secret" }),
      { currentPassword: "secret", newPassword: "new secret" },
    ],
  ] as const)("sends the owner edit %s %s", async (method, path, save, body) => {
    const fetch = vi.fn().mockResolvedValue(Response.json(user));
    vi.stubGlobal("fetch", fetch);

    await expect(save()).resolves.toEqual(user);

    expect(requestOf(fetch)).toEqual({ path, method, body: JSON.stringify(body) });
  });

  it("uploads the avatar as a multipart file with the CSRF token", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(user));
    vi.stubGlobal("fetch", fetch);
    const image = new Blob(["png bytes"], { type: "image/png" });

    await expect(uploadAvatar(image)).resolves.toEqual(user);

    const [path, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/v1/users/me/avatar");
    expect(init.method).toBe("PUT");
    const file = (init.body as FormData).get("file") as File;
    expect(file.name).toBe("avatar.png");
    expect(await file.text()).toBe("png bytes");
    const headers = new Headers(init.headers);
    expect(headers.get("X-XSRF-TOKEN")).toBe("token-123");
    // The browser writes the multipart boundary; a JSON type would break the upload.
    expect(headers.has("Content-Type")).toBe(false);
  });

  it("removes the avatar", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(user));
    vi.stubGlobal("fetch", fetch);

    await expect(removeAvatar()).resolves.toEqual(user);

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/users/me/avatar",
      method: "DELETE",
      body: undefined,
    });
  });

  it("requests own account deletion with the current password", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetch);

    await expect(deleteOwnAccount("secret")).resolves.toBeUndefined();

    expect(requestOf(fetch)).toEqual({
      path: "/api/v1/users/me",
      method: "DELETE",
      body: JSON.stringify({ currentPassword: "secret" }),
    });
  });

  it("reads email verification status, requests a new code and verifies a 6-digit code", async () => {
    const status = {
      emailVerified: false,
      codePending: true,
      resendAvailableAt: "2026-12-27T12:01:00Z",
      lockedUntil: null,
      resendAfterSeconds: 45,
      lockedForSeconds: 0,
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(status))
      .mockResolvedValueOnce(Response.json(status))
      .mockResolvedValueOnce(Response.json({ ...user, emailVerified: true }));
    vi.stubGlobal("fetch", fetch);

    await expect(getEmailVerificationStatus()).resolves.toEqual(status);
    await expect(requestEmailVerificationCode()).resolves.toEqual(status);
    await expect(verifyEmailCode("123456")).resolves.toMatchObject({
      emailVerified: true,
    });

    expect(fetch.mock.calls[0][0]).toBe("/api/v1/users/me/email-verification");
    expect(fetch.mock.calls[1]).toMatchObject([
      "/api/v1/users/me/email-verification/code",
      { method: "POST" },
    ]);
    expect(fetch.mock.calls[2]).toMatchObject([
      "/api/v1/users/me/email-verification/verify",
      { method: "POST", body: JSON.stringify({ code: "123456" }) },
    ]);
  });

  it("manages the full email-change lifecycle over /api/v1/users/me/email-change", async () => {
    const status = {
      pendingEmail: "new@example.com",
      codePending: true,
      resendAvailableAt: "2026-12-28T15:01:00Z",
      lockedUntil: null,
      resendAfterSeconds: 60,
      lockedForSeconds: 0,
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(status))
      .mockResolvedValueOnce(Response.json(status))
      .mockResolvedValueOnce(Response.json(status))
      .mockResolvedValueOnce(
        Response.json({ ...user, email: "new@example.com", emailVerified: true }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    await expect(getEmailChangeStatus()).resolves.toEqual(status);
    await expect(
      requestEmailChange({ email: "new@example.com", currentPassword: "secret" }),
    ).resolves.toEqual(status);
    await expect(resendEmailChangeCode()).resolves.toEqual(status);
    await expect(confirmEmailChange("123456")).resolves.toMatchObject({
      email: "new@example.com",
      emailVerified: true,
    });
    await expect(cancelEmailChange()).resolves.toBeUndefined();

    expect(fetch.mock.calls[0][0]).toBe("/api/v1/users/me/email-change");
    expect(fetch.mock.calls[1]).toMatchObject([
      "/api/v1/users/me/email-change",
      {
        method: "POST",
        body: JSON.stringify({ email: "new@example.com", currentPassword: "secret" }),
      },
    ]);
    expect(fetch.mock.calls[2]).toMatchObject([
      "/api/v1/users/me/email-change/code",
      { method: "POST" },
    ]);
    expect(fetch.mock.calls[3]).toMatchObject([
      "/api/v1/users/me/email-change/confirm",
      { method: "POST", body: JSON.stringify({ code: "123456" }) },
    ]);
    expect(fetch.mock.calls[4]).toMatchObject([
      "/api/v1/users/me/email-change",
      { method: "DELETE" },
    ]);
  });

  it("requests a password recovery code and resets the password over /api/v1/auth/password-recovery", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ resendAfterSeconds: 60 }, { status: 202 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    await expect(
      requestPasswordRecoveryCode("alice@example.com"),
    ).resolves.toEqual({ resendAfterSeconds: 60 });
    await expect(
      resetPasswordWithCode({
        email: "alice@example.com",
        code: "123456",
        newPassword: "A secure new password 2027!",
      }),
    ).resolves.toBeUndefined();

    expect(fetch.mock.calls[0]).toMatchObject([
      "/api/v1/auth/password-recovery/code",
      {
        method: "POST",
        body: JSON.stringify({ email: "alice@example.com" }),
      },
    ]);
    expect(fetch.mock.calls[1]).toMatchObject([
      "/api/v1/auth/password-recovery/reset",
      {
        method: "POST",
        body: JSON.stringify({
          email: "alice@example.com",
          code: "123456",
          newPassword: "A secure new password 2027!",
        }),
      },
    ]);
  });
});
