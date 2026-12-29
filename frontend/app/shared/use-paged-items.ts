import { useState } from "react";
import type { PageDTO } from "~/shared/model/PageDTO";

// The first page plus the ones loaded after it.
export function usePagedItems<T extends { id: string | number }>(
  initialPage: PageDTO<T>,
  loadPage: (page: number) => Promise<PageDTO<T>>,
  onLoadError?: (error: unknown) => boolean | void,
) {
  const [items, setItems] = useState(initialPage);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function loadMore() {
    setLoading(true);
    setError(false);
    try {
      const nextPage = await loadPage(items.page.number + 1);
      setItems((current) => {
        // An item created meanwhile shifts the pages, so skip the ones already shown.
        const shown = new Set(current.content.map((item) => item.id));
        return {
          ...nextPage,
          content: [
            ...current.content,
            ...nextPage.content.filter((item) => !shown.has(item.id)),
          ],
        };
      });
    } catch (loadError) {
      if (onLoadError?.(loadError) === true) {
        return;
      }
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return {
    items: items.content,
    total: items.page.totalElements,
    // The pages left may hold only items the list leaves out.
    hasMore:
      items.content.length < items.page.totalElements &&
      items.page.number + 1 < items.page.totalPages,
    loading,
    error,
    loadMore,
  };
}
