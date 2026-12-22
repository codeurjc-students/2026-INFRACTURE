import { redirect, type ClientActionFunctionArgs } from "react-router";
import { HttpError } from "~/shared/api/api-fetch";
import {
  changeEmail,
  changePassword,
  deleteOwnAccount,
  removeAvatar,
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
    case "email":
      return changeEmail({
        email: field("email"),
        currentPassword: field("currentPassword"),
      });
    default:
      return changePassword({
        currentPassword: field("currentPassword"),
        newPassword: field("newPassword"),
      });
  }
}

// Messages the server writes for the user: invalid data, a taken name or email, an image too large and
// the image storage being down.
const USER_ERRORS = [400, 409, 413, 503];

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
    await saveAccount(form);
    return { saved: true };
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      const { pathname } = new URL(request.url);
      throw redirect(`/login?${new URLSearchParams({ redirectTo: pathname })}`);
    }
    return {
      error:
        error instanceof HttpError && USER_ERRORS.includes(error.status)
          ? error.message
          : "Something went wrong. Try again in a moment.",
    };
  }
}
