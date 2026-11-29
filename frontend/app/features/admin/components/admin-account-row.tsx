import {
  CheckIcon,
  CircleAlertIcon,
  PencilIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { cn } from "cn";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useRevalidator } from "react-router";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import UserAvatar from "~/components/user-avatar";
import type { UserDTO } from "~/features/auth/model/UserDTO";
import { HttpError } from "~/shared/api/api-fetch";
import {
  removeAdminUserAvatar,
  updateAdminUserDisplayName,
} from "../api/admin-user-service";

const DISPLAYED_ERROR_STATUSES = [400, 403, 404, 503];
const SAVED_FEEDBACK_MS = 3000;

type AdminAccountRowProps = {
  initialUser: UserDTO;
  isCurrentUser: boolean;
};

type RowFeedback =
  | { kind: "saved"; message: string }
  | { kind: "error"; message: string; retryRemoveAvatar?: boolean }
  | null;

type FocusTarget = "name" | "avatar";

export default function AdminAccountRow({
  initialUser,
  isCurrentUser,
}: AdminAccountRowProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const hintId = useId();
  const feedbackId = useId();

  const [user, setUser] = useState(initialUser);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(initialUser.displayName);
  const [confirmingAvatarRemoval, setConfirmingAvatarRemoval] = useState(false);
  const [pendingAction, setPendingAction] = useState<"name" | "avatar" | null>(
    null,
  );
  const [feedback, setFeedback] = useState<RowFeedback>(null);

  const nameButtonRef = useRef<HTMLButtonElement>(null);
  const avatarButtonRef = useRef<HTMLButtonElement>(null);
  // The control that opened an inline mode is unmounted while it is open, so focus returns to it
  // after the render that brings it back.
  const focusAfterRenderRef = useRef<FocusTarget | null>(null);

  useEffect(() => {
    const target = focusAfterRenderRef.current;
    if (target === null) {
      return;
    }
    focusAfterRenderRef.current = null;
    (target === "avatar" ? avatarButtonRef : nameButtonRef).current?.focus();
  }, [editingName, confirmingAvatarRemoval, user.avatarUrl]);

  useEffect(() => {
    if (feedback?.kind !== "saved") {
      return;
    }
    const timer = setTimeout(() => setFeedback(null), SAVED_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const pending = pendingAction !== null;
  const nameError = editingName && feedback?.kind === "error";

  function errorMessage(error: unknown, fallback: string) {
    if (
      error instanceof HttpError &&
      DISPLAYED_ERROR_STATUSES.includes(error.status)
    ) {
      return error.message;
    }
    return fallback;
  }

  function handleUnauthorized(error: unknown) {
    if (error instanceof HttpError && error.status === 401) {
      const redirectTo = `${location.pathname}${location.search}`;
      void navigate(`/login?${new URLSearchParams({ redirectTo })}`);
      return true;
    }
    return false;
  }

  function startEditingName() {
    setDraftName(user.displayName);
    setEditingName(true);
    setConfirmingAvatarRemoval(false);
    setFeedback(null);
  }

  function cancelEditingName() {
    setEditingName(false);
    setDraftName(user.displayName);
    setFeedback(null);
    focusAfterRenderRef.current = "name";
  }

  function cancelAvatarRemoval() {
    setConfirmingAvatarRemoval(false);
    setFeedback(null);
    focusAfterRenderRef.current = "avatar";
  }

  async function handleSaveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }
    setPendingAction("name");
    setFeedback(null);
    try {
      const updated = await updateAdminUserDisplayName(user.id, draftName);
      setUser(updated);
      setDraftName(updated.displayName);
      setEditingName(false);
      setFeedback({ kind: "saved", message: "Display name saved." });
      focusAfterRenderRef.current = "name";
      if (isCurrentUser) {
        void revalidator.revalidate();
      }
    } catch (error) {
      if (handleUnauthorized(error)) {
        return;
      }
      setFeedback({
        kind: "error",
        message: errorMessage(
          error,
          "Could not save display name. Try again in a moment.",
        ),
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleRemoveAvatar() {
    setPendingAction("avatar");
    setFeedback(null);
    try {
      const updated = await removeAdminUserAvatar(user.id);
      setUser(updated);
      setConfirmingAvatarRemoval(false);
      setFeedback({ kind: "saved", message: "Profile photo removed." });
      // The avatar control disappears with the photo, so focus stays in the row on the name.
      focusAfterRenderRef.current = "name";
      if (isCurrentUser) {
        void revalidator.revalidate();
      }
    } catch (error) {
      if (handleUnauthorized(error)) {
        return;
      }
      setConfirmingAvatarRemoval(false);
      setFeedback({
        kind: "error",
        message: errorMessage(
          error,
          "Could not remove profile photo. Try again.",
        ),
        retryRemoveAvatar: true,
      });
    } finally {
      setPendingAction(null);
    }
  }

  const avatarTargeted = confirmingAvatarRemoval || pendingAction === "avatar";
  const avatarInteractive = !pending && !editingName;

  return (
    <article
      aria-label={`Account ${user.username}`}
      className="flex flex-col gap-2.5 px-4 py-3.5 sm:px-5"
    >
      <div className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_11rem]">
        <div className="flex min-w-0 items-center gap-3">
          {user.avatarUrl ? (
            <button
              ref={avatarButtonRef}
              type="button"
              aria-label="Remove photo"
              aria-expanded={confirmingAvatarRemoval}
              title="Remove photo"
              disabled={!avatarInteractive}
              onClick={() => {
                setConfirmingAvatarRemoval(true);
                setFeedback(null);
              }}
              className="group/avatar relative size-10 shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 enabled:cursor-pointer"
            >
              <UserAvatar user={user} className="size-10 type-small" />
              <span
                aria-hidden="true"
                className={cn(
                  "absolute inset-0 grid place-items-center rounded-full bg-black/55 text-white opacity-0 transition-opacity duration-150",
                  avatarTargeted
                    ? "opacity-100"
                    : avatarInteractive &&
                        "group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100",
                )}
              >
                {pendingAction === "avatar" ? (
                  <Spinner className="size-4" />
                ) : (
                  <Trash2Icon className="size-4" />
                )}
              </span>
              {/* Touch screens have no hover, so a small badge keeps the action discoverable. */}
              {avatarInteractive && !avatarTargeted && (
                <span
                  aria-hidden="true"
                  className="absolute -right-0.5 -bottom-0.5 hidden size-4 place-items-center rounded-full border bg-card text-muted-foreground shadow-xs [@media(hover:none)]:grid"
                >
                  <XIcon className="size-2.5" />
                </span>
              )}
            </button>
          ) : (
            <UserAvatar user={user} className="size-10 type-small" />
          )}

          <div className="min-w-0 flex-1">
            {editingName ? (
              <form
                onSubmit={handleSaveName}
                className="-mx-1.5 flex min-w-0 items-center gap-0.5"
              >
                <input
                  name="displayName"
                  type="text"
                  aria-label="Display name"
                  aria-describedby={nameError ? feedbackId : hintId}
                  aria-invalid={nameError || undefined}
                  aria-busy={pendingAction === "name" || undefined}
                  maxLength={30}
                  required
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  readOnly={pending}
                  value={draftName}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setDraftName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !pending) {
                      event.preventDefault();
                      cancelEditingName();
                    }
                  }}
                  className="h-5 w-full max-w-64 min-w-0 rounded-none bg-transparent px-1.5 type-body font-medium text-foreground shadow-[inset_0_-1px_0_var(--color-border)] outline-none transition-shadow focus:shadow-[inset_0_-1.5px_0_var(--color-foreground)] aria-invalid:shadow-[inset_0_-1.5px_0_var(--color-destructive)] read-only:text-muted-foreground"
                />
                <span id={hintId} className="sr-only">
                  Press Enter to save or Escape to cancel.
                </span>
                <Button
                  type="submit"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={
                    pendingAction === "name" ? "Saving…" : "Save name"
                  }
                  title="Save (Enter)"
                  disabled={pending}
                  className="-my-1 size-7 text-foreground"
                >
                  {pendingAction === "name" ? <Spinner /> : <CheckIcon />}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Cancel"
                  title="Cancel (Esc)"
                  disabled={pending}
                  onClick={cancelEditingName}
                  className="-my-1 size-7 text-muted-foreground"
                >
                  <XIcon />
                </Button>
              </form>
            ) : (
              <>
                {/* The button's hit area stretches over the name, so the name itself is the edit target. */}
                <div className="group/name relative -mx-1.5 flex w-fit max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 transition-colors has-[:enabled]:hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
                  <h2 className="truncate type-body font-medium text-foreground">
                    {user.displayName}
                  </h2>
                  <button
                    ref={nameButtonRef}
                    type="button"
                    aria-label="Edit display name"
                    title="Edit display name"
                    disabled={pending}
                    onClick={startEditingName}
                    className="grid shrink-0 place-items-center text-muted-foreground opacity-40 outline-none transition-opacity duration-150 group-hover/name:opacity-100 focus-visible:opacity-100 enabled:cursor-pointer after:absolute after:inset-0 after:rounded-md disabled:invisible [@media(hover:none)]:opacity-100"
                  >
                    <PencilIcon aria-hidden="true" className="size-3.5" />
                  </button>
                </div>
              </>
            )}
            <div className="flex min-w-0 items-center gap-2">
              <p className="truncate type-small text-muted-foreground">
                @{user.username}
                {isCurrentUser && <span> · You</span>}
              </p>
              <span
                role="status"
                className="shrink-0 type-caption text-healthy-text empty:hidden"
              >
                {feedback?.kind === "saved" ? feedback.message : null}
              </span>
            </div>
          </div>
        </div>

        <p className="min-w-0 truncate pl-13 type-small text-muted-foreground md:pl-0">
          {user.email}
        </p>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-13 type-small md:pl-0">
          <span
            className={
              user.role === "ADMIN"
                ? "font-medium text-foreground"
                : "text-muted-foreground"
            }
          >
            {user.role === "ADMIN" ? "Administrator" : "User"}
          </span>
          <span aria-hidden="true" className="text-muted-foreground/50">
            ·
          </span>
          <span
            className={
              user.active ? "text-muted-foreground" : "text-destructive"
            }
          >
            {user.active ? "Active" : "Inactive"}
          </span>
        </div>
      </div>

      {confirmingAvatarRemoval && user.avatarUrl && (
        <div
          role="group"
          aria-label={`Confirm photo removal for ${user.username}`}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !pending) {
              cancelAvatarRemoval();
            }
          }}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-13"
        >
          <p className="type-small text-foreground">
            Remove this profile photo? Initials will be shown instead.
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={pending}
              onClick={handleRemoveAvatar}
            >
              {pendingAction === "avatar" && (
                <Spinner data-icon="inline-start" />
              )}
              {pendingAction === "avatar" ? "Removing…" : "Confirm removal"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              autoFocus
              disabled={pending}
              onClick={cancelAvatarRemoval}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {feedback?.kind === "error" && (
        <div
          id={feedbackId}
          role="alert"
          className="enter-soft flex flex-wrap items-center gap-x-3 gap-y-2 pl-13"
        >
          <p className="flex items-start gap-1.5 type-small text-destructive">
            <CircleAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
            />
            <span>{feedback.message}</span>
          </p>
          {feedback.retryRemoveAvatar && user.avatarUrl && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={handleRemoveAvatar}
            >
              {pendingAction === "avatar" && (
                <Spinner data-icon="inline-start" />
              )}
              Retry removal
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
