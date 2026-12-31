import { CircleAlertIcon, MailIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link } from "react-router";
import { Button, buttonVariants } from "~/components/ui/button";
import { FieldGroup } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { HttpError } from "~/shared/api/api-fetch";
import {
  requestPasswordRecoveryCode,
  resetPasswordWithCode,
} from "../api/auth-service";
import {
  checkEmail,
  checkNewPassword,
  PASSWORD_MIN,
  PASSWORD_RULES,
  registerFailure,
  useLiveCheck,
  type Failure,
} from "../live-check";
import AuthField, { PasswordChecklist } from "./auth-field";
import FormError from "./form-error";
import OtpCodeInput, { OTP_CODE_LENGTH } from "./otp-code-input";
import PasswordInput from "./password-input";
import SubmitButton from "./submit-button";
import { formatWaitSeconds } from "./verification-code-panel";

export type RecoveryStep = "email" | "code" | "password" | "done";

export function recoveryStepTitle(step: RecoveryStep): string {
  switch (step) {
    case "email":
      return "Reset password";
    case "code":
      return "Enter the code";
    case "password":
      return "New password";
    case "done":
      return "Password updated";
  }
}

function deadlineFromCooldown(resendAfterSeconds: number): number | null {
  if (resendAfterSeconds <= 0) {
    return null;
  }
  // Add 1 second so a click right at 0:00 does not race the server's async code timestamp.
  return Date.now() + (resendAfterSeconds + 1) * 1000;
}

function remainingSeconds(deadline: number | null): number {
  if (deadline === null) {
    return 0;
  }
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
}

type EmailStepProps = {
  initialEmail: string;
  failure?: Failure<"email">;
  pending: boolean;
  onSubmit: (email: string) => void;
};

const EMAIL_RULES = { email: checkEmail };

