import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  cancelEmailChange,
  confirmEmailChange,
  getCurrentUser,
  getEmailChangeStatus,
  getEmailVerificationStatus,
  login,
  logout,
  requestEmailVerificationCode,
  requestPasswordRecoveryCode,
  resetPasswordWithCode,
  verifyEmailCode,
} from "~/features/auth/api/auth-service";
import { requireUser } from "~/features/auth/session";
import { clientAction as accountAction } from "~/routes/account";
import { clientAction as loginAction } from "~/routes/login";
import { clientAction as logoutAction } from "~/routes/logout";
import { clientAction as registerAction } from "~/routes/register";

const nodeFetch = globalThis.fetch;
const mailpitUrl = "http://127.0.0.1:18025";
const cookies = new Map<string, string>();

type MailpitSummary = {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
};

type MailpitMessage = {
  ID: string;
  Subject: string;
  Text: string;
  HTML: string;
};

async function waitForMailpitMessage(
  recipient: string,
  subject?: string,
  expectedCount = 1,
): Promise<MailpitMessage> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const listResponse = await nodeFetch(`${mailpitUrl}/api/v1/messages`);
    if (listResponse.ok) {
      const payload = (await listResponse.json()) as { messages?: MailpitSummary[] };
      const matches = (payload.messages ?? []).filter(
        (msg) =>
          (!subject || msg.Subject === subject) &&
          msg.To.some(
            (entry) => entry.Address.toLowerCase() === recipient.toLowerCase(),
          ),
      );
      if (matches.length >= expectedCount) {
        const detailResponse = await nodeFetch(`${mailpitUrl}/api/v1/message/${matches[0].ID}`);
        expect(detailResponse.status).toBe(200);
        return (await detailResponse.json()) as MailpitMessage;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No Mailpit message arrived for ${recipient}`);
}
const suffix = Date.now().toString(36);
const account = {
  username: `it_${suffix}`,
  displayName: "Integration User",
  email: `it.${suffix}@example.test`,
  password: "A secure integration password 2026!",
};

beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookies.size > 0) {
      headers.set("Cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const response = await nodeFetch(new URL(String(input), window.location.origin), { ...init, headers });
    for (const setCookie of response.headers.getSetCookie()) {
      const pair = setCookie.split(";")[0];
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      if (value) cookies.set(name, value);
      else cookies.delete(name);
      if (!/httponly/i.test(setCookie)) document.cookie = setCookie;
    }
    return response;
  });
});

afterAll(() => vi.unstubAllGlobals());

// Valid PNG files: a 128 px square, the smallest side the server takes, and a 160 x 128 rectangle.
const SQUARE_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAAAAADmVT4XAAABEklEQVR42u3O4UZDAQCA0Wsyk8xkkslMkslMJjOZTCaZZDKTZJJkMjOZmZnJzEwmSTJJkkmSTJIkyWSSJDMzmcxMkklmMjOzx+jPd57gCIKoSyzp7pHKeuV9/YoBpWpwaFg9otGO6sb0hnHjhGnSPDVtmZm1ztns8wuLjqXllVXnmsvtWff6/IFgaCMcicY241vbO7t7if2Dw6Pj5Mnp2flF6vLq+ub27v4h/Zh5en55fcvm8oX34kepXPn8+q7+/Nbqf41mqy0QIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBP470AF7D8HSZO7hZAAAAABJRU5ErkJggg==";
const RECTANGLE_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAKAAAACACAAAAACpCD3HAAABH0lEQVR42u3O0UYdAAAA0CtJkiRJkmSSJEmSJJMkk0ySJEmSJEmSJEkmSZLMJEkmSZIkSZIkSZIkSZIkSZIkSZL0CT30er7gnEAgKDgkNCw8IjIqOiY2Lj4h8UdSckpqWnpGZlZ2Tm7ez/yCwqJfxSW/S8vKKyqrqmtq6+obGpuaW1rb2js6u7p7ev/09Q8MDg2P/P03OjY+Mfl/anpmdm5+YXFpeWV1bX1jc2t7Z3dv/+Dw6Pjk9Oz84vLq+ub27v7h8en55fXt/eMrPyAoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj43eAnbdqx8C/FX8sAAAAASUVORK5CYII=";

// Node's Request and fetch only read Node's FormData and Blob, and jsdom replaces them with its own.
function useNodeFormData() {
  vi.stubGlobal("FormData", NodeFormData);
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("File", NodeFile);
}
const NodeFormData = (await new Response(new URLSearchParams()).formData()).constructor as typeof FormData;

function submitPhoto(base64: string) {
  const body = new NodeFormData();
  body.set("intent", "avatar");
  body.set("avatar", new NodeBlob([Buffer.from(base64, "base64")], { type: "image/png" }) as Blob, "avatar.png");
  return { request: new Request(new URL("/account", window.location.origin), { method: "POST", body }) };
}

function submit(path: string, fields: Record<string, string> = {}) {
  const body = new FormData();
  Object.entries(fields).forEach(([name, value]) => body.set(name, value));
  return { request: new Request(new URL(path, window.location.origin), { method: "POST", body }) };
}

describe("auth client against the real API", () => {
  it("registers, signs in automatically, verifies email via Mailpit code, reads the account and signs out", async () => {
    const registered = await registerAction(submit("/register", account) as never);
    expect(registered).toBeInstanceOf(Response);
    expect((registered as Response).headers.get("Location")).toBe("/account/verify-email");

    await expect(getCurrentUser()).resolves.toMatchObject({
      username: account.username,
      email: account.email,
      emailVerified: false,
      role: "USER",
    });

    await expect(getEmailVerificationStatus()).resolves.toMatchObject({
      emailVerified: false,
      codePending: true,
    });

    const verificationMail = await waitForMailpitMessage(
      account.email,
      "Verify your Infracture email address",
      1,
    );
    const firstMatch = verificationMail.Text.match(/Verification code:\s*(\d{6})/);
    expect(firstMatch).not.toBeNull();
    const firstCode = firstMatch![1];
    const wrongCode = firstCode === "000000" ? "111111" : "000000";

    await expect(verifyEmailCode(wrongCode)).rejects.toMatchObject({
      status: 400,
      message: "The code is invalid or has expired.",
    });

    // Wait out the 2 s integration cooldown, request a new code and verify immediate 429 cooldown parsing.
    await new Promise((resolve) => setTimeout(resolve, 2100));
    await expect(requestEmailVerificationCode()).resolves.toMatchObject({
      emailVerified: false,
      codePending: true,
    });
    await expect(requestEmailVerificationCode()).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: expect.any(Number),
    });

    const resentMail = await waitForMailpitMessage(
      account.email,
      "Verify your Infracture email address",
      2,
    );
    const secondMatch = resentMail.Text.match(/Verification code:\s*(\d{6})/);
    expect(secondMatch).not.toBeNull();
    const realCode = secondMatch![1];

    // Previous code was cancelled by requesting a new one.
    await expect(verifyEmailCode(firstCode)).rejects.toMatchObject({
      status: 400,
      message: "The code is invalid or has expired.",
    });
    await expect(verifyEmailCode(realCode)).resolves.toMatchObject({
      emailVerified: true,
    });
    await expect(verifyEmailCode(realCode)).rejects.toMatchObject({
      status: 409,
    });

    const signedOut = (await logoutAction()) as Response;
    expect(signedOut.headers.get("Location")).toBe("/login");
    expect(cookies.has("AuthToken")).toBe(false);
    await expect(getCurrentUser()).rejects.toMatchObject({
      status: 401,
      message: "Authentication is required.",
    });
  });

  it("shows the backend message for a duplicate account", async () => {
    await expect(registerAction(submit("/register", account) as never))
      .resolves.toEqual({ fields: { username: "Username is already in use." } });
  });

  it("asks to check the credentials when the password is wrong", async () => {
    await expect(loginAction(
      submit("/login", { email: account.email, password: "Wrong integration password 2026!" }) as never,
    )).resolves.toEqual({
      fields: { email: "", password: "That email and password don't match." },
    });
  });

  it("signs in and returns to the page that asked for the session", async () => {
    const signedIn = (await loginAction(
      submit("/login?redirectTo=%2Faccount", { email: account.email, password: account.password }) as never,
    )) as Response;

    expect(signedIn.headers.get("Location")).toBe("/account");
    await expect(requireUser(new Request(new URL("/account", window.location.origin))))
      .resolves.toMatchObject({ username: account.username });
  });

  it("renews an expired access token with the refresh token", async () => {
    cookies.set("AuthToken", "stale-or-expired-token");

    await expect(getCurrentUser()).resolves.toMatchObject({ username: account.username });
    expect(cookies.get("AuthToken")).not.toBe("stale-or-expired-token");
  });

  it("sends a session the backend rejects to the login, remembering the page", async () => {
    cookies.set("AuthToken", "stale-or-expired-token");
    cookies.set("RefreshToken", "stale-or-expired-token");

    const redirect = await requireUser(new Request(new URL("/account", window.location.origin)))
      .catch((thrown) => thrown);

    expect(redirect.headers.get("Location")).toBe("/login?redirectTo=%2Faccount");
  });

  describe("account editing", () => {
    const newPassword = "Another integration password 2027!";
    const changedEmail = `changed.${account.email}`;

    // The previous test leaves a rejected session behind.
    beforeAll(() => login(account.email, account.password));

    it("saves the profile through the real API", async () => {
      await expect(accountAction(submit("/account", {
        intent: "profile",
        displayName: "Renamed User",
        username: `${account.username}_2`,
        bio: "I break caches on purpose",
      }) as never)).resolves.toEqual({ saved: true });

      await expect(getCurrentUser()).resolves.toMatchObject({
        displayName: "Renamed User",
        bio: "I break caches on purpose",
        username: `${account.username}_2`,
      });
    });

    it("represents a wrong current password and a taken email", async () => {
      await expect(accountAction(submit("/account/settings", {
        intent: "email-change",
        email: changedEmail,
        currentPassword: "Wrong integration password 2026!",
      }) as never)).resolves.toEqual({ error: "Current password is incorrect" });

      const other = `other_${suffix}`;
      await logout();
      await registerAction(submit("/register", {
        ...account,
        username: other,
        email: `${other}@example.test`,
      }) as never);
      await expect(accountAction(submit("/account/settings", {
        intent: "email-change",
        email: account.email,
        currentPassword: account.password,
      }) as never)).resolves.toEqual({ error: "Email is already in use" });
      await logout();
      await login(account.email, account.password);
    });

    it("requests, cancels, confirms the email change via Mailpit, warns the old inbox and changes password", async () => {
      const requested = await accountAction(submit("/account/settings", {
        intent: "email-change",
        email: `cancelled.${account.email}`,
        currentPassword: account.password,
      }) as never);
      expect(requested).toBeInstanceOf(Response);
      expect((requested as Response).headers.get("Location")).toBe("/account/confirm-email-change");

      await expect(getEmailChangeStatus()).resolves.toMatchObject({
        pendingEmail: `cancelled.${account.email}`,
        codePending: true,
      });

      await cancelEmailChange();
      await expect(getEmailChangeStatus()).resolves.toMatchObject({
        pendingEmail: null,
        codePending: false,
      });

      // Wait out the 2 s integration cooldown before requesting the real target address.
      await new Promise((resolve) => setTimeout(resolve, 2100));
      const requestedReal = await accountAction(submit("/account/settings", {
        intent: "email-change",
        email: changedEmail,
        currentPassword: account.password,
      }) as never);
      expect(requestedReal).toBeInstanceOf(Response);
      expect((requestedReal as Response).headers.get("Location")).toBe("/account/confirm-email-change");

      // Previous email stays active until confirmed.
      await expect(getCurrentUser()).resolves.toMatchObject({ email: account.email });

      const codeMail = await waitForMailpitMessage(
        changedEmail,
        "Confirm your new Infracture email address",
        1,
      );
      const codeMatch = codeMail.Text.match(/Confirmation code:\s*(\d{6})/);
      expect(codeMatch).not.toBeNull();

      await expect(confirmEmailChange(codeMatch![1])).resolves.toMatchObject({
        email: changedEmail,
        emailVerified: true,
      });
      await expect(getCurrentUser()).resolves.toMatchObject({
        email: changedEmail,
        emailVerified: true,
      });

      const oldInboxWarning = await waitForMailpitMessage(
        account.email,
        "Your Infracture email address was changed",
        1,
      );
      expect(oldInboxWarning.Text).toContain("c***@e***.test");
      expect(oldInboxWarning.Text).not.toContain(changedEmail);
      expect(oldInboxWarning.HTML).not.toContain(changedEmail);

      await expect(accountAction(submit("/account/settings", {
        intent: "password",
        currentPassword: account.password,
        newPassword,
      }) as never)).resolves.toEqual({ saved: true });
      await expect(getCurrentUser()).resolves.toMatchObject({ email: changedEmail });

      const notice = await waitForMailpitMessage(
        changedEmail,
        "Your Infracture password was changed",
      );
      expect(notice.Subject).toBe("Your Infracture password was changed");
      expect(notice.Text).toContain("Your password was changed");
      expect(notice.Text).not.toContain(account.password);
      expect(notice.Text).not.toContain(newPassword);
      expect(notice.HTML).toContain("Infracture");
      expect(notice.HTML).toContain("Security notice");
      expect(notice.HTML).not.toContain(account.password);
      expect(notice.HTML).not.toContain(newPassword);

      await logout();
      await expect(login(changedEmail, account.password)).rejects.toMatchObject({ status: 401 });
      await login(changedEmail, newPassword);
      await expect(getCurrentUser()).resolves.toMatchObject({ email: changedEmail });
    });

    it("uploads, refuses and removes the profile photo through the real API and storage", async () => {
      useNodeFormData();

      await expect(accountAction(submitPhoto(SQUARE_PNG) as never)).resolves.toEqual({ saved: true });
      const { avatarUrl } = await getCurrentUser();
      expect(avatarUrl).toMatch(/^\/api\/v1\/users\/me\/avatar\?v=/);
      const image = await fetch(avatarUrl!);
      expect(image.status).toBe(200);
      expect(image.headers.get("Content-Type")).toBe("image/png");

      await expect(accountAction(submitPhoto(RECTANGLE_PNG) as never))
        .resolves.toEqual({ error: "The avatar must be square" });
      await expect(getCurrentUser()).resolves.toMatchObject({ avatarUrl });

      await expect(accountAction(submit("/account", { intent: "remove-avatar" }) as never))
        .resolves.toEqual({ saved: true });
      await expect(getCurrentUser()).resolves.toMatchObject({ avatarUrl: null });
      expect((await fetch(avatarUrl!)).status).toBe(404);
    });

    it("sends a session the API revoked to the login", async () => {
      const revoked = ["AuthToken", "RefreshToken"].map((name) => [name, cookies.get(name)!] as const);
      await expect(accountAction(submit("/account", {
        intent: "password",
        currentPassword: newPassword,
        newPassword: `${newPassword}x`,
      }) as never)).resolves.toEqual({ saved: true });
      revoked.forEach(([name, value]) => cookies.set(name, value));

      const denied = await accountAction(submit("/account", {
        intent: "profile",
        displayName: "Not Saved",
      }) as never).catch((response: unknown) => response);

      expect(denied).toBeInstanceOf(Response);
      expect((denied as Response).headers.get("Location")).toBe("/login?redirectTo=%2Faccount");
    });

    it("recovers a forgotten password with a real Mailpit code, revokes sessions and does not sign in automatically", async () => {
      const currentPassword = `${newPassword}x`;
      const recoveredPassword = "Recovered integration password 2028!";
      await login(changedEmail, currentPassword);
      const existingSession = ["AuthToken", "RefreshToken"].map(
        (name) => [name, cookies.get(name)!] as const,
      );
      // Clear cookies so the recovery caller is completely unauthenticated.
      cookies.delete("AuthToken");
      cookies.delete("RefreshToken");

      const codeResponse = await requestPasswordRecoveryCode(changedEmail);
      expect(codeResponse.resendAfterSeconds).toBeGreaterThanOrEqual(0);

      const codeMail = await waitForMailpitMessage(
        changedEmail,
        "Reset your Infracture password",
        1,
      );
      const codeMatch = /Recovery code:\s*(\d{6})/.exec(codeMail.Text);
      expect(codeMatch).not.toBeNull();
      const recoveryCode = codeMatch![1];

      await resetPasswordWithCode({
        email: changedEmail,
        code: recoveryCode,
        newPassword: recoveredPassword,
      });

      // Recovery must not sign the caller in automatically.
      expect(cookies.has("AuthToken")).toBe(false);
      expect(cookies.has("RefreshToken")).toBe(false);

      // The previous active session was revoked.
      existingSession.forEach(([name, value]) => cookies.set(name, value));
      await expect(getCurrentUser()).rejects.toMatchObject({ status: 401 });
      cookies.delete("AuthToken");
      cookies.delete("RefreshToken");

      // Reusing the same code fails with uniform 400.
      await expect(
        resetPasswordWithCode({
          email: changedEmail,
          code: recoveryCode,
          newPassword: "Another recovery password 2029!",
        }),
      ).rejects.toMatchObject({
        status: 400,
        message: "The code is invalid or has expired.",
      });

      const notice = await waitForMailpitMessage(
        changedEmail,
        "Your Infracture password was reset",
        1,
      );
      expect(notice.Text).toContain("all active sessions on your account have been signed out");

      await expect(login(changedEmail, currentPassword)).rejects.toMatchObject({ status: 401 });
      await login(changedEmail, recoveredPassword);
      await expect(getCurrentUser()).resolves.toMatchObject({ email: changedEmail });

      // Restore the password expected by the subsequent self-deletion test.
      await expect(
        accountAction(
          submit("/account", {
            intent: "password",
            currentPassword: recoveredPassword,
            newPassword: currentPassword,
          }) as never,
        ),
      ).resolves.toEqual({ saved: true });
    });

    it("deletes the own account with the current password and clears the session", async () => {
      const currentPassword = `${newPassword}x`;
      await login(changedEmail, currentPassword);

      await expect(accountAction(submit("/account", {
        intent: "delete-account",
        currentPassword: "Wrong integration password 2026!",
      }) as never)).resolves.toEqual({ error: "Current password is incorrect" });

      const deleted = await accountAction(submit("/account", {
        intent: "delete-account",
        currentPassword,
      }) as never);

      expect(deleted).toBeInstanceOf(Response);
      expect((deleted as Response).headers.get("Location")).toBe("/login");
      expect(cookies.has("AuthToken")).toBe(false);
      await expect(getCurrentUser()).rejects.toMatchObject({ status: 401 });
      await expect(login(changedEmail, currentPassword)).rejects.toMatchObject({ status: 401 });
    });
  });

  const restartCookiesFile = process.env.INFRACTURE_RESTART_COOKIES_FILE;
  if (restartCookiesFile) {
    it("saves the seeded administrator session before the backend restart", async () => {
      await login("admin@example.com", "A secure initial admin 2026!");
      writeFileSync(
        restartCookiesFile,
        JSON.stringify({
          AuthToken: cookies.get("AuthToken"),
          RefreshToken: cookies.get("RefreshToken"),
        }),
        "utf8",
      );
      cookies.clear();
    });
  }
});
