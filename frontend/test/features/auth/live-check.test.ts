import { describe, expect, it } from "vitest";

import {
  checkDisplayName,
  checkEmail,
  checkNewPassword,
  checkUsername,
  registerFailure,
} from "~/features/auth/live-check";

describe("field rules", () => {
  it.each([
    ["", "Enter your email."],
    ["alice@", "This doesn't look like an email address."],
    ["alice@example", "This doesn't look like an email address."],
    ["alice@example.com", undefined],
  ])("judges the email %j", (email, expected) => {
    expect(checkEmail(email, {})).toBe(expected);
  });

  it.each([
    ["", "Choose a username."],
    ["al", "Use 3 to 20 characters."],
    ["alice-b", "Use only letters, numbers and underscores."],
    ["álice", "Use only letters, numbers and underscores."],
    ["alice_2026", undefined],
  ])("judges the username %j", (username, expected) => {
    expect(checkUsername(username, {})).toBe(expected);
  });

  it.each([
    ["  ", "Enter your name."],
    ["Alice2", "Use only letters, spaces, hyphens and apostrophes."],
    ["Ana María O’Neill-Ruiz", undefined],
  ])("judges the name %j", (name, expected) => {
    expect(checkDisplayName(name, {})).toBe(expected);
  });
});

describe("new password rule", () => {
  it("says everything the password still misses, as the server policy asks", () => {
    expect(checkNewPassword("short", {})).toBe(
      "Add 10 more characters, an uppercase letter, a number and a symbol.",
    );
    expect(checkNewPassword("2026 2027 2028 2029!", {})).toBe("Add upper and lower case letters.");
    expect(checkNewPassword("a long enough passphrase 2026", {})).toBe(
      "Add an uppercase letter and a symbol.",
    );
  });

  it("counts characters as the server does, after composing accents", () => {
    const decomposed = "Cafe\u0301 pass 202!";

    expect(checkNewPassword(decomposed, {})).toBe("Add 1 more character.");
  });

  it("refuses a password that is the name, username or email", () => {
    const email = "Alice.Example-2026@example.com";

    expect(checkNewPassword(email, { email: email.toLowerCase() }))
      .toBe("Don't use your name, username or email.");
  });

  it("refuses control characters and passwords over 128 characters", () => {
    expect(checkNewPassword("A long passphrase 2026!\u0007", {}))
      .toBe("Remove the invisible control characters.");
    expect(checkNewPassword(`Aa1!${"x".repeat(125)}`, {})).toBe("Use 128 characters or fewer.");
  });

  it("accepts a password that meets every rule", () => {
    expect(checkNewPassword("A secure passphrase 2026!", { username: "alice" })).toBeUndefined();
  });
});

describe("register failure", () => {
  it("places each server message under the field it starts with", () => {
    expect(registerFailure(
      "Display name may contain only letters, spaces, hyphens and apostrophes, Username must contain between 3 and 20 characters",
    )).toEqual({
      fields: {
        displayName: "Display name may contain only letters, spaces, hyphens and apostrophes.",
        username: "Username must contain between 3 and 20 characters.",
      },
    });
  });

  it("keeps a password message whole even though it has commas", () => {
    expect(registerFailure(
      "Password must contain an uppercase letter, a lowercase letter, a number and a special character",
    )).toEqual({
      fields: {
        password:
          "Password must contain an uppercase letter, a lowercase letter, a number and a special character.",
      },
    });
  });

  it("leaves a message about no field as a general error", () => {
    expect(registerFailure("Unexpected registration field: role"))
      .toEqual({ error: "Unexpected registration field: role" });
  });
});
