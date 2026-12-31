import { expect, test, type Page } from "@playwright/test";

const suffix = Date.now().toString(36);
const account = {
  displayName: "Browser User",
  username: `ui_${suffix}`,
  email: `ui.${suffix}@example.test`,
  password: "A secure browser password 2026!",
};

async function signIn(page: Page) {
  await page.getByLabel("Email", { exact: true }).fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function sessionCookies(page: Page) {
  return (await page.context().cookies())
    .filter((cookie) => cookie.name === "AuthToken" || cookie.name === "RefreshToken");
}

test("registers, signs out and returns to a private page after signing in again", async ({
  page,
}, testInfo) => {
  await test.step("Register and arrive signed in", async () => {
    await page.goto("/register");
    await page.getByLabel("Name", { exact: true }).fill(account.displayName);
    await page.getByLabel("Username", { exact: true }).fill(account.username);
    await page.getByLabel("Email", { exact: true }).fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL("/account/verify-email");
    await page.getByRole("link", { name: "Verify later" }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("link", { name: "Your account" })).toBeVisible();
    expect((await sessionCookies(page)).map(({ name, httpOnly }) => [name, httpOnly]).sort())
      .toEqual([["AuthToken", true], ["RefreshToken", true]]);
  });

  await test.step("Sign out, clear the session cookies and reject private requests", async () => {
    await page.getByRole("link", { name: "Your account" }).click();
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();

    await expect(page).toHaveURL("/login");
    expect(await sessionCookies(page)).toEqual([]);
    expect((await page.request.get("/api/v1/users/me")).status()).toBe(401);
  });

  await test.step("Open a private page and come back to it after signing in", async () => {
    await page.goto("/account");
    await expect(page).toHaveURL("/login?redirectTo=%2Faccount");

    await signIn(page);
    await expect(page).toHaveURL("/account");
    await expect(page.getByRole("heading", { level: 1, name: account.displayName })).toBeVisible();
    await testInfo.attach("account.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Stay signed in when the access token expires", async () => {
    const [authToken] = (await sessionCookies(page)).filter((cookie) => cookie.name === "AuthToken");
    await page.context().addCookies([{ ...authToken, value: "stale-or-expired-token" }]);

    await page.reload();
    await expect(page).toHaveURL("/account");
    await expect(page.getByRole("heading", { level: 1, name: account.displayName })).toBeVisible();
    const [renewed] = (await sessionCookies(page)).filter((cookie) => cookie.name === "AuthToken");
    expect(renewed.value).not.toBe("stale-or-expired-token");
  });

  await test.step("Recover from a session the backend no longer accepts", async () => {
    await page.context().addCookies(
      (await sessionCookies(page)).map((cookie) => ({ ...cookie, value: "stale-or-expired-token" })),
    );

    await page.reload();
    await expect(page).toHaveURL("/login?redirectTo=%2Faccount");
    await testInfo.attach("login-recovery.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await signIn(page);
    await expect(page).toHaveURL("/account");
  });
});

test("edits the profile and credentials, then signs in with the new data", async ({ browser, page }, testInfo) => {
  const id = `${Date.now().toString(36)}`;
  const person = {
    displayName: "Editing User",
    username: `edit_${id}`,
    email: `edit.${id}@example.test`,
    password: "A secure browser password 2026!",
  };
  const newEmail = `moved.${person.email}`;
  const newPassword = "Another browser password 2027!";
  const section = (name: string) => page.getByRole("region", { name });

  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill(person.displayName);
  await page.getByLabel("Username", { exact: true }).fill(person.username);
  await page.getByLabel("Email", { exact: true }).fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/account/verify-email");
  await page.getByRole("link", { name: "Verify later" }).click();
  await expect(page).toHaveURL("/");

  const otherDevice = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  const otherPage = await otherDevice.newPage();
  await otherPage.goto("/login");
  await otherPage.getByLabel("Email", { exact: true }).fill(person.email);
  await otherPage.getByLabel("Password", { exact: true }).fill(person.password);
  await otherPage.getByRole("button", { name: "Sign in" }).click();
  await expect(otherPage).toHaveURL("/");

  await test.step("Edit the profile with the keyboard at mobile width", async () => {
    await page.goto("/account");
    await page.getByRole("button", { name: "Edit profile" }).click();
    const editor = page.getByRole("dialog", { name: "Edit profile" });
    await editor.getByLabel("Name", { exact: true }).fill("Edited User");
    await editor.getByLabel("Name", { exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect(page.getByText("Profile saved")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Edited User" })).toBeVisible();
    await testInfo.attach("profile-mobile.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  await test.step("A wrong password keeps the new email and shows the error", async () => {
    await page.getByRole("link", { name: "Settings" }).click();
    const email = section("Email");
    await email.getByRole("button", { name: "Change email" }).click();
    const dialog = page.getByRole("dialog", { name: "Change email" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("New email").fill(newEmail);
    await dialog.getByLabel("Current password").fill("Not my browser password 2026!");
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Current password is incorrect");
    await expect(dialog.getByLabel("New email")).toHaveValue(newEmail);
    await expect(dialog.getByLabel("Current password")).toHaveValue("");
    await testInfo.attach("account-error-mobile.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Request email change, confirm via the dedicated code page and verify both Mailpit inboxes", async () => {
    const email = section("Email");
    const dialog = page.getByRole("dialog", { name: "Change email" });
    await dialog.getByLabel("Current password").fill(person.password);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL("/account/confirm-email-change");
    await expect(page.getByRole("heading", { level: 1, name: "Confirm email" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel change" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to settings" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // While pending, a manual return to Settings shows the temporary pending summary and a fresh sign-in with the previous address works.
    await page.goto("/account/settings");
    await expect(page).toHaveURL("/account/settings");
    await expect(email.getByText("Pending confirmation")).toBeVisible();
    await expect(email.getByText(`Pending change to ${newEmail}`)).toBeVisible();
    await expect(email.getByText(person.email, { exact: true })).toBeVisible();

    const pendingLoginContext = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const pendingLoginPage = await pendingLoginContext.newPage();
      await pendingLoginPage.goto("/login");
      await pendingLoginPage.getByLabel("Email", { exact: true }).fill(person.email);
      await pendingLoginPage.getByLabel("Password", { exact: true }).fill(person.password);
      await pendingLoginPage.getByRole("button", { name: "Sign in" }).click();
      await expect(pendingLoginPage).toHaveURL("/");
    } finally {
      await pendingLoginContext.close();
    }

    await email.getByRole("link", { name: "Enter code" }).click();
    await expect(page).toHaveURL("/account/confirm-email-change");

    const confirmCode = await waitForMailCode(
      page,
      newEmail,
      "Confirm your new Infracture email address",
      /Confirmation code:\s*(\d{6})/,
      1,
    );
    await page.getByLabel("Confirmation code").fill(confirmCode);
    await expect(page).toHaveURL("/account/settings", { timeout: 5_000 });
    await expect(email.getByRole("status")).toContainText("Email changed");
    await expect(page.getByRole("main").getByText(newEmail, { exact: true })).toBeVisible();
    await expect(email.getByText("Not verified")).toHaveCount(0);

    // Confirming the email change itself ends the other active session (before any password change).
    await otherPage.goto("/account");
    await expect(otherPage).toHaveURL("/login?redirectTo=%2Faccount");
    await otherDevice.close();

    // Reloading Settings clears the one-shot banner.
    await page.reload();
    await expect(email.getByRole("status")).toHaveCount(0);
    await expect(page.getByRole("main").getByText(newEmail, { exact: true })).toBeVisible();

    const password = section("Password");
    await password.getByRole("button", { name: "Change password" }).click();
    await password.getByLabel("Current password").fill(person.password);
    await password.getByLabel("New password").fill(newPassword);
    await password.getByRole("button", { name: "Save password" }).click();
    await expect(password.getByRole("status")).toContainText("Password changed");
    await page.reload();
    await expect(page).toHaveURL("/account/settings");
    await testInfo.attach("account-saved-mobile.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  await test.step("Open the email-change warning (previous inbox) and password-change warning in Mailpit", async () => {
    const inboxPage = await browser.newPage();
    try {
      await inboxPage.goto("http://127.0.0.1:18025");

      // Previous address received the email-change security notice with the masked new address.
      const emailWarningRow = inboxPage
        .locator("a.message", { hasText: person.email })
        .filter({ hasText: "Your Infracture email address was changed" })
        .first();
      await expect(emailWarningRow).toBeVisible({ timeout: 10_000 });
      await emailWarningRow.click();
      const emailWarningFrame = inboxPage
        .getByRole("tabpanel", { name: "HTML" })
        .locator("iframe")
        .contentFrame();
      await expect(emailWarningFrame.getByText("Your email address was changed")).toBeVisible();
      const emailWarningBody = await emailWarningFrame.locator("body").innerText();
      expect(emailWarningBody).toContain("m***@e***.test");
      expect(emailWarningBody).not.toContain(newEmail);

      await inboxPage.goto("http://127.0.0.1:18025");
      const row = inboxPage
        .locator("a.message", { hasText: newEmail })
        .filter({ hasText: "Your Infracture password was changed" })
        .first();
      await expect(row).toBeVisible({ timeout: 10_000 });
      await row.click();

      await expect(
        inboxPage.getByRole("cell", { name: "Your Infracture password was changed", exact: true }),
      ).toBeVisible();
      const previewFrame = inboxPage.getByRole("tabpanel", { name: "HTML" }).locator("iframe").contentFrame();
      await expect(previewFrame.getByText("Your password was changed")).toBeVisible();
      await expect(previewFrame.getByText(`@${person.username}`)).toBeVisible();
      const bodyText = await previewFrame.locator("body").innerText();
      expect(bodyText).not.toContain(person.password);
      expect(bodyText).not.toContain(newPassword);
      await testInfo.attach("mailpit-password-warning.png", {
        body: await inboxPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    } finally {
      await inboxPage.close();
    }
  });

  await test.step("Sign out and sign in with the new data", async () => {
    await page.goto("/account/settings");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/login");
    await page.getByLabel("Email", { exact: true }).fill(newEmail);
    await page.getByLabel("Password", { exact: true }).fill(newPassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL("/");
    await page.goto("/account/settings");
    await expect(page.getByRole("main").getByText(newEmail, { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Your profile" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Edited User" })).toBeVisible();
  });
});

test("deletes the own account from the settings after confirming with the current password", async ({
  page,
}) => {
  const id = `${Date.now().toString(36)}`;
  const person = {
    displayName: "Leaving User",
    username: `leave_${id}`,
    email: `leave.${id}@example.test`,
    password: "A secure browser password 2026!",
  };
  const section = (name: string) => page.getByRole("region", { name });

  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill(person.displayName);
  await page.getByLabel("Username", { exact: true }).fill(person.username);
  await page.getByLabel("Email", { exact: true }).fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL("/account/verify-email");
  await page.getByRole("link", { name: "Verify later" }).click();
  await expect(page).toHaveURL("/");

  await page.goto("/account/settings");
  const deletion = section("Delete account");
  await deletion.getByRole("button", { name: "Delete account" }).click();

  await test.step("Rejects an incorrect current password and keeps the user signed in", async () => {
    await deletion.getByLabel("Current password").fill("Wrong browser password 2026!");
    await deletion.getByRole("button", { name: "Confirm deletion" }).click();
    await expect(deletion.getByRole("alert")).toContainText("Current password is incorrect");
    await expect(deletion.getByLabel("Current password")).toHaveValue("");
  });

  await test.step("Deletes the account, ends the session and hides the public profile", async () => {
    await deletion.getByLabel("Current password").fill(person.password);
    await deletion.getByRole("button", { name: "Confirm deletion" }).click();

    await expect(page).toHaveURL("/login");
    expect(await sessionCookies(page)).toEqual([]);
    expect((await page.request.get("/api/v1/users/me")).status()).toBe(401);
    expect((await page.request.get(`/api/v1/public/users/${person.username}`)).status()).toBe(404);
  });
});

async function waitForMailCode(
  page: Page,
  recipient: string,
  subject: string,
  pattern: RegExp,
  expectedCount: number,
): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const list = await page.request.get("http://127.0.0.1:18025/api/v1/messages");
    if (list.ok()) {
      const payload = (await list.json()) as {
        messages?: Array<{ ID: string; Subject: string; To: Array<{ Address: string }> }>;
      };
      const matches = (payload.messages ?? []).filter(
        (m) =>
          m.Subject === subject &&
          m.To.some((t) => t.Address.toLowerCase() === recipient.toLowerCase()),
      );
      if (matches.length >= expectedCount) {
        const detail = await page.request.get(
          `http://127.0.0.1:18025/api/v1/message/${matches[0].ID}`,
        );
        const body = (await detail.json()) as { Text: string };
        const found = body.Text.match(pattern);
        if (found) return found[1];
      }
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`Expected ${expectedCount} "${subject}" emails for ${recipient}`);
}

async function waitForVerificationCode(
  page: Page,
  recipient: string,
  expectedCount: number,
): Promise<string> {
  return waitForMailCode(
    page,
    recipient,
    "Verify your Infracture email address",
    /Verification code:\s*(\d{6})/,
    expectedCount,
  );
}

test("postpones email verification, fails a code, requests a new one and verifies with Mailpit", async ({
  page,
}, testInfo) => {
  const id = `${Date.now().toString(36)}`;
  const person = {
    displayName: "Verify User",
    username: `ver_${id}`,
    email: `ver.${id}@example.test`,
    password: "A secure browser password 2026!",
  };
  const emailSection = page.getByRole("region", { name: "Email" });

  await test.step("Register, see the thermal valley verification screen and postpone", async () => {
    await page.goto("/register");
    await page.getByLabel("Name", { exact: true }).fill(person.displayName);
    await page.getByLabel("Username", { exact: true }).fill(person.username);
    await page.getByLabel("Email", { exact: true }).fill(person.email);
    await page.getByLabel("Password", { exact: true }).fill(person.password);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL("/account/verify-email");
    await expect(page.getByRole("heading", { level: 1, name: "Verify email" })).toBeVisible();
    await expect(page.getByLabel("Verification code")).toBeVisible();
    await testInfo.attach("verify-email-valley.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.getByRole("link", { name: "Verify later" }).click();
    await expect(page).toHaveURL("/");
  });

  await test.step("See unverified reminder on Profile and open inline verification in Settings", async () => {
    await page.goto("/account");
    await expect(page.getByText("Email not verified")).toBeVisible();
    await expect(page.getByRole("link", { name: "Verify email" })).toHaveAttribute(
      "href",
      "/account/verify-email",
    );

    await page.getByRole("link", { name: "Settings" }).click();
    await expect(emailSection.getByText("Not verified")).toBeVisible();
    await emailSection.getByRole("button", { name: "Verify email" }).click();
    await expect(emailSection.getByLabel("Verification code")).toBeVisible();
  });

  await test.step("Fail three times, request a new code after cooldown and verify with the real Mailpit code", async () => {
    const firstCode = await waitForVerificationCode(page, person.email, 1);
    const wrong = firstCode === "000000" ? "111111" : "000000";
    const input = emailSection.getByLabel("Verification code");

    await input.focus();
    for (let attempt = 0; attempt < 3; attempt++) {
      // Typing directly via keyboard proves focus is restored automatically after each 400 error.
      await page.keyboard.type(wrong);
      await expect(emailSection.getByRole("alert")).toContainText(
        "The code is invalid or has expired.",
      );
      await expect(input).toHaveValue("");
      await expect(input).toBeFocused();
    }

    const resend = emailSection.getByRole("button", { name: "Send a new code" });
    await expect(resend).toBeEnabled({ timeout: 5_000 });
    await resend.click();
    await expect(emailSection.getByText("New code sent")).toBeVisible();

    const secondCode = await waitForVerificationCode(page, person.email, 2);
    await input.fill(secondCode);
    await expect(emailSection.getByText("Email verified")).toBeVisible({ timeout: 5_000 });
    await expect(emailSection.getByText("Not verified")).toHaveCount(0);
    await expect(emailSection.getByText("Verified", { exact: true })).toHaveCount(0);
    await testInfo.attach("settings-email-verified.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.reload();
    await expect(emailSection.getByText("Not verified")).toHaveCount(0);
    await expect(emailSection.getByText("Verified", { exact: true })).toHaveCount(0);
    await expect(emailSection.getByRole("button", { name: "Verify email" })).toHaveCount(0);
  });
});

test("recovers a forgotten password with a Mailpit code, revokes another browser session and fits narrow mobile viewports", async ({
  browser,
  page,
}, testInfo) => {
  const id = `${Date.now().toString(36)}`;
  const person = {
    displayName: "Recover User",
    username: `rec_${id}`,
    email: `rec.${id}@example.test`,
    password: "A secure browser password 2026!",
    recoveredPassword: "A recovered browser password 2027!",
  };

  async function assertHeadingFitsViewport(target: Page) {
    const fits = await target.evaluate(() => {
      const h1 = document.querySelector("h1");
      if (!h1) return false;
      const rect = h1.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth + 1;
    });
    expect(fits).toBe(true);
  }

  await test.step("Register, see unverified security notices and verify email", async () => {
    await page.goto("/register");
    await page.getByLabel("Name", { exact: true }).fill(person.displayName);
    await page.getByLabel("Username", { exact: true }).fill(person.username);
    await page.getByLabel("Email", { exact: true }).fill(person.email);
    await page.getByLabel("Password", { exact: true }).fill(person.password);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL("/account/verify-email");
    await expect(
      page.getByText("Until you verify it, you can't reset a forgotten password."),
    ).toBeVisible();

    await page.getByRole("link", { name: "Verify later" }).click();
    await page.goto("/account");
    await expect(
      page.getByText("Until you verify it, you can't reset a forgotten password."),
    ).toBeVisible();

    await page.getByRole("link", { name: "Settings" }).click();
    await expect(
      page.getByText("Until you verify it, you can't reset a forgotten password."),
    ).toBeVisible();

    const verifyCode = await waitForVerificationCode(page, person.email, 1);
    await page.goto("/account/verify-email");
    await page.getByLabel("Verification code").fill(verifyCode);
    await expect(page).toHaveURL("/", { timeout: 5_000 });
  });

  // Keep a second browser signed in while recovering from the first browser.
  const otherContext = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  const otherPage = await otherContext.newPage();

  try {
    await test.step("Sign in on another browser and sign out on the first", async () => {
      await otherPage.goto("/login");
      await otherPage.getByLabel("Email", { exact: true }).fill(person.email);
      await otherPage.getByLabel("Password", { exact: true }).fill(person.password);
      await otherPage.getByRole("button", { name: "Sign in" }).click();
      await expect(otherPage).toHaveURL("/");

      await page.goto("/account/settings");
      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page).toHaveURL("/login");
    });

    await test.step("Walk through /forgot-password at 320px, bounce on wrong code keeping password and finish with Mailpit code", async () => {
      await page.setViewportSize({ width: 320, height: 740 });
      await page.getByRole("link", { name: "Forgot password?" }).click();
      await expect(page).toHaveURL("/forgot-password");
      await expect(page.getByRole("heading", { level: 1, name: "Reset password" })).toBeVisible();
      await assertHeadingFitsViewport(page);

      await page.getByLabel("Email", { exact: true }).fill(person.email);
      await page.getByRole("button", { name: "Send code" }).click();

      await expect(page.getByRole("heading", { level: 1, name: "Enter the code" })).toBeVisible();
      await expect(page.getByLabel("Password")).toHaveCount(0);
      await assertHeadingFitsViewport(page);

      const realCode = await waitForMailCode(
        page,
        person.email,
        "Reset your Infracture password",
        /Recovery code:\s*(\d{6})/,
        1,
      );
      const wrongCode = realCode === "000000" ? "111111" : "000000";

      // Enter wrong code -> advances to step 3 (password only).
      await page.getByLabel("6-digit code").fill(wrongCode);
      await expect(page.getByRole("heading", { level: 1, name: "New password" })).toBeVisible();
      await expect(page.getByLabel("6-digit code")).toHaveCount(0);
      await assertHeadingFitsViewport(page);

      await page.getByLabel("Password", { exact: true }).fill(person.recoveredPassword);
      await page.getByRole("button", { name: "Reset password" }).click();

      // Wrong code bounces back to step 2 with password preserved.
      await expect(page.getByRole("heading", { level: 1, name: "Enter the code" })).toBeVisible();
      await expect(page.getByRole("alert")).toContainText(
        "The code is invalid or has expired. We kept your new password.",
      );
      await expect(page.getByLabel("6-digit code")).toHaveValue("");

      // Check 390px viewport as well before finishing with the real code.
      await page.setViewportSize({ width: 390, height: 844 });
      await assertHeadingFitsViewport(page);
      await page.getByLabel("6-digit code").fill(realCode);
      await expect(page.getByRole("heading", { level: 1, name: "New password" })).toBeVisible();
      await expect(page.getByLabel("Password", { exact: true })).toHaveValue(person.recoveredPassword);
      await page.getByRole("button", { name: "Reset password" }).click();

      await expect(page.getByRole("heading", { level: 1, name: "Password updated" })).toBeVisible();
      await assertHeadingFitsViewport(page);
      await testInfo.attach("password-recovery-done.png", {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });

    await test.step("Confirm other browser was signed out, notice arrived and new password signs in", async () => {
      await otherPage.goto("/account");
      await expect(otherPage).toHaveURL("/login?redirectTo=%2Faccount");

      await waitForMailCode(
        page,
        person.email,
        "Your Infracture password was reset",
        /(all active sessions on your account have been signed out)/,
        1,
      );

      await page.getByRole("link", { name: "Sign in" }).click();
      await expect(page).toHaveURL("/login");
      await page.getByLabel("Email", { exact: true }).fill(person.email);
      await page.getByLabel("Password", { exact: true }).fill(person.recoveredPassword);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL("/");
      await expect(page.getByRole("link", { name: "Your account" })).toBeVisible();
    });
  } finally {
    await otherContext.close();
  }
});
