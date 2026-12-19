import { useEffect, useState } from "react";
import AppHeader from "~/components/app-header";

const TOP = 8;

// The app bar over the hero. It spans the page at the top and closes into a small floating panel as soon as
// the visitor scrolls.
export default function LandingHeader() {
  const [floating, setFloating] = useState(false);

  useEffect(() => {
    const update = () => setFloating(window.scrollY > TOP);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  return <AppHeader className={floating ? "app-bar is-floating" : "app-bar"} />;
}
