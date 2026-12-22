import { useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import type { UserDTO } from "../model/UserDTO";
import AccountForm from "./account-form";
import AvatarForm from "./avatar-form";

// Photo, name, username and bio: what other people see. A click outside never closes it, so nothing typed is
// lost by accident.
export default function EditProfileDialog({
  user,
  onSaved,
}: Readonly<{ user: UserDTO; onSaved: (saved: boolean) => void }>) {
  const [open, setOpen] = useState(false);
  const [cropping, setCropping] = useState(false);

  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(next) => {
        setOpen(next);
        setCropping(false);
        if (next) {
          onSaved(false);
        }
      }}
    >
      <DialogTrigger
        render={
          <Button variant="outline" size="lg" className="h-11 px-4 sm:h-10" />
        }
      >
        Edit profile
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>
          {cropping ? "Crop your photo" : "Edit profile"}
        </DialogTitle>
        <div className="pt-6">
          <AvatarForm user={user} onCropping={setCropping} />
          <div hidden={cropping} className="pt-7">
            <AccountForm
              intent="profile"
              submitLabel="Save profile"
              pendingLabel="Saving…"
              onSaved={() => {
                setOpen(false);
                onSaved(true);
              }}
              onCancel={() => setOpen(false)}
            >
              <Field>
                <FieldLabel htmlFor="account-displayName">Name</FieldLabel>
                <Input
                  id="account-displayName"
                  name="displayName"
                  autoComplete="name"
                  maxLength={30}
                  defaultValue={user.displayName}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="account-bio">Bio</FieldLabel>
                <Textarea
                  id="account-bio"
                  name="bio"
                  maxLength={160}
                  defaultValue={user.bio ?? ""}
                  aria-describedby="account-bio-help"
                />
                <FieldDescription id="account-bio-help">
                  Up to 160 characters. Anyone can read it on your public
                  profile.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="account-username">Username</FieldLabel>
                <Input
                  id="account-username"
                  name="username"
                  autoComplete="username"
                  maxLength={20}
                  defaultValue={user.username}
                  aria-describedby="account-username-help"
                  required
                />
                <FieldDescription id="account-username-help">
                  3 to 20 letters, numbers or underscores.
                </FieldDescription>
              </Field>
            </AccountForm>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
