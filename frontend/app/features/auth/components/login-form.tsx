import { CircleAlertIcon } from "lucide-react";
import { Form, Link } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Field, FieldGroup, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import PasswordInput from "./password-input";
import SubmitButton from "./submit-button";

type LoginFormProps = {
  error?: string;
  pending?: boolean;
};

export default function LoginForm({ error, pending = false }: LoginFormProps) {
  return (
    <Form method="post" noValidate>
      {error && (
        <Alert variant="destructive" className="enter-soft">
          <CircleAlertIcon />
          <AlertTitle>Could not sign in</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <FieldGroup className="panel">
        <Field>
          <FieldLabel htmlFor="login-email">Email</FieldLabel>
          <Input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="login-password">Password</FieldLabel>
          <PasswordInput
            id="login-password"
            name="password"
            autoComplete="current-password"
            required
          />
        </Field>
      </FieldGroup>
      <div className="actions">
        <SubmitButton
          label="Sign in"
          pendingLabel="Signing in…"
          pending={pending}
        />
        <p className="switch">
          New to Infracture? <Link to="/register">Create an account</Link>
        </p>
      </div>
    </Form>
  );
}
