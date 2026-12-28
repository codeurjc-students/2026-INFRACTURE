import { OTPInputContext, REGEXP_ONLY_DIGITS } from "input-otp";
import { CircleAlertIcon, MailIcon } from "lucide-react";
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router";
import { Button } from "~/components/ui/button";
import { InputOTP } from "~/components/ui/input-otp";
import { Spinner } from "~/components/ui/spinner";
import {
  requestEmailVerificationCode,
  verifyEmailCode,
} from "../api/auth-service";
import type { EmailVerificationStatusDTO } from "../model/EmailVerificationStatusDTO";
import { HttpError } from "~/shared/api/api-fetch";
import "./verification-code.css";

const CODE_LENGTH = 6;
const REDIRECT_DELAY_MS = 650;

type VisualState = "idle" | "verifying" | "valid" | "invalid";

export type VerificationCodeStatus = Pick<
  EmailVerificationStatusDTO,
  | "codePending"
  | "resendAvailableAt"
  | "lockedUntil"
  | "resendAfterSeconds"
  | "lockedForSeconds"
> & {
  emailVerified?: boolean;
};

export type VerificationCodeCopy = {
  label?: string;
  subtitle?: ReactNode;
  successLabel?: string;
};

export type VerificationCodePanelProps = {
  email: string;
  initialStatus: VerificationCodeStatus;
  variant: "valley" | "inline";
  onVerified: () => void;
  submitCode?: (code: string) => Promise<unknown>;
  requestCode?: () => Promise<VerificationCodeStatus>;
  // Custom handler for 409 Conflict (e.g. target address taken in email change).
  // Defaults to treating 409 as already verified (email verification flow).
  onConflict?: (error: HttpError) => void;
  copy?: VerificationCodeCopy;
  // Fresh object per failure so AuthLayout re-opens the fracture and heats the valley on repeat errors.
  onFailureChange?: (failure?: object) => void;
  onPendingChange?: (pending: boolean) => void;
  secondaryAction?: ReactNode;
};

