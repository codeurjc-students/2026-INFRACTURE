import { Form, Link } from "react-router";
import { FieldGroup } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import {
  checkDisplayName,
  checkEmail,
  checkNewPassword,
  checkUsername,
  PASSWORD_MIN,
  PASSWORD_RULES,
  useLiveCheck,
  type Failure,
} from "../live-check";
import AuthField, { PasswordChecklist } from "./auth-field";
import FormError from "./form-error";
import PasswordInput from "./password-input";
import SubmitButton from "./submit-button";

const RULES = {
  displayName: checkDisplayName,
  username: checkUsername,
  email: checkEmail,
  password: checkNewPassword,
};

export type RegisterFailure = Failure<keyof typeof RULES>;

type RegisterFormProps = {
  failure?: RegisterFailure;
  pending?: boolean;
};

export default function RegisterForm({ failure, pending = false }: RegisterFormProps) {
  const check = useLiveCheck(RULES, failure, {
    confirm: ["displayName", "username", "email", "password"],
  });
  const password = check.value("password");
  const passwordState = check.field("password");
  // The checklist already says what is missing, so only other messages are printed.
  const listed = PASSWORD_RULES.some((rule) => !rule.met(password));

  return (
    <Form method="post" noValidate {...check.form}>
      <FieldGroup className="panel">
        <AuthField id="register-displayName" label="Name" state={check.field("displayName")}>
          {(control) => (
            <Input {...control} name="displayName" autoComplete="name" maxLength={30} required />
          )}
        </AuthField>
        <AuthField
          id="register-username"
          label="Username"
          note="3 to 20 letters, numbers or underscores."
          state={check.field("username")}
        >
          {(control) => (
            <Input {...control} name="username" autoComplete="username" maxLength={20} required />
          )}
        </AuthField>
        <AuthField id="register-email" label="Email" state={check.field("email")}>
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
          id="register-password"
          label="Password"
          state={passwordState}
          progress={Math.min([...password.normalize("NFC")].length / PASSWORD_MIN, 1)}
          details={{
            id: "register-password-rules",
            content: <PasswordChecklist id="register-password-rules" value={password} />,
          }}
          showMessage={passwordState.answered || !listed}
        >
          {(control) => (
            <PasswordInput {...control} name="password" autoComplete="new-password" required />
          )}
        </AuthField>
      </FieldGroup>
      <div className="actions">
        <SubmitButton label="Create account" pendingLabel="Creating account…" pending={pending} />
        <p className="switch">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </div>
      <FormError message={pending ? undefined : check.error} />
    </Form>
  );
}
