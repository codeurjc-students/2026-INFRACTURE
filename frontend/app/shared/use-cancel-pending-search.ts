import { useEffect, type RefObject } from "react";

// Drops a debounced search before a navigation starts — synchronously on link click
// (before React Router's startTransition commits) and whenever leaving flips true.
export function useCancelPendingSearch(
  debounceRef: RefObject<ReturnType<typeof setTimeout> | null>,
  leaving: boolean,
) {
  useEffect(() => {
    function cancelOnLinkClick(event: MouseEvent) {
      if (
        debounceRef.current !== null &&
        event.target instanceof Element &&
        event.target.closest("a[href]")
      ) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    }
    document.addEventListener("click", cancelOnLinkClick, true);
    return () => {
      document.removeEventListener("click", cancelOnLinkClick, true);
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [debounceRef, leaving]);
}
