import { cn } from "cn";
import { useState } from "react";
import Logo from "~/components/logo";

type ProjectCoverProps = {
  coverUrl: string | null;
  className?: string;
};

// Shows the automatic scenario thumbnail when available, falling back to the Infracture mark
// when empty or on load error. Decorative: project titles are always adjacent.
export default function ProjectCover({
  coverUrl,
  className,
}: ProjectCoverProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = coverUrl !== failedUrl ? coverUrl : null;

  return (
    <div
      aria-hidden="true"
      className={cn(
        "grid grid-rows-1 place-items-center overflow-hidden rounded-lg border bg-background",
        className,
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          className="size-full object-cover motion-safe:transition-[scale] motion-safe:duration-500 motion-safe:ease-out pointer-fine:group-hover:scale-[1.03]"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <Logo part="mark" className="h-12 w-auto text-connection" />
      )}
    </div>
  );
}
