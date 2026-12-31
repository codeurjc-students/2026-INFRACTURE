import { StarIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import Notice from "~/components/notice";
import { HttpError } from "~/shared/api/api-fetch";
import {
  getProjectStar,
  starProject,
  unstarProject,
} from "../api/project-service";

const numberFormat = new Intl.NumberFormat("en-GB");

function formatStarWords(count: number) {
  return count === 1 ? "1 star" : `${numberFormat.format(count)} stars`;
}

function loginPathFor(projectId: number) {
  return `/login?${new URLSearchParams({ redirectTo: `/discover/${projectId}` })}`;
}

function starErrorDetail(error: unknown) {
  if (error instanceof HttpError) {
    if (error.status === 404) {
      return "This project is no longer public.";
    }
    if (error.status === 409) {
      return error.message;
    }
  }
  return "Try again in a moment.";
}

export function StarCount({
  count,
  className = "",
}: Readonly<{ count: number; className?: string }>) {
  return (
    <span
      className={`inline-flex items-center gap-1 type-small text-muted-foreground tabular-nums ${className}`}
    >
      <StarIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true">{numberFormat.format(count)}</span>
      <span className="sr-only">{formatStarWords(count)}</span>
    </span>
  );
}

export interface ProjectStarState {
  count: number;
  starred: boolean;
  loaded: boolean;
  pending: boolean;
  error: string | null;
  errorSource: "header" | "empty" | null;
  syncVersion: number;
  toggle: () => Promise<void>;
  star: () => Promise<void>;
}

export function useProjectStarState({
  projectId,
  initialCount,
  enabled,
}: {
  projectId: number;
  initialCount: number;
  enabled: boolean;
}): ProjectStarState {
  const navigate = useNavigate();
  const [count, setCount] = useState(initialCount);
  const [starred, setStarred] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorSource, setErrorSource] = useState<"header" | "empty" | null>(
    null,
  );
  const [syncVersion, setSyncVersion] = useState(0);
  const pendingRef = useRef(false);
  const initialCountRef = useRef(initialCount);

  useEffect(() => {
    initialCountRef.current = initialCount;
    setCount(initialCount);
  }, [initialCount]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    setError(null);
    setErrorSource(null);
    getProjectStar(String(projectId)).then(
      (state) => {
        if (!active) return;
        setStarred(state.starred);
        setCount(state.starCount);
        setLoaded(true);
        if (state.starCount !== initialCountRef.current) {
          setSyncVersion((version) => version + 1);
        }
      },
      (err) => {
        if (!active) return;
        if (err instanceof HttpError && err.status === 401) {
          setStarred(false);
        } else {
          setError("Could not read your star state.");
          setErrorSource("header");
        }
        setLoaded(true);
      },
    );
    return () => {
      active = false;
    };
  }, [projectId, enabled]);

  async function mutate(action: "star" | "unstar", source: "header" | "empty") {
    if (!enabled || !loaded || pendingRef.current) {
      return;
    }
    if (action === "star" && starred) {
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setError(null);
    setErrorSource(null);
    try {
      const next =
        action === "unstar"
          ? await unstarProject(String(projectId))
          : await starProject(String(projectId));
      setStarred(next.starred);
      setCount(next.starCount);
      setSyncVersion((version) => version + 1);
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) {
        void navigate(loginPathFor(projectId));
        return;
      }
      setError(starErrorDetail(err));
      setErrorSource(source);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function toggle() {
    return mutate(starred ? "unstar" : "star", "header");
  }

  function star() {
    return mutate("star", "empty");
  }

  return {
    count,
    starred,
    loaded,
    pending,
    error,
    errorSource,
    syncVersion,
    toggle,
    star,
  };
}

// GitHub-style split counter adapted to DESIGN.md tokens: outline/filled star, vertical divider and tabular count.
export default function StarButton({
  projectId,
  projectName,
  initialCount,
  signedIn,
  canStar,
  state,
}: Readonly<{
  projectId: number;
  projectName: string;
  initialCount: number;
  signedIn: boolean;
  canStar: boolean;
  state: ProjectStarState;
}>) {
  const { count, starred, loaded, pending, error, errorSource, toggle } = state;

  if (signedIn && !canStar) {
    return (
      <div className="inline-flex shrink-0 items-center rounded-md border bg-card type-body text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium">
          <StarIcon aria-hidden="true" className="size-4" />
          <span aria-hidden="true">Stars</span>
        </span>
        <span
          aria-hidden="true"
          className="border-l bg-background/40 px-2.5 py-1.5 font-semibold text-foreground tabular-nums"
        >
          {numberFormat.format(initialCount)}
        </span>
        <span className="sr-only">{formatStarWords(initialCount)}</span>
      </div>
    );
  }

  if (!signedIn) {
    return (
      <Link
        to={loginPathFor(projectId)}
        aria-label={`Sign in to star ${projectName}, ${formatStarWords(initialCount)}`}
        className="inline-flex shrink-0 items-center rounded-md border border-input bg-card type-body text-foreground no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-[background-color,border-color,scale] motion-safe:duration-150 motion-safe:active:scale-[0.98] pointer-fine:hover:bg-accent"
      >
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold">
          <StarIcon aria-hidden="true" className="size-4" />
          <span aria-hidden="true">Star</span>
        </span>
        <span
          aria-hidden="true"
          className="border-l bg-background/40 px-2.5 py-1.5 font-semibold tabular-nums"
        >
          {numberFormat.format(initialCount)}
        </span>
      </Link>
    );
  }

  const busy = pending || !loaded;

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <button
        type="button"
        aria-pressed={starred}
        aria-disabled={busy}
        aria-busy={pending}
        aria-label={`Star ${projectName}, ${formatStarWords(count)}`}
        onClick={() => void toggle()}
        className={`inline-flex shrink-0 items-center rounded-md border type-body text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-[background-color,border-color,scale] motion-safe:duration-150 motion-safe:active:scale-[0.98] ${
          starred
            ? "border-foreground/30 bg-accent"
            : "border-input bg-card pointer-fine:hover:bg-accent"
        } ${busy ? "cursor-wait opacity-75" : "cursor-pointer"}`}
      >
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold">
          <StarIcon
            aria-hidden="true"
            className={`size-4 ${starred ? "fill-current" : ""}`}
          />
          <span aria-hidden="true">{starred ? "Starred" : "Star"}</span>
        </span>
        <span
          aria-hidden="true"
          className={`border-l bg-background/40 px-2.5 py-1.5 font-semibold tabular-nums ${
            starred ? "border-foreground/20" : ""
          }`}
        >
          {numberFormat.format(count)}
        </span>
      </button>
      {error && errorSource !== "empty" && (
        <Notice title="Could not update star" detail={error} />
      )}
    </div>
  );
}

