import { Menu } from "@base-ui/react/menu";
import { cn } from "cn";
import { EllipsisIcon } from "lucide-react";
import type { ReactNode } from "react";

export { Menu };

export const menuItem =
  "flex w-full cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 type-body text-foreground no-underline outline-none select-none data-highlighted:bg-accent data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

export function MenuPopup({
  align = "end",
  className,
  children,
}: {
  align?: "start" | "end";
  className?: string;
  children: ReactNode;
}) {
  return (
    <Menu.Portal>
      <Menu.Positioner
        align={align}
        sideOffset={6}
        collisionPadding={12}
        className="z-50 outline-none"
      >
        <Menu.Popup
          className={cn(
            "min-w-56 origin-(--transform-origin) rounded-lg bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10 transition-[opacity,scale] duration-150 ease-out outline-none data-ending-style:opacity-0 data-instant:duration-0 data-starting-style:opacity-0 motion-safe:data-ending-style:scale-97 motion-safe:data-starting-style:scale-97",
            className,
          )}
        >
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

// The "⋯" button that opens the actions of one item.
export function MoreTrigger({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <Menu.Trigger
      aria-label={label}
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent data-popup-open:bg-accent data-popup-open:text-foreground pointer-coarse:size-11 pointer-fine:hover:bg-accent pointer-fine:hover:text-foreground",
        className,
      )}
    >
      <EllipsisIcon className="size-4" />
    </Menu.Trigger>
  );
}