function EmailStep({
  initialEmail,
  failure,
  pending,
  onSubmit,
}: Readonly<EmailStepProps>) {
  const check = useLiveCheck(EMAIL_RULES, failure, {
    confirm: [],
    initial: initialEmail ? { email: initialEmail } : undefined,
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    check.form.onSubmit(event);
    if (event.defaultPrevented || pending) {
      return;
    }
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit(String(form.get("email") ?? "").trim());
  }

  return (
    <form
      noValidate
      className="recovery-step"
      onChange={check.form.onChange}
      onBlur={check.form.onBlur}
      onSubmit={handleSubmit}
    >
      <FieldGroup className="panel">
        <AuthField
          id="recovery-email"
          label="Email"
          state={check.field("email")}
        >
          {(control) => (
            <Input
              {...control}
              name="email"
              type="email"
              autoComplete="email"
              defaultValue={initialEmail}
              maxLength={254}
              autoFocus
              required
            />
          )}
        </AuthField>
      </FieldGroup>
      <p className="recovery-note">
        If your account has a verified email, we&apos;ll send it a 6-digit code.
      </p>
      <div className="actions">
        <SubmitButton
          label="Send code"
          pendingLabel="Sending…"
          pending={pending}
        />
        <p className="switch">
          Remembered it? <Link to="/login">Sign in</Link>
        </p>
      </div>
      <FormError message={pending ? undefined : check.error} />
    </form>
  );
}

type CodeStepProps = {
  email: string;
  code: string;
  manualContinue: boolean;
  hasKeptPassword: boolean;
  codeError: string | null;
  resendError: string | null;
  resentNotice: boolean;
  resendSeconds: number;
  sending: boolean;
  shakeCount: number;
  focusTicket: number;
  onCodeChange: (digits: string) => void;
  onCodeComplete: (code: string) => void;
  onContinue: () => void;
  onResend: () => void;
  onChangeEmail: () => void;
};

function CodeStep({
  email,
  code,
  manualContinue,
  hasKeptPassword,
  codeError,
  resendError,
  resentNotice,
  resendSeconds,
  sending,
  shakeCount,
  focusTicket,
  onCodeChange,
  onCodeComplete,
  onContinue,
  onResend,
  onChangeEmail,
}: Readonly<CodeStepProps>) {
  const inputId = useId();
  const helpId = `${inputId}-help`;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusTicket > 0) {
      inputRef.current?.focus();
    }
  }, [focusTicket]);

  const showContinue = manualContinue && code.length === OTP_CODE_LENGTH;

  return (
    <div className="recovery-step verify-code" data-variant="valley">
      <p className="verify-subtitle">
        If a verified account matches <strong>{email}</strong>, we sent a
        6-digit code. It lasts 10 minutes.
      </p>

      <div className="verify-field">
        <label htmlFor={inputId} className="verify-label">
          6-digit code
        </label>
        <OtpCodeInput
          id={inputId}
          inputRef={inputRef}
          value={code}
          onChange={onCodeChange}
          onComplete={manualContinue ? undefined : onCodeComplete}
          disabled={sending}
          visualState={codeError ? "invalid" : "idle"}
          shakeCount={shakeCount}
          describedBy={helpId}
          invalid={Boolean(codeError)}
          autoFocus
        />
      </div>

      {showContinue && (
        <Button
          type="button"
          size="lg"
          className="submit"
          onClick={onContinue}
        >
          Continue
        </Button>
      )}

      <div className="verify-status" id={helpId}>
        {codeError ? (
          <span className="verify-status-line" role="alert">
            <CircleAlertIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-destructive"
            />
            <span>
              <strong>{codeError}</strong>
              {hasKeptPassword ? " We kept your new password." : ""}
            </span>
          </span>
        ) : resendError ? (
          <span className="verify-status-line" role="alert">
            <CircleAlertIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-destructive"
            />
            <span>
              <strong>{resendError}</strong>
            </span>
          </span>
        ) : resentNotice ? (
          <span className="verify-status-line" role="status">
            <MailIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span>If a verified account matches, we sent a new code.</span>
          </span>
        ) : (
          <span className="type-caption text-muted-foreground">
            Too many wrong codes pause recovery for 15 minutes.
          </span>
        )}
      </div>

      <div className="verify-footer">
        <button
          type="button"
          className="verify-link"
          disabled={sending || resendSeconds > 0}
          onClick={onResend}
        >
          {sending ? (
            "Sending…"
          ) : resendSeconds > 0 ? (
            <>
              New code in{" "}
              <span className="font-mono tabular-nums">
                {formatWaitSeconds(resendSeconds)}
              </span>
            </>
          ) : (
            "Send a new code"
          )}
        </button>
        <button
          type="button"
          className="verify-link"
          data-quiet="true"
          disabled={sending}
          onClick={onChangeEmail}
        >
          Change email
        </button>
      </div>
    </div>
  );
}

type PasswordStepProps = {
  email: string;
  initialPassword: string;
  failure?: Failure<"password">;
  pending: boolean;
  onBack: (currentPassword: string) => void;
  onSubmit: (newPassword: string) => void;
};

function PasswordStep({
  email,
  initialPassword,
  failure,
  pending,
  onBack,
  onSubmit,
}: Readonly<PasswordStepProps>) {
  const rules = {
    password: (value: string, values: Partial<Record<string, string>>) =>
      checkNewPassword(value, { ...values, email }),
  };
  const check = useLiveCheck(rules, failure, {
    confirm: ["password"],
    initial: initialPassword ? { password: initialPassword } : undefined,
  });
  const password = check.value("password");
  const passwordState = check.field("password");
  const listed = PASSWORD_RULES.some((rule) => !rule.met(password));

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    check.form.onSubmit(event);
    if (event.defaultPrevented || pending) {
      return;
    }
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit(String(form.get("password") ?? ""));
  }

  return (
    <form
      noValidate
      className="recovery-step"
      onChange={check.form.onChange}
      onBlur={check.form.onBlur}
      onSubmit={handleSubmit}
    >
      {/* Hidden username field lets password managers associate the new password with the account email. */}
      <input
        type="email"
        name="username"
        value={email}
        readOnly
        autoComplete="username"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
      <FieldGroup className="panel">
        <AuthField
          id="recovery-password"
          label="Password"
          state={passwordState}
          progress={Math.min(
            [...password.normalize("NFC")].length / PASSWORD_MIN,
            1,
          )}
          details={{
            id: "recovery-password-rules",
            content: (
              <PasswordChecklist
                id="recovery-password-rules"
                value={password}
              />
            ),
          }}
          showMessage={passwordState.answered || !listed}
        >
          {(control) => (
            <PasswordInput
              {...control}
              name="password"
              autoComplete="new-password"
              defaultValue={initialPassword}
              autoFocus
              required
            />
          )}
        </AuthField>
      </FieldGroup>
      <div className="actions">
        <SubmitButton
          label="Reset password"
          pendingLabel="Resetting…"
          pending={pending}
        />
        <button
          type="button"
          className="recovery-back"
          disabled={pending}
          onClick={() => onBack(password)}
        >
          Back to code
        </button>
      </div>
      <FormError message={pending ? undefined : check.error} />
    </form>
  );
}