export function RailStarAction({
  projectId,
  projectName,
  initialCount,
  signedIn,
  canStar,
  active,
  onError,
}: Readonly<{
  projectId: number;
  projectName: string;
  initialCount: number;
  signedIn: boolean;
  canStar: boolean;
  active: boolean;
  onError?: (detail: string | null) => void;
}>) {
  const { count, starred, loaded, pending, error, toggle } =
    useProjectStarState({
      projectId,
      initialCount,
      enabled: active && signedIn && canStar,
    });

  useEffect(() => {
    onError?.(error);
  }, [error, onError]);

  if (signedIn && !canStar) {
    return (
      <div className="flex flex-col items-center gap-1">
        <span className="grid size-11 place-items-center rounded-xl border bg-card text-muted-foreground">
          <StarIcon aria-hidden="true" className="size-5" />
        </span>
        <span
          aria-hidden="true"
          className="type-caption text-muted-foreground tabular-nums"
        >
          {numberFormat.format(initialCount)}
        </span>
        <span className="sr-only">{formatStarWords(initialCount)}</span>
      </div>
    );
  }

  if (!signedIn) {
    return (
      <Link
        to={loginPathFor(projectId)}
        aria-label={`Sign in to star, ${formatStarWords(initialCount)}`}
        className="group flex flex-col items-center gap-1 text-foreground no-underline outline-none"
      >
        <span className="grid size-11 place-items-center rounded-xl border bg-card group-focus-visible:ring-3 group-focus-visible:ring-ring/50 motion-safe:transition-[background-color,scale] motion-safe:duration-150 group-active:scale-95 pointer-fine:group-hover:bg-accent">
          <StarIcon aria-hidden="true" className="size-5" />
        </span>
        <span
          aria-hidden="true"
          className="type-caption text-muted-foreground tabular-nums"
        >
          {numberFormat.format(initialCount)}
        </span>
      </Link>
    );
  }

  const busy = pending || !loaded;

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        aria-pressed={starred}
        aria-disabled={busy}
        aria-busy={pending}
        aria-label={`Star ${projectName}, ${formatStarWords(count)}`}
        onClick={() => void toggle()}
        className={`group flex flex-col items-center gap-1 outline-none ${
          busy ? "cursor-wait opacity-75" : "cursor-pointer"
        }`}
      >
        <span
          className={`grid size-11 place-items-center rounded-xl border group-focus-visible:ring-3 group-focus-visible:ring-ring/50 motion-safe:transition-[background-color,border-color,scale] motion-safe:duration-150 group-active:scale-95 ${
            starred
              ? "border-foreground/30 bg-accent text-foreground"
              : "bg-card text-foreground pointer-fine:group-hover:bg-accent"
          }`}
        >
          <StarIcon
            aria-hidden="true"
            className={`size-5 ${starred ? "fill-current" : ""}`}
          />
        </span>
        <span
          aria-hidden="true"
          className="type-caption text-muted-foreground tabular-nums"
        >
          {numberFormat.format(count)}
        </span>
      </button>
      {error && !onError && (
        <Notice title="Could not update star" detail={error} />
      )}
    </div>
  );
}
