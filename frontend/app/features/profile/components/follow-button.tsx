import { CheckIcon, UserPlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import Notice from "~/components/notice";
import {
  followUser,
  getUserFollow,
  unfollowUser,
} from "~/features/auth/api/public-profile-service";
import type { UserFollowDTO } from "~/features/auth/model/FollowDTO";
import { HttpError } from "~/shared/api/api-fetch";

function loginPathFor(returnTo: string) {
  return `/login?${new URLSearchParams({ redirectTo: returnTo })}`;
}

function followErrorDetail(error: unknown) {
  if (error instanceof HttpError) {
    if (error.status === 404) {
      return "This account is no longer available.";
    }
    if (error.status === 409) {
      return error.message;
    }
  }
  return "Try again in a moment.";
}

export default function FollowButton({
  username,
  displayName,
  initialFollowing,
  signedIn,
  isSelf,
  returnTo,
  size = "default",
  onChanged,
}: Readonly<{
  username: string;
  displayName: string;
  initialFollowing?: boolean;
  signedIn: boolean;
  isSelf: boolean;
  returnTo: string;
  size?: "default" | "sm";
  onChanged?: (state: UserFollowDTO) => void;
}>) {
  const navigate = useNavigate();
  const [following, setFollowing] = useState(initialFollowing ?? false);
  const [loaded, setLoaded] = useState(initialFollowing !== undefined);
  const [pending, setPending] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [justFollowed, setJustFollowed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  useEffect(() => {
    if (!signedIn || isSelf || initialFollowing !== undefined) {
      return;
    }
    let active = true;
    setError(null);
    getUserFollow(username).then(
      (state) => {
        if (!active) return;
        setFollowing(state.following);
        onChangedRef.current?.(state);
        setLoaded(true);
      },
      (err) => {
        if (!active) return;
        if (err instanceof HttpError && err.status === 401) {
          setFollowing(false);
        } else {
          setError("Could not read follow status.");
        }
        setLoaded(true);
      },
    );
    return () => {
      active = false;
    };
  }, [username, signedIn, isSelf, initialFollowing]);

  if (isSelf) {
    return null;
  }

  const sizeClass =
    size === "sm"
      ? "h-9 min-w-[6.5rem] px-3 type-small"
      : "h-11 w-full px-4 type-body sm:h-10";

  if (!signedIn) {
    return (
      <Link
        to={loginPathFor(returnTo)}
        aria-label={`Sign in to follow ${displayName}`}
        className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-primary font-semibold text-primary-foreground no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-[background-color,opacity,scale] motion-safe:duration-150 motion-safe:active:scale-[0.98] pointer-fine:hover:bg-primary/90 ${sizeClass}`}
      >
        {size === "default" && (
          <UserPlusIcon aria-hidden="true" className="size-4" />
        )}
        <span>Follow</span>
      </Link>
    );
  }

  async function toggle() {
    if (!loaded || pendingRef.current) {
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const next = following
        ? await unfollowUser(username)
        : await followUser(username);
      setFollowing(next.following);
      setJustFollowed(next.following);
      onChangedRef.current?.(next);
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) {
        void navigate(loginPathFor(returnTo));
        return;
      }
      setError(followErrorDetail(err));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const busy = pending || !loaded;
  const showUnfollow = following && hovering && !justFollowed && !pending;

  return (
    <div
      className={
        size === "default"
          ? "flex w-full flex-col gap-2"
          : "flex flex-col items-end gap-1.5"
      }
    >
      <button
        type="button"
        aria-pressed={following}
        aria-disabled={busy}
        aria-busy={pending}
        aria-label={`Follow ${displayName}`}
        onClick={() => void toggle()}
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => {
          setHovering(false);
          setJustFollowed(false);
        }}
        className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-[background-color,border-color,color,scale] motion-safe:duration-150 motion-safe:active:scale-[0.98] ${sizeClass} ${
          following
            ? "border border-input bg-card text-foreground pointer-fine:hover:border-foreground/30 pointer-fine:hover:bg-accent"
            : "bg-primary text-primary-foreground pointer-fine:hover:bg-primary/90"
        } ${busy ? "cursor-wait opacity-75" : "cursor-pointer"}`}
      >
        {following ? (
          <>
            {!showUnfollow && (
              <CheckIcon aria-hidden="true" className="size-4" />
            )}
            <span>{showUnfollow ? "Unfollow" : "Following"}</span>
          </>
        ) : (
          <>
            {size === "default" && (
              <UserPlusIcon aria-hidden="true" className="size-4" />
            )}
            <span>Follow</span>
          </>
        )}
      </button>
      {error && <Notice title="Could not update follow" detail={error} />}
    </div>
  );
}
