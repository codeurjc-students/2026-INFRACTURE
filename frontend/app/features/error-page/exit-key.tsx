import { CornerDownLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link, useInRouterContext } from "react-router";

export interface Exit {
  label: string;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
}

// The only way out of an error page: a key like the ones of the keyboard in the picture. Enter presses it from
// anywhere, unless something else has the focus.
export default function ExitKey({
  label,
  href,
  onClick,
  disabled,
}: Readonly<Exit>) {
  const keyRef = useRef<HTMLElement>(null);
  // The root boundary can render outside the router.
  const routed = useInRouterContext();

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === "Enter" && document.activeElement === document.body)
        keyRef.current?.click();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  const face = (
    <span className="exit-face">
      {label}
      <CornerDownLeft aria-hidden="true" />
    </span>
  );
  const setKey = (element: HTMLElement | null) => {
    keyRef.current = element;
  };

  if (!href) {
    return (
      <button
        ref={setKey}
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="exit-key"
      >
        {face}
      </button>
    );
  }
  return routed ? (
    <Link ref={setKey} to={href} className="exit-key">
      {face}
    </Link>
  ) : (
    <a ref={setKey} href={href} className="exit-key">
      {face}
    </a>
  );
}
