import {
  CheckIcon,
  CircleAlertIcon,
  PencilIcon,
  PowerIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { cn } from "cn";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useRevalidator } from "react-router";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import UserAvatar from "~/components/user-avatar";
import type {
  AdminActiveExecutionDTO,
  AdminUserDTO,
} from "~/features/admin/model/AdminUserDTO";
import { HttpError } from "~/shared/api/api-fetch";
import {
  deactivateAdminUser,
  deleteAdminUser,
  getAdminUser,
  reactivateAdminUser,
  removeAdminUserAvatar,
  updateAdminUserDisplayName,
} from "../api/admin-user-service";

const DISPLAYED_ERROR_STATUSES = [400, 403, 404, 409, 503];
const SAVED_FEEDBACK_MS = 3000;
const CLEANUP_POLL_MS = 2000;
const SOLE_ADMIN_POLICY_MESSAGE =
  "The sole administrator account cannot be deactivated or deleted.";

type AdminAccountRowProps = {
  initialUser: AdminUserDTO;
  isCurrentUser: boolean;
  onDeleted?: (user: AdminUserDTO) => void;
};

type RowFeedback =
  | { kind: "saved"; message: string }
  | { kind: "error"; message: string; retryRemoveAvatar?: boolean }
  | null;

type PendingAction =
  | "name"
  | "avatar"
  | "deactivate"
  | "reactivate"
  | "delete"
  | null;
type FocusTarget = "name" | "avatar" | "status" | "delete";

function describePendingExecution(execution: AdminActiveExecutionDTO): string {
  switch (execution.phase) {
    case "RESERVED":
      return "Stopping active execution (reserved)… Cleanup is still in progress.";
    case "STARTING":
      return "Cancelling active execution startup… Cleanup is still in progress.";
    case "RUNNING":
      return "Stopping active execution… Cleanup is still in progress.";
    case "STOPPING":
      return "Removing active execution containers… Cleanup is still in progress.";
    default:
      return "Stopping active execution… Cleanup is still in progress.";
  }
}