export function formatWaitSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (minutes === 0) {
    return `0:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function deadlineFromSeconds(seconds: number): number | null {
  return seconds > 0 ? Date.now() + seconds * 1000 : null;
}

function remainingSeconds(deadline: number | null): number {
  if (deadline === null) {
    return 0;
  }
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
}

function retrySecondsFromError(error: HttpError, fallback: number): number {
  const candidate = error.retryAfterSeconds;
  return typeof candidate === "number" &&
    Number.isFinite(candidate) &&
    candidate > 0
    ? Math.ceil(candidate)
    : fallback;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function AnimatedSlot({ index }: Readonly<{ index: number }>) {
  const context = useContext(OTPInputContext);
  const slot = context?.slots[index];
  const char = slot?.char ?? "";
  const isActive = Boolean(slot?.isActive);
  const hasFakeCaret = Boolean(slot?.hasFakeCaret);

  return (
    <span
      className="otp-cell"
      data-slot="input-otp-slot"
      data-active={isActive}
      data-filled={Boolean(char)}
      style={{ "--slot-index": index } as CSSProperties}
      aria-hidden="true"
    >
      {char ? (
        <span key={`${index}-${char}`} className="otp-digit">
          {char}
        </span>
      ) : hasFakeCaret ? (
        <span className="otp-caret" />
      ) : null}
    </span>
  );
}

export default function VerificationCodePanel({
  email,
  initialStatus,
  variant,
  onVerified,
  submitCode: submitCodeAction = verifyEmailCode,
  requestCode: requestCodeAction = requestEmailVerificationCode,
  onConflict,
  copy,
  onFailureChange,
  onPendingChange,
  secondaryAction,
}: Readonly<VerificationCodePanelProps>) {
  const inputId = useId();
  const helpId = `${inputId}-help`;
  const navigate = useNavigate();
  const location = useLocation();

  const [code, setCode] = useState("");
  const [codePending, setCodePending] = useState(initialStatus.codePending);
  const [resendDeadline, setResendDeadline] = useState<number | null>(() =>
    deadlineFromSeconds(initialStatus.resendAfterSeconds),
  );
  const [lockDeadline, setLockDeadline] = useState<number | null>(() =>
    deadlineFromSeconds(initialStatus.lockedForSeconds),
  );
  const [resendSeconds, setResendSeconds] = useState(
    initialStatus.resendAfterSeconds,
  );
  const [lockedSeconds, setLockedSeconds] = useState(
    initialStatus.lockedForSeconds,
  );
  const [visualState, setVisualState] = useState<VisualState>("idle");
  const [shakeCount, setShakeCount] = useState(0);
  const [focusTicket, setFocusTicket] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryableCode, setRetryableCode] = useState<string | null>(null);
  const [resentNotice, setResentNotice] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failureSeqRef = useRef(0);
  const wasLockedRef = useRef(initialStatus.lockedForSeconds > 0);

  const isLocked = lockedSeconds > 0;
  const effectiveResendWait = Math.max(resendSeconds, lockedSeconds);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  // Recompute remaining waits from real deadlines so backgrounded tabs and mobile mail switches stay accurate.
  useEffect(() => {
    if (resendDeadline === null && lockDeadline === null) {
      return;
    }
    const sync = () => {
      const nextResend = remainingSeconds(resendDeadline);
      const nextLock = remainingSeconds(lockDeadline);
      setResendSeconds(nextResend);
      setLockedSeconds(nextLock);
      if (nextResend === 0 && resendDeadline !== null) {
        setResendDeadline(null);
      }
      if (nextLock === 0 && lockDeadline !== null) {
        setLockDeadline(null);
      }
    };
    const timer = setInterval(sync, 1000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        sync();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [resendDeadline, lockDeadline]);

  // Keep AuthLayout fracture aligned with lockout entry and clear stale lockout error once it lifts.
  useEffect(() => {
    if (isLocked) {
      wasLockedRef.current = true;
      failureSeqRef.current += 1;
      onFailureChange?.({ attempt: failureSeqRef.current });
    } else if (wasLockedRef.current) {
      wasLockedRef.current = false;
      setVisualState("idle");
      setErrorMessage(null);
      onFailureChange?.(undefined);
    }
  }, [isLocked, onFailureChange]);

  // Restore keyboard focus AFTER React re-renders the enabled input (e.g. after 400 error or new code sent).
  useEffect(() => {
    if (focusTicket === 0 || isLocked) {
      return;
    }
    inputRef.current?.focus();
  }, [focusTicket, isLocked]);

  // When the inline Settings panel opens without a pending code, focus the Send button so focus never drops to BODY.
  useEffect(() => {
    if (variant === "inline" && !codePending && !isLocked) {
      sendButtonRef.current?.focus();
    }
  }, [variant, codePending, isLocked]);

  function redirectToLogin() {
    const target = `${location.pathname}${location.search}`;
    navigate(`/login?${new URLSearchParams({ redirectTo: target })}`, {
      replace: true,
    });
  }

  function completeVerification() {
    if (!mountedRef.current) {
      return;
    }
    setVisualState("valid");
    setErrorMessage(null);
    setRetryableCode(null);
    onFailureChange?.(undefined);
    onPendingChange?.(false);

    const delay = prefersReducedMotion() ? 0 : REDIRECT_DELAY_MS;
    if (delay === 0) {
      onVerified();
      return;
    }
    redirectTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        onVerified();
      }
    }, delay);
  }

  async function submitCode(candidate: string) {
    if (inFlightRef.current || isLocked || visualState === "valid") {
      return;
    }
    inFlightRef.current = true;
    setVisualState("verifying");
    setErrorMessage(null);
    setRetryableCode(null);
    setResentNotice(false);
    onPendingChange?.(true);

    try {
      await submitCodeAction(candidate);
      if (!mountedRef.current) {
        return;
      }
      completeVerification();
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      onPendingChange?.(false);
      if (error instanceof HttpError && error.status === 401) {
        redirectToLogin();
        return;
      }
      if (error instanceof HttpError && error.status === 409) {
        if (onConflict) {
          onConflict(error);
          return;
        }
        completeVerification();
        return;
      }
      if (error instanceof HttpError && error.status === 429) {
        const wait = retrySecondsFromError(error, 900);
        const deadline = deadlineFromSeconds(wait);
        setLockDeadline(deadline);
        setLockedSeconds(wait);
        setResendDeadline((prev) =>
          deadline !== null && (prev === null || deadline > prev)
            ? deadline
            : prev,
        );
        setResendSeconds((prev) => Math.max(prev, wait));
        setCode("");
        setVisualState("invalid");
        setShakeCount((count) => count + 1);
        setErrorMessage(error.message);
        failureSeqRef.current += 1;
        onFailureChange?.({ attempt: failureSeqRef.current });
        return;
      }
      if (error instanceof HttpError && error.status === 400) {
        // Clear immediately so retyping or pasting a 6-digit code always triggers onComplete.
        setCode("");
        setVisualState("invalid");
        setShakeCount((count) => count + 1);
        setFocusTicket((ticket) => ticket + 1);
        setErrorMessage(error.message);
        failureSeqRef.current += 1;
        onFailureChange?.({ attempt: failureSeqRef.current });
        return;
      }
      // Network or 5xx error: keep the entered code and offer an explicit retry action.
      setVisualState("invalid");
      setShakeCount((count) => count + 1);
      setRetryableCode(candidate);
      setErrorMessage("Something went wrong. Try again in a moment.");
      failureSeqRef.current += 1;
      onFailureChange?.({ attempt: failureSeqRef.current });
    } finally {
      inFlightRef.current = false;
    }
  }

  async function handleRequestCode() {
    if (sendingCode || effectiveResendWait > 0) {
      return;
    }
    setSendingCode(true);
    setErrorMessage(null);
    setRetryableCode(null);
    setResentNotice(false);
    try {
      const next = await requestCodeAction();
      if (!mountedRef.current) {
        return;
      }
      if (next.emailVerified) {
        completeVerification();
        return;
      }
      setCodePending(next.codePending);
      setResendDeadline(deadlineFromSeconds(next.resendAfterSeconds));
      setResendSeconds(next.resendAfterSeconds);
      setLockDeadline(deadlineFromSeconds(next.lockedForSeconds));
      setLockedSeconds(next.lockedForSeconds);
      setCode("");
      setVisualState("idle");
      setResentNotice(true);
      setFocusTicket((ticket) => ticket + 1);
      onFailureChange?.(undefined);
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      if (error instanceof HttpError && error.status === 401) {
        redirectToLogin();
        return;
      }
      if (error instanceof HttpError && error.status === 409) {
        if (onConflict) {
          onConflict(error);
          return;
        }
        completeVerification();
        return;
      }
      if (error instanceof HttpError && error.status === 429) {
        const wait = retrySecondsFromError(error, 60);
        const deadline = deadlineFromSeconds(wait);
        setResendDeadline((prev) =>
          deadline !== null && (prev === null || deadline > prev)
            ? deadline
            : prev,
        );
        setResendSeconds((prev) => Math.max(prev, wait));
        setErrorMessage(error.message);
        return;
      }
      setErrorMessage("Something went wrong. Try again in a moment.");
    } finally {
      if (mountedRef.current) {
        setSendingCode(false);
      }
    }
  }

  function handleChange(nextValue: string) {
    const digitsOnly = nextValue.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digitsOnly);
    if (visualState === "invalid") {
      setVisualState("idle");
      setErrorMessage(null);
      setRetryableCode(null);
      onFailureChange?.(undefined);
    }
    if (resentNotice && digitsOnly.length > 0) {
      setResentNotice(false);
    }
  }

  const inputDisabled =
    isLocked || visualState === "verifying" || visualState === "valid";

  return (
    <div className="verify-code" data-variant={variant}>
      {codePending || isLocked ? (
        <>
          <p className="verify-subtitle">
            {copy?.subtitle ??
              (variant === "valley" ? (
                <>
                  We sent a 6-digit code to <strong>{email}</strong>. Type or
                  paste it below.
                </>
              ) : (
                <>
                  Enter the 6-digit code sent to <strong>{email}</strong>.
                </>
              ))}
          </p>

          <div className="verify-field">
            <label htmlFor={inputId} className="verify-label">
              {copy?.label ?? "Verification code"}
            </label>
            <div
              className="otp-shell"
              data-state={isLocked ? "invalid" : visualState}
              data-shake={
                shakeCount === 0 ? "0" : shakeCount % 2 === 1 ? "1" : "2"
              }
            >
              <InputOTP
                ref={inputRef}
                id={inputId}
                maxLength={CODE_LENGTH}
                value={code}
                onChange={handleChange}
                onComplete={submitCode}
                pattern={REGEXP_ONLY_DIGITS}
                inputMode="numeric"
                autoComplete="one-time-code"
                pushPasswordManagerStrategy="none"
                autoFocus
                disabled={inputDisabled}
                aria-describedby={helpId}
                aria-invalid={visualState === "invalid" || isLocked}
                pasteTransformer={(pasted) =>
                  pasted.replace(/\D/g, "").slice(0, CODE_LENGTH)
                }
                containerClassName="otp-shell has-disabled:opacity-100"
              >
                <div className="otp-cluster">
                  <AnimatedSlot index={0} />
                  <AnimatedSlot index={1} />
                  <AnimatedSlot index={2} />
                </div>
                <span className="otp-dash" aria-hidden="true" />
                <div className="otp-cluster">
                  <AnimatedSlot index={3} />
                  <AnimatedSlot index={4} />
                  <AnimatedSlot index={5} />
                </div>
              </InputOTP>
            </div>
          </div>

          {/* Ticking lockout time stays outside role="alert" so screen readers do not announce every second. */}
          <div className="verify-status" id={helpId}>
            {isLocked ? (
              <span className="verify-status-line">
                <CircleAlertIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-destructive"
                />
                <span>
                  <strong role="alert">Too many failed attempts</strong>. Try
                  again in{" "}
                  <span className="font-mono tabular-nums">
                    {formatWaitSeconds(lockedSeconds)}
                  </span>
                  .
                </span>
              </span>
            ) : visualState === "verifying" ? (
              <span className="verify-status-line" role="status">
                <Spinner className="size-4" />
                <span>Verifying code…</span>
              </span>
            ) : visualState === "valid" ? (
              <span
                className="verify-status-line"
                data-tone="valid"
                role="status"
              >
                <svg
                  className="verify-tick"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <circle className="verify-tick-circle" cx="12" cy="12" r="10" />
                  <path
                    className="verify-tick-check"
                    d="m8.5 12.5 2.4 2.4 4.8-5.4"
                  />
                </svg>
                <span>
                  <strong>{copy?.successLabel ?? "Email verified"}</strong>
                  {variant === "valley" ? " · Redirecting…" : ""}
                </span>
              </span>
            ) : errorMessage ? (
              <span className="verify-status-line" role="alert">
                <CircleAlertIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-destructive"
                />
                <span>
                  <strong>{errorMessage}</strong>
                  {retryableCode && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="verify-link"
                        onClick={() => submitCode(retryableCode)}
                      >
                        Try again
                      </button>
                    </>
                  )}
                </span>
              </span>
            ) : resentNotice ? (
              <span
                className="verify-status-line"
                data-tone="valid"
                role="status"
              >
                <MailIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-healthy-text"
                />
                <span>
                  <strong>New code sent</strong>. Any previous code is no longer
                  valid.
                </span>
              </span>
            ) : (
              <span className="type-caption text-muted-foreground">
                Verifies automatically on the 6th digit · Valid for 10 minutes
              </span>
            )}
          </div>
        </>
      ) : (
        <div className="verify-field">
          <p className="verify-subtitle">
            There is no active code for <strong>{email}</strong> right now. Send
            a 6-digit code to verify your address.
          </p>
          <div>
            <Button
              ref={sendButtonRef}
              type="button"
              size="lg"
              disabled={sendingCode || effectiveResendWait > 0}
              onClick={handleRequestCode}
              className="h-11 px-5"
            >
              {sendingCode ? (
                <>
                  <Spinner className="size-4" />
                  Sending code…
                </>
              ) : effectiveResendWait > 0 ? (
                <>
                  Send code in{" "}
                  <span className="font-mono tabular-nums">
                    {formatWaitSeconds(effectiveResendWait)}
                  </span>
                </>
              ) : (
                "Send verification code"
              )}
            </Button>
          </div>
          {errorMessage && (
            <span className="verify-status-line" role="alert">
              <CircleAlertIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-destructive"
              />
              <span>
                <strong>{errorMessage}</strong>
              </span>
            </span>
          )}
        </div>
      )}

      <div className="verify-footer">
        {codePending || isLocked ? (
          <button
            type="button"
            className="verify-link"
            disabled={
              sendingCode || effectiveResendWait > 0 || visualState === "valid"
            }
            onClick={handleRequestCode}
          >
            {sendingCode ? (
              "Sending new code…"
            ) : isLocked ? (
              <>
                Resend locked (
                <span className="font-mono tabular-nums">
                  {formatWaitSeconds(lockedSeconds)}
                </span>
                )
              </>
            ) : effectiveResendWait > 0 ? (
              <>
                Send a new code in{" "}
                <span className="font-mono tabular-nums">
                  {formatWaitSeconds(effectiveResendWait)}
                </span>
              </>
            ) : (
              "Send a new code"
            )}
          </button>
        ) : (
          <span className="type-caption text-muted-foreground">
            Codes expire after 10 minutes.
          </span>
        )}
        {secondaryAction}
      </div>
    </div>
  );
}
