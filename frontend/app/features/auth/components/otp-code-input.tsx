import { OTPInputContext, REGEXP_ONLY_DIGITS } from "input-otp";
import { useContext, type CSSProperties, type RefObject } from "react";
import { InputOTP } from "~/components/ui/input-otp";
import "./verification-code.css";

export const OTP_CODE_LENGTH = 6;

export type OtpVisualState = "idle" | "verifying" | "valid" | "invalid";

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

export type OtpCodeInputProps = {
  id: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (digitsOnly: string) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  visualState: OtpVisualState;
  shakeCount: number;
  describedBy?: string;
  invalid?: boolean;
  autoFocus?: boolean;
};

export default function OtpCodeInput({
  id,
  inputRef,
  value,
  onChange,
  onComplete,
  disabled = false,
  visualState,
  shakeCount,
  describedBy,
  invalid = false,
  autoFocus = true,
}: Readonly<OtpCodeInputProps>) {
  return (
    <div
      className="otp-shell"
      data-state={visualState}
      data-shake={shakeCount === 0 ? "0" : shakeCount % 2 === 1 ? "1" : "2"}
    >
      <InputOTP
        ref={inputRef}
        id={id}
        maxLength={OTP_CODE_LENGTH}
        value={value}
        onChange={(nextValue) =>
          onChange(nextValue.replace(/\D/g, "").slice(0, OTP_CODE_LENGTH))
        }
        onComplete={onComplete}
        pattern={REGEXP_ONLY_DIGITS}
        inputMode="numeric"
        autoComplete="one-time-code"
        pushPasswordManagerStrategy="none"
        autoFocus={autoFocus}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        pasteTransformer={(pasted) =>
          pasted.replace(/\D/g, "").slice(0, OTP_CODE_LENGTH)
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
  );
}
