import { CircleAlertIcon, XIcon, type LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "cn";
import { Button } from "~/components/ui/button";

const ICON_TONE = {
  failed: "text-destructive",
  done: "text-healthy-text",
  warn: "text-degraded-text",
  quiet: "text-muted-foreground",
};

type NoticeProps = {
  // Short and without a full stop; the detail continues the sentence after it.
  title: ReactNode;
  detail?: ReactNode;
  icon?: LucideIcon;
  tone?: keyof typeof ICON_TONE;
  actions?: ReactNode;
  onDismiss?: () => void;
  className?: string;
};

// One line, with no box, next to what it talks about: what happened, why, and what to do.
export default function Notice({
  title,
  detail,
  icon: Icon = CircleAlertIcon,
  tone = "failed",
  actions,
  onDismiss,
  className,
}: NoticeProps) {
  return (
    <div
      role={tone === "failed" ? "alert" : "status"}
      className={cn("enter-soft flex items-start gap-2.5 text-sm", className)}
    >
      <Icon
        aria-hidden="true"
        className={cn("mt-1.5 size-4 shrink-0", ICON_TONE[tone])}
      />
      {/* The actions sit beside the text and go under it when both do not fit. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 [&>p]:py-1">
        <p className="min-w-0 [overflow-wrap:anywhere]">
          <strong className="font-[560]">{title}</strong>
          {detail && (
            <>
              {". "}
              <span className="text-muted-foreground">{detail}</span>
            </>
          )}
        </p>
        {actions && (
          <div className="-ml-2 flex flex-wrap items-center">{actions}</div>
        )}
      </div>
      {onDismiss && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="relative mt-0.5 text-muted-foreground after:absolute after:-inset-2"
        >
          <XIcon className="size-4" />
        </Button>
      )}
    </div>
  );
}

// Shared with the links that act as an action.
export const noticeAction =
  "relative h-7 rounded-md px-2 text-sm font-[560] text-foreground underline decoration-foreground/35 underline-offset-4 pointer-fine:hover:decoration-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2 pointer-coarse:after:inset-x-0";

export function NoticeAction({
  className,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="link"
      className={cn(noticeAction, className)}
      {...props}
    />
  );
}
