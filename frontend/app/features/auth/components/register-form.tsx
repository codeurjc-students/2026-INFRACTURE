import { CircleAlertIcon } from "lucide-react";
import { Form, Link } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import PasswordInput from "./password-input";
import SubmitButton from "./submit-button";

type RegisterFormProps = {
  error?: string;
  pending?: boolean;
};

export default function RegisterForm({
  error,
  pending = false,
}: RegisterFormProps) {
  return (
    <Form method="post" noValidate>
      {error && (
        <Alert variant="destructive" className="enter-soft">
          <CircleAlertIcon />
          <AlertTitle>Could not create your account</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <FieldGroup className="panel">
        <Field>
          <FieldLabel htmlFor="register-displayName">Name</FieldLabel>
          <Input
            id="register-displayName"
            name="displayName"
            autoComplete="name"
            maxLength={30}
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="register-username">Username</FieldLabel>
          <Input
            id="register-username"
            name="username"
            autoComplete="username"
            maxLength={20}
            aria-describedby="register-username-help"
            required
          />
          <FieldDescription id="register-username-help">
            3 to 20 letters, numbers or underscores.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="register-email">Email</FieldLabel>
          <Input
            id="register-email"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="register-password">Password</FieldLabel>
          <PasswordInput
            id="register-password"
            name="password"
            autoComplete="new-password"
            aria-describedby="register-password-help"
            required
          />
          <FieldDescription id="register-password-help">
            15+ characters, both cases, a number and a symbol.
          </FieldDescription>
        </Field>
      </FieldGroup>
      <div className="actions">
        <SubmitButton
          label="Create account"
          pendingLabel="Creating account…"
          pending={pending}
        />
        <p className="switch">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </div>
    </Form>
  );
}