function DoneStep() {
  const leadRef = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    leadRef.current?.focus();
  }, []);

  return (
    <div className="recovery-step recovery-done">
      <p
        ref={leadRef}
        tabIndex={-1}
        role="status"
        className="recovery-done-lead"
      >
        Your password has been updated. All active sessions have been signed
        out.
      </p>
      <Link
        to="/login"
        className={buttonVariants({
          size: "lg",
          className: "submit no-underline",
        })}
      >
        Sign in
      </Link>
    </div>
  );
}

export type ForgotPasswordFlowProps = {
  step: RecoveryStep;
  onStepChange: (step: RecoveryStep) => void;
  onFailureChange: (failure?: object) => void;
  onPendingChange: (pending: boolean) => void;
};

export default function ForgotPasswordFlow({
  step,
  onStepChange,
  onFailureChange,
  onPendingChange,
}: Readonly<ForgotPasswordFlowProps>) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [savedPassword, setSavedPassword] = useState("");
  const [manualContinue, setManualContinue] = useState(false);

  const [emailFailure, setEmailFailure] = useState<Failure<"email">>();
  const [passwordFailure, setPasswordFailure] = useState<Failure<"password">>();
  const [codeError, setCodeError] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resentNotice, setResentNotice] = useState(false);
  const [shakeCount, setShakeCount] = useState(0);
  const [focusTicket, setFocusTicket] = useState(0);

  const [resendDeadline, setResendDeadline] = useState<number | null>(null);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [pending, setPending] = useState(false);

  const mountedRef = useRef(true);
  const failureSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (resendDeadline === null) {
      return;
    }
    const sync = () => {
      const next = remainingSeconds(resendDeadline);
      setResendSeconds(next);
      if (next === 0) {
        setResendDeadline(null);
      }
    };
    sync();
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
  }, [resendDeadline]);

  function setBusy(next: boolean) {
    setPending(next);
    onPendingChange(next);
  }

  function triggerFailure() {
    failureSeqRef.current += 1;
    onFailureChange({ attempt: failureSeqRef.current });
  }

  function clearFailure() {
    onFailureChange(undefined);
  }

  async function handleRequestCode(candidateEmail: string) {
    if (pending) {
      return;
    }
    setEmail(candidateEmail);
    setEmailFailure(undefined);
    clearFailure();
    setBusy(true);
    try {
      const response = await requestPasswordRecoveryCode(candidateEmail);
      if (!mountedRef.current) {
        return;
      }
      const deadline = deadlineFromCooldown(response.resendAfterSeconds);
      setResendDeadline(deadline);
      setResendSeconds(remainingSeconds(deadline));
      setCode("");
      setManualContinue(false);
      setCodeError(null);
      setResendError(null);
      setResentNotice(false);
      setPasswordFailure(undefined);
      clearFailure();
      onStepChange("code");
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      if (error instanceof HttpError && error.status === 400) {
        const parsed = registerFailure(error.message);
        const nextFailure: Failure<"email"> = parsed.fields?.email
          ? { fields: { email: parsed.fields.email } }
          : { error: error.message };
        setEmailFailure(nextFailure);
      } else {
        setEmailFailure({
          error: "Something went wrong. Try again in a moment.",
        });
      }
      triggerFailure();
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }

  async function handleResendCode() {
    if (pending || resendSeconds > 0) {
      return;
    }
    setCodeError(null);
    setResendError(null);
    setResentNotice(false);
    clearFailure();
    setBusy(true);
    try {
      const response = await requestPasswordRecoveryCode(email);
      if (!mountedRef.current) {
        return;
      }
      const deadline = deadlineFromCooldown(response.resendAfterSeconds);
      setResendDeadline(deadline);
      setResendSeconds(remainingSeconds(deadline));
      setCode("");
      setManualContinue(false);
      setResentNotice(true);
      setFocusTicket((n) => n + 1);
      clearFailure();
    } catch {
      if (!mountedRef.current) {
        return;
      }
      setResendError("Something went wrong. Try again in a moment.");
      triggerFailure();
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }

  function handleCodeChange(digits: string) {
    setCode(digits);
    if (manualContinue && digits.length < OTP_CODE_LENGTH) {
      setManualContinue(false);
    }
    if (codeError || resendError) {
      setCodeError(null);
      setResendError(null);
      clearFailure();
    }
    if (resentNotice && digits.length > 0) {
      setResentNotice(false);
    }
  }

  function handleCodeComplete(completedCode: string) {
    setCode(completedCode);
    setManualContinue(false);
    setPasswordFailure(undefined);
    clearFailure();
    onStepChange("password");
  }

  function handleChangeEmail() {
    setCode("");
    setManualContinue(false);
    setCodeError(null);
    setResendError(null);
    setResentNotice(false);
    setEmailFailure(undefined);
    clearFailure();
    onStepChange("email");
  }

  function handleBackToCode(currentPassword: string) {
    setSavedPassword(currentPassword);
    setPasswordFailure(undefined);
    setManualContinue(code.length === OTP_CODE_LENGTH);
    clearFailure();
    onStepChange("code");
  }

  async function handleResetPassword(newPassword: string) {
    if (pending) {
      return;
    }
    setSavedPassword(newPassword);
    setPasswordFailure(undefined);
    clearFailure();
    setBusy(true);
    try {
      await resetPasswordWithCode({ email, code, newPassword });
      if (!mountedRef.current) {
        return;
      }
      setCode("");
      setSavedPassword("");
      setCodeError(null);
      setPasswordFailure(undefined);
      clearFailure();
      onStepChange("done");
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      if (error instanceof HttpError && error.status === 400) {
        const parsed = registerFailure(error.message);
        if (parsed.fields?.password) {
          setPasswordFailure({ fields: { password: parsed.fields.password } });
          triggerFailure();
          return;
        }
        // Invalid, expired or locked code: return to step 2 while keeping the typed password.
        setCode("");
        setManualContinue(false);
        setResentNotice(false);
        setResendError(null);
        setCodeError(error.message);
        setShakeCount((n) => n + 1);
        setFocusTicket((n) => n + 1);
        triggerFailure();
        onStepChange("code");
        return;
      }
      setPasswordFailure({
        error: "Something went wrong. Try again in a moment.",
      });
      triggerFailure();
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }

  if (step === "email") {
    return (
      <EmailStep
        initialEmail={email}
        failure={emailFailure}
        pending={pending}
        onSubmit={handleRequestCode}
      />
    );
  }

  if (step === "code") {
    return (
      <CodeStep
        email={email}
        code={code}
        manualContinue={manualContinue}
        hasKeptPassword={savedPassword.length > 0}
        codeError={codeError}
        resendError={resendError}
        resentNotice={resentNotice}
        resendSeconds={resendSeconds}
        sending={pending}
        shakeCount={shakeCount}
        focusTicket={focusTicket}
        onCodeChange={handleCodeChange}
        onCodeComplete={handleCodeComplete}
        onContinue={() => handleCodeComplete(code)}
        onResend={handleResendCode}
        onChangeEmail={handleChangeEmail}
      />
    );
  }

  if (step === "password") {
    return (
      <PasswordStep
        email={email}
        initialPassword={savedPassword}
        failure={passwordFailure}
        pending={pending}
        onBack={handleBackToCode}
        onSubmit={handleResetPassword}
      />
    );
  }

  return <DoneStep />;
}
