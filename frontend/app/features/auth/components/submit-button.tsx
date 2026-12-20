import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

export default function SubmitButton({
  label,
  pendingLabel,
  pending,
}: Readonly<{ label: string; pendingLabel: string; pending: boolean }>) {
  return (
    <Button type="submit" className="submit" disabled={pending}>
      {pending && <Spinner data-icon="inline-start" />}
      {pending ? pendingLabel : label}
    </Button>
  );
}
