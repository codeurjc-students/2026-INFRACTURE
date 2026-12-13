import type { UserDTO } from "~/features/auth/model/UserDTO";
import { requireUser } from "~/features/auth/session";
import { HttpError } from "~/shared/api/api-fetch";

export type AdminLoaderResult<T> =
  | { forbidden: true }
  | ({ forbidden: false; currentUser: UserDTO } & T);

export async function loadAsAdmin<T extends Record<string, unknown>>(
  request: Request,
  load: (currentUser: UserDTO) => Promise<T>,
): Promise<AdminLoaderResult<T>> {
  const currentUser = await requireUser(request);
  if (currentUser.role !== "ADMIN") {
    return { forbidden: true };
  }
  try {
    const data = await load(currentUser);
    return {
      forbidden: false,
      currentUser,
      ...data,
    };
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) {
      return { forbidden: true };
    }
    throw error;
  }
}
