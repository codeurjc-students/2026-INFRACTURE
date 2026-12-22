import type { PageDTO } from "~/shared/model/PageDTO";

// The most a page can hold in the API.
export const MAX_PAGE_SIZE = 100;

export async function allPages<T>(
  loadPage: (page: number) => Promise<PageDTO<T>>,
): Promise<T[]> {
  const first = await loadPage(0);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, first.page.totalPages - 1) }, (_, i) =>
      loadPage(i + 1),
    ),
  );
  return [first, ...rest].flatMap(({ content }) => content);
}
