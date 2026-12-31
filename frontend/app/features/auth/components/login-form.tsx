import { Form, Link } from "react-router";
import { FieldGroup } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { checkEmail, checkSignInPassword, useLiveCheck, type Failure } from "../live-check";
import AuthField from "./auth-field";
import FormError from "./form-error";
import PasswordInput from "./password-input";
import SubmitButton from "./submit-button";

export type LoginFailure = Failure<"email" | "password">;

type LoginFormProps = {
  failure?: LoginFailure;
  pending?: boolean;
};

const RULES = { email: checkEmail, password: checkSignInPassword };

export default function LoginForm({ failure, pending = false }: LoginFormProps) {
  // Email and password are wrong together, so fixing either one clears both.
  // Sign in never confirms the email as valid so it cannot look like an account lookup.
  const check = useLiveCheck(RULES, failure, { confirm: [], clearsTogether: true });

  return (
    <Form method="post" noValidate {...check.form}>
      <FieldGroup className="panel">
        <AuthField id="login-email" label="Email" state={check.field("email")}>
          {(control) => (
            <Input
              {...control}
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
            />
          )}
        </AuthField>
        <AuthField
          id="login-password"
          label="Password"
          labelAction={
            <Link to="/forgot-password" className="field-action">
              Forgot password?
            </Link>
          }
          state={check.field("password")}
        >
          {(control) => (
            <PasswordInput
              {...control}
              name="password"
              autoComplete="current-password"
              required
            />
          )}
        </AuthField>
      </FieldGroup>
      <div className="actions">
        <SubmitButton label="Sign in" pendingLabel="Signing in…" pending={pending} />
        <p className="switch">
          New to Infracture? <Link to="/register">Create an account</Link>
        </p>
      </div>
      <FormError message={pending ? undefined : check.error} />
    </Form>
  );
}
