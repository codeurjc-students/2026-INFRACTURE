import { redirect, type ClientActionFunctionArgs } from "react-router";
import { HttpError } from "~/shared/api/api-fetch";
import {
  changePassword,
  deleteOwnAccount,
  removeAvatar,
  requestEmailChange,
  updateProfile,
  uploadAvatar,
} from "./api/auth-service";

export type AccountFormResult = { saved: true } | { error: string };

function saveAccount(form: FormData) {
  const field = (name: string) => String(form.get(name) ?? "");
  switch (form.get("intent")) {
    case "profile":
      return updateProfile({
        displayName: form.has("displayName") ? field("displayName") : undefined,
        username: form.has("username") ? field("username") : undefined,
        bio: form.has("bio") ? field("bio") : undefined,
      });
    case "avatar":
      return uploadAvatar(form.get("avatar") as Blob);
    case "remove-avatar":
      return removeAvatar();
    case "follow-lists-privacy":
      return updateProfile({
        followListsPublic: field("followListsPublic") === "true",
      });
    default:
      return changePassword({
        currentPassword: field("currentPassword"),
        newPassword: field("newPassword"),
      });
  }
}

// Messages the server writes for the user: invalid data, a taken name or email, an image too large,
// verification rate limits and the image storage being down.
const USER_ERRORS = new Set([400, 409, 413, 429, 503]);

// Action of the profile and settings pages. Both revalidate after it, so they and the header show the
// stored account.
export async function accountAction({
  request,
}: Pick<ClientActionFunctionArgs, "request">): Promise<
  AccountFormResult | Response
> {
  const form = await request.formData();
  try {
    if (form.get("intent") === "delete-account") {
      await deleteOwnAccount(String(form.get("currentPassword") ?? ""));
      return redirect("/login");
    }
    if (form.get("intent") === "email-change") {
      await requestEmailChange({
        email: String(form.get("email") ?? ""),
        currentPassword: String(form.get("currentPassword") ?? ""),
      });
      return redirect("/account/confirm-email-change");
    }
    await saveAccount(form);
    return { saved: true };
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      const { pathname } = new URL(request.url);
      throw redirect(`/login?${new URLSearchParams({ redirectTo: pathname })}`);
    }
    return {
      error:
        error instanceof HttpError && USER_ERRORS.has(error.status)
          ? error.message
          : "Something went wrong. Try again in a moment.",
    };
  }
}