export default function AdminAccountRow({
  initialUser,
  isCurrentUser,
  onDeleted,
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
  const [confirmingDeactivation, setConfirmingDeactivation] = useState(false);
  const [confirmingDeletion, setConfirmingDeletion] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [feedback, setFeedback] = useState<RowFeedback>(null);

  const nameButtonRef = useRef<HTMLButtonElement>(null);
  const avatarButtonRef = useRef<HTMLButtonElement>(null);
  const statusButtonRef = useRef<HTMLButtonElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  // The control that opened an inline mode is unmounted while it is open, so focus returns to it
  // after the render that brings it back.
  const focusAfterRenderRef = useRef<FocusTarget | null>(null);

  useEffect(() => {
    const target = focusAfterRenderRef.current;
    if (target === null) {
      return;
    }
    focusAfterRenderRef.current = null;
    if (target === "avatar") {
      avatarButtonRef.current?.focus();
    } else if (target === "status") {
      statusButtonRef.current?.focus();
    } else if (target === "delete") {
      deleteButtonRef.current?.focus();
    } else {
      nameButtonRef.current?.focus();
    }
  }, [
    editingName,
    confirmingAvatarRemoval,
    confirmingDeactivation,
    confirmingDeletion,
    user.avatarUrl,
    user.active,
  ]);

  useEffect(() => {
    if (feedback?.kind !== "saved") {
      return;
    }
    const timer = setTimeout(() => setFeedback(null), SAVED_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const activeExecution = !user.active ? user.activeExecution : null;
  const shouldPollCleanup =
    activeExecution !== null && !activeExecution.cleanupRetryNeeded;

  useEffect(() => {
    if (!shouldPollCleanup) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const refreshed = await getAdminUser(user.id);
        if (cancelled) {
          return;
        }
        setUser(refreshed);
        if (!refreshed.active && refreshed.activeExecution === null) {
          setFeedback({
            kind: "saved",
            message: "Active execution stopped and cleaned up.",
          });
          return;
        }
        if (
          !refreshed.active &&
          refreshed.activeExecution !== null &&
          !refreshed.activeExecution.cleanupRetryNeeded
        ) {
          timer = setTimeout(() => void poll(), CLEANUP_POLL_MS);
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        if (error instanceof HttpError && error.status === 401) {
          const redirectTo = `${location.pathname}${location.search}`;
          void navigate(`/login?${new URLSearchParams({ redirectTo })}`);
          return;
        }
        if (error instanceof HttpError && error.status === 404) {
          // Account was deleted from another tab; stop polling and refresh the list.
          void revalidator.revalidate();
          return;
        }
        timer = setTimeout(() => void poll(), CLEANUP_POLL_MS);
      }
    };

    timer = setTimeout(() => void poll(), CLEANUP_POLL_MS);
    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [
    shouldPollCleanup,
    user.id,
    location.pathname,
    location.search,
    navigate,
  ]);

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
    setConfirmingDeactivation(false);
    setConfirmingDeletion(false);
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

  function cancelDeactivation() {
    setConfirmingDeactivation(false);
    setFeedback(null);
    focusAfterRenderRef.current = "status";
  }

  function cancelDeletion() {
    setConfirmingDeletion(false);
    setFeedback(null);
    focusAfterRenderRef.current = "delete";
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

  async function handleDeactivate() {
    if (pending) {
      return;
    }
    setPendingAction("deactivate");
    setFeedback(null);
    try {
      const updated = await deactivateAdminUser(user.id);
      setUser(updated);
      setConfirmingDeactivation(false);
      focusAfterRenderRef.current = "status";
      if (updated.activeExecution === null) {
        setFeedback({ kind: "saved", message: "Account deactivated." });
      }
    } catch (error) {
      if (handleUnauthorized(error)) {
        return;
      }
      setConfirmingDeactivation(false);
      focusAfterRenderRef.current = "status";
      setFeedback({
        kind: "error",
        message: errorMessage(
          error,
          "Could not deactivate account. Try again in a moment.",
        ),
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleReactivate() {
    if (pending) {
      return;
    }
    setPendingAction("reactivate");
    setFeedback(null);
    try {
      const updated = await reactivateAdminUser(user.id);
      setUser(updated);
      setFeedback({
        kind: "saved",
        message: "Account reactivated. The user must sign in again.",
      });
      focusAfterRenderRef.current = "status";
    } catch (error) {
      if (handleUnauthorized(error)) {
        return;
      }
      setFeedback({
        kind: "error",
        message: errorMessage(
          error,
          "Could not reactivate account. Try again in a moment.",
        ),
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleDelete() {
    if (pending) {
      return;
    }
    setPendingAction("delete");
    setFeedback(null);
    try {
      await deleteAdminUser(user.id);
      setConfirmingDeletion(false);
      onDeleted?.(user);
      void revalidator.revalidate();
    } catch (error) {
      if (handleUnauthorized(error)) {
        return;
      }
      if (error instanceof HttpError && error.status === 404) {
        setConfirmingDeletion(false);
        onDeleted?.(user);
        void revalidator.revalidate();
        return;
      }
      setConfirmingDeletion(false);
      focusAfterRenderRef.current = "delete";
      setFeedback({
        kind: "error",
        message: errorMessage(
          error,
          "Could not delete account. Try again in a moment.",
        ),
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
      <div className="grid grid-cols-1 items-center gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_10rem_13.5rem]">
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
                setConfirmingDeactivation(false);
                setConfirmingDeletion(false);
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
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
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

        <div className="flex flex-wrap items-center gap-2 pl-13 md:justify-self-end md:pl-0">
          {user.role === "ADMIN" ? (
            <>
              <Button
                ref={statusButtonRef}
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Deactivate ${user.username}`}
                aria-disabled="true"
                title={SOLE_ADMIN_POLICY_MESSAGE}
                onClick={() => {
                  if (pending || editingName) {
                    return;
                  }
                  setConfirmingAvatarRemoval(false);
                  setFeedback({
                    kind: "error",
                    message: SOLE_ADMIN_POLICY_MESSAGE,
                  });
                }}
                className="cursor-not-allowed opacity-60"
              >
                <PowerIcon data-icon="inline-start" className="size-3.5" />
                Deactivate
              </Button>
              <Button
                ref={deleteButtonRef}
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Delete ${user.username}`}
                aria-disabled="true"
                title={SOLE_ADMIN_POLICY_MESSAGE}
                onClick={() => {
                  if (pending || editingName) {
                    return;
                  }
                  setConfirmingAvatarRemoval(false);
                  setFeedback({
                    kind: "error",
                    message: SOLE_ADMIN_POLICY_MESSAGE,
                  });
                }}
                className="cursor-not-allowed opacity-60"
              >
                <Trash2Icon data-icon="inline-start" className="size-3.5" />
                Delete
              </Button>
            </>
          ) : (
            <>
              {user.active ? (
                <Button
                  ref={statusButtonRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Deactivate ${user.username}`}
                  aria-expanded={confirmingDeactivation}
                  disabled={pending || editingName}
                  onClick={() => {
                    setConfirmingDeactivation(true);
                    setConfirmingDeletion(false);
                    setConfirmingAvatarRemoval(false);
                    setFeedback(null);
                  }}
                >
                  <PowerIcon data-icon="inline-start" className="size-3.5" />
                  Deactivate
                </Button>
              ) : (
                <Button
                  ref={statusButtonRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Reactivate ${user.username}`}
                  disabled={pending || editingName}
                  onClick={() => void handleReactivate()}
                >
                  {pendingAction === "reactivate" ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <RotateCcwIcon
                      data-icon="inline-start"
                      className="size-3.5"
                    />
                  )}
                  {pendingAction === "reactivate"
                    ? "Reactivating…"
                    : "Reactivate"}
                </Button>
              )}
              <Button
                ref={deleteButtonRef}
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Delete ${user.username}`}
                aria-expanded={confirmingDeletion}
                disabled={pending || editingName}
                onClick={() => {
                  setConfirmingDeletion(true);
                  setConfirmingDeactivation(false);
                  setConfirmingAvatarRemoval(false);
                  setFeedback(null);
                }}
              >
                <Trash2Icon data-icon="inline-start" className="size-3.5" />
                Delete
              </Button>
            </>
          )}
        </div>
      </div>

      {confirmingDeletion && user.role !== "ADMIN" && (
        <div
          role="group"
          aria-label={`Confirm deletion for ${user.username}`}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !pending) {
              cancelDeletion();
            }
          }}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-13"
        >
          <p className="max-w-[60ch] type-small text-foreground">
            {`Delete @${user.username} permanently? Active sessions and live streams will end, any active experiment will stop, and the profile, avatar, projects, scenarios and execution history will be permanently removed. Other accounts and the shared catalogue are preserved.`}
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={pending}
              onClick={() => void handleDelete()}
            >
              {pendingAction === "delete" && (
                <Spinner data-icon="inline-start" />
              )}
              {pendingAction === "delete" ? "Deleting…" : "Confirm deletion"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              autoFocus
              disabled={pending}
              onClick={cancelDeletion}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {confirmingDeactivation && user.active && user.role !== "ADMIN" && (
        <div
          role="group"
          aria-label={`Confirm deactivation for ${user.username}`}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !pending) {
              cancelDeactivation();
            }
          }}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-13"
        >
          <p className="max-w-[60ch] type-small text-foreground">
            Deactivate this account? Active sessions and live streams will end,
            public profile and projects will be hidden, and any active
            experiment will be stopped. Projects, history and visibility
            settings are preserved.
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={pending}
              onClick={() => void handleDeactivate()}
            >
              {pendingAction === "deactivate" && (
                <Spinner data-icon="inline-start" />
              )}
              {pendingAction === "deactivate"
                ? "Deactivating…"
                : "Confirm deactivation"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              autoFocus
              disabled={pending}
              onClick={cancelDeactivation}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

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

      {activeExecution && (
        <div
          role={activeExecution.cleanupRetryNeeded ? "alert" : "status"}
          className="enter-soft flex flex-wrap items-center gap-x-3 gap-y-2 pl-13"
        >
          {activeExecution.cleanupRetryNeeded ? (
            <>
              <p className="flex items-start gap-1.5 type-small text-destructive">
                <CircleAlertIcon
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0"
                />
                <span>
                  {`Account deactivated, but active execution cleanup failed after ${activeExecution.cleanupFailures} attempts: ${activeExecution.cleanupError ?? "Cleanup could not finish"}.`}
                </span>
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => void handleDeactivate()}
              >
                {pendingAction === "deactivate" && (
                  <Spinner data-icon="inline-start" />
                )}
                Retry cleanup
              </Button>
            </>
          ) : activeExecution.cleanupFailures > 0 ? (
            <p className="flex items-center gap-1.5 type-small text-degraded-text">
              <Spinner className="size-3.5 shrink-0" />
              <span>
                {`Account deactivated. Cleanup failed (attempt ${activeExecution.cleanupFailures}): ${activeExecution.cleanupError ?? "Cleanup error"}. Retrying automatically…`}
              </span>
            </p>
          ) : (
            <p className="flex items-center gap-1.5 type-small text-degraded-text">
              <Spinner className="size-3.5 shrink-0" />
              <span>
                {`Account deactivated. ${describePendingExecution(activeExecution)}`}
              </span>
            </p>
          )}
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
